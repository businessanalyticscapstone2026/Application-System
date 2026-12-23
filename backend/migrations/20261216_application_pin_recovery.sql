-- OTP recovery state extends the existing per-application security record.
alter table public.application_security
    add column if not exists recovery_otp_hash text,
    add column if not exists recovery_otp_expires_at timestamptz,
    add column if not exists recovery_otp_sent_at timestamptz,
    add column if not exists recovery_otp_attempts integer not null default 0 check (recovery_otp_attempts >= 0),
    add column if not exists recovery_window_started_at timestamptz,
    add column if not exists recovery_request_count integer not null default 0 check (recovery_request_count >= 0);

create table if not exists public.application_pin_recovery_audit (
    id bigint generated always as identity primary key,
    application_id text,
    event text not null check (event in ('details_mismatch', 'legacy_unenrolled', 'request_limited', 'otp_issued', 'sms_failed', 'otp_invalid', 'otp_verified', 'pin_reset')),
    result text not null check (result in ('denied', 'success', 'failed')),
    occurred_at timestamptz not null default now()
);

alter table public.application_pin_recovery_audit enable row level security;
revoke all on public.application_pin_recovery_audit from anon, authenticated;
grant insert on public.application_pin_recovery_audit to service_role;
grant usage, select on sequence public.application_pin_recovery_audit_id_seq to service_role;

create or replace function public.start_application_pin_recovery(
    p_application_id text,
    p_otp_hash text
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
    s public.application_security%rowtype;
    now_at timestamptz := now();
    window_start timestamptz;
    request_count integer;
begin
    select * into s from public.application_security
      where application_id = p_application_id for update;
    if not found or s.pin_hash is null then return false; end if;

    window_start := s.recovery_window_started_at;
    request_count := s.recovery_request_count;
    if window_start is null or window_start <= now_at - interval '1 hour' then
        window_start := now_at;
        request_count := 0;
    end if;
    if (s.recovery_otp_sent_at is not null and s.recovery_otp_sent_at > now_at - interval '60 seconds')
       or request_count >= 3 then
        return false;
    end if;

    update public.application_security set
        recovery_otp_hash = p_otp_hash,
        recovery_otp_expires_at = now_at + interval '5 minutes',
        recovery_otp_sent_at = now_at,
        recovery_otp_attempts = 0,
        recovery_window_started_at = window_start,
        recovery_request_count = request_count + 1
      where application_id = p_application_id;
    insert into public.application_pin_recovery_audit(application_id, event, result)
      values (p_application_id, 'otp_issued', 'success');
    return true;
end;
$$;

create or replace function public.clear_application_pin_recovery(
    p_application_id text,
    p_otp_hash text,
    p_event text
) returns void
language plpgsql security definer set search_path = public
as $$
begin
    update public.application_security set
        recovery_otp_hash = null,
        recovery_otp_expires_at = null,
        recovery_otp_attempts = 0
      where application_id = p_application_id and recovery_otp_hash = p_otp_hash;
    insert into public.application_pin_recovery_audit(application_id, event, result)
      values (p_application_id, p_event, 'failed');
end;
$$;

create or replace function public.record_application_pin_recovery_failure(
    p_application_id text,
    p_otp_hash text
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
    changed integer;
begin
    update public.application_security set
        recovery_otp_attempts = recovery_otp_attempts + 1,
        recovery_otp_hash = case when recovery_otp_attempts + 1 >= 5 then null else recovery_otp_hash end,
        recovery_otp_expires_at = case when recovery_otp_attempts + 1 >= 5 then null else recovery_otp_expires_at end
      where application_id = p_application_id
        and recovery_otp_hash = p_otp_hash
        and recovery_otp_expires_at > now()
        and recovery_otp_attempts < 5;
    get diagnostics changed = row_count;
    if changed > 0 then
        insert into public.application_pin_recovery_audit(application_id, event, result)
          values (p_application_id, 'otp_invalid', 'denied');
    end if;
    return changed > 0;
end;
$$;

create or replace function public.complete_application_pin_recovery(
    p_application_id text,
    p_otp_hash text,
    p_new_pin_hash text
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
    changed integer;
begin
    update public.application_security set
        pin_hash = p_new_pin_hash,
        failed_attempts = 0,
        locked_until = null,
        recovery_otp_hash = null,
        recovery_otp_expires_at = null,
        recovery_otp_sent_at = null,
        recovery_otp_attempts = 0,
        recovery_window_started_at = null,
        recovery_request_count = 0
      where application_id = p_application_id
        and recovery_otp_hash = p_otp_hash
        and recovery_otp_expires_at > now()
        and recovery_otp_attempts < 5;
    get diagnostics changed = row_count;
    if changed > 0 then
        insert into public.application_pin_recovery_audit(application_id, event, result)
          values (p_application_id, 'pin_reset', 'success');
    end if;
    return changed > 0;
end;
$$;

revoke all on function public.start_application_pin_recovery(text, text) from public, anon, authenticated;
revoke all on function public.clear_application_pin_recovery(text, text, text) from public, anon, authenticated;
revoke all on function public.record_application_pin_recovery_failure(text, text) from public, anon, authenticated;
revoke all on function public.complete_application_pin_recovery(text, text, text) from public, anon, authenticated;
grant execute on function public.start_application_pin_recovery(text, text) to service_role;
grant execute on function public.clear_application_pin_recovery(text, text, text) to service_role;
grant execute on function public.record_application_pin_recovery_failure(text, text) to service_role;
grant execute on function public.complete_application_pin_recovery(text, text, text) to service_role;

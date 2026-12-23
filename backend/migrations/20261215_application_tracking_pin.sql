-- Stores applicant PIN credentials separately from application data.
-- Existing applications receive no credential and remain inaccessible to
-- applicant-facing tracking/edit APIs until OSCA assists with enrollment.
create table if not exists public.application_security (
    application_id text primary key references public.applications(application_id) on delete cascade,
    pin_hash text not null,
    failed_attempts integer not null default 0 check (failed_attempts >= 0),
    locked_until timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.application_security enable row level security;
revoke all on public.application_security from anon, authenticated;

-- No client policies are intentionally created. Only the server's Supabase
-- service-role connection may read or modify PIN hashes and lockout counters.

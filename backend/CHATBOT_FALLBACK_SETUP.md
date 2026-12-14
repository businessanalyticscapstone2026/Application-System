# Chatbot AI provider fallback configuration

The chatbot uses this provider order for questions not answered by the local OSCA FAQ:
1. Gemini
2. Groq
3. OpenRouter
4. Cloudflare Workers AI

Local greetings and approved local FAQ answers do not call an external AI provider.

## Environment variables

Configure these as server-side environment variables in the Vercel project that deploys the Application System backend. Never add API keys to frontend JavaScript, HTML, or public environment variables.

| Variable | Required for provider | Notes |
|---|---|---|
| `GEMINI_API_KEY` | Gemini | Existing Gemini API key |
| `GEMINI_MODEL` | No | Optional; defaults to `gemini-3.6-flash` |
| `GROQ_API_KEY` | Groq | Create a Groq API key |
| `GROQ_CHATBOT_MODEL` | No | Optional; defaults to `llama-3.3-70b-versatile` |
| `OPENROUTER_API_KEY` | OpenRouter | Create an OpenRouter API key |
| `OPENROUTER_CHATBOT_MODEL` | No | Optional; defaults to `meta-llama/llama-3.3-70b-instruct:free`; choose a model enabled for the account |
| `OPENROUTER_SITE_URL` | No | Optional attribution URL |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Workers AI | Cloudflare account ID |
| `CLOUDFLARE_API_TOKEN` | Cloudflare Workers AI | Token with permission to run Workers AI |
| `CLOUDFLARE_CHATBOT_MODEL` | No | Optional; defaults to `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |

## Vercel setup

1. Open the Vercel project that deploys the Application System backend.
2. Open Settings -> Environment Variables.
3. Add the variables above for Production (and Preview if you test there).
4. Keep all secrets server-only. Do not use a `NEXT_PUBLIC_` or other public prefix.
5. Redeploy the backend after adding or changing variables.

The fallback providers are optional individually. If a provider's credentials are absent, it is skipped. If a configured provider fails, the next configured provider is tried.

## Operational and privacy notes

- Only the current applicant message and the OSCA chatbot instructions are sent to the selected provider. Application records, uploaded documents, account details, passwords, and OTPs are not fetched or included by this fallback code.
- Do not ask applicants to enter passwords, OTPs, or another person's personal information in the chatbot.
- Provider responses must still be checked against OSCA-approved information. A successful API response does not establish factual accuracy.
- Provider order is Gemini -> Groq -> OpenRouter -> Cloudflare Workers AI. The first provider that returns a complete answer is used.
- If a provider starts streaming a partial answer and then fails, the system does not append another provider's answer to avoid mixing two responses.
- Local FAQ responses remain independent of external provider availability.

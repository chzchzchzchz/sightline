# Security

## Reporting something

If you find a vulnerability, please do not open a public issue. Report it through GitHub Security Advisories ([Security → Report a vulnerability](https://github.com/chzchzchzchz/sightline/security/advisories/new)) or email mohssinechazi@gmail.com. Reports are read and credited unless you request anonymity.

## Security controls

Every control below lists the test file that proves it.

- **Secret management** — All secrets come from environment variables. `JWT_SECRET` and `CREDENTIALS_KEY` are required in production; placeholder or weak values cause the server to refuse startup. [`server/_core/production-guard.test.ts`](server/_core/production-guard.test.ts)
- **Query parameterization** — All database access goes through Drizzle ORM. No string-built SQL.
- **Authentication** — Email/password login with bcrypt-hashed passwords, session cookies (`HttpOnly`, `Secure`, `SameSite`), and per-org session scoping. [`server/auth.test.ts`](server/auth.test.ts)
- **Multi-factor auth** — TOTP 2FA at `/security`, enforced at login; recovery codes are single-use and bcrypt-hashed. [`server/auth.test.ts`](server/auth.test.ts)
- **Login lockout** — Per-IP + per-account lockout after repeated failed attempts; audited. [`server/_core/rate-limit.test.ts`](server/_core/rate-limit.test.ts)
- **CORS** — Restricted to configured origins (`ALLOWED_ORIGINS`); same-origin only when unset.
- **Rate limiting** — Global `/api` rate limiting plus per-org limits on billing checkout, customer portal, SSO ACS, and OAuth callback endpoints. [`server/_core/rate-limit.test.ts`](server/_core/rate-limit.test.ts)
- **CSRF protection** — Same-origin double-submit token (`csrf_token` cookie + `X-CSRF-Token` header) on all state-changing mutations.
- **Input sanitization** — User-supplied text is HTML-escaped before rendering; dangerous content patterns are rejected.
- **Error handling** — Server errors return sanitized messages to clients; full stack traces are logged server-side only. [`server/_core/trpc-error-format.test.ts`](server/_core/trpc-error-format.test.ts)
- **Audit logging** — Signup, login (success/failure), SSO, connector OAuth, billing events, org changes, and GDPR actions are logged with orgId, actor, IP, and user agent.
- **Webhook security** — Constant-time secret comparison, replay window (5 min), body size limit (64 KiB) on all inbound webhooks. [`server/_core/webhook-security.test.ts`](server/_core/webhook-security.test.ts)
- **SSRF protection** — User-supplied webhook URLs removed; only env-configured endpoints; localhost and private IP ranges blocked. [`server/_core/webhook-security.test.ts`](server/_core/webhook-security.test.ts)
- **Prompt injection** — Untrusted text is fenced before reaching prompts; model output is schema-parsed only; rendering escapes everything. [`server/prompt-injection.test.ts`](server/prompt-injection.test.ts)
- **Security headers** — CSP, HSTS (production), nosniff, frame-ancestors none on all responses. [`server/_core/security-headers.test.ts`](server/_core/security-headers.test.ts)
- **tRPC procedure allowlist** — Every public procedure is on an explicit allowlist; new public procedures fail CI until added. [`server/_core/trpc-procedures.test.ts`](server/_core/trpc-procedures.test.ts)
- **Production guard** — Refuses to start if `DEMO_MODE=true` in production or bound to non-loopback without `ALLOW_PUBLIC_DEMO=true`. [`server/_core/production-guard.test.ts`](server/_core/production-guard.test.ts)

## Data isolation

Every tenant table carries an `orgId`, and every query filters by `orgId`. `pnpm check:claims` fails the build if any query runs without an org filter. A second customer on one deployment cannot read or write another customer's data.

Connector credentials are encrypted per organization with AES-256-GCM, scoped to `(orgId, provider)`. A connector call for org X never sees org Y's tokens.

## Deployment

You own the deployment's security posture — TLS, network exposure, secret storage, and database access.

- **Do not run `DEMO_MODE=true` on a public deployment.** Demo mode bypasses authentication and serves synthetic data. It is for local evaluation only.
- For anything real: set `DEMO_MODE=false`, generate a strong `JWT_SECRET` (`openssl rand -base64 48`), set a `CREDENTIALS_KEY` (`openssl rand -base64 32`), use TLS in front, and point `DATABASE_URL` at a real database.
- Run `pnpm doctor` before deploying — it validates required environment variables and refuses to start if anything is weak, missing, or misconfigured.

## Audit status

Auth, 2FA, and audit logging have not been independently audited (no SOC 2, no pentest). All controls above are backed by automated tests in the listed files, run on every commit via `pnpm test`.

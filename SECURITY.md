# Security

## Reporting something

If you find a vulnerability, please do not open a public issue. Report it through GitHub Security Advisories ([Security → Report a vulnerability](https://github.com/chzchzchzchz/sightline/security/advisories/new)) or email mohssinechazi@gmail.com. Reports are read and credited unless you request anonymity.

## Security controls

- **Secret management** — All secrets come from environment variables. `JWT_SECRET` and `CREDENTIALS_KEY` are required in production; placeholder or weak values cause the server to refuse startup.
- **Query parameterization** — All database access goes through Drizzle ORM. No string-built SQL.
- **Authentication** — Email/password login with bcrypt-hashed passwords, session cookies (`HttpOnly`, `Secure`, `SameSite`), and per-org session scoping.
- **Multi-factor auth** — TOTP 2FA at `/security`, enforced at login; recovery codes are single-use and bcrypt-hashed.
- **Login lockout** — Per-IP + per-account lockout after repeated failed attempts; audited.
- **CORS** — Restricted to configured origins (`ALLOWED_ORIGINS`); same-origin only when unset.
- **Rate limiting** — Global `/api` rate limiting plus per-org limits on billing checkout, customer portal, SSO ACS, and OAuth callback endpoints.
- **CSRF protection** — Same-origin double-submit token (`csrf_token` cookie + `X-CSRF-Token` header) on all state-changing mutations.
- **Input sanitization** — User-supplied text is HTML-escaped before rendering; dangerous content patterns are rejected.
- **Error handling** — Server errors return sanitized messages to clients; full stack traces are logged server-side only.
- **Audit logging** — Signup, login (success/failure), SSO, connector OAuth, billing events, org changes, and GDPR actions are logged with orgId, actor, IP, and user agent.

## Data isolation

Every tenant table carries an `orgId`, and every query filters by `orgId`. `pnpm check:claims` fails the build if any query runs without an org filter. A second customer on one deployment cannot read or write another customer's data.

Connector credentials are encrypted per organization with AES-256-GCM, scoped to `(orgId, provider)`. A connector call for org X never sees org Y's tokens.

## Deployment

You own the deployment's security posture — TLS, network exposure, secret storage, and database access.

- **Do not run `DEMO_MODE=true` on a public deployment.** Demo mode bypasses authentication and serves synthetic data. It is for local evaluation only.
- For anything real: set `DEMO_MODE=false`, generate a strong `JWT_SECRET` (`openssl rand -base64 48`), set a `CREDENTIALS_KEY` (`openssl rand -base64 32`), use TLS in front, and point `DATABASE_URL` at a real database.
- Run `pnpm doctor` before deploying — it validates required environment variables and refuses to start if anything is weak, missing, or misconfigured.

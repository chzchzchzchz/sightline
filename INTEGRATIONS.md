# Native Integrations

Sightline ships five native connectors to the tools B2B sales teams use: Salesforce, 6sense, Gong, Clay, and Slack (plus an inbound Zapier webhook receiver). Every connector is a thin HTTP client against the vendor's documented API (`server/integrations/connectors.ts` and `server/integrations/*`), exposed over tRPC and feature-flagged by environment variables. If a key or URL is not set, the connector reports `{ ok: false, skipped: true }` instead of throwing, so the app runs without external keys.

`integrations.status` returns which connectors are configured.

> What "real" means here: each client is written against the vendor's published API and covered by unit tests that assert the request it builds and how it handles documented failure modes with mocked transports. `pnpm doctor` reports which connectors your environment can actually reach.

## Active Connectors

| Tool | tRPC endpoint | What it does | Config (env) |
|---|---|---|---|
| **Salesforce** | `salesforce.testConnection`, `salesforce.syncAccounts`, `salesforce.syncContacts`, `intel.writeBackActionToSalesforce` | Account/contact OAuth sync and opt-in Task write-back with brief evidence | `SALESFORCE_CLIENT_ID`, `SALESFORCE_CLIENT_SECRET`, `SALESFORCE_INSTANCE_URL` |
| **6sense** | `sixsense.syncAllAccounts`, `sixsense.syncAccountByDomain`, `sixsense.identifyByIP` | Pull company buying stage, intent score, and firmographics via Company Identification API v3 | `SIXSENSE_API_KEY` |
| **Gong** | `gong.testConnection`, `gong.fetchFromGong`, `gong.list`, `gong.listPaginated` | Pull calls and transcripts and surface call intelligence | `GONG_ACCESS_KEY`, `GONG_ACCESS_KEY_SECRET` (or `GONG_API_KEY`) |
| **Clay** | `clay.receiveAccount`, `clay.receiveContact` (in), `clayPull.triggerEnrichment` (out) | Inbound webhook enrichment and outbound enrichment trigger | `CLAY_WEBHOOK_SECRET`, `CLAY_WEBHOOK_URL` |
| **Slack** | `integrations.slackNotify`, `integrations.slackDigest`, `integrations.notifyHotLead` | Post hot-lead alerts and daily digests to a configured channel webhook | `SLACK_WEBHOOK_URL` |
| **Zapier (inbound)** | `zapier.webhook` | Secret-verified, replay-protected inbound webhook receiver | `ZAPIER_WEBHOOK_SECRET` |

## Security Controls

* Outbound webhooks (`SLACK_WEBHOOK_URL`, `CLAY_WEBHOOK_URL`) are configured via server environment variables or admin-set per-org settings, not user-supplied request-body URLs (SSRF protection).
* Inbound webhooks (Clay, Zapier, Stripe) enforce constant-time secret verification, a 5-minute replay window, and a 64 KiB body size limit (`server/_core/webhook-security.ts`).
* Under multi-tenancy, connector credentials are AES-256-GCM encrypted per `(orgId, provider)` and require `CREDENTIALS_KEY`.

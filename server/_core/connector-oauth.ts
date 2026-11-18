/**
 * Project Antigravity — Self-serve connector OAuth onboarding.
 *
 * Lets an organization's admin connect their OWN vendor accounts (Salesforce,
 * 6sense, Gong, etc.) through OAuth, instead of relying on deployment-level
 * environment variables that only the operator can set.
 *
 * Two tRPC procedures:
 *
 *   connectorOAuth.authorize   — redirect URL to send the user to the vendor's OAuth page
 *   connectorOAuth.callback    — vendor redirects here with an authorization code;
 *                                exchanged for tokens and stored encrypted per org
 *
 * Plus an express route (GET /api/connector-oauth/callback?provider=...&code=...)
 * that OAuth servers redirect to — tRPC cannot receive query-param OAuth callbacks
 * from arbitrary vendors, so this is a plain Express route.
 *
 * ── Security ──────────────────────────────────────────────────────────────────
 *
 * Each connector has its own OAuth app (client_id/secret) registered by the
 * operator in env vars:
 *   SALESFORCE_OAUTH_CLIENT_ID / SALESFORCE_OAUTH_CLIENT_SECRET
 *   GONG_OAUTH_CLIENT_ID / GONG_OAUTH_CLIENT_SECRET
 *   SIXSENSE_OAUTH_CLIENT_ID / SIXSENSE_OAUTH_CLIENT_SECRET
 *   HUBSPOT_OAUTH_CLIENT_ID / HUBSPOT_OAUTH_CLIENT_SECRET
 *   OUTREACH_OAUTH_CLIENT_ID / OUTREACH_OAUTH_CLIENT_SECRET
 *   SALESLOFT_OAUTH_CLIENT_ID / SALESLOFT_OAUTH_CLIENT_SECRET
 *
 * The state parameter binds the callback to the requesting organization, so an
 * org's admin cannot trick another org's admin into connecting their vendor
 * account to the wrong workspace.
 *
 * Tokens are stored AES-256-GCM encrypted in connectorCredentials, scoped to
 * (orgId, provider). A connector call for org X never sees org Y's tokens.
 */

import { z } from "zod";
import crypto from "node:crypto";
import { eq, and, isNull } from "drizzle-orm";
import { connectorCredentials } from "../../drizzle/schema";
import { getDb } from "../db";
import { encryptSecret, decryptSecret, canEncrypt } from "./secret-box";
import { assertOrgAllowed } from "./tenancy";

/**
 * OAuth client credentials per provider, read from env.
 *
 * Operator sets:
 *   SALESFORCE_OAUTH_CLIENT_ID / SALESFORCE_OAUTH_CLIENT_SECRET
 *   GONG_OAUTH_CLIENT_ID / GONG_OAUTH_CLIENT_SECRET
 *   SIXSENSE_OAUTH_CLIENT_ID / SIXSENSE_OAUTH_CLIENT_SECRET
 *   HUBSPOT_OAUTH_CLIENT_ID / HUBSPOT_OAUTH_CLIENT_SECRET
 *   OUTREACH_OAUTH_CLIENT_ID / OUTREACH_OAUTH_CLIENT_SECRET
 *   SALESLOFT_OAUTH_CLIENT_ID / SALESLOFT_OAUTH_CLIENT_SECRET
 */
export type OAuthProviderConfig = {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
};

const PROVIDERS: Record<string, OAuthProviderConfig> = {
  salesforce: {
    clientId: process.env.SALESFORCE_OAUTH_CLIENT_ID ?? "",
    clientSecret: process.env.SALESFORCE_OAUTH_CLIENT_SECRET ?? "",
    authorizeUrl: "https://login.salesforce.com/services/oauth2/authorize",
    tokenUrl: "https://login.salesforce.com/services/oauth2/token",
    scope: "api refresh_token offline_access",
  },
  gong: {
    clientId: process.env.GONG_OAUTH_CLIENT_ID ?? "",
    clientSecret: process.env.GONG_OAUTH_CLIENT_SECRET ?? "",
    authorizeUrl: "https://app.gong.io/oauth2/authorize",
    tokenUrl: "https://app.gong.io/oauth2/token",
    scope: "read:calls read:users",
  },
  sixsense: {
    clientId: process.env.SIXSENSE_OAUTH_CLIENT_ID ?? "",
    clientSecret: process.env.SIXSENSE_OAUTH_CLIENT_SECRET ?? "",
    authorizeUrl: "https://api.6sense.com/oauth/authorize",
    tokenUrl: "https://api.6sense.com/oauth/token",
    scope: "read:accounts read:intent",
  },
  hubspot: {
    clientId: process.env.HUBSPOT_OAUTH_CLIENT_ID ?? "",
    clientSecret: process.env.HUBSPOT_OAUTH_CLIENT_SECRET ?? "",
    authorizeUrl: "https://app.hubspot.com/oauth/authorize",
    tokenUrl: "https://api.hubapi.com/oauth/v1/token",
    scope: "oauth crm.objects.contacts.read crm.objects.companies.read",
  },
  outreach: {
    clientId: process.env.OUTREACH_OAUTH_CLIENT_ID ?? "",
    clientSecret: process.env.OUTREACH_OAUTH_CLIENT_SECRET ?? "",
    authorizeUrl: "https://api.outreach.io/oauth/authorize",
    tokenUrl: "https://api.outreach.io/oauth/token",
    scope: "crm:write crm:read",
  },
  salesloft: {
    clientId: process.env.SALESLOFT_OAUTH_CLIENT_ID ?? "",
    clientSecret: process.env.SALESLOFT_OAUTH_CLIENT_SECRET ?? "",
    authorizeUrl: "https://api.salesloft.com/oauth/authorize",
    tokenUrl: "https://api.salesloft.com/oauth/token",
    scope: "crm:write crm:read",
  },
};

/**
 * The base URL of this deployment, used as the OAuth redirect_uri.
 * Must be publicly reachable by the vendor (no localhost).
 */
export function oauthBaseUrl(): string {
  return (
    process.env.PUBLIC_BASE_URL ||
    process.env.VITE_APP_URL ||
    (process.env.NODE_ENV === "production"
      ? process.env.PUBLIC_BASE_URL ||
        "https://api.targetdash.example.com"
      : `http://localhost:${process.env.PORT || 3333}`)
  );
}

/**
 * Whether a given provider has OAuth credentials configured.
 */
export function isOAuthConfigured(provider: string): boolean {
  const cfg = PROVIDERS[provider];
  return Boolean(cfg?.clientId && cfg?.clientSecret && canEncrypt());
}

/**
 * Generate the URL to send the user to for OAuth authorization.
 *
 * state is an encrypted blob containing { orgId, provider, nonce } so the
 * callback can verify the requesting organization and prevent cross-org confusion.
 */
export function getAuthorizeUrl({
  orgId,
  provider,
}: {
  orgId: number;
  provider: string;
}): { url: string; state: string } {
  const cfg = PROVIDERS[provider];
  if (!cfg || !cfg.clientId || !cfg.clientSecret) {
    throw new Error(`OAuth not configured for provider "${provider}"`);
  }
  if (!canEncrypt()) {
    throw new Error("CREDENTIALS_KEY is not set — OAuth tokens cannot be stored securely.");
  }

  const statePayload = { orgId, provider, nonce: crypto.randomBytes(16).toString("hex") };
  const state = encryptSecret(JSON.stringify(statePayload)).replace(/\./g, "-"); // dots break URL segmentation

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: `${oauthBaseUrl()}/api/connector-oauth/callback`,
    scope: cfg.scope,
    state,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
  });

  return { url: `${cfg.authorizeUrl}?${params.toString()}`, state };
}

/**
 * Exchange an authorization code for access/refresh tokens, then store them
 * encrypted under (orgId, provider).
 */
export async function exchangeCodeForTokens({
  orgId,
  provider,
  code,
  state,
}: {
  orgId: number;
  provider: string;
  code: string;
  state: string;
}): Promise<{ hint: string; provider: string }> {
  const cfg = PROVIDERS[provider];
  if (!cfg || !cfg.clientId || !cfg.clientSecret) {
    throw new Error(`OAuth not configured for provider "${provider}"`);
  }
  if (!canEncrypt()) {
    throw new Error("CREDENTIALS_KEY is not set — OAuth tokens cannot be stored securely.");
  }

  // Decrypt and verify the state blob.
  let statePayload: { orgId: number; provider: string; nonce: string };
  try {
    const decrypted = decryptSecret(state.replace(/-/g, "."));
    statePayload = JSON.parse(decrypted);
  } catch {
    throw new Error("Invalid or expired OAuth state.");
  }

  if (statePayload.orgId !== orgId || statePayload.provider !== provider) {
    throw new Error("OAuth state does not match the requesting organization/provider.");
  }

  // Exchange the code for tokens.
  const tokenResponse = await fetch(cfg.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: `${oauthBaseUrl()}/api/connector-oauth/callback`,
    }),
  });

  if (!tokenResponse.ok) {
    const body = await tokenResponse.text();
    throw new Error(`OAuth token exchange failed: ${tokenResponse.status} ${body}`);
  }

  const tokens = (await tokenResponse.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    instance_url?: string; // Salesforce
  };

  const values: Record<string, string> = {
    accessToken: tokens.access_token,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    ...(tokens.expires_in ? { expiresIn: String(tokens.expires_in) } : {}),
    ...(tokens.instance_url ? { instanceUrl: tokens.instance_url } : {}),
    provider,
    orgId: String(orgId),
    connectedAt: new Date().toISOString(),
  };

  const plaintext = JSON.stringify(values);
  const secret = encryptSecret(plaintext);
  const hint = `${provider} connected (${new Date().toISOString().slice(0, 10)})`;

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Revoke any existing credential for this (org, provider) before inserting the new one.
  await db
    .update(connectorCredentials)
    .set({ revokedAt: new Date() })
    .where(and(eq(connectorCredentials.orgId, orgId), eq(connectorCredentials.provider, provider)));

  await db.insert(connectorCredentials).values({
    orgId,
    provider,
    secret,
    hint,
    createdBy: orgId, // the admin who connected it; user id tracking can be added later
  });

  return { hint, provider };
}

/**
 * List an organization's connected connectors (hints only — never values).
 */
export async function listConnectedConnectors(orgId: number): Promise<Array<{ provider: string; hint: string; connectedAt?: string }>> {
  const db = await getDb();
  if (!db) return [];

  const rows = await db
    .select()
    .from(connectorCredentials)
    .where(and(eq(connectorCredentials.orgId, orgId), isNull(connectorCredentials.revokedAt)));

  return rows.map((r: any) => {
    let connectedAt: string | undefined;
    try {
      const parsed = JSON.parse(decryptSecret(r.secret));
      connectedAt = parsed.connectedAt;
    } catch {
      // ignore parse errors — hint still works
    }
    return { provider: r.provider, hint: r.hint, connectedAt };
  });
}

/**
 * Revoke (soft-delete) an organization's connector credential.
 */
export async function revokeConnector(orgId: number, provider: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(connectorCredentials)
    .set({ revokedAt: new Date() })
    .where(and(eq(connectorCredentials.orgId, orgId), eq(connectorCredentials.provider, provider)));
}

export default {
  isOAuthConfigured,
  getAuthorizeUrl,
  exchangeCodeForTokens,
  listConnectedConnectors,
  revokeConnector,
  oauthBaseUrl,
};
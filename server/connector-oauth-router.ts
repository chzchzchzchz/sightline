/**
 * Project Antigravity — Self-serve connector OAuth onboarding.
 *
 * tRPC procedures + Express routes for letting an organization's admin connect
 * their own vendor accounts through OAuth.
 *
 * tRPC procedures:
 *   connectorOAuth.status     — which providers are configured + which are connected
 *   connectorOAuth.authorize  — URL to redirect the user to for OAuth
 *   connectorOAuth.connected  — list of connected connectors (hints only)
 *   connectorOAuth.revoke     — revoke a connector credential
 *
 * Express route:
 *   GET /api/connector-oauth/callback?provider=...&code=...&state=...
 *     — vendor redirects here after the user authorizes
 */

import { Express, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, adminProcedure } from "./_core/trpc";
import { getDb } from "./db";
import {
  isOAuthConfigured,
  getAuthorizeUrl,
  exchangeCodeForTokens,
  listConnectedConnectors,
  revokeConnector,
} from "./_core/connector-oauth";
import { assertOrgAllowed } from "./_core/tenancy";
import { getStore } from "./_core/shared-store";
import { getClientIP } from "./_core/security";
import {
  logConnectorOAuthAuthorized,
  logConnectorOAuthRevoked,
} from "./_core/audit-extended";

export const connectorOAuthRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => {
    const providers = ["salesforce", "gong", "sixsense", "hubspot", "outreach", "salesloft"];
    return providers.map((p) => ({
      provider: p,
      configured: isOAuthConfigured(p),
    }));
  }),

  authorize: protectedProcedure
    .input(z.object({ provider: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const { url } = getAuthorizeUrl({ orgId: ctx.orgId, provider: input.provider });

      await logConnectorOAuthAuthorized(
        ctx.orgId,
        ctx.user!.id,
        input.provider,
        getClientIP(ctx.req),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the authorization itself
      });

      return { url };
    }),

  connected: protectedProcedure.query(async ({ ctx }) => {
    return listConnectedConnectors(ctx.orgId);
  }),

  revoke: protectedProcedure
    .input(z.object({ provider: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await revokeConnector(ctx.orgId, input.provider);

      await logConnectorOAuthRevoked(
        ctx.orgId,
        ctx.user!.id,
        input.provider,
        getClientIP(ctx.req),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the revocation itself
      });

      return { success: true };
    }),
});

/**
 * Register the express callback route for OAuth providers to redirect to.
 * Call this from server/_core/index.ts.
 */
export function registerConnectorOAuthRoutes(app: Express): void {
  app.get("/api/connector-oauth/callback", async (req: Request, res: Response) => {
    // Rate limit OAuth callbacks per IP
    const clientIP = req.socket?.remoteAddress || req.ip || "unknown";
    const oauthStore = await getStore();
    const count = await oauthStore.increment(`oauth-callback:${clientIP}`, 15 * 60 * 1000);
    if (count > 20) {
      const remaining = await oauthStore.ttl(`oauth-callback:${clientIP}`);
      res.status(429).send("<html><body>Too many OAuth attempts. Please try again later.</body></html>");
      return;
    }

    const { provider, code, state, error } = req.query as {
      provider?: string;
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    };

    if (error) {
      const desc = (req.query as any).error_description;
      res.status(400).send(`<html><body>OAuth error: ${desc || error}</body></html>`);
      return;
    }

    if (!provider || !code || !state) {
      res.status(400).send("<html><body>Missing OAuth callback parameters</body></html>");
      return;
    }

    // The orgId is embedded in the encrypted state blob. We need to decode it
    // without knowing the orgId yet. decryptSecret will reveal it.
    let statePayload: { orgId: number; provider: string; nonce: string };
    try {
      const decrypted = decryptSecret(state.replace(/-/g, "."));
      statePayload = JSON.parse(decrypted);
    } catch {
      res.status(400).send("<html><body>Invalid or expired OAuth state.</body></html>");
      return;
    }

    if (statePayload.provider !== provider) {
      res.status(400).send("<html><body>OAuth provider mismatch.</body></html>");
      return;
    }

    const orgId = statePayload.orgId;

    // Assert the org exists and multi-tenancy is safe.
    assertOrgAllowed(orgId);

    try {
      const { hint } = await exchangeCodeForTokens({
        orgId,
        provider: statePayload.provider,
        code,
        state,
      });

      res.send(`
        <html><body>
          <h2>Connected successfully</h2>
          <p>Your ${statePayload.provider} account is now connected.</p>
          <p><a href="/integrations">Return to Integrations</a></p>
        </body></html>
      `);
    } catch (err: any) {
      console.error("[OAuth callback] Exchange failed:", err);
      res.status(400).send(`<html><body>OAuth exchange failed: ${err.message}</body></html>`);
    }
  });
}

import { decryptSecret } from "./_core/secret-box";

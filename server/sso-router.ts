/**
 * Project Antigravity — SAML/SSO routes.
 *
 * Express routes (not tRPC — IdPs POST XML forms, not JSON):
 *
 *   GET  /api/sso/metadata    — SP metadata XML for the IdP
 *   POST /api/sso/acs         — Assertion Consumer Service; IdP posts the SAML response
 *
 * tRPC procedures:
 *
 *   sso.config      — does this org have SSO configured?
 *   sso.configure   — org admin sets IdP entityId, SSO URL, certificate
 *   sso.loginUrl    — URL to redirect the user to for IdP-initiated or SP-initiated login
 */

import { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure, adminProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { organizations } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { DEFAULT_ORG_ID } from "./_core/tenancy";
import {
  getSamlConfig,
  spMetadata,
  parseSamlResponse,
  findOrCreateSamlUser,
  type SamlIdpConfig,
} from "./_core/saml";
import { sdk } from "./_core/sdk";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { logUserLogin } from "./_core/audit";
import { getStore } from "./_core/shared-store";
import {
  logSSOConfigured,
  logSSOLogin,
  logSSOLoginFailed,
} from "./_core/audit-extended";
import { getClientIP } from "./_core/security";
import { generateCsrfToken } from "./_core/csrf";

/**
 * tRPC router for SSO management.
 */
export const ssoRouter = router({
  config: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) throw new Error("Database not available");

    const [org] = await db
      .select({ id: organizations.id, name: organizations.name, profile: organizations.profile })
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);
    if (!org) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });

    const config = getSamlConfig(org);
    return {
      configured: !!config,
      entityId: config?.entityId ?? null,
      ssoUrl: config?.ssoUrl ?? null,
      hasCertificate: Boolean(config?.certificate),
      autoCreateUsers: config?.autoCreateUsers ?? true,
      metadataUrl: `${process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3333}`}/api/sso/metadata`,
      acsUrl: `${process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3333}`}/api/sso/acs`,
    };
  }),

  configure: adminProcedure
    .input(
      z.object({
        entityId: z.string().min(1),
        ssoUrl: z.string().url(),
        certificate: z.string().min(1),
        autoCreateUsers: z.boolean().optional().default(true),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      // Validate the certificate is a real PEM cert.
      try {
        crypto.createPublicKey(input.certificate);
      } catch {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid X.509 certificate" });
      }

      const config: SamlIdpConfig = {
        entityId: input.entityId,
        ssoUrl: input.ssoUrl,
        certificate: input.certificate,
        attributeEmail: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress",
        attributeFirstName: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname",
        attributeLastName: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname",
        autoCreateUsers: input.autoCreateUsers,
      };

      const orgId = ctx.orgId;
      if (!orgId) throw new TRPCError({ code: "UNAUTHORIZED", message: "No organization" });

      const [existing] = await db
        .select({ profile: organizations.profile })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });

      const [org] = await db
        .update(organizations)
        .set({
          profile: { ...(existing.profile as Record<string, unknown> ?? {}), saml: config },
          updatedAt: new Date(),
        } as any)
        .where(eq(organizations.id, orgId))
        .returning();
      if (!org) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });

      await logSSOConfigured(
        orgId,
        ctx.user!.id,
        getClientIP(ctx.req as any),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the configure itself
      });

      return { success: true, configured: true };
    }),

  loginUrl: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) throw new Error("Database not available");

    const [org] = await db
      .select({ profile: organizations.profile })
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);
    if (!org) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });

    const config = getSamlConfig(org);
    if (!config) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "SSO is not configured for this organization",
      });
    }

    // SP-initiated login: redirect to the IdP's SSO URL with an AuthnRequest.
    // Building a full signed AuthnRequest is complex; for IdP-initiated flows the
    // user just goes to their IdP. For SP-initiated, we build a minimal request.
    const baseUrl = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3333}`;
    const acsUrl = `${baseUrl}/api/sso/acs`;
    const relayState = Buffer.from(JSON.stringify({ orgId: ctx.orgId, ts: Date.now() })).toString("base64");

    // Build a minimal AuthnRequest
    const authnRequest = `<?xml version="1.0" encoding="UTF-8"?>
<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"
  xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"
  ID="_${crypto.randomUUID()}"
  Version="2.0"
  IssueInstant="${new Date().toISOString()}"
  Destination="${config.ssoUrl}"
  ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"
  AssertionConsumerServiceURL="${acsUrl}">
  <saml:Issuer>${baseUrl}/api/sso/metadata</saml:Issuer>
  <samlp:NameIDPolicy AllowCreate="true" Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"/>
</samlp:AuthnRequest>`;

    const encodedRequest = Buffer.from(authnRequest).toString("base64");

    return {
      url: `${config.ssoUrl}?SAMLRequest=${encodeURIComponent(encodedRequest)}&RelayState=${encodeURIComponent(relayState)}`,
    };
  }),
});

/**
 * Register the express routes for SSO. Call this from server/_core/index.ts.
 */
export function registerSsoRoutes(app: Express): void {
  // SP metadata — the IdP admin configures this URL.
  app.get("/api/sso/metadata", (_req: Request, res: Response) => {
    const baseUrl = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3333}`;
    res.type("application/xml").send(spMetadata(baseUrl));
  });

  // Assertion Consumer Service — the IdP POSTs the SAML response here.
  app.post("/api/sso/acs", async (req: Request, res: Response) => {
    // Rate limit SSO ACS per IP
    const clientIP = req.socket?.remoteAddress || req.ip || "unknown";
    const ssoStore = await getStore();
    const ssoCount = await ssoStore.increment(`sso-acs:${clientIP}`, 15 * 60 * 1000);
    if (ssoCount > 20) {
      const remaining = await ssoStore.ttl(`sso-acs:${clientIP}`);
      res.status(429).send("<html><body>Too many SSO attempts. Please try again later.</body></html>");
      return;
    }

    const { SAMLResponse, RelayState } = req.body as { SAMLResponse?: string; RelayState?: string };
    if (!SAMLResponse) {
      res.status(400).send("<html><body>Missing SAMLResponse</body></html>");
      return;
    }

    let orgId: number;
    try {
      const relay = RelayState ? JSON.parse(Buffer.from(RelayState, "base64").toString("utf8")) : {};
      orgId = relay.orgId ?? DEFAULT_ORG_ID;
    } catch {
      orgId = DEFAULT_ORG_ID;
    }

    const db = await getDb();
    if (!db) {
      res.status(500).send("<html><body>Database unavailable</body></html>");
      return;
    }

    const [org] = await db
      .select({ id: organizations.id, profile: organizations.profile })
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) {
      res.status(404).send("<html><body>Organization not found</body></html>");
      return;
    }

    const config = getSamlConfig(org);
    if (!config) {
      res.status(403).send("<html><body>SSO not configured for this organization</body></html>");
      return;
    }

    let profile: { email: string; firstName?: string; lastName?: string; nameId: string };
    try {
      profile = await parseSamlResponse(SAMLResponse, config.certificate);
    } catch (err) {
      console.error("[SSO] SAML parse failed:", err);
      await logSSOLoginFailed(orgId, "SAML verification failed", getClientIP(req as any));
      res.status(403).send(`<html><body>SAML verification failed: ${(err as Error).message}</body></html>`);
      return;
    }

    let user: { id: number; orgId: number; email: string; name: string | null; role: string; isApproved: boolean };
    try {
      user = await findOrCreateSamlUser(db, orgId, profile);
    } catch (err) {
      console.error("[SSO] User provisioning failed:", err);
      await logSSOLoginFailed(orgId, (err as Error).message, getClientIP(req as any));
      res.status(403).send(`<html><body>${(err as Error).message}</body></html>`);
      return;
    }

    // Issue a session cookie just like email/password login.
    const token = await sdk.createSessionToken(user.email, {
      expiresInMs: 7 * 24 * 60 * 60 * 1000, // 7 days
      name: user.name || user.email,
    });

    const cookieOptions = getSessionCookieOptions(req as any);
    res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
    generateCsrfToken(res);

    await logUserLogin(user.id, user.email, getClientIP(req as any), (req as any).headers["user-agent"]);

    await logSSOLogin(
      orgId,
      user.id,
      user.email,
      getClientIP(req as any),
      (req as any).headers["user-agent"],
    ).catch(() => {
      // Audit failure must not block the login itself
    });

    // Redirect to the app home. The RelayState could carry a deep-link but we keep it simple.
    res.redirect(302, "/");
  });
}

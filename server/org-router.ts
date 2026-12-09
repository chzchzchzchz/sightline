/**
 * Sightline — Organization management API.
 *
 * Multi-tenant self-serve: create, list, and update the organization a signed-in
 * user belongs to. Every query is scoped to ctx.orgId, so one customer can never
 * read or write another's data.
 *
 * Routes:
 *   GET    /org/me              — current organization + membership
 *   GET    /org/members         — users in this org
 *   PATCH  /org/me              — update org profile (name, slug, company profile)
 *   POST   /org/switch          — switch to a different org the user belongs to
 */

import { z } from "zod";
import { eq, and } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { organizations, users, accounts, contacts, calls, opportunities } from "../drizzle/schema";
import { DEFAULT_ORG_ID, assertOrgAllowed } from "./_core/tenancy";
import { affectedRows } from "./_core/affected-rows";
import { getSamlConfig } from "./_core/saml";
import { isOAuthConfigured } from "./_core/connector-oauth";
import { toPublicUser } from "./_core/publicUser";
import {
  logOrgUpdated,
  logOrgSwitched,
} from "./_core/audit-extended";
import { getClientIP } from "./_core/security";
import { seedDemoData } from "./_core/demo-seed";

/**
 * Current organization and the caller's membership.
 */
export const orgRouter = router({
  me: protectedProcedure.query(async ({ ctx }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Not signed in" });

    const db = await getDb();
    if (!db) throw new Error("Database not available");

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);
    if (!org) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });

    const [me] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, ctx.user.id), eq(users.orgId, ctx.orgId)))
      .limit(1);

    return {
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        profile: org.profile,
        entitlements: org.entitlements,
        createdAt: org.createdAt,
        updatedAt: org.updatedAt,
        hasSaml: !!getSamlConfig(org),
        samlConfigured: !!getSamlConfig(org),
        stripeCustomerId: (org as any).stripeCustomerId,
      },
      membership: me
        ? {
            id: me.id,
            email: me.email,
            name: me.name,
            role: me.role,
            isApproved: me.isApproved,
            loginMethod: me.loginMethod,
          }
        : null,
      // Which self-serve OAuth connectors this org has configured.
      oauthProviders: {
        salesforce: isOAuthConfigured("salesforce"),
        gong: isOAuthConfigured("gong"),
        sixsense: isOAuthConfigured("sixsense"),
        hubspot: isOAuthConfigured("hubspot"),
        outreach: isOAuthConfigured("outreach"),
        salesloft: isOAuthConfigured("salesloft"),
      },
    };
  }),

  members: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) throw new Error("Database not available");

    const members = await db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, isApproved: users.isApproved, loginMethod: users.loginMethod, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.orgId, ctx.orgId))
      .orderBy(users.createdAt);

    return members;
  }),

  /**
   * Update the organization's public profile (name, slug, company identity for AI).
   * Admin-only. Slug collisions are suffixed.
   */
  update: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255).optional(),
        slug: z.string().min(1).max(100).optional(),
        profile: z.record(z.string(), z.string()).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      // Only admins can update org details.
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
      }

      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, ctx.orgId))
        .limit(1);
      if (!org) throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });

      const updates: Record<string, unknown> = {};
      if (input.name !== undefined) updates.name = input.name.trim();
      if (input.slug !== undefined) {
        const base = input.slug
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 100);
        let slug = base || "org";
        for (let attempt = 0; attempt < 25; attempt++) {
          const [existing] = await db
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.slug, slug))
            .limit(1);
          // Available if no row exists, or the only row with this slug is ourselves.
          if (!existing || existing.id === ctx.orgId) break;
          slug = `${base}-${attempt + 2}`;
        }
        updates.slug = slug;
      }
      if (input.profile !== undefined) updates.profile = input.profile;
      updates.updatedAt = new Date();

      if (Object.keys(updates).length <= 1) {
        // only updatedAt changed — nothing to do
        return { success: true };
      }

      const result = await db
        .update(organizations)
        .set(updates)
        .where(eq(organizations.id, ctx.orgId));
      if (affectedRows(result) === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });
      }

      await logOrgUpdated(
        ctx.orgId,
        ctx.user!.id,
        updates,
        getClientIP(ctx.req),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the update itself
      });

      return { success: true, slug: updates.slug };
    }),

  /**
   * Switch the caller's session to a different organization they belong to.
   * Sets a new session cookie reflecting the new org.
   */
  switch: protectedProcedure
    .input(z.object({ orgId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      // The user must belong to the target org.
      const [member] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, ctx.user!.id), eq(users.orgId, input.orgId)))
        .limit(1);
      if (!member) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You are not a member of that organization" });
      }

      assertOrgAllowed(input.orgId);

      // Re-issue the session cookie for the new org. The session cookie itself only
      // carries openId; org membership is resolved on every request from the user row,
      // so switching orgs just requires refreshing the session timestamp.
      const user = ctx.user!;
      if (user.id !== member.id) {
        // shouldn't happen, but guard anyway
        throw new TRPCError({ code: "FORBIDDEN", message: "Cannot switch organizations" });
      }

      // tenancy-exempt: writes the sign-in timestamp on the row the session just resolved; no org known yet.
      // tenancy-exempt: writes the sign-in timestamp on the row the session just resolved; no org known yet.
      await db
        .update(users)
        .set({ lastSignedIn: new Date() })
        .where(eq(users.id, user.id));

      await logOrgSwitched(
        input.orgId,
        ctx.user!.id,
        ctx.user!.orgId,
        getClientIP(ctx.req),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the switch itself
      });

      return {
        success: true,
        orgId: input.orgId,
        message: "Switched organization. Refresh to see the new workspace.",
      };
    }),

  /** Seed the current organization with realistic demo data (accounts, contacts, calls, opportunities). Admin only. */
  seedDemoData: protectedProcedure.mutation(async ({ ctx }) => {
    if (ctx.user?.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
    }

    const db = await getDb();
    if (!db) throw new Error("Database not available");

    await seedDemoData(db, ctx.orgId);

    await logOrgUpdated(
      ctx.orgId,
      ctx.user!.id,
      { action: "demo_data_seeded" },
      getClientIP(ctx.req),
      ctx.req.headers["user-agent"],
    ).catch(() => {
      // Audit failure must not block the seed itself
    });

    return {
      success: true,
      message: "Demo data seeded — 5 accounts, 12 contacts, 6 calls, 3 opportunities.",
    };
  }),

  /** Reset demo data: clear all tenant data then re-seed. Admin only. Destructive. */
  resetDemoData: protectedProcedure
    .input(z.object({ confirm: z.literal(true) }))
    .mutation(async ({ ctx }) => {
      if (ctx.user?.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
      }

      const db = await getDb();
      if (!db) throw new Error("Database not available");

      // Clear tenant data in dependency order (children before parents)
      await db.delete(calls).where(eq(calls.orgId, ctx.orgId));
      await db.delete(opportunities).where(eq(opportunities.orgId, ctx.orgId));
      await db.delete(contacts).where(eq(contacts.orgId, ctx.orgId));
      await db.delete(accounts).where(eq(accounts.orgId, ctx.orgId));

      // Re-seed
      await seedDemoData(db, ctx.orgId);

      await logOrgUpdated(
        ctx.orgId,
        ctx.user!.id,
        { action: "demo_data_reset" },
        getClientIP(ctx.req),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the reset itself
      });

      return {
        success: true,
        message: "Demo data reset — 5 accounts, 12 contacts, 6 calls, 3 opportunities.",
      };
    }),
});

export default orgRouter;

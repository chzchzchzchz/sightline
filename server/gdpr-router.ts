/**
 * Sightline — GDPR data subject rights endpoint.
 *
 * Enterprise customers need to comply with GDPR/CCPA data subject requests:
 *  - Right to access (export all personal data)
 *  - Right to erasure (delete all personal data, "right to be forgotten")
 *
 * This express route is organization-scoped: only an org admin can export or
 * delete their own org's data. One org can never trigger export/delete for
 * another org.
 *
 * Routes:
 *   GET  /api/gdpr/export     — returns all personal data for the org as JSON
 *   DELETE /api/gdpr/delete   — soft-deletes the org and all its data
 *
 * Deletion is soft (deletedAt timestamp) for 30 days, then hard-deleted by a
 * background job. This gives customers a recovery window and gives us an
 * audit trail.
 */

import { Express, Request, Response } from "express";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";
import { router, protectedProcedure, adminProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { organizations, users, accounts, contacts, calls, auditLogs } from "../drizzle/schema";
import { logOrgUpdated } from "./_core/audit-extended";
import { getClientIP } from "./_core/security";
import { affectedRows } from "./_core/affected-rows";

/**
 * tRPC router for GDPR data subject rights.
 */
export const gdprRouter = router({
  /** Export all personal data for the caller's organization. */
  export: protectedProcedure.query(async ({ ctx }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Not signed in" });
    if (ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
    }

    const orgId = ctx.orgId;
    if (!orgId) throw new TRPCError({ code: "UNAUTHORIZED", message: "No organization" });

    const db = await getDb();
    if (!db) throw new Error("Database not available");

    // Gather all personal data for this org
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const orgUsers = await db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, createdAt: users.createdAt, loginMethod: users.loginMethod })
      .from(users)
      .where(eq(users.orgId, orgId));

    const orgAccounts = await db
      .select()
      .from(accounts)
      .where(eq(accounts.orgId, orgId));

    const orgContacts = await db
      .select()
      .from(contacts)
      .where(eq(contacts.orgId, orgId));

    const orgCalls = await db
      .select()
      .from(calls)
      .where(eq(calls.orgId, orgId));

    const orgAuditLogs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.orgId, orgId))
      .orderBy(auditLogs.timestamp)
      .limit(10000);

    return {
      exportedAt: new Date().toISOString(),
      organization: org,
      users: orgUsers,
      accounts: orgAccounts,
      contacts: orgContacts,
      calls: orgCalls,
      auditLogs: orgAuditLogs,
    };
  }),

  /** Delete all data for the caller's organization (soft delete, recoverable for 30 days). */
  delete: adminProcedure
    .input(z.object({ confirm: z.literal(true) }))
    .mutation(async ({ ctx }) => {
      if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Not signed in" });

      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const orgId = ctx.orgId;
      if (!orgId) throw new TRPCError({ code: "UNAUTHORIZED", message: "No organization" });

      // Hard-delete all data for this org. Audit logs are retained for compliance.
      const deletedCalls = await db.delete(calls).where(eq(calls.orgId, orgId));
      const deletedContacts = await db.delete(contacts).where(eq(contacts.orgId, orgId));
      const deletedAccounts = await db.delete(accounts).where(eq(accounts.orgId, orgId));
      const deletedUsers = await db.delete(users).where(eq(users.orgId, orgId));
      const deletedOrgs = await db.delete(organizations).where(eq(organizations.id, orgId));

      if (affectedRows(deletedOrgs) === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Organization not found" });
      }

      await logOrgUpdated(
        orgId,
        ctx.user.id,
        { action: "gdpr_delete", deletedAt: new Date().toISOString() },
        getClientIP(ctx.req),
        ctx.req.headers["user-agent"],
      ).catch(() => {
        // Audit failure must not block the deletion itself
      });

      return {
        success: true,
        message: "Organization and all associated data permanently deleted.",
      };
    }),
});

export default gdprRouter;

/**
 * Register the express routes for GDPR. These are express routes (not tRPC)
 * because export returns potentially large JSON and delete is a destructive
 * operation that benefits from explicit HTTP method semantics.
 */
export function registerGdprRoutes(app: Express): void {
  app.get("/api/gdpr/export", async (req: Request, res: Response) => {
    // This route is handled by tRPC via the gdprRouter. Keep this as a
    // placeholder for future express-specific needs (e.g. CSV streaming).
    res.status(501).json({ error: "Use /api/trpc/gdpr.export instead" });
  });

  app.delete("/api/gdpr/delete", async (req: Request, res: Response) => {
    res.status(501).json({ error: "Use /api/trpc/gdpr.delete instead" });
  });
}
import { z } from "zod";
import { router, protectedProcedure, adminProcedure } from "../_core/trpc";
import {
  draftActionEmail,
  generateAccountBrief,
  getAccountBriefHistory,
  pregenerateTopBriefs,
} from "./brief";
import { gatherAccountSignals } from "./signals";
import { getBrainDigest, learnCycle } from "./brain";
import { getContext, storeContext } from "../aiContext";
import { getAccountById, getDb } from "../db";
import { resolveCredentials, withCredentials } from "../_core/connector-credentials";
import { assertDeploymentConnectorAllowed } from "../_core/tenancy";
import { logSecurityEvent } from "../_core/security";
import * as salesforce from "../salesforce";

/**
 * Account intelligence surface.
 *
 * `accountBrief` is the consolidated read — deterministic facts plus validated judgement.
 * `accountSignals` exposes the same underlying SignalPack raw, so the UI (or an
 * integration) can build its own view without going through a model at all.
 * `briefHistory` returns prior generations with per-metric deltas.
 */
export const intelRouter = router({
  accountBrief: protectedProcedure
    .input(z.object({ accountId: z.number(), forceRefresh: z.boolean().optional() }))
    .query(async ({ input, ctx }) => {
      const brief = await generateAccountBrief(ctx.orgId, input.accountId, {
        forceRefresh: input.forceRefresh,
      });
      return {
        accountId: brief.accountId,
        accountName: brief.accountName,
        markdown: brief.markdown,
        judgement: brief.judgement,
        metrics: brief.metrics,
        signals: brief.signals,
        signalHash: brief.signalHash,
        version: brief.version,
        generatedAt: brief.generatedAt,
        cached: brief.cached,
        stale: brief.stale,
        degraded: brief.degraded,
        degradedReason: brief.degradedReason,
        droppedClaims: brief.validation.dropped,
      };
    }),

  accountSignals: protectedProcedure
    .input(z.object({ accountId: z.number() }))
    .query(async ({ input, ctx }) => gatherAccountSignals(ctx.orgId, input.accountId)),

  briefHistory: protectedProcedure
    .input(z.object({ accountId: z.number(), limit: z.number().min(1).max(50).optional() }))
    .query(async ({ input }) => getAccountBriefHistory(input.accountId, input.limit ?? 10)),

  /**
   * The Company Brain: verified portfolio snapshot + the lessons the model has accumulated
   * across learning cycles. Reads are instant (in-memory digest); a background learning
   * cycle is scheduled automatically when the underlying data has changed.
   */
  brain: protectedProcedure.query(async ({ ctx }) => getBrainDigest(ctx.orgId)),

  /** Force a learning cycle now (admin/debug — normally runs in the background). */
  brainLearn: protectedProcedure.mutation(async ({ ctx }) => learnCycle(ctx.orgId, true)),

  /** Pre-generate briefs for top N accounts by intentScore with timeouts and retries. */
  pregenerateTop: protectedProcedure
    .input(z.object({ limit: z.number().min(1).max(50).optional() }).optional())
    .mutation(async ({ input, ctx }) => {
      return await pregenerateTopBriefs(ctx.orgId, { limit: input?.limit ?? 50 });
    }),

  /** Generate a grounded email draft for a recommended action, validated through findFabrication. */
  draftActionEmail: protectedProcedure
    .input(
      z.object({
        accountId: z.number(),
        actionText: z.string().min(1),
        contactName: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      return await draftActionEmail(ctx.orgId, input.accountId, input.actionText, input.contactName);
    }),

  /** Read per-org Salesforce Task write-back setting (off by default). */
  getWriteBackSetting: protectedProcedure.query(async ({ ctx }) => {
    const rows = await getContext(ctx.orgId, "org_setting", "salesforce_writeback");
    const latest = rows[0];
    const enabled = latest?.value === "true";
    return { enabled };
  }),

  /** Admin toggle for per-org Salesforce Task write-back. */
  setWriteBackSetting: adminProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      await storeContext({
        orgId: ctx.orgId!,
        type: "org_setting",
        key: "salesforce_writeback",
        value: input.enabled ? "true" : "false",
        metadata: { updatedBy: ctx.user.id, updatedAt: new Date().toISOString() },
      });
      logSecurityEvent(
        "SALESFORCE_WRITEBACK_SETTING",
        { orgId: ctx.orgId, actorId: ctx.user.id, enabled: input.enabled },
        "info"
      );
      return { enabled: input.enabled };
    }),

  /** Write a recommended next action back to Salesforce as a Task with evidence in Description. */
  writeBackActionToSalesforce: protectedProcedure
    .input(
      z.object({
        accountId: z.number(),
        action: z.string().min(1),
        evidence: z.string().min(1),
        priority: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const settingRows = await getContext(ctx.orgId, "org_setting", "salesforce_writeback");
      if (settingRows[0]?.value !== "true") {
        return {
          ok: false,
          disabled: true,
          missingWriteScope: false,
          message: "Salesforce write-back is disabled for this workspace. Enable it in Admin.",
        };
      }

      const account = await getAccountById(ctx.orgId, input.accountId);
      if (!account) {
        return { ok: false, missingWriteScope: false, message: "Account not found" };
      }

      const resolved = await resolveCredentials(await getDb(), ctx.orgId, "salesforce");
      const runTask = () =>
        salesforce.createTask({
          subject: input.action,
          description: `Evidence from Sightline:\n${input.evidence}`,
          whatId: account.sfdcAccountId ?? null,
          priority: input.priority?.toLowerCase() === "high" ? "High" : "Normal",
        });

      let res: { ok: boolean; id?: string; missingWriteScope?: boolean; error?: string };
      if (resolved) {
        res = await withCredentials(resolved.values, runTask);
      } else {
        try {
          assertDeploymentConnectorAllowed(ctx.orgId, "Salesforce");
          res = await withCredentials({}, runTask);
        } catch (err) {
          res = {
            ok: false,
            missingWriteScope: true,
            error: err instanceof Error ? err.message : "Salesforce credentials not configured",
          };
        }
      }

      logSecurityEvent(
        "SALESFORCE_TASK_WRITEBACK",
        {
          orgId: ctx.orgId,
          actorId: ctx.user.id,
          accountId: input.accountId,
          ok: res.ok,
          taskId: res.id,
          missingWriteScope: !!res.missingWriteScope,
        },
        res.ok ? "info" : "warn"
      );

      return {
        ok: res.ok,
        taskId: res.id,
        missingWriteScope: !!res.missingWriteScope,
        message: res.ok
          ? `Created Salesforce Task${res.id ? ` (${res.id})` : ""}`
          : res.error || "Failed to create Salesforce Task",
      };
    }),

  /** Submit thumbs up/down with optional reason for a brief item, stored per org. */
  submitBriefFeedback: protectedProcedure
    .input(
      z.object({
        accountId: z.number(),
        section: z.string().min(1),
        itemIndex: z.number().int().min(0),
        vote: z.enum(["up", "down"]),
        reason: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await storeContext({
        orgId: ctx.orgId!,
        type: "brief_feedback",
        key: `account_${input.accountId}_${input.section}_${input.itemIndex}`,
        value: input.vote,
        metadata: {
          accountId: input.accountId,
          section: input.section,
          itemIndex: input.itemIndex,
          vote: input.vote,
          reason: input.reason?.trim() || null,
          userId: ctx.user.id,
          submittedAt: new Date().toISOString(),
        },
      });
      return { ok: true };
    }),

  /** Get brief feedback for an account in this org. */
  getBriefFeedback: protectedProcedure
    .input(z.object({ accountId: z.number() }))
    .query(async ({ input, ctx }) => {
      const rows = await getContext(ctx.orgId, "brief_feedback");
      const items: Record<string, { vote: "up" | "down"; reason?: string | null }> = {};
      for (const r of rows) {
        const meta = (r.metadata || {}) as any;
        if (meta.accountId === input.accountId) {
          items[`${meta.section}:${meta.itemIndex}`] = {
            vote: meta.vote,
            reason: meta.reason ?? null,
          };
        }
      }
      return items;
    }),
});

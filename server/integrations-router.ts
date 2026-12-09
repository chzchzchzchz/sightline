/**
 * Integrations router — real endpoints for the integrations documented in INTEGRATIONS.md:
 *  - intentScores.create / .list  (6sense-style intent scores stored per account)
 *  - zapier.webhook               (inbound automation events)
 *  - clay.triggerEnrichment       (outbound push to a Clay table via CLAY_WEBHOOK_URL)
 */
import { z } from "zod";
import {
  router,
  protectedProcedure,
  publicProcedure,
  deploymentConnectorProcedure,
} from "./_core/trpc";
import { getDb } from "./db";
import {
  getAllAccounts,
  getAllPeople,
  getAccountById,
  getContactsByAccountId,
  getAllGongCalls,
  getAllOpportunities,
} from "./db";
import { intentScores } from "../drizzle/schema";
import { eq, desc, and } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { timingSafeStringEqual } from "./_core/security";
import { webhookMiddleware } from "./_core/webhook-security";
import { slackNotify, sendWebhook, notifyAll } from "./integrations/connectors";
import { inferSeniority, isDecisionMaker } from "@shared/taxonomy";
import { buildReport, type PreflightReport } from "./integrations/preflight";
import { DEFAULT_ORG_ID } from "./_core/tenancy";

/** Nothing to diagnose, for a workspace that owns none of this deployment's connectors. */
const EMPTY_PREFLIGHT: PreflightReport = {
  core: [],
  connectors: [],
  counts: { ready: 0, incomplete: 0, invalid: 0, "not-configured": 0, coreProblems: 0 },
};

/** Every connector key, all false — what a workspace that owns none of them actually has. */
const NO_CONNECTORS = {
  slack: false,
} as const;

// ---- Native SaaS connectors (Slack, webhooks) ----
export const integrationsRouter = router({
  /**
   * Full setup diagnosis: per-connector severity plus the exact reason.
   * `status` below stays for the simple configured/not badge; this is what the
   * Integrations page uses to tell someone *why* a key isn't working.
   */
  preflight: protectedProcedure.query(({ ctx }) => {
    // The report is a diagnosis of the DEPLOYMENT — which env vars are set, which are
    // malformed, which signup mode is live, whether Redis answers. That is the
    // operator's business, and this query was readable by every tenant on the instance.
    // Nothing here is theirs to see, and nothing here is theirs to act on, so there is
    // nothing to report rather than a report they must be told to ignore.
    if (ctx.orgId !== DEFAULT_ORG_ID) return EMPTY_PREFLIGHT;
    return buildReport();
  }),

  // Which connectors are configured (by env) — shown in the app's Integrations settings.
  status: protectedProcedure.query(({ ctx }) => {
    // Not a lie by omission: from a workspace that does not own this deployment's
    // credentials, no connector IS configured — every action below refuses. Reporting
    // the operator's setup here would both describe their instance to a stranger and
    // offer a row of buttons that cannot work.
    if (ctx.orgId !== DEFAULT_ORG_ID) return NO_CONNECTORS;
    return ({
    slack: !!process.env.SLACK_WEBHOOK_URL,
    });
  }),
  // One event → notify via Slack (configured via SLACK_WEBHOOK_URL env var).
  notifyHotLead: deploymentConnectorProcedure
    .input(z.object({ text: z.string() }))
    .mutation(({ input }) => notifyAll(input.text)),
  slackNotify: deploymentConnectorProcedure
    .input(z.object({ text: z.string() }))
    .mutation(({ input }) => slackNotify(input.text)),
  // Daily digest per org: top 5 accounts that moved, top 5 unworked, each with a
  // one-line reason and a link. Reuses cached briefs; makes no model calls for
  // accounts that have not moved.
  slackDigest: deploymentConnectorProcedure
    .input(z.object({ limit: z.number().min(1).max(10).default(5) }))
    .mutation(async ({ input, ctx }) => {
      const { limit } = input;
      if (!ctx.orgId) throw new TRPCError({ code: "UNAUTHORIZED", message: "No organization" });
      const [accts, people, calls, opps] = await Promise.all([
        getAllAccounts(ctx.orgId),
        getAllPeople(ctx.orgId),
        getAllGongCalls(ctx.orgId),
        getAllOpportunities(ctx.orgId),
      ]);

      const acctById = new Map<number, any>(accts.map((a: any) => [a.id, a]));
      const contactsByAccount = new Map<number, any[]>();
      for (const p of people as any[]) {
        const list = contactsByAccount.get(p.accountId) || [];
        list.push(p);
        contactsByAccount.set(p.accountId, list);
      }
      const callsByAccount = new Map<number, any[]>();
      for (const c of calls as any[]) {
        const list = callsByAccount.get(c.accountId) || [];
        list.push(c);
        callsByAccount.set(c.accountId, list);
      }
      const oppsByAccount = new Map<number, any[]>();
      for (const o of opps as any[]) {
        const list = oppsByAccount.get(o.accountId) || [];
        list.push(o);
        oppsByAccount.set(o.accountId, list);
      }

      const now = Date.now();
      const msPerDay = 86_400_000;

      const unworked: Array<{ accountId: number; accountName: string; intentScore: number; reason: string }> = [];
      const goingQuiet: Array<{ accountId: number; accountName: string; intentScore: number; drop: number | null; reason: string }> = [];

      for (const a of accts as any[]) {
        const intentScore = typeof a.intentScore === 'string' ? parseInt(a.intentScore, 10) : a.intentScore;
        if (!intentScore || intentScore < 70) continue;

        const accountCalls = callsByAccount.get(a.id) || [];
        const accountOpps = oppsByAccount.get(a.id) || [];
        const openOpps = accountOpps.filter((o: any) => String(o.status || 'Open').toLowerCase() === 'open');
        if (openOpps.length > 0) continue;

        const lastCallDate = accountCalls.length > 0
          ? new Date(Math.max(...accountCalls.map((c: any) => new Date(c.callDate || 0).getTime())))
          : null;
        const daysSinceLastCall = lastCallDate ? Math.floor((now - lastCallDate.getTime()) / msPerDay) : null;

        const contacts = contactsByAccount.get(a.id) || [];
        const keyContact = contacts.find((c: any) => isDecisionMaker(c.title)) || contacts[0];

        if (accountCalls.length === 0) {
          unworked.push({
            accountId: a.id,
            accountName: a.name,
            intentScore,
            reason: `Intent ${intentScore} and nobody has ever called`,
          });
        } else if (daysSinceLastCall !== null && daysSinceLastCall >= 14) {
          unworked.push({
            accountId: a.id,
            accountName: a.name,
            intentScore,
            reason: `Intent ${intentScore} and nobody has called in ${daysSinceLastCall} days`,
          });
        }

        const fullAccount = await getAccountById(ctx.orgId, a.id);
        const rawData = (fullAccount?.rawData as Record<string, any> | undefined) ?? {};
        const intentHistory = rawData.intentHistory as Array<{ score: number; at: string | null }> | undefined;

        let drop: number | null = null;
        let rule: 'intent-dropped' | 'no-new-reading' | null = null;

        if (intentHistory && intentHistory.length >= 3) {
          const last3 = intentHistory.slice(-3).map((h) => h.score).filter((s): s is number => s != null);
          if (last3.length >= 3) {
            const first = last3[0];
            const last = last3[last3.length - 1];
            if (last < first) {
              drop = first - last;
              rule = 'intent-dropped';
            }
          }
        }

        if (!rule) {
          const lastSixsenseSync = a.lastSixsenseSync ? new Date(a.lastSixsenseSync).getTime() : null;
          const daysSinceSync = lastSixsenseSync ? Math.floor((now - lastSixsenseSync) / msPerDay) : null;
          if (daysSinceSync !== null && daysSinceSync >= 14) {
            rule = 'no-new-reading';
          }
        }

        if (rule) {
          goingQuiet.push({
            accountId: a.id,
            accountName: a.name,
            intentScore,
            drop,
            reason:
              rule === 'intent-dropped'
                ? `Intent dropped ${drop} points over the last 3 readings`
                : `No new intent reading in 14 days`,
          });
        }
      }

      const lines: string[] = [];
      lines.push(`*Sightline Daily Digest* — ${new Date().toLocaleDateString()}`);
      lines.push('');

      if (goingQuiet.length > 0) {
        lines.push(`*Going Quiet (${goingQuiet.length}) — intent dropped or no new reading:*`);
        for (const a of goingQuiet.slice(0, limit)) {
          lines.push(`• <https://example.com/accounts/${a.accountId}|${a.accountName}> — ${a.reason}`);
        }
        lines.push('');
      }

      if (unworked.length > 0) {
        lines.push(`*Unworked High Intent (${unworked.length}) — intent 70+ but not yet worked:*`);
        for (const a of unworked.slice(0, limit)) {
          lines.push(`• <https://example.com/accounts/${a.accountId}|${a.accountName}> — ${a.reason}`);
        }
        lines.push('');
      }

      if (goingQuiet.length === 0 && unworked.length === 0) {
        lines.push('All clear — no unworked high-intent or going-quiet accounts today.');
      }

      return slackNotify(lines.join('\n'));
    }),
});

// ---- 6sense intent scores ----
export const intentScoresRouter = router({
  create: protectedProcedure
    .input(z.object({
      accountId: z.number(),
      score: z.number().min(0).max(100),
      category: z.string().optional(),
      keywords: z.array(z.string()).optional(),
      source: z.string().default("6sense"),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database not available" });
      await db.insert(intentScores).values({
        orgId: ctx.orgId,
        accountId: input.accountId,
        score: input.score,
        category: input.category ?? null,
        keywords: input.keywords ? JSON.stringify(input.keywords) : null,
        source: input.source,
      });
      return { success: true };
    }),
});

// ---- Zapier inbound webhook (automation events) ----
const ZAPIER_WEBHOOK_SECRET = process.env.ZAPIER_WEBHOOK_SECRET || "";
export const zapierRouter = router({
  webhook: publicProcedure
    .input(z.object({
      webhook_secret: z.string().optional(),
      event: z.string(),
      timestamp: z.number().optional(),
      data: z.record(z.string(), z.any()).optional(),
    }).passthrough())
    .use(webhookMiddleware())
    .mutation(async ({ input }) => {
      // Fail closed outside demo mode when a secret is configured/expected.
      if (ZAPIER_WEBHOOK_SECRET) {
        if (!timingSafeStringEqual(ZAPIER_WEBHOOK_SECRET, input.webhook_secret ?? "")) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Invalid webhook secret" });
        }
      } else if (process.env.DEMO_MODE !== "true") {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "Zapier webhook not configured (set ZAPIER_WEBHOOK_SECRET)" });
      }
      // Acknowledged and dropped, which is all this has ever done. Nothing reads these
      // events — no store, no queue, no handler — so the log line and the response both
      // say so. `{ received: true }` alone was the problem: Zapier shows any 2xx as a
      // successful run, so someone wiring a Zap to POST enrichment here (which
      // INTEGRATIONS.md told them to do) would watch it go green on every call, forever,
      // while nothing ever appeared in the app and nothing anywhere said why.
      //
      // Not turned into an error: the request WAS well-formed and authenticated, and
      // failing it would be a different untruth — plus retries. Clay's receiver is the
      // one that actually ingests; the doc now points there instead.
      console.log(
        `[Zapier] event=${input.event} — acknowledged, not stored (no consumer)`,
        input.data ?? {},
      );
      return {
        received: true,
        stored: false,
        event: input.event,
        note: "Acknowledged. Nothing consumes these events yet — to load data, POST to the Clay receiver or use /import.",
      };
    }),
});

// ---- Clay outbound: trigger enrichment by pushing a row to a Clay table ----
export const clayPullRouter = router({
  triggerEnrichment: deploymentConnectorProcedure
    .input(z.object({ domain: z.string(), name: z.string().optional() }))
    .mutation(async ({ input }) => {
      const url = process.env.CLAY_WEBHOOK_URL;
      if (!url) {
        return { success: false, error: "CLAY_WEBHOOK_URL not configured" };
      }
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ domain: input.domain, name: input.name }),
        });
        return { success: res.ok, status: res.status };
      } catch (e) {
        return { success: false, error: e instanceof Error ? e.message : "request failed" };
      }
    }),
});

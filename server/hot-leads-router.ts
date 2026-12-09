/**
 * Hot Leads Router
 * Provides the top contacts at high-intent accounts for immediate outreach
 */

import { router, protectedProcedure } from "./_core/trpc";
import { z } from "zod";
import {
  getAllAccounts,
  getAllPeople,
  getAccountById,
  getContactsByAccountId,
  getAllGongCalls,
  getAllOpportunities,
} from "./db";
import { inferSeniority, isDecisionMaker } from "@shared/taxonomy";

export interface HotLead {
  contactId: number;
  contactName: string;
  contactTitle: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  linkedinUrl: string | null;
  accountId: number;
  accountName: string;
  accountDomain: string | null;
  intentScore: number;
  buyingStage: string | null;
  profileFit: string | null;
  industry: string | null;
  employeeCount: number | null;
  region: string | null;
  priorityScore: number; // Composite score for ranking
  priorityReason: string;
}

/**
 * Calculate priority score for a contact at an account
 * Higher score = higher priority for outreach
 */
function calculatePriorityScore(
  intentScore: number,
  buyingStage: string | null,
  profileFit: string | null,
  title: string | null,
  hasLinkedIn: boolean,
  hasEmail: boolean
): { score: number; reason: string } {
  let score = 0;
  const reasons: string[] = [];

  // Intent score contribution (0-40 points)
  score += Math.min(intentScore * 0.4, 40);
  if (intentScore >= 90) {
    reasons.push("Very high intent");
  } else if (intentScore >= 80) {
    reasons.push("High intent");
  }

  // Buying stage contribution (0-25 points)
  const buyingStageScores: Record<string, number> = {
    'Purchase': 25,
    'Decision': 20,
    'Consideration': 15,
    'Evaluation': 10,
    'Awareness': 5,
  };
  const stageScore = buyingStageScores[buyingStage || ''] || 0;
  score += stageScore;
  if (stageScore >= 20) {
    reasons.push(`${buyingStage} stage`);
  }

  // Profile fit contribution (0-15 points)
  const fitScores: Record<string, number> = {
    'Strong': 15,
    'Moderate': 10,
    'Weak': 5,
  };
  score += fitScores[profileFit || ''] || 0;

  // Title-based scoring (0-15 points) - prioritize decision makers.
  //
  // The tier comes from @shared/taxonomy so this router agrees with the Decision
  // makers tiles about who is senior; only the weights are local, because how much
  // seniority is worth against intent is a scoring decision, not a definition.
  const titleLower = (title || '').toLowerCase();
  const TITLE_POINTS: Record<string, number> = {
    "C-Suite": 15, VP: 12, Director: 10, Manager: 5, Individual: 0, Unknown: 0,
  };
  const seniority = inferSeniority(title);
  score += TITLE_POINTS[seniority];
  if (seniority === "C-Suite") {
    // Name the office when it's the one that buys this; "C-Suite" alone tells a rep less.
    reasons.push(/\bciso\b|chief information security/i.test(titleLower) ? "CISO" : "C-level");
  } else if (seniority === "VP") {
    reasons.push("VP-level");
  } else if (seniority === "Director") {
    reasons.push("Director-level");
  }

  // Security/IAM title bonus
  if (titleLower.includes('security') || titleLower.includes('iam') || 
      titleLower.includes('identity') || titleLower.includes('access')) {
    score += 5;
    if (!reasons.some(r => r.includes('CISO'))) {
      reasons.push("Security focus");
    }
  }

  // Contact info availability (0-5 points)
  if (hasLinkedIn) score += 3;
  if (hasEmail) score += 2;

  return {
    score: Math.round(score),
    reason: reasons.length > 0 ? reasons.join(" • ") : "Potential lead"
  };
}

export const hotLeadsRouter = router({
  /**
   * Get top hot leads - contacts at high-intent accounts
   */
  getTopLeads: protectedProcedure
    .input(z.object({
      limit: z.number().min(1).max(50),
      minIntentScore: z.number().min(0).max(100).default(70),
      region: z.string().optional(),
      industry: z.string().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const { limit, minIntentScore, region, industry } = input;

      // Fetch via demo-safe helpers and join in JS so this works with both the
      // real DB and the JSON demo database (which can't execute innerJoin/groupBy).
      const [accts, people] = await Promise.all([getAllAccounts(ctx.orgId), getAllPeople(ctx.orgId)]);
      const acctById = new Map<number, any>(accts.map((a: any) => [a.id, a]));

      const hotLeads: HotLead[] = [];
      for (const p of people as any[]) {
        const acct = acctById.get(p.accountId);
        if (!acct) continue;
        const intentScore = acct.intentScore ?? p.accountIntentScore ?? 0;
        if (intentScore < minIntentScore) continue;

        const { score, reason } = calculatePriorityScore(
          intentScore,
          acct.sixsenseBuyingStage,
          acct.sixsenseProfileFit,
          p.title,
          !!p.linkedinUrl,
          !!p.email
        );

        hotLeads.push({
          contactId: p.id,
          contactName: p.name,
          contactTitle: p.title,
          contactEmail: p.email,
          contactPhone: p.phone,
          linkedinUrl: p.linkedinUrl,
          accountId: acct.id,
          accountName: acct.name,
          accountDomain: acct.domain,
          intentScore,
          buyingStage: acct.sixsenseBuyingStage,
          profileFit: acct.sixsenseProfileFit,
          industry: acct.industry,
          employeeCount: acct.employeeCount,
          region: acct.region,
          priorityScore: score,
          priorityReason: reason,
        });
      }

      // Filter by region/industry if specified
      let filtered = hotLeads;
      if (region) {
        filtered = filtered.filter(l => l.region?.toLowerCase().includes(region.toLowerCase()));
      }
      if (industry) {
        filtered = filtered.filter(l => l.industry?.toLowerCase().includes(industry.toLowerCase()));
      }

      // Sort by priority score and return top N
      return filtered
        .sort((a, b) => b.priorityScore - a.priorityScore)
        .slice(0, limit);
    }),

  /**
   * Get summary stats for hot leads
   */
  getSummary: protectedProcedure.query(async ({ ctx }) => {
    // Fetch via demo-safe helpers and aggregate in JS (the JSON demo DB can't
    // execute SQL groupBy/COUNT).
    const [accts, people] = await Promise.all([getAllAccounts(ctx.orgId), getAllPeople(ctx.orgId)]);

    // Contacts per account id
    const contactsByAccount = new Map<number, number>();
    for (const p of people as any[]) {
      contactsByAccount.set(p.accountId, (contactsByAccount.get(p.accountId) || 0) + 1);
    }

    const summary = {
      critical: { accounts: 0, contacts: 0 },
      high: { accounts: 0, contacts: 0 },
      medium: { accounts: 0, contacts: 0 },
      total: { accounts: 0, contacts: 0 },
    };

    for (const a of accts as any[]) {
      const intent = a.intentScore ?? 0;
      if (intent < 70) continue;
      const tier: keyof typeof summary =
        intent >= 90 ? "critical" : intent >= 80 ? "high" : "medium";
      const contactCount = contactsByAccount.get(a.id) || 0;
      summary[tier].accounts += 1;
      summary[tier].contacts += contactCount;
      summary.total.accounts += 1;
      summary.total.contacts += contactCount;
    }

    return summary;
  }),

  /**
   * Get hot leads by buying stage
   */
  getByBuyingStage: protectedProcedure
    .input(z.object({
      stage: z.enum(['Purchase', 'Decision', 'Consideration', 'Evaluation', 'Awareness']),
      limit: z.number().min(1).max(20).default(5),
    }))
    .query(async ({ input, ctx }) => {
      const { stage, limit } = input;

      const [accts, people] = await Promise.all([getAllAccounts(ctx.orgId), getAllPeople(ctx.orgId)]);
      const acctById = new Map<number, any>(accts.map((a: any) => [a.id, a]));

      // Same HotLead shape as getTopLeads, and ranked the same way.
      //
      // This used to return a narrower object — no phone, no priority score, no reason —
      // so a caller could not render the two lists with one component. Two shapes for one
      // concept is how a UI ends up with two code paths that drift apart.
      const results: HotLead[] = [];
      for (const p of people as any[]) {
        const acct = acctById.get(p.accountId);
        if (!acct || acct.sixsenseBuyingStage !== stage) continue;

        const intentScore = acct.intentScore ?? 0;
        const { score, reason } = calculatePriorityScore(
          intentScore,
          acct.sixsenseBuyingStage,
          acct.sixsenseProfileFit,
          p.title,
          !!p.linkedinUrl,
          !!p.email
        );

        results.push({
          contactId: p.id,
          contactName: p.name,
          contactTitle: p.title,
          contactEmail: p.email,
          contactPhone: p.phone,
          linkedinUrl: p.linkedinUrl,
          accountId: acct.id,
          accountName: acct.name,
          accountDomain: acct.domain,
          intentScore,
          buyingStage: acct.sixsenseBuyingStage,
          profileFit: acct.sixsenseProfileFit,
          industry: acct.industry,
          employeeCount: acct.employeeCount,
          region: acct.region,
          priorityScore: score,
          priorityReason: reason,
        });
      }

      return results.sort((a, b) => b.priorityScore - a.priorityScore).slice(0, limit);
    }),
  /**
   * Unworked high-intent accounts: intent at or above HOT_LEAD_THRESHOLD with no
   * call, no open opportunity, and no activity in HOT_LEAD_NO_ACTIVITY_DAYS days.
   * Ranked by intent score, with the named contact and the rule that fired.
   */
  getUnworkedHighIntent: protectedProcedure
    .input(z.object({
      limit: z.number().min(1).max(50),
      minIntentScore: z.number().min(0).max(100).default(70),
      noActivityDays: z.number().min(0).max(365).default(14),
      region: z.string().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const { limit, minIntentScore, noActivityDays, region } = input;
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

      const unworked: Array<{
        accountId: number;
        accountName: string;
        accountDomain: string | null;
        intentScore: number;
        region: string | null;
        contactName: string | null;
        contactTitle: string | null;
        contactEmail: string | null;
        daysSinceLastCall: number | null;
        rule: 'never-called' | 'gone-cold';
        reason: string;
      }> = [];

      for (const a of accts as any[]) {
        const intentScore = typeof a.intentScore === 'string' ? parseInt(a.intentScore, 10) : a.intentScore;
        if (!intentScore || intentScore < minIntentScore) continue;
        if (region && a.region?.toLowerCase() !== region.toLowerCase()) continue;

        const accountCalls = callsByAccount.get(a.id) || [];
        const accountOpps = oppsByAccount.get(a.id) || [];
        const openOpps = accountOpps.filter((o: any) => String(o.status || 'Open').toLowerCase() === 'open');
        if (openOpps.length > 0) continue;

        const lastCallDate = accountCalls.length > 0
          ? new Date(Math.max(...accountCalls.map((c: any) => new Date(c.callDate || 0).getTime())))
          : null;
        const daysSinceLastCall = lastCallDate
          ? Math.floor((now - lastCallDate.getTime()) / msPerDay)
          : null;

        const contacts = contactsByAccount.get(a.id) || [];
        const keyContact = contacts.find((c: any) => isDecisionMaker(c.title)) || contacts[0];

        // Rule 1: never called at all
        if (accountCalls.length === 0) {
          unworked.push({
            accountId: a.id,
            accountName: a.name,
            accountDomain: a.domain ?? null,
            intentScore,
            region: a.region ?? null,
            contactName: keyContact ? keyContact.name : null,
            contactTitle: keyContact ? keyContact.title : null,
            contactEmail: keyContact ? keyContact.email : null,
            daysSinceLastCall: null,
            rule: 'never-called',
            reason: 'Intent ' + intentScore + ' and nobody has ever called',
          });
          continue;
        }

        // Rule 2: gone cold — no activity in noActivityDays
        if (daysSinceLastCall !== null && daysSinceLastCall >= noActivityDays) {
          unworked.push({
            accountId: a.id,
            accountName: a.name,
            accountDomain: a.domain ?? null,
            intentScore,
            region: a.region ?? null,
            contactName: keyContact ? keyContact.name : null,
            contactTitle: keyContact ? keyContact.title : null,
            contactEmail: keyContact ? keyContact.email : null,
            daysSinceLastCall,
            rule: 'gone-cold',
            reason: 'Intent ' + intentScore + ' and nobody has called in ' + daysSinceLastCall + ' days',
          });
          continue;
        }
      }

      return unworked.sort((a, b) => b.intentScore - a.intentScore).slice(0, limit);
    }),

  /**
   * Going quiet accounts: intent dropped over the last 3 readings, or no new
   * reading in HOT_LEAD_NO_ACTIVITY_DAYS days. Ranked by intent drop magnitude,
   * with the named contact and the rule that fired.
   */
  getGoingQuiet: protectedProcedure
    .input(z.object({
      limit: z.number().min(1).max(50),
      minIntentScore: z.number().min(0).max(100).default(40),
      noActivityDays: z.number().min(0).max(365).default(14),
      region: z.string().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const { limit, minIntentScore, noActivityDays, region } = input;
      const [accts, people] = await Promise.all([getAllAccounts(ctx.orgId), getAllPeople(ctx.orgId)]);

      const acctById = new Map<number, any>(accts.map((a: any) => [a.id, a]));
      const contactsByAccount = new Map<number, any[]>();
      for (const p of people as any[]) {
        const list = contactsByAccount.get(p.accountId) || [];
        list.push(p);
        contactsByAccount.set(p.accountId, list);
      }

      const now = Date.now();
      const msPerDay = 86_400_000;

      const goingQuiet: Array<{
        accountId: number;
        accountName: string;
        accountDomain: string | null;
        intentScore: number;
        previousScore: number | null;
        drop: number | null;
        region: string | null;
        contactName: string | null;
        contactTitle: string | null;
        contactEmail: string | null;
        rule: 'intent-dropped' | 'no-new-reading';
        reason: string;
      }> = [];

      for (const a of accts as any[]) {
        const intentScore = typeof a.intentScore === 'string' ? parseInt(a.intentScore, 10) : a.intentScore;
        if (!intentScore || intentScore < minIntentScore) continue;
        if (region && a.region?.toLowerCase() !== region.toLowerCase()) continue;

        const contacts = contactsByAccount.get(a.id) || [];
        const keyContact = contacts.find((c: any) => isDecisionMaker(c.title)) || contacts[0];

        // Get intent history from the account's rawData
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
          const lastSixsenseSync = a.lastSixsenseSync
            ? new Date(a.lastSixsenseSync).getTime()
            : null;
          const daysSinceSync = lastSixsenseSync
            ? Math.floor((now - lastSixsenseSync) / msPerDay)
            : null;
          if (daysSinceSync !== null && daysSinceSync >= noActivityDays) {
            rule = 'no-new-reading';
          }
        }

        if (!rule) continue;

        goingQuiet.push({
          accountId: a.id,
          accountName: a.name,
          accountDomain: a.domain ?? null,
          intentScore,
          previousScore: drop !== null ? intentScore + drop : null,
          drop,
          region: a.region ?? null,
          contactName: keyContact ? keyContact.name : null,
          contactTitle: keyContact ? keyContact.title : null,
          contactEmail: keyContact ? keyContact.email : null,
          rule,
          reason:
            rule === 'intent-dropped'
              ? 'Intent dropped ' + drop + ' points over the last 3 readings'
              : 'No new intent reading in ' + noActivityDays + ' days',
        });
      }

      return goingQuiet
        .sort((a, b) => (b.drop || 0) - (a.drop || 0))
        .slice(0, limit);
    }),
});


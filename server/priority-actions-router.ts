import { unworkedSixQAs } from "./six-qa";
import { router, protectedProcedure } from "./_core/trpc";
import { z } from "zod";
import { getAllAccounts, getContactsByAccountId, getGongCallsByAccountId, getAllOpportunities, getDb } from "./db";
import { Account, Contact, Call, intentScores as intentScoresTable, followUps as followUpsTable } from "../drizzle/schema";
import { and, eq } from "drizzle-orm";
import { calculateVectorScores, type AccountData } from "./vectorScoring";
import { territoryFor, matchesTerritory } from "@shared/territories";
import { isDecisionMaker } from "@shared/taxonomy";

// Rep territory assignments
// Under 2000 employees: Zane (Central), Morgan (West), Miranda (East)
// Over 2000 employees: Jeff (Central), Dan (West), Kevin (East)

// "Key title" is the same question as "decision maker", so it uses the same answer.
// It used to be a local list of twelve fragments matched with .includes(), which
// meant this router and the Decision makers tiles could disagree about the same
// contact.
const isKeyTitle = isDecisionMaker;

function formatKeyContact(contact: { name: string | null; title: string | null }): string {
  const name = contact.name || 'Unknown';
  const title = contact.title || 'No title';
  return `${name} (${title})`;
}

/**
 * These columns arrive as a real array, a JSON string, or a comma-joined string
 * depending on which connector wrote them. Normalise all three, and drop anything
 * blank — an empty string rendered into a sentence reads as a missing word.
 */
function toList(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return [];
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean);
      } catch {
        /* fall through to delimiter split */
      }
    }
    return s.split(/[,;|]/).map(x => x.trim()).filter(Boolean);
  }
  return [];
}

export const priorityActionsRouter = router({
  getEnriched: protectedProcedure
    .input(z.object({ 
      limit: z.number().default(3),
      userEmail: z.string().optional() // Pass logged-in user's email for filtering
    }).optional())
    .query(async ({ ctx, input }) => {
      const limit = input?.limit || 3;
      const userEmail = input?.userEmail;
      const isDemoUser = ctx.user?.email?.includes('demo') || false;
      let accounts = await getAllAccounts(ctx.orgId, isDemoUser);
      
      // Apply rep-specific filtering only for non-demo users
      // Filter for whichever rep is selected, demo or not: the dashboard labels these
      // results with that rep's territory, so skipping the filter mislabels the data.
      const territory = territoryFor(userEmail);
      if (territory) {
        accounts = accounts.filter((a: Account) =>
          matchesTerritory(territory, a.region || "", a.employeeCount || 0)
        );
      }
      
      const db = await getDb();
      const [allOpps, allOpenFollowUps, allIntentRows] = await Promise.all([
        getAllOpportunities(ctx.orgId),
        db
          ? db
              .select()
              .from(followUpsTable)
              .where(and(eq(followUpsTable.orgId, ctx.orgId), eq(followUpsTable.status, "open")))
          : Promise.resolve([]),
        db
          ? db.select().from(intentScoresTable).where(eq(intentScoresTable.orgId, ctx.orgId))
          : Promise.resolve([]),
      ]);

      const oppsByAccount = new Map<number, any[]>();
      for (const opp of allOpps || []) {
        if (opp.accountId == null) continue;
        if (!oppsByAccount.has(opp.accountId)) oppsByAccount.set(opp.accountId, []);
        oppsByAccount.get(opp.accountId)!.push(opp);
      }

      const openFollowUpsByAccount = new Map<number, any[]>();
      for (const fu of allOpenFollowUps || []) {
        if (fu.accountId == null) continue;
        if (!openFollowUpsByAccount.has(fu.accountId)) openFollowUpsByAccount.set(fu.accountId, []);
        openFollowUpsByAccount.get(fu.accountId)!.push(fu);
      }

      const outcomeFor = (acc: Account): { isWon: boolean; isLost: boolean; hasOpenFollowUp: boolean } => {
        const accOpps = oppsByAccount.get(acc.id) || [];
        const hasOpenOpp = accOpps.some((o: any) => {
          const st = String(o.stage || "").toLowerCase();
          const status = String(o.status || "").toLowerCase();
          return status === "open" && st !== "closed won" && st !== "closed lost";
        });
        const hasWonOpp = accOpps.some(
          (o: any) =>
            String(o.stage || "").toLowerCase() === "closed won" ||
            String(o.status || "").toLowerCase() === "won"
        );
        const rel = String(acc.relationship || (acc.rawData as any)?.relationship || "").toLowerCase();
        const isWon = !hasOpenOpp && (rel === "customer" || rel === "closed won" || hasWonOpp);
        const isLost =
          !hasOpenOpp &&
          !isWon &&
          (rel.includes("lost") ||
            accOpps.some(
              (o: any) =>
                String(o.stage || "").toLowerCase() === "closed lost" ||
                String(o.status || "").toLowerCase() === "lost"
            ));
        const hasOpenFollowUp = (openFollowUpsByAccount.get(acc.id) || []).length > 0;
        return { isWon, isLost, hasOpenFollowUp };
      };

      // Separate Closed Won (cooldown) unless they have an open follow-up/waiting item,
      // and rank active prospects ahead of Closed Lost accounts.
      const hotAccounts = accounts
        .filter((a: Account) => {
          if ((a.intentScore || 0) < 70) return false;
          const { isWon, hasOpenFollowUp } = outcomeFor(a);
          if (isWon && !hasOpenFollowUp) return false;
          return true;
        })
        .sort((a: Account, b: Account) => {
          const oa = outcomeFor(a);
          const ob = outcomeFor(b);
          const rank = (o: { isWon: boolean; isLost: boolean; hasOpenFollowUp: boolean }) =>
            !o.isWon && !o.isLost ? 0 : o.hasOpenFollowUp ? 1 : 2;
          const rDiff = rank(oa) - rank(ob);
          if (rDiff !== 0) return rDiff;
          return (b.intentScore || 0) - (a.intentScore || 0);
        })
        .slice(0, limit);

      const intentByAccount = new Map<number, Array<{ score: number; createdAt: any }>>();
      for (const row of allIntentRows || []) {
        if (row.accountId == null) continue;
        if (!intentByAccount.has(row.accountId)) intentByAccount.set(row.accountId, []);
        intentByAccount.get(row.accountId)!.push(row);
      }

      const enrichedActions = await Promise.all(
        hotAccounts.map(async (account: Account) => {
          const contacts = await getContactsByAccountId(ctx.orgId, account.id);
          const calls = await getGongCallsByAccountId(ctx.orgId, account.id);
          
          // Sort contacts: key titles first, then by name
          const sortedContacts = [...contacts].sort((a: Contact, b: Contact) => {
            const aIsKey = isKeyTitle(a.title);
            const bIsKey = isKeyTitle(b.title);
            if (aIsKey && !bIsKey) return -1;
            if (!aIsKey && bIsKey) return 1;
            return (a.name || '').localeCompare(b.name || '');
          });
          
          const topContacts = sortedContacts.slice(0, 5).map((c: Contact) => ({
            name: c.name,
            title: c.title,
            email: c.email,
            location: c.location,
            isKeyTitle: isKeyTitle(c.title),
          }));

          // Find the primary contact (first key title or first contact)
          const primaryContact = topContacts.find(c => c.isKeyTitle) || topContacts[0];
          
          // Calculate last call date and days since
          const lastCallDate = calls.length > 0 
            ? new Date(Math.max(...calls.map((c: Call) => new Date(c.callDate || 0).getTime())))
            : null;
          
          const daysSinceLastCall = lastCallDate 
            ? Math.floor((Date.now() - lastCallDate.getTime()) / (1000 * 60 * 60 * 24))
            : null;

          // Calculate VECTOR scores
          // Extract rawData fields
          const rawData = account.rawData as Record<string, any> || {};
          const temperature = rawData.temperature || ((account.intentScore || 0) >= 70 ? 'Hot' : (account.intentScore || 0) >= 40 ? 'Warm' : 'Cold');
          const daysSinceLastEngagement = rawData.daysSinceLastEngagement || rawData.lastSalesActivityDays || null;
          const accountOwner = rawData.accountOwner || rawData.owner || null;
          const opportunityStatus = rawData.opportunityStatus || null;
          const salesActivities = rawData.salesActivities || rawData.engagementActivities || 0;
          const lastSalesActivity = rawData.lastSalesActivity || rawData.latestEngagementActivity || null;
          const recentSecurityIncidents = rawData['Recent Security Incidents'] || null;
          const ssoProvider = rawData['SSO Provider'] || null;

          const accountData: AccountData = {
            name: account.name,
            domain: account.domain || undefined,
            industry: account.industry || undefined,
            employeeCount: account.employeeCount || undefined,
            region: account.region || undefined,
            relationship: account.relationship || undefined,
            intentScore: account.intentScore || undefined,
            // Real 6sense stage lives in sixsenseBuyingStage; rawData.buyingStage is never
            // populated, so the conversion score's 30-point buying-stage band was always 0.
            buyingStage: (account as any).sixsenseBuyingStage || rawData.buyingStage || undefined,
            temperature,
            totalContacts: contacts.length,
            totalCalls: calls.length,
            lastCallDate: lastCallDate || undefined,
            techStack: account.techStack ? JSON.parse(account.techStack) : undefined,
            securityStack: account.securityStack ? JSON.parse(account.securityStack) : undefined,
          };
          
          const vectorScores = calculateVectorScores(accountData);

          const outcome = outcomeFor(account);
          const openFollowUpsForAccount = openFollowUpsByAccount.get(account.id) || [];
          const isLostOpp = outcome.isLost;
          const isWonAccount = outcome.isWon;
          const dealOutcome: "won" | "lost" | "active" = isWonAccount ? "won" : isLostOpp ? "lost" : "active";
          const lostOppContext = isLostOpp 
            ? '⚠️ LOST OPP - Check Salesforce for deal history before re-engaging' 
            : null;

          /**
           * "Why now" in plain English, not as arithmetic.
           *
           * This used to render the formula at the reader: "VECTOR 80/100 • Intent 100 +
           * 26 days since last call = Follow up". A rep does not need to see the sum;
           * they need the sentence the sum implies. The composite score is already shown
           * as its own badge beside this line, so repeating it here was noise too.
           */
          const accountIntentRows = [...(intentByAccount.get(account.id) || [])].sort(
            (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          );
          let intentHistory: { previousScore: number; currentScore: number; delta: number; daysSpan: number } | null = null;
          if (accountIntentRows.length >= 2) {
            const latest = accountIntentRows[0];
            const prev = accountIntentRows[1];
            const currScore = Number(latest.score) || (account.intentScore || 0);
            const prevScore = Number(prev.score) || 0;
            const daysSpan = Math.max(
              1,
              Math.round(
                (new Date(latest.createdAt || 0).getTime() - new Date(prev.createdAt || 0).getTime()) /
                  86_400_000
              )
            );
            intentHistory = {
              previousScore: prevScore,
              currentScore: currScore,
              delta: currScore - prevScore,
              daysSpan,
            };
          }

          let whyNow: string;
          if (isWonAccount && openFollowUpsForAccount.length > 0) {
            whyNow = `Closed Won — open follow-up: "${openFollowUpsForAccount[0].title}"`;
          } else if (isLostOpp && openFollowUpsForAccount.length > 0) {
            whyNow = `Closed Lost — open re-engagement task: "${openFollowUpsForAccount[0].title}"`;
          } else if (isLostOpp) {
            whyNow = `Closed Lost (cooldown) — check Salesforce for why before re-engaging`;
          } else if (intentHistory && intentHistory.delta >= 5) {
            const spanLabel =
              intentHistory.daysSpan <= 1
                ? "yesterday"
                : intentHistory.daysSpan <= 10
                  ? "over the last week"
                  : `over ${intentHistory.daysSpan}d`;
            const trend = `Intent climbed ${intentHistory.previousScore} → ${intentHistory.currentScore} ${spanLabel}`;
            if (calls.length === 0) {
              whyNow = `${trend} and nobody has ever called them`;
            } else if (daysSinceLastCall !== null && daysSinceLastCall <= 7) {
              whyNow = `${trend} — live conversation (${daysSinceLastCall === 0 ? 'today' : daysSinceLastCall === 1 ? 'yesterday' : `${daysSinceLastCall}d ago`})`;
            } else {
              whyNow = `${trend}, and nobody has called in ${daysSinceLastCall ?? 'over 30'} days`;
            }
          } else if (calls.length === 0) {
            whyNow = `Intent ${account.intentScore} and nobody has ever called them`;
          } else if (daysSinceLastCall !== null && daysSinceLastCall <= 7) {
            whyNow = `Live conversation — you spoke ${daysSinceLastCall === 0 ? 'today' : daysSinceLastCall === 1 ? 'yesterday' : `${daysSinceLastCall} days ago`}`;
          } else if (daysSinceLastCall !== null && daysSinceLastCall <= 30) {
            whyNow = `Intent hit ${account.intentScore} and nobody has called in ${daysSinceLastCall} days`;
          } else {
            whyNow = `Intent ${account.intentScore} but the account has gone quiet for ${daysSinceLastCall ?? 'over 30'} days`;
          }

          /**
           * The hook, not the category.
           *
           * This used to be a two-branch template: every account got either "with
           * security risk-focused message" or "with value-driven message" depending on
           * whether a title contained "ciso". Two sentences across a thousand accounts,
           * telling a rep nothing they could open an email with — while the README called
           * it AI-generated.
           *
           * The specifics were already loaded on this request and unused: recorded
           * trigger events, commitments made on the last call, what they run. No model,
           * no extra query, and every one of them is a real thing to say.
           */
          const triggers = toList(account.triggerEvents).slice(0, 2);
          const openCommitments = Array.from(
            new Set(calls.flatMap((c: any) => toList(c.actionItems)))
          ).slice(0, 1);
          const stack = [
            ...toList(account.securityStack).slice(0, 2),
            ...toList(account.techStack).slice(0, 1),
          ];

          let nextBestAction: string;
          if (!primaryContact) {
            nextBestAction = 'No contacts on file — find a stakeholder before anything else';
          } else {
            const who = formatKeyContact(primaryContact);
            // Ordered by how much a rep would want it: an unmet promise beats a news
            // event, which beats a guess from their tech stack.
            const hook = openCommitments.length
              ? `close out "${openCommitments[0]}" from the last call`
              : triggers.length
                ? `lead with ${triggers.join(' and ')}`
                : stack.length
                  ? `reference their ${stack.join('/')} setup`
                  : null;
            nextBestAction = hook ? `Email ${who} — ${hook}` : `Email ${who}`;
          }

          // Calculate engagement metrics
          const engagementMetrics = {
            totalCalls: calls.length,
            lastCallDate: lastCallDate ? lastCallDate.toISOString() : null,
            daysSinceLastCall,
            lastCallFormatted: lastCallDate 
              ? lastCallDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
              : 'Never',
            // Response rate placeholder - would need email tracking data
            responseRate: null as number | null,
          };

          return {
            id: account.id,
            name: account.name,
            domain: account.domain,
            industry: account.industry,
            employeeCount: account.employeeCount,
            region: account.region,
            intentScore: account.intentScore,
            relationship: account.relationship,
            // VECTOR Scoring
            vectorScores: {
              composite: vectorScores.composite,
              tier: vectorScores.tier,
              engagement: vectorScores.engagement,
              conversion: vectorScores.conversion,
              strategic: vectorScores.strategic,
              timing: vectorScores.timing,
            },
            // Contact info
            contactCount: contacts.length,
            topContacts,
            primaryContact: primaryContact ? formatKeyContact(primaryContact) : null,
            keyContactsCount: topContacts.filter(c => c.isKeyTitle).length,
            // Engagement metrics
            engagementMetrics,
            // Actions
            whyNow,
            nextBestAction,
            intentHistory,
            // Lost Opp / Outcome context
            dealOutcome,
            pendingFollowUpTitle: openFollowUpsForAccount[0]?.title ?? null,
            isLostOpp,
            lostOppContext,
            // NEW: Surfaced rawData fields
            temperature,
            daysSinceLastEngagement,
            accountOwner,
            opportunityStatus,
            salesActivities,
            lastSalesActivity,
            recentSecurityIncidents,
            ssoProvider,
            // Trigger events from main schema
            triggerEvents: account.triggerEvents || null,
          };
        })
      );

      return enrichedActions;
    }),

  getRepStats: protectedProcedure
    .input(z.object({ userEmail: z.string().optional() }))
    .query(async ({ ctx, input }) => {
      const isDemoUser = ctx.user?.email?.includes('demo') || false;
      let accounts = await getAllAccounts(ctx.orgId, isDemoUser);
      
      // Apply rep-specific filtering if user email matches a known rep
      const territory = territoryFor(input?.userEmail);
      if (territory) {
        accounts = accounts.filter((a: Account) =>
          matchesTerritory(territory, a.region || "", a.employeeCount || 0)
        );
      }
      
      const hotLeads = accounts.filter((a: Account) => (a.intentScore || 0) >= 70).length;
      const warmLeads = accounts.filter((a: Account) => {
        const score = a.intentScore || 0;
        return score >= 40 && score < 70;
      }).length;
      const coldLeads = accounts.filter((a: Account) => (a.intentScore || 0) < 40).length;
      
      // 6QA opportunity gap: qualified accounts (intent >= 70) with no opportunity yet.
      // Previously this read rawData.sixqa_qualified / has_opportunity, which nothing
      // populates, so it was always 0 and fell back to a fabricated 80% of all accounts.
      //
      // getAllOpportunities already returns [] on its own when there's genuinely no
      // database configured (see server/db.ts) — a `.catch(() => [])` here only ever
      // fires on a real query failure, which is not the same fact as "no opportunities
      // exist." Swallowing it inflated sixQAGap to every hot account, the maximum
      // possible value, with nothing to show a rep the number was manufactured rather
      // than measured. getAllAccounts above is not caught for the same reason.
      const allOpps = await getAllOpportunities(ctx.orgId);
      const accountsWithOpp = new Set(
        (allOpps as any[]).map((o) => o.accountId).filter((id) => id != null)
      );
      const unworked = unworkedSixQAs(accounts, accountsWithOpp);

      return {
        totalAccounts: accounts.length,
        hotLeads,
        warmLeads,
        coldLeads,
        sixQAGap: unworked.length,
        // The home tile links to /accounts?filter=unworked. The accounts page filters to
        // exactly these ids rather than re-deriving the set, so the list it shows is the
        // number the tile promised — same territory, same definition.
        unworkedAccountIds: unworked.map((a) => a.id),
      };
    }),
});

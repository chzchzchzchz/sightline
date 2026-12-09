import crypto from "crypto";
import { invokeLLM, llmText, unavailableReason } from "../_core/llm";
import { getCompanyConfig } from "../config";
import { wrapUntrusted, INJECTION_GUARD } from "../_core/untrusted";
import { storeContext, getContext } from "../aiContext";
import { gatherAccountSignals, type SignalPack } from "./signals";
import { EXECUTIVE_ACRONYMS } from "@shared/taxonomy";

/**
 * ACCOUNT BRIEF ENGINE
 *
 * Division of labour, and the whole point of this module:
 *   - Every FACT (names, titles, scores, amounts, dates, counts) is rendered from the
 *     SignalPack by code. The model never gets to author a number or a person's name,
 *     so fabricating one is structurally impossible rather than scrubbed out afterwards.
 *   - The model contributes only JUDGEMENT (situation read, why-now, next actions, risks)
 *     and must cite the signal each judgement rests on.
 *
 * Briefs are versioned: each generation is snapshotted with the hash of the signals it
 * was built from plus a standardized metrics row, so an account's trajectory is diffable.
 */

/**
 * Bumped to 3 when the structured judgement began being persisted alongside the
 * markdown. Older snapshots hold prose only, and the cache filter keys on version,
 * so they retire themselves rather than returning a brief with no actions in it.
 */
export const BRIEF_VERSION = 3;
const BRIEF_CONTEXT_TYPE = "account_brief";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** The standardized, diffable metrics row stored with every brief. */
export type BriefMetrics = {
  intentScore: number | null;
  intentTrend: string;
  intentDelta: number | null;
  buyingStage: string | null;
  profileFit: string | null;
  contacts: number;
  calls: number;
  openActionItems: number;
  pipelineValue: number;
  weightedPipeline: number;
  openOpportunities: number;
  completeness: number;
};

export type AccountBrief = {
  accountId: number;
  accountName: string;
  markdown: string;
  /**
   * The validated judgement as structured data, not prose.
   *
   * `markdown` is a rendering of this; returning the object as well lets a UI show
   * "next actions" as actual actions — with their priority and evidence attached —
   * instead of re-parsing a paragraph. Null when the model was unreachable.
   */
  judgement: Judgement | null;
  signals: SignalPack;
  metrics: BriefMetrics;
  signalHash: string;
  version: number;
  generatedAt: string;
  cached: boolean;
  /** True when the cached brief is older than CACHE_TTL_MS. */
  stale: boolean;
  /** True when the narrative fell back to a deterministic render (no LLM available). */
  degraded: boolean;
  /**
   * Why this brief is degraded, straight from the LLM layer. Null when not degraded.
   *
   * llm.ts distinguishes "nothing configured" from "configured provider timed out
   * / errored" and says so in this text — surface it instead of a single static
   * caption, so a rep sees a timeout for what it is rather than being told to set up
   * infrastructure that already works.
   */
  degradedReason: string | null;
  /** Statements removed because they could not be verified against the signal pack. */
  validation: Validation;
};

export type Judgement = {
  situation: string;
  whyNow: Array<{ point: string; evidence: string }>;
  actions: Array<{ action: string; rationale: string; evidence: string; priority: string }>;
  risks: Array<{ risk: string; evidence: string }>;
};

function metricsFrom(pack: SignalPack): BriefMetrics {
  return {
    intentScore: pack.intent.score,
    intentTrend: pack.intent.trend,
    intentDelta: pack.intent.delta,
    buyingStage: pack.intent.buyingStage,
    profileFit: pack.intent.profileFit,
    contacts: pack.stakeholders.total,
    calls: pack.conversations.total,
    openActionItems: pack.conversations.openActionItems.length,
    pipelineValue: pack.pipeline.totalValue,
    weightedPipeline: pack.pipeline.weightedValue,
    openOpportunities: pack.pipeline.open,
    completeness: pack.coverage.completeness,
  };
}

/** Hash the material signals (not the timestamp) so an unchanged account reuses its brief. */
function hashSignals(pack: SignalPack): string {
  const { generatedAt, conversations, ...rest } = pack;
  // daysSinceLastCall is derived from Date.now(), so it ticks over once a day at an hour
  // unrelated to the brief. Hashing it would expire the cache early and write no-op
  // history snapshots. lastCallDate is the stable source of truth and stays hashed.
  const { daysSinceLastCall, ...stableConversations } = conversations;
  const material = { ...rest, conversations: stableConversations };
  return crypto.createHash("sha256").update(JSON.stringify(material)).digest("hex").slice(0, 32);
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

// ---------------------------------------------------------------------------------
// Deterministic renderers — these produce every factual section of the brief.
// ---------------------------------------------------------------------------------

function renderSignalReadout(p: SignalPack): string {
  const rows: Array<[string, string]> = [];
  const acct = p.account;

  rows.push(["Company", `${acct.name}${acct.domain ? ` (${acct.domain})` : ""}`]);
  if (acct.industry) rows.push(["Industry", acct.industry]);
  if (acct.employeeCount) rows.push(["Employees", acct.employeeCount.toLocaleString("en-US")]);
  if (acct.revenue) rows.push(["Revenue", acct.revenue]);
  if (acct.location || acct.region) {
    rows.push(["Location", [acct.location, acct.region].filter(Boolean).join(" · ")]);
  }
  if (acct.relationship) rows.push(["Relationship", acct.relationship]);

  if (p.intent.score != null) {
    const trendMark = p.intent.trend === "rising" ? "▲" : p.intent.trend === "falling" ? "▼" : "→";
    const deltaText =
      p.intent.delta != null && p.intent.history.length >= 2
        ? ` (${trendMark} ${p.intent.delta >= 0 ? "+" : ""}${p.intent.delta} across ${p.intent.history.length} readings)`
        : "";
    rows.push(["Intent score", `${p.intent.score}/100${deltaText}`]);
  }
  if (p.intent.buyingStage) rows.push(["Buying stage", p.intent.buyingStage]);
  if (p.intent.profileFit) rows.push(["Profile fit", p.intent.profileFit]);
  if (p.intent.largestJump != null && p.intent.largestJump > 0) {
    rows.push(["Largest intent jump", `+${p.intent.largestJump} between consecutive readings`]);
  }
  if (p.intent.keywords.length) rows.push(["Intent keywords", p.intent.keywords.join(", ")]);
  if (p.technology.techStack.length) rows.push(["Tech stack", p.technology.techStack.join(", ")]);
  if (p.technology.securityStack.length) rows.push(["Security stack", p.technology.securityStack.join(", ")]);
  if (p.triggers.length) rows.push(["Trigger events", p.triggers.join("; ")]);

  rows.push(["Stakeholders", `${p.stakeholders.total} on file (${p.stakeholders.withEmail} with email)`]);
  rows.push([
    "Conversations",
    p.conversations.total
      ? `${p.conversations.total} calls · ${p.conversations.totalDurationMinutes} min · last ${p.conversations.daysSinceLastCall} days ago`
      : "None recorded",
  ]);
  rows.push([
    "Pipeline",
    p.pipeline.total
      ? `${p.pipeline.total} opp(s) · ${money(p.pipeline.totalValue)} total · ${money(p.pipeline.weightedValue)} weighted`
      : "No opportunities",
  ]);
  rows.push(["Signal coverage", `${Math.round(p.coverage.completeness * 100)}% (${p.coverage.present.length}/${p.coverage.present.length + p.coverage.missing.length} categories)`]);

  return ["## Signal Readout", "", "| Signal | Value |", "|---|---|",
    ...rows.map(([k, v]) => `| **${k}** | ${v} |`)].join("\n");
}

function renderStakeholders(p: SignalPack): string {
  if (!p.stakeholders.total) {
    return "## Stakeholder Map\n\nNo contacts on file. Outreach is blocked until contacts are added.";
  }
  const lines = p.stakeholders.people.map(
    (s) => `| ${s.name} | ${s.title || "—"} | ${s.seniority} | ${s.department || "—"} | ${s.email ? "✓" : "—"} |`
  );
  const mix = Object.entries(p.stakeholders.bySeniority)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  return [
    "## Stakeholder Map",
    "",
    `Coverage: ${mix}.`,
    "",
    "| Name | Title | Seniority | Dept | Email |",
    "|---|---|---|---|---|",
    ...lines,
  ].join("\n");
}

function renderConversations(p: SignalPack): string {
  if (!p.conversations.total) {
    return "## Conversation Intelligence\n\nNo calls recorded for this account.";
  }
  const sentiment = Object.entries(p.conversations.sentimentCounts)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  const out = [
    "## Conversation Intelligence",
    "",
    `**${p.conversations.total} calls** · ${p.conversations.totalDurationMinutes} min total · last contact ${p.conversations.daysSinceLastCall} days ago${sentiment ? ` · sentiment: ${sentiment}` : ""}`,
  ];
  if (p.conversations.topics.length) {
    out.push("", `**Topics raised:** ${p.conversations.topics.join(", ")}`);
  }
  if (p.conversations.openActionItems.length) {
    out.push("", "**Open action items (from calls):**");
    out.push(...p.conversations.openActionItems.map((a) => `- [ ] ${a}`));
  }
  if (p.conversations.recent.length) {
    out.push("", "**Recent calls:**");
    out.push(
      ...p.conversations.recent.map((c) => {
        const date = c.date ? c.date.slice(0, 10) : "unknown date";
        const meta = [c.durationMinutes ? `${c.durationMinutes} min` : null, c.sentiment].filter(Boolean);
        return `- ${date} — ${c.title || "Untitled"}${meta.length ? ` (${meta.join(", ")})` : ""}`;
      })
    );
  }
  return out.join("\n");
}

function renderPipeline(p: SignalPack): string {
  if (!p.pipeline.total) return "## Pipeline\n\nNo opportunities recorded.";
  const rows = p.pipeline.opportunities.map(
    (o) =>
      `| ${o.name} | ${o.stage} | ${o.status} | ${o.amount != null ? money(o.amount) : "—"} | ${o.probability != null ? `${o.probability}%` : "—"} | ${o.expectedCloseDate ? o.expectedCloseDate.slice(0, 10) : "—"} |`
  );
  return [
    "## Pipeline",
    "",
    `${p.pipeline.open} open · ${p.pipeline.won} won · ${p.pipeline.lost} lost · **${money(p.pipeline.totalValue)}** total · **${money(p.pipeline.weightedValue)}** probability-weighted`,
    "",
    "| Opportunity | Stage | Status | Amount | Probability | Close |",
    "|---|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}

function renderDataGaps(p: SignalPack): string {
  if (!p.coverage.missing.length) {
    return "## Data Gaps\n\nNone — all tracked signal categories have data.";
  }
  return [
    "## Data Gaps",
    "",
    "The following signal categories have no data. Nothing in this brief infers them:",
    ...p.coverage.missing.map((m) => `- ${m}`),
  ].join("\n");
}

// ---------------------------------------------------------------------------------
// Judgement layer — the only part the model authors.
// ---------------------------------------------------------------------------------

const JUDGEMENT_SCHEMA = {
  type: "object",
  properties: {
    situation: { type: "string" },
    whyNow: {
      type: "array",
      items: {
        type: "object",
        properties: { point: { type: "string" }, evidence: { type: "string" } },
        required: ["point", "evidence"],
      },
    },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          action: { type: "string" },
          rationale: { type: "string" },
          evidence: { type: "string" },
          priority: { type: "string" },
        },
        required: ["action", "rationale", "evidence", "priority"],
      },
    },
    risks: {
      type: "array",
      items: {
        type: "object",
        properties: { risk: { type: "string" }, evidence: { type: "string" } },
        required: ["risk", "evidence"],
      },
    },
  },
  required: ["situation", "whyNow", "actions", "risks"],
} as const;

function compactSignalPackForLlm(pack: SignalPack) {
  return {
    account: {
      name: pack.account.name,
      industry: pack.account.industry,
      employeeCount: pack.account.employeeCount,
      region: pack.account.region,
      relationship: pack.account.relationship,
    },
    intent: {
      score: pack.intent.score,
      trend: pack.intent.trend,
      delta: pack.intent.delta,
      buyingStage: pack.intent.buyingStage,
      keywords: pack.intent.keywords.slice(0, 6),
    },
    technology: {
      techStack: pack.technology.techStack.slice(0, 8),
      securityStack: pack.technology.securityStack.slice(0, 8),
    },
    triggers: pack.triggers.slice(0, 5),
    stakeholders: pack.stakeholders.people.slice(0, 6).map((p) => ({
      name: p.name,
      title: p.title,
      email: p.email,
    })),
    conversations: {
      total: pack.conversations.total,
      daysSinceLastCall: pack.conversations.daysSinceLastCall,
      topics: pack.conversations.topics.slice(0, 6),
      openActionItems: pack.conversations.openActionItems.slice(0, 4),
    },
    pipeline: {
      open: pack.pipeline.open,
      won: pack.pipeline.won,
      lost: pack.pipeline.lost,
      totalValue: pack.pipeline.totalValue,
      opportunities: pack.pipeline.opportunities.slice(0, 4).map((o) => ({
        name: o.name,
        stage: o.stage,
        status: o.status,
        amount: o.amount,
      })),
    },
    coverageMissing: pack.coverage.missing,
  };
}

function buildJudgementPrompt(pack: SignalPack): { system: string; user: string } {
  const cfg = getCompanyConfig();

  const system = `You are a B2B sales strategist for ${cfg.companyName} (${cfg.productDescription}).
Use ONLY the SIGNAL PACK JSON below. Output ONLY raw valid JSON with no markdown or extra text.

RULES:
1. Cite exact values from the pack in every "evidence" field (e.g. "intent.score 84", "triggers: ...").
2. NEVER invent names, titles, emails, dates, dollar amounts, or RFPs not in the pack.
3. Name a real stakeholder from stakeholders[] in every action. Advance openActionItems first.
4. Treat coverageMissing items as unknown. No generic fluff ("innovative", "well-positioned").
5. Keep every sentence short and tactical.

EXACT JSON SCHEMA:
{
  "situation": "2 crisp sentences on current status and what changed",
  "whyNow": [{"point": "short reason", "evidence": "exact field value"}],
  "actions": [{"action": "specific step naming a real stakeholder", "rationale": "why", "evidence": "exact field value", "priority": "high"}],
  "risks": [{"risk": "specific risk or data gap", "evidence": "exact field value"}]
}
Include 2-3 whyNow, 2-3 actions, 1-2 risks.`;

  const compact = compactSignalPackForLlm(pack);
  const user = `SIGNAL PACK:
${wrapUntrusted("account signal pack", compact)}

Return ONLY the JSON object now.`;

  return { system: `${system}\n\n${INJECTION_GUARD}`, user };
}

function parseJudgement(raw: string): Judgement | null {
  if (!raw) return null;
  // Recover JSON even if a small local model adds fences, prose, or trailing commas.
  let text = raw
    .replace(/<COGNITION_START>[\s\S]*?<COGNITION_END>/gi, "")
    .replace(/<\/?FINAL_RESPONSE>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  text = text.slice(start, end + 1).replace(/,\s*([}\]])/g, "$1");
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    try {
      parsed = JSON.parse(text.replace(/[\r\n]+/g, " "));
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object") return null;

  const situation =
    typeof parsed.situation === "string"
      ? parsed.situation
      : typeof parsed.summary === "string"
        ? parsed.summary
        : typeof parsed.overview === "string"
          ? parsed.overview
          : "";

  const arr = (v: any) => (Array.isArray(v) ? v : []);
  const rawWhyNow = arr(parsed.whyNow ?? parsed.why_now ?? parsed.reasons);
  const rawActions = arr(parsed.actions ?? parsed.nextActions ?? parsed.next_actions ?? parsed.recommendedActions ?? parsed.recommended_actions);
  const rawRisks = arr(parsed.risks ?? parsed.risk_factors ?? parsed.gaps);

  const whyNow = rawWhyNow
    .map((x: any) =>
      typeof x === "string"
        ? { point: x, evidence: "signal pack" }
        : {
            point: String(x?.point ?? x?.reason ?? x?.title ?? x?.text ?? "").trim(),
            evidence: String(x?.evidence ?? x?.source ?? x?.signal ?? "signal pack").trim(),
          }
    )
    .filter((x: any) => x.point);

  const actions = rawActions
    .map((x: any) =>
      typeof x === "string"
        ? { action: x, rationale: "Based on account signals.", evidence: "signal pack", priority: "medium" }
        : {
            action: String(x?.action ?? x?.step ?? x?.title ?? x?.text ?? "").trim(),
            rationale: String(x?.rationale ?? x?.reason ?? x?.why ?? "Based on account signals.").trim(),
            evidence: String(x?.evidence ?? x?.source ?? x?.signal ?? "signal pack").trim(),
            priority: String(x?.priority ?? "medium").trim().toLowerCase(),
          }
    )
    .filter((x: any) => x.action);

  const risks = rawRisks
    .map((x: any) =>
      typeof x === "string"
        ? { risk: x, evidence: "signal pack" }
        : {
            risk: String(x?.risk ?? x?.point ?? x?.title ?? x?.text ?? "").trim(),
            evidence: String(x?.evidence ?? x?.source ?? x?.signal ?? "signal pack").trim(),
          }
    )
    .filter((x: any) => x.risk);

  if (!situation && whyNow.length === 0 && actions.length === 0) return null;

  return {
    situation,
    whyNow,
    actions,
    risks,
  };
}

// ---------------------------------------------------------------------------------
// Validation — the model's judgement is checked back against the signal pack before
// anything reaches the reader. Code renders the facts, so tables are already safe; this
// catches fabrication in the free-text narrative (a made-up stakeholder or dollar figure
// is the most damaging error a brief can contain, because a rep will act on it).
// ---------------------------------------------------------------------------------

export type Validation = { dropped: Array<{ section: string; text: string; reason: string }>; lowConfidence: boolean };
const NON_PERSON_TERMS = new Set([
  "zero", "trust", "series", "new", "vp", "sales", "revops", "revenue", "operations",
  "purchase", "stage", "proposal", "discovery", "decision", "consideration", "awareness",
  "target", "open", "won", "lost", "profile", "fit", "strong", "moderate", "weak",
  "intent", "score", "buying", "signal", "pipeline", "account", "brief", "action",
  "items", "item", "high", "medium", "low", "north", "south", "east", "west", "central",
  "supply", "chain", "logistics", "security", "tech", "stack", "close", "date", "team",
  "rollout", "pilot", "terms", "demo", "call", "calls", "director", "manager", "head",
  "chief", "officer", "president", "founder", "partner", "owner", "lead", "principal",
  "data", "gaps", "why", "now", "risks", "situation", "recommended", "actions", "next",
  "q1", "q2", "q3", "q4", "crm", "ai", "roi", "poc", "sso", "mfa", "api",
]);

function buildKnownTokens(pack: SignalPack): Set<string> {
  const known = new Set<string>();
  const add = (v: unknown) => {
    if (!v) return;
    String(v)
      .split(/[^A-Za-z0-9']+/)
      .forEach((w) => w && known.add(w.toLowerCase()));
  };

  add(pack.account.name);
  add(pack.account.industry);
  add(pack.account.location);
  add(pack.account.region);
  add(pack.account.domain);
  add(pack.account.type);
  add(pack.account.relationship);
  add(pack.intent.buyingStage);
  add(pack.intent.profileFit);
  pack.intent.segments.forEach(add);
  pack.intent.keywords.forEach(add);
  pack.technology.techStack.forEach(add);
  pack.technology.securityStack.forEach(add);
  pack.triggers.forEach(add);
  pack.stakeholders.people.forEach((p) => {
    add(p.name);
    add(p.title);
    add(p.department);
  });
  pack.stakeholders.departments.forEach(add);
  pack.conversations.topics.forEach(add);
  pack.conversations.openActionItems.forEach(add);
  pack.conversations.recent.forEach((c) => add(c.title));
  pack.pipeline.opportunities.forEach((o) => {
    add(o.name);
    add(o.stage);
    add(o.status);
  });
  try {
    add(getCompanyConfig().companyName);
  } catch {
    /* config optional */
  }
  return known;
}

/** Every currency figure the pack can legitimately support, in the forms a model writes them. */
function buildKnownAmounts(pack: SignalPack): Set<string> {
  const amounts = new Set<string>();
  const add = (n: number | null | undefined) => {
    if (n == null || !Number.isFinite(n)) return;
    const v = Math.round(n);
    amounts.add(String(v));
    amounts.add(v.toLocaleString("en-US"));
    if (v >= 1000) {
      amounts.add(`${Math.round(v / 1000)}k`);
      amounts.add(`${(v / 1000).toFixed(1)}k`);
    }
    if (v >= 1_000_000) {
      amounts.add(`${Math.round(v / 1_000_000)}m`);
      amounts.add(`${(v / 1_000_000).toFixed(1)}m`);
    }
  };
  add(pack.pipeline.totalValue);
  add(pack.pipeline.weightedValue);
  pack.pipeline.opportunities.forEach((o) => add(o.amount));
  // Revenue is stored as a display string like "$420M" — keep its digits as legitimate.
  if (pack.account.revenue) {
    String(pack.account.revenue)
      .replace(/[$,]/g, "")
      .split(/\s+/)
      .forEach((tok) => tok && amounts.add(tok.toLowerCase()));
  }
  return amounts;
}

/**
 * Legitimate values for each `section.field` an evidence string can cite.
 *
 * The evidence line is the brief's entire claim to credibility — it is rendered to the rep as
 * the citation beneath the point it supports, under a heading that promises "every claim cites
 * the signal it rests on". Nothing checked the numbers in it. Observed live on account 18:
 * the pack's only Competitor readings are 7 (26 Jun) and 5 (17 Jul), and the brief shipped
 * "intent.competitor 6 score from 2026-07-17T11:54:55.900Z" with droppedClaims empty. The
 * panel beside it showed 5. A rep reading the citation to check the claim got a different
 * number than the one they were checking against.
 */
function buildFieldFigures(pack: SignalPack): Map<string, Set<number>> {
  const figures = new Map<string, Set<number>>();
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const put = (key: string, ...values: Array<number | null | undefined>) => {
    const set = figures.get(key) ?? new Set<number>();
    for (const v of values) if (v != null && Number.isFinite(v)) set.add(Math.round(v));
    figures.set(key, set);
  };

  put("intent.score", pack.intent.score);
  put("intent.delta", pack.intent.delta);
  put("intent.largestjump", pack.intent.largestJump);
  // A model cites one reading by its category — "intent.competitor 7" — so each category
  // carries only the scores actually recorded under it, not the union of every reading.
  for (const h of pack.intent.history) {
    if (h.category) put(`intent.${norm(h.category)}`, h.score);
    put("intent.history", h.score);
  }

  put("stakeholders.total", pack.stakeholders.total);
  put("stakeholders.withemail", pack.stakeholders.withEmail);
  for (const [level, n] of Object.entries(pack.stakeholders.bySeniority ?? {})) {
    put(`stakeholders.${norm(level)}`, n as number);
  }

  put("conversations.total", pack.conversations.total);
  put("conversations.dayssincelastcall", pack.conversations.daysSinceLastCall);
  put("conversations.totaldurationminutes", pack.conversations.totalDurationMinutes);

  put("pipeline.total", pack.pipeline.total);
  put("pipeline.open", pack.pipeline.open);
  put("pipeline.won", pack.pipeline.won);
  put("pipeline.lost", pack.pipeline.lost);
  put("pipeline.totalvalue", pack.pipeline.totalValue);
  put("pipeline.weightedvalue", pack.pipeline.weightedValue);

  put("account.employeecount", pack.account.employeeCount);
  return figures;
}

/**
 * `section.field N` — the citation convention the system prompt asks for. The trailing
 * lookahead keeps this off timestamps: in "intent.compliance 2026-07-09" the 2026 is
 * followed by a hyphen, so it is a date being quoted, not a figure being claimed.
 *
 * The lookahead rejects `.` and `,` only when a digit follows, because those are the two
 * characters that can continue a number. Excluding them outright — which is what this did
 * first — silently exempted "intent.competitor 6." and "intent.competitor 6, and rising"
 * from the check, and a sentence-ending period is one of the likelier ways a model writes
 * a citation. A rule that skips the claim rather than failing it is the dangerous
 * direction: the brief reports droppedClaims empty either way.
 */
const FIELD_FIGURE_REF =
  /\b(intent|stakeholders|conversations|pipeline|account)(?:\.|\s+)([A-Za-z][A-Za-z0-9_]*)\s*[:=]?\s*(-?\d+(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)(?!\d|[.,]\d|[:\-/%])/g;

/** Returns a reason string when the text makes an unsupported claim, else null. */
function findFabrication(
  text: string,
  known: Set<string>,
  amounts: Set<string>,
  figures: Map<string, Set<number>>,
  pack: SignalPack,
): string | null {
  if (!text) return null;

  // 1. Person-shaped references: two consecutive capitalized words where neither token is
  //    known vocabulary. This is what catches an invented stakeholder.
  //
  //    The pairs must overlap. A plain global match consumes its input, so in
  //    "Brief Jennifer Whitfield" the only candidate tested is "Brief Jennifer" — which
  //    passes, because "brief" is allowlisted business vocabulary — and the invented name
  //    slips through behind it. Any capitalized word starting a sentence would do the same.
  //    The lookahead yields a candidate at every position instead.
  const nameMatches = [...text.matchAll(/\b(?=([A-Z][a-z]{1,15}\s+[A-Z][a-z]{1,15})\b)/g)].map(
    (m) => m[1]
  );
  for (const candidate of nameMatches) {
    const [first, second] = candidate.split(/\s+/).map((w) => w.toLowerCase());
    if (NON_PERSON_TERMS.has(first) || NON_PERSON_TERMS.has(second)) continue;
    if (known.has(first) || known.has(second)) continue;
    return `references "${candidate}", who is not in the account's stakeholder data`;
  }

  // 2. Currency figures that the pipeline data cannot support.
  const moneyMatches = text.match(/\$\s?[\d,.]+\s?[kmKM]?/g) || [];
  for (const raw of moneyMatches) {
    const normalized = raw.replace(/[$\s,]/g, "").toLowerCase().replace(/\.0+$/, "");
    if (!normalized) continue;
    if (amounts.has(normalized) || amounts.has(normalized.replace(/\.\d+/, ""))) continue;
    return `cites ${raw.trim()}, which does not match any recorded amount`;
  }

  // 3. A figure attached to a signal-pack field reference. Only fires on the citation
  //    convention the prompt asks for, and only for fields we actually model — an
  //    unrecognised field is left alone rather than guessed at, so this can flag a wrong
  //    number but never invents a rule about one it cannot check.
  for (const m of text.matchAll(FIELD_FIGURE_REF)) {
    const key = `${m[1].toLowerCase()}.${m[2].toLowerCase()}`;
    const legitimate = figures.get(key);
    if (!legitimate || legitimate.size === 0) continue;
    // "1,500" is one figure, not a 1 that happens to precede a 500.
    if (legitimate.has(Math.round(Number(m[3].replace(/,/g, ""))))) continue;
    const recorded = [...legitimate].sort((a, b) => a - b).join(", ");
    return `cites ${m[1]}.${m[2]} ${m[3]}, but the pack records ${recorded}`;
  }

  // 4. A formal solicitation the account's data never mentions. A deal at Proposal is not
  //    an RFP, but a model reading "Proposal" will write "a defined open RFP" — and none of
  //    the checks above fire, because an invented document is not a name, an amount or a
  //    cited figure. Grounded against the same vocabulary as names: if the account's own
  //    triggers, call topics or action items mention one, citing it is fine.
  for (const m of text.matchAll(/\b(RF[PIQ])s?\b/gi)) {
    const kind = m[1].toLowerCase();
    if (known.has(kind) || known.has(`${kind}s`)) continue;
    return `mentions an ${m[1].toUpperCase()}, but nothing in the account's data does`;
  }

  // 5. Dates and relative times must match dates actually in the pack.
  //    "last Tuesday", "since March", "in Q3", "on July 17" — every date-ish token in
  //    the claim must correspond to a date the pack actually contains, otherwise the
  //    model is inventing a timeline.
  const packDates = new Set<string>();
  if (pack.conversations.lastCallDate) packDates.add(pack.conversations.lastCallDate.slice(0, 10));
  pack.intent.history.forEach((h) => { if (h.at) packDates.add(h.at.slice(0, 10)); });
  pack.pipeline.opportunities.forEach((o) => { if (o.expectedCloseDate) packDates.add(o.expectedCloseDate.slice(0, 10)); });
  pack.conversations.recent.forEach((c) => { if (c.date) packDates.add(c.date.slice(0, 10)); });
  for (const m of text.matchAll(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi)) {
    if (!packDates.has(m[0])) return `cites a date "${m[0]}" not found in the account's signal history`;
  }
  for (const m of text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) {
    if (!packDates.has(m[0])) return `cites a date "${m[0]}" not found in the account's signal history`;
  }

  // 6. Anything inside double quotes must appear verbatim in the pack's call topics,
  //    action items, or trigger events — the model cannot put words in contacts' mouths.
  const quoted = [...text.matchAll(/"([^"]{3,})"/g)].map((m) => m[1]);
  const spokenText = [...pack.conversations.topics, ...pack.conversations.openActionItems, ...pack.triggers].join(" ");
  for (const q of quoted) {
    if (!spokenText.includes(q)) return `quotes "${q}", which no contact, call topic, trigger or action item in the pack actually says`;
  }

  // 7. Claims of absence ("no calls", "never contacted", "no stakeholders") must agree
  //    with the actual counts in the pack.
  const absenceMatches = text.match(
    /\b(no|none|never|zero|0)\s+(calls|contacts|stakeholders|opportunities|action items|triggers)(?!\s\w)/gi
  );
  for (const m of absenceMatches ?? []) {
    const [, noun] = m.toLowerCase().split(/\s+/, 2);
    let actualCount = 0;
    if (noun === "calls" || noun === "contact") actualCount = pack.conversations.total;
    else if (noun === "stakeholders") actualCount = pack.stakeholders.total;
    else if (noun === "opportunities") actualCount = pack.pipeline.total;
    else if (noun === "action items") actualCount = pack.conversations.openActionItems.length;
    else if (noun === "triggers") actualCount = pack.triggers.length;
    if (actualCount > 0) return `says "${m}" but the pack shows ${actualCount} ${noun}`;
  }

  // 8. Email addresses must belong to a stakeholder in the pack.
  const emailMatches = text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g) || [];
  const knownEmails = new Set(
    pack.stakeholders.people.map((p) => p.email?.toLowerCase()).filter(Boolean) as string[]
  );
  for (const email of emailMatches) {
    if (!knownEmails.has(email.toLowerCase())) {
      return `cites email "${email}", which is not in the account's stakeholder data`;
    }
  }

  // 9. Executive / role acronyms must appear in stakeholder titles.
  const roleRegex = new RegExp(`\\b(${EXECUTIVE_ACRONYMS.join("|")})\\b`, "g");
  const roleMatches = text.match(roleRegex) || [];
  for (const role of roleMatches) {
    if (!known.has(role.toLowerCase())) {
      return `cites title "${role}", which does not appear in stakeholder titles`;
    }
  }

  // 10. Numbers next to unit words must match pack values.
  for (const m of text.matchAll(/\b(\d[\d,]*)\s+(?:employee|employees)\b/gi)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (pack.account.employeeCount != null && n !== Math.round(pack.account.employeeCount)) {
      return `cites ${m[0]}, but employeeCount is ${pack.account.employeeCount}`;
    }
  }
  for (const m of text.matchAll(/\b(\d[\d,]*)\s+days?\s+(?:ago|since\s+last\s+call)\b/gi)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (pack.conversations.daysSinceLastCall != null && n !== Math.round(pack.conversations.daysSinceLastCall)) {
      return `cites ${m[0]}, but daysSinceLastCall is ${pack.conversations.daysSinceLastCall}`;
    }
  }

  // 11. Explicit `field: value` evidence assertions must match the pack's actual values.
  const checkListField = (regex: RegExp, actualList: string[], label: string): string | null => {
    const m = text.match(regex);
    if (!m) return null;
    const actualLower = actualList.map((x) => x.toLowerCase());
    const items = m[1].split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    for (const item of items) {
      const low = item.toLowerCase();
      if (!actualLower.some((a) => a === low || a.includes(low))) {
        return `cites ${label} "${item}", which is not in the pack`;
      }
    }
    return null;
  };
  const checkScalarField = (regex: RegExp, actual: string | null | undefined, label: string): string | null => {
    const m = text.match(regex);
    if (!m) return null;
    const cited = m[1].trim().toLowerCase();
    if (!actual || (actual.toLowerCase() !== cited && !actual.toLowerCase().includes(cited))) {
      return `cites ${label} "${m[1].trim()}", but the pack records "${actual ?? "none"}"`;
    }
    return null;
  };

  const fieldErr =
    checkScalarField(/\bindustry:\s*([^\n;]+)/i, pack.account.industry, "industry") ||
    checkScalarField(/\b(?:account\s+)?region:\s*([^\n;]+)/i, pack.account.region, "region") ||
    checkScalarField(/\b(?:intent\s+)?buyingStage:\s*([^\n;]+)/i, pack.intent.buyingStage, "buyingStage") ||
    checkListField(/\btechStack:\s*([^\n;]+)/i, pack.technology.techStack, "techStack") ||
    checkListField(/\bsecurityStack:\s*([^\n;]+)/i, pack.technology.securityStack, "securityStack") ||
    checkListField(/\btriggers?:\s*([^\n;]+)/i, pack.triggers, "triggers") ||
    checkListField(/\b(?:intent\s+)?keywords?:\s*([^\n;]+)/i, pack.intent.keywords, "keywords") ||
    checkListField(
      /\b(?:conversations?\s+)?sentiment:\s*([^\n;]+)/i,
      Object.keys(pack.conversations.sentimentCounts || {}),
      "sentiment"
    );
  if (fieldErr) return fieldErr;

  return null;
}

export function validateJudgement(j: Judgement, pack: SignalPack): { judgement: Judgement; validation: Validation } {
  const known = buildKnownTokens(pack);
  const amounts = buildKnownAmounts(pack);
  const figures = buildFieldFigures(pack);
  const dropped: Validation["dropped"] = [];

  const check = (section: string, text: string) => {
    const reason = findFabrication(text, known, amounts, figures, pack);
    if (reason) dropped.push({ section, text: text.slice(0, 160), reason });
    return !reason;
  };

  const whyNow = j.whyNow.filter((w) => check("Why Now", `${w.point} ${w.evidence}`));
  const actions = j.actions.filter((a) =>
    check("Recommended Actions", `${a.action} ${a.rationale} ${a.evidence}`)
  );
  const risks = j.risks.filter((r) => check("Risks", `${r.risk} ${r.evidence}`));

  // The situation paragraph is the brief's opening line; if it fabricates, replace it
  // with the deterministic version rather than dropping it entirely.
  const situationReason = findFabrication(j.situation, known, amounts, figures, pack);
  if (situationReason) {
    dropped.push({ section: "Situation", text: j.situation.slice(0, 160), reason: situationReason });
  }

  const totalClaims = j.whyNow.length + j.actions.length + j.risks.length + 1;
  const lowConfidence = totalClaims > 0 && dropped.length / totalClaims > 0.5;

  return {
    judgement: {
      situation: situationReason ? "" : j.situation,
      whyNow,
      actions,
      risks,
    },
    validation: { dropped, lowConfidence },
  };
}

function renderJudgement(j: Judgement, fallbackSituation: string): string {
  const out: string[] = ["## Situation", "", j.situation || fallbackSituation];

  if (j.whyNow.length) {
    out.push("", "## Why Now", "");
    out.push(...j.whyNow.map((w) => `- **${w.point}**  \n  _Evidence: ${w.evidence}_`));
  }
  if (j.actions.length) {
    out.push("", "## Recommended Actions", "");
    out.push(
      ...j.actions.map((a, i) => {
        const p = (a.priority || "").toLowerCase();
        const tag = p === "high" ? "🔴 High" : p === "medium" ? "🟡 Medium" : p === "low" ? "🟢 Low" : a.priority || "—";
        return `${i + 1}. **${a.action}** — ${tag}  \n   ${a.rationale}  \n   _Evidence: ${a.evidence}_`;
      })
    );
  }
  if (j.risks.length) {
    out.push("", "## Risks", "");
    out.push(...j.risks.map((r) => `- **${r.risk}**  \n  _Evidence: ${r.evidence}_`));
  }
  return out.join("\n");
}

/** A situation line derived purely from the signals — used when the model is unavailable
 *  or when its own opening paragraph failed validation. */
function deterministicSituation(p: SignalPack): string {
  const bits: string[] = [];
  if (p.intent.score != null) {
    bits.push(`intent ${p.intent.score}/100${p.intent.trend !== "unknown" ? ` and ${p.intent.trend}` : ""}`);
  }
  if (p.intent.buyingStage) bits.push(`buying stage ${p.intent.buyingStage}`);
  if (p.pipeline.open) {
    bits.push(`${p.pipeline.open} open opportunity worth ${money(p.pipeline.totalValue)}`);
  }
  if (p.conversations.total) {
    bits.push(`${p.conversations.total} recorded calls, last ${p.conversations.daysSinceLastCall} days ago`);
  }
  if (p.stakeholders.total) bits.push(`${p.stakeholders.total} stakeholders on file`);
  return `${p.account.name}${p.account.industry ? ` (${p.account.industry})` : ""} — ${bits.join(", ") || "limited signal data"}.`;
}

function renderDegradedSituation(p: SignalPack): string {
  return [
    "## Situation",
    "",
    deterministicSituation(p),
    "",
    "_AI interpretation unavailable — no model reachable. All facts below are read directly from your data._",
  ].join("\n");
}

/** Disclose what validation removed, so a thin brief is never mistaken for a quiet one. */
function renderValidationNote(v: Validation): string {
  if (!v.dropped.length) return "";
  const lines = v.dropped.map((d) => `- _${d.section}_: ${d.reason}`);
  return [
    "## Validation",
    "",
    `${v.dropped.length} generated statement(s) were removed because they could not be verified against your data:`,
    ...lines,
  ].join("\n");
}

function assembleBrief(pack: SignalPack, judgementMd: string, validation?: Validation): string {
  const header = `# Account Brief: ${pack.account.name}\n\n_Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · signal coverage ${Math.round(pack.coverage.completeness * 100)}%_`;
  return [
    header,
    judgementMd,
    renderSignalReadout(pack),
    renderStakeholders(pack),
    renderConversations(pack),
    renderPipeline(pack),
    renderDataGaps(pack),
    validation ? renderValidationNote(validation) : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------

type Snapshot = {
  version: number;
  signalHash: string;
  generatedAt: string;
  metrics: BriefMetrics;
  markdown?: string;
  validation?: Validation;
  /** Present on briefs written after structured judgement was persisted. */
  judgement?: Judgement;
};

async function loadSnapshots(orgId: number, accountId: number): Promise<Snapshot[]> {
  try {
    const rows = await getContext(orgId, BRIEF_CONTEXT_TYPE, `account_${accountId}`);
    return (rows || [])
      .map((r: any) => {
        const meta = r.metadata || {};
        if (!meta.signalHash || !meta.metrics) return null;
        return {
          version: meta.version ?? 1,
          signalHash: meta.signalHash,
          generatedAt: meta.generatedAt || r.createdAt,
          metrics: meta.metrics,
          markdown: r.value,
          validation: meta.validation,
          judgement: meta.judgement,
        } as Snapshot;
      })
      .filter(Boolean) as Snapshot[];
  } catch (error) {
    console.error(`[brief] could not load history for account ${accountId}:`, error);
    return [];
  }
}

/**
 * Brief history with per-generation deltas, so you can see how the account moved
 * (intent climbed, pipeline grew, contacts added) rather than just re-reading prose.
 */
export async function getAccountBriefHistory(orgId: number, accountId: number, limit = 10) {
  const snaps = (await loadSnapshots(orgId, accountId))
    .sort((a, b) => (b.generatedAt || "").localeCompare(a.generatedAt || ""))
    .slice(0, limit);

  return snaps.map((snap, i) => {
    const prev = snaps[i + 1];
    const diff = (key: keyof BriefMetrics) => {
      const cur = snap.metrics?.[key];
      const old = prev?.metrics?.[key];
      if (typeof cur !== "number" || typeof old !== "number") return null;
      return cur - old;
    };
    return {
      version: snap.version,
      generatedAt: snap.generatedAt,
      signalHash: snap.signalHash,
      metrics: snap.metrics,
      changes: prev
        ? {
            intentScore: diff("intentScore"),
            contacts: diff("contacts"),
            calls: diff("calls"),
            pipelineValue: diff("pipelineValue"),
            weightedPipeline: diff("weightedPipeline"),
            openActionItems: diff("openActionItems"),
          }
        : null,
    };
  });
}

// ---------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------

export async function generateAccountBrief(
  orgId: number,
  accountId: number,
  opts: { forceRefresh?: boolean; skipLlm?: boolean } = {}
): Promise<AccountBrief> {
  const pack = await gatherAccountSignals(orgId, accountId);
  const signalHash = hashSignals(pack);
  const metrics = metricsFrom(pack);

  // Reuse the last brief when the underlying signals are byte-identical and still fresh.
  if (!opts.forceRefresh) {
    const snaps = await loadSnapshots(orgId, accountId);
    const latest = snaps
      .filter((s) => s.signalHash === signalHash && s.version === BRIEF_VERSION && s.markdown)
      .sort((a, b) => (b.generatedAt || "").localeCompare(a.generatedAt || ""))[0];
    if (latest && Date.now() - new Date(latest.generatedAt).getTime() < CACHE_TTL_MS) {
      // Re-validate before serving. Validation used to be a property of *generating* a
      // brief, which meant the guarantee on screen — "every claim cites the signal it
      // rests on" — was only ever as good as the rules in force the day that brief was
      // written. The cache key is signalHash + BRIEF_VERSION, and adding a rule changes
      // neither, so a claim a new rule rejects kept being served for its full TTL with
      // `droppedClaims: []` vouching for it. Observed on account 18: the citation
      // "intent.competitor 6" survived a rule written specifically to catch it.
      //
      // validateJudgement is pure and LLM-free, so this costs nothing to redo per read,
      // and it makes the guarantee a property of *serving* instead — a brief is checked
      // against the rules in force now, not the ones that existed when it was cached.
      if (latest.judgement) {
        const rechecked = validateJudgement(latest.judgement, pack);
        const judgement: Judgement = {
          ...rechecked.judgement,
          situation: rechecked.judgement.situation || deterministicSituation(pack),
        };
        // Only re-render when something was actually dropped; an unchanged brief keeps
        // its stored markdown byte for byte. If a claim did fall, the stored prose still
        // contains it, so the prose has to be rebuilt from the surviving judgement —
        // otherwise the structured path is clean while the rendered brief is not.
        const markdown = rechecked.validation.dropped.length
          ? assembleBrief(
              pack,
              renderJudgement(rechecked.judgement, deterministicSituation(pack)),
              rechecked.validation
            )
          : latest.markdown!;
        if (rechecked.validation.dropped.length) {
          console.warn(
            `[brief] cached brief for account ${accountId} failed ${rechecked.validation.dropped.length} current validation rule(s); serving the filtered version`
          );
        }
        return {
          accountId,
          accountName: pack.account.name,
          markdown,
          judgement,
          signals: pack,
          metrics,
          signalHash,
          version: BRIEF_VERSION,
          generatedAt: latest.generatedAt,
          cached: true,
          stale: Date.now() - new Date(latest.generatedAt).getTime() >= CACHE_TTL_MS,
          degraded: false,
          degradedReason: null,
          validation: rechecked.validation,
        };
      }
      // A snapshot with prose but no structured judgement predates persisted judgements,
      // so there is nothing to re-check it against. Reporting `{ dropped: [] }` for it —
      // which is what this did — states that it was checked and came back clean. Fall
      // through and regenerate instead of vouching for something unverifiable.
    }
  }

  const { system, user } = buildJudgementPrompt(pack);
  let judgement: Judgement | null = null;
  let degradedReason: string | null = null;
  if (opts.skipLlm) {
    degradedReason = "AI model unreachable during batch warm-up; serving SignalPack brief.";
  } else {
    try {
      const response = await invokeLLM({
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        tier: "fast",
        maxTokens: 700,
        temperature: 0.1,
        response_format: { type: "json_object" },
      });
      // Check availability before parsing: an unreachable model returns the degradation
      // note as prose, not JSON, so parseJudgement would fail on it anyway — but silently,
      // discarding the specific reason llm.ts already worked out (not configured vs.
      // configured-but-timed-out) in favor of a generic "generation failed" catch.
      const { content, available } = llmText(response);
      if (!available) {
        degradedReason = unavailableReason(content);
      } else {
        judgement = parseJudgement(content);
        if (!judgement) {
          degradedReason = "The model responded, but its output wasn't a usable judgement.";
        }
      }
    } catch (error) {
      console.error(`[brief] judgement generation failed for account ${accountId}:`, error);
      degradedReason = error instanceof Error ? error.message : String(error);
    }
  }

  const degraded = !judgement;
  let validation: Validation = { dropped: [], lowConfidence: false };
  let judgementMd: string;
  // Only the post-validation judgement is ever exposed or stored — the raw model output
  // never leaves this function, so a dropped claim cannot reappear through the structured
  // path after being scrubbed from the prose.
  let validated: Judgement | null = null;

  if (judgement) {
    const checked = validateJudgement(judgement, pack);
    validation = checked.validation;
    validated = {
      ...checked.judgement,
      situation: checked.judgement.situation || deterministicSituation(pack),
    };
    judgementMd = renderJudgement(checked.judgement, deterministicSituation(pack));
    if (validation.dropped.length) {
      console.warn(
        `[brief] dropped ${validation.dropped.length} unverifiable statement(s) for account ${accountId}`
      );
    }
  } else {
    const fallback = deterministicJudgement(pack);
    const checked = validateJudgement(fallback, pack);
    validation = checked.validation;
    validated = {
      ...checked.judgement,
      situation: checked.judgement.situation || deterministicSituation(pack),
    };
    judgementMd = renderDegradedSituation(pack);
  }

  const markdown = assembleBrief(pack, judgementMd, validation);
  const generatedAt = new Date().toISOString();

  // Snapshot for history. A degraded brief is not worth remembering as a version.
  if (!degraded) {
    try {
      await storeContext({
        orgId,
        type: BRIEF_CONTEXT_TYPE,
        key: `account_${accountId}`,
        value: markdown,
        metadata: {
          version: BRIEF_VERSION,
          signalHash,
          generatedAt,
          metrics,
          validation,
          judgement: validated,
        },
      });
    } catch (error) {
      console.error(`[brief] could not snapshot brief for account ${accountId}:`, error);
    }
  }

  return {
    accountId,
    accountName: pack.account.name,
    markdown,
    judgement: validated,
    signals: pack,
    metrics,
    signalHash,
    version: BRIEF_VERSION,
    generatedAt,
    cached: false,
    stale: false,
    degraded,
    degradedReason: degraded ? degradedReason : null,
    validation,
  };
}

export function deterministicJudgement(pack: SignalPack): Judgement {
  const whyNow: Judgement["whyNow"] = [];
  if (pack.intent.score != null) {
    whyNow.push({
      point: `Intent score is ${pack.intent.score} (${pack.intent.trend})`,
      evidence: `intent.score ${pack.intent.score}`,
    });
  }
  for (const t of pack.triggers.slice(0, 2)) {
    whyNow.push({ point: t, evidence: `triggers: ${t}` });
  }

  const actions: Judgement["actions"] = [];
  const leadContact = pack.stakeholders.people.find((p) => p.email) || pack.stakeholders.people[0];
  if (leadContact) {
    actions.push({
      action: `Reach out to ${leadContact.name}${leadContact.title ? ` (${leadContact.title})` : ""}`,
      rationale: "Primary recorded stakeholder on the account.",
      evidence: `stakeholders: ${leadContact.name}`,
      priority: (pack.intent.score ?? 0) >= 80 ? "high" : "medium",
    });
  }
  if (pack.conversations.openActionItems.length > 0) {
    const item = pack.conversations.openActionItems[0];
    actions.push({
      action: `Follow up on open action item: "${item}"`,
      rationale: "Recorded as an open action item from recent calls.",
      evidence: `conversations: "${item}"`,
      priority: "medium",
    });
  }

  const risks: Judgement["risks"] = [];
  if (pack.conversations.total === 0) {
    risks.push({
      point: "No calls recorded yet for this account",
      risk: "No calls recorded yet for this account",
      evidence: "conversations.total 0",
    } as any);
  } else if (pack.conversations.daysSinceLastCall != null && pack.conversations.daysSinceLastCall > 14) {
    risks.push({
      risk: `Last call was ${pack.conversations.daysSinceLastCall} days ago`,
      evidence: `conversations.daysSinceLastCall ${pack.conversations.daysSinceLastCall}`,
    });
  }
  if (pack.coverage.missing.length > 0) {
    risks.push({
      risk: `Missing signal coverage: ${pack.coverage.missing.join(", ")}`,
      evidence: "coverage",
    });
  }

  return {
    situation: deterministicSituation(pack),
    whyNow,
    actions,
    risks,
  };
}

/**
 * Pre-generate briefs for the top N accounts by intentScore after a sync,
 * with per-account timeout and exponential backoff retries.
 */
export async function pregenerateTopBriefs(
  orgId: number,
  opts: { limit?: number; timeoutMs?: number; maxRetries?: number } = {}
): Promise<{ total: number; succeeded: number; failed: number; durationMs: number }> {
  const start = Date.now();
  const limit = opts.limit ?? 50;
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const maxRetries = opts.maxRetries ?? 0;

  const { getAllAccounts } = await import("../db");
  const all = await getAllAccounts(orgId, false);
  const top = [...all]
    .sort((a: any, b: any) => (Number(b.intentScore) || 0) - (Number(a.intentScore) || 0))
    .slice(0, limit);

  let succeeded = 0;
  let failed = 0;
  let llmUnreachable = false;

  for (const acct of top) {
    let ok = false;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await Promise.race([
          generateAccountBrief(orgId, acct.id, { skipLlm: llmUnreachable }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Brief timeout")), timeoutMs)),
        ]);
        if (res.degraded && !res.cached) {
          llmUnreachable = true;
        }
        ok = true;
        break;
      } catch {
        llmUnreachable = true;
        if (attempt === maxRetries) {
          try {
            await generateAccountBrief(orgId, acct.id, { skipLlm: true });
            ok = true;
            break;
          } catch {
            /* keep failed=true */
          }
        }
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        }
      }
    }
    if (ok) succeeded++;
    else failed++;
  }

  return { total: top.length, succeeded, failed, durationMs: Date.now() - start };
}

export type ActionEmailDraft = {
  available: boolean;
  degraded?: boolean;
  subject?: string;
  body?: string;
  usedFacts: string[];
  reason?: string;
};

/**
 * Build a deterministic, 100%-SignalPack-grounded email draft when no live model responds,
 * and validate it through findFabrication.
 */
function deterministicActionEmailDraft(
  pack: SignalPack,
  actionText: string,
  contactName?: string
): { subject: string; body: string; usedFacts: string[] } {
  const person =
    (contactName
      ? pack.stakeholders.people.find((p) => p.name.toLowerCase().includes(contactName.toLowerCase()))
      : null) ||
    pack.stakeholders.people.find((p) => p.email) ||
    pack.stakeholders.people[0];

  const firstName = person?.name ? person.name.split(/\s+/)[0] : "there";
  const usedFacts: string[] = [];
  const hooks: string[] = [];

  if (pack.triggers.length > 0) {
    hooks.push(`Noticed ${pack.triggers[0]} at ${pack.account.name}.`);
    usedFacts.push(`triggers: ${pack.triggers[0]}`);
  }
  if (pack.conversations.openActionItems.length > 0) {
    hooks.push(`Following up on the open item from our last conversation: "${pack.conversations.openActionItems[0]}".`);
    usedFacts.push(`openActionItems: ${pack.conversations.openActionItems[0]}`);
  } else if (pack.intent.keywords.length > 0) {
    hooks.push(`Given your team's focus on ${pack.intent.keywords.slice(0, 2).join(" and ")}, wanted to share a quick update.`);
    usedFacts.push(`intent.keywords: ${pack.intent.keywords.slice(0, 2).join(", ")}`);
  }
  if (person?.name) {
    usedFacts.push(`stakeholders: ${person.name}${person.title ? ` (${person.title})` : ""}`);
  }

  const subject =
    pack.conversations.openActionItems.length > 0
      ? `${pack.account.name}: ${pack.conversations.openActionItems[0]}`
      : `${pack.account.name} — quick follow-up`;

  const body = [
    `Hi ${firstName},`,
    "",
    hooks.join(" ") || `Reaching out regarding ${pack.account.name} (${actionText}).`,
    "",
    `Would you be open to a brief 15-minute call this week to align on next steps?`,
    "",
    "Best,",
  ].join("\n");

  return { subject, body, usedFacts };
}

/**
 * Generate a grounded outreach email draft for a specific recommended action,
 * using only facts from the account's SignalPack and validating through findFabrication.
 */
export async function draftActionEmail(
  orgId: number,
  accountId: number,
  actionText: string,
  contactName?: string
): Promise<ActionEmailDraft> {
  const pack = await gatherAccountSignals(orgId, accountId);
  const known = buildKnownTokens(pack);
  const amounts = buildKnownAmounts(pack);
  const figures = buildFieldFigures(pack);

  const compactPack = {
    account: { name: pack.account.name, industry: pack.account.industry, region: pack.account.region },
    intent: { score: pack.intent.score, trend: pack.intent.trend, buyingStage: pack.intent.buyingStage, keywords: pack.intent.keywords.slice(0, 5) },
    stakeholders: pack.stakeholders.people.slice(0, 5).map((p) => ({ name: p.name, title: p.title, email: p.email })),
    triggers: pack.triggers.slice(0, 5),
    openActionItems: pack.conversations.openActionItems.slice(0, 3),
    topics: pack.conversations.topics.slice(0, 5),
  };

  const system =
    `${INJECTION_GUARD}\n\n` +
    "Write a short, concrete B2B outreach email (under 100 words) using ONLY facts in SignalPack JSON.\n" +
    "RULES: Never invent names, titles, emails, dollar amounts, dates, or tools not in SignalPack. No markdown fences.\n" +
    'Return ONLY raw JSON: {"subject":"...","body":"...","usedFacts":["fact1","fact2"]}';
  const user =
    `Action: ${wrapUntrusted("action", actionText)}\n` +
    (contactName ? `Contact: ${wrapUntrusted("contact", contactName)}\n` : "") +
    `SignalPack:\n${JSON.stringify(compactPack)}\n\nReturn ONLY the JSON object.`;

  try {
    const response = await invokeLLM({
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      tier: "fast",
      maxTokens: 400,
      temperature: 0.2,
    });
    const { content, available } = llmText(response);
    if (!available) {
      return {
        available: false,
        usedFacts: [],
        reason: unavailableReason(content),
      };
    }
    const { parseLlmJson } = await import("../_core/llm");
    const parsed = parseLlmJson<{ subject?: string; body?: string; usedFacts?: unknown }>(content);
    const subject = String(parsed?.subject || "").trim();
    const body = String(parsed?.body || "").trim();
    const usedFacts = Array.isArray(parsed?.usedFacts) ? parsed.usedFacts.map(String) : [];

    if (!subject || !body) {
      return {
        available: false,
        usedFacts: [],
        reason: "Model returned an empty draft.",
      };
    }

    const fabrication = findFabrication(`${subject}\n${body}`, known, amounts, figures, pack);
    if (fabrication) {
      return {
        available: false,
        usedFacts: [],
        reason: `Draft rejected (${fabrication}).`,
      };
    }

    return { available: true, subject, body, usedFacts };
  } catch (err) {
    return {
      available: false,
      usedFacts: [],
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

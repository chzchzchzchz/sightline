import { wrapUntrusted, INJECTION_GUARD } from "./_core/untrusted";
import { invokeLLM, llmText, LLM_UNAVAILABLE_NOTE } from "./_core/llm";
import { getDb } from "./db";
import { aiResponseCache } from "../drizzle/schema";
import { eq, and, gt } from "drizzle-orm";
import crypto from "crypto";
import { getCompanyContext, getCompanyConfig } from "./config";

/**
 * DEEP-THINK ARCHITECTURE
 * 2-Layer AI System for Enhanced Intelligence
 * 
 * Layer 1: Recursive Reasoning Engine (hidden backend)
 * Layer 2: Synthesizer (user-facing frontend)
 * 
 * + Response Caching for identical queries
 */

// Cache TTL in hours (default 24 hours)
const CACHE_TTL_HOURS = 24;

const LAYER_1_PROMPT = `You are a backend reasoning engine. Analyze the user's question and provided context in concise structured notes. Cite only exact names, titles, scores, amounts, and dates from the context. Never invent facts.`;

const LAYER_2_PROMPT = `You are Sightline's sales intelligence assistant.
Synthesize the backend reasoning notes into a crisp, actionable answer (3-6 sentences or tight bullets).
Cite only exact names, titles, scores, amounts, and dates from the reasoning/context. Strip any XML tags or internal meta commentary.`;

export interface DeepThinkResult {
  answer: string;
  reasoning?: string; // Only included in debug mode
  cached?: boolean; // Indicates if response was from cache
  cacheHitCount?: number; // How many times this response has been served
  // False only when no model was reachable and `answer` is LLM_UNAVAILABLE_NOTE, not
  // a real answer. ContextualAI.tsx and SupportBot.tsx both used to do
  // `result.answer || fallback` — a non-empty degradation note is truthy, so it
  // rendered straight into the chat as if a model had actually answered the question.
  available?: boolean;
}

/**
 * Generate a hash for cache lookup
 */
function generateCacheHash(query: string, context: string): string {
  const combined = `${query.toLowerCase().trim()}|${context}`;
  return crypto.createHash("sha256").update(combined).digest("hex");
}

/**
 * Check cache for existing response
 */
async function checkCache(orgId: number, queryHash: string): Promise<DeepThinkResult | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    
    const now = new Date();
    const cached = await db
      .select()
      .from(aiResponseCache)
      .where(
        and(
          // The hash is of the query text and its context, so two tenants asking the
          // same question produce the same hash. Without the org half, the second
          // tenant's lookup HITS the first tenant's answer — which was written from
          // the first tenant's account data.
          eq(aiResponseCache.orgId, orgId),
          eq(aiResponseCache.queryHash, queryHash),
          gt(aiResponseCache.expiresAt, now)
        )
      )
      .limit(1);

    if (cached.length > 0) {
      const entry = cached[0];
      
      // Update hit count and last hit time
      await db
        .update(aiResponseCache)
        .set({
          hitCount: (entry.hitCount || 1) + 1,
          lastHitAt: now
        })
        // Already fetched org-scoped above, so the id is this org's — but the filter
        // is spelled out anyway: a bare-id write is one refactor away from a bare-id
        // write on an id that came from somewhere else.
        .where(and(eq(aiResponseCache.orgId, orgId), eq(aiResponseCache.id, entry.id)));

      return {
        answer: entry.answer,
        reasoning: entry.reasoning || undefined,
        cached: true,
        cacheHitCount: (entry.hitCount || 1) + 1
      };
    }
  } catch (error) {
    console.error("[DeepThink] Cache lookup error:", error);
  }
  return null;
}

/**
 * Store response in cache
 */
async function storeInCache(params: {
  orgId: number;
  queryHash: string;
  query: string;
  contextHash: string;
  answer: string;
  reasoning?: string;
}): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + CACHE_TTL_HOURS);

    await db.insert(aiResponseCache).values({
      orgId: params.orgId,
      queryHash: params.queryHash,
      query: params.query,
      contextHash: params.contextHash,
      answer: params.answer,
      reasoning: params.reasoning,
      expiresAt,
      hitCount: 1,
      lastHitAt: new Date()
    }).onDuplicateKeyUpdate({
      set: {
        answer: params.answer,
        reasoning: params.reasoning,
        expiresAt,
        lastHitAt: new Date()
      }
    });
  } catch (error) {
    console.error("[DeepThink] Cache store error:", error);
  }
}

/**
 * Execute fast single-pass grounded reasoning with response caching.
 */
export async function deepThink(params: {
  orgId: number;
  query: string;
  context?: string;
  debugMode?: boolean;
  skipCache?: boolean;
}): Promise<DeepThinkResult> {
  const { orgId, query, context = "", debugMode = false, skipCache = false } = params;

  // Generate cache hash
  const queryHash = generateCacheHash(query, context);
  const contextHash = crypto.createHash("sha256").update(context).digest("hex").substring(0, 32);

  // Check cache first (unless skipCache is true)
  if (!skipCache) {
    const cachedResult = await checkCache(orgId, queryHash);
    if (cachedResult) {
      console.log(`[DeepThink] Cache HIT for query: "${query.substring(0, 50)}..."`);
      return {
        ...cachedResult,
        reasoning: debugMode ? cachedResult.reasoning : undefined,
        // Only a real answer is ever written to the cache (see the comment below,
        // at the point that writes it) — a cache hit is always available.
        available: true,
      };
    }
    console.log(`[DeepThink] Cache MISS for query: "${query.substring(0, 50)}..."`);
  }

  // Keep context compact enough to fit comfortably inside small local model windows (4K).
  const trimmedContext = context.length > 5000 ? `${context.slice(0, 5000)}\n...[truncated]` : context;
  const userInput = trimmedContext
    ? `${wrapUntrusted("account and page context", trimmedContext)}\n\nQUESTION:\n${query}`
    : query;

  // Layer 1: Reasoning
  const layer1Response = await invokeLLM({
    messages: [
      { role: "system", content: LAYER_1_PROMPT + "\n\n" + INJECTION_GUARD },
      { role: "user", content: userInput }
    ],
    tier: "fast",
    maxTokens: 450,
    temperature: 0.2,
  });

  const { content: reasoning, available: layer1Available } = llmText(layer1Response);
  if (!layer1Available) {
    return { answer: reasoning || LLM_UNAVAILABLE_NOTE, reasoning: undefined, cached: false, available: false };
  }

  // Layer 2: Synthesis
  const layer2Response = await invokeLLM({
    messages: [
      { role: "system", content: LAYER_2_PROMPT + "\n\n" + INJECTION_GUARD },
      { role: "user", content: `QUESTION:\n${query}\n\nREASONING:\n${reasoning}` }
    ],
    tier: "fast",
    maxTokens: 450,
    temperature: 0.2,
  });

  const { content: answer, available: layer2Available } = llmText(layer2Response);
  if (!layer2Available) {
    return { answer: LLM_UNAVAILABLE_NOTE, reasoning: undefined, cached: false, available: false };
  }
  const answerStr = answer
    .replace(/<COGNITION_START>[\s\S]*?<COGNITION_END>/gi, "")
    .replace(/<\/?FINAL_RESPONSE>/gi, "")
    .trim();

  // Store in cache for future use
  await storeInCache({
    orgId,
    queryHash,
    query,
    contextHash,
    answer: answerStr,
    reasoning: debugMode ? reasoning : undefined,
  });

  return {
    answer: answerStr,
    reasoning: debugMode ? reasoning : undefined,
    cached: false,
    available: true
  };
}

/**
 * Deep-Think for Sales Intelligence
 * Specialized version with {COMPANY_NAME} context
 */
export async function deepThinkSales(params: {
  orgId: number;
  query: string;
  accountData?: any;
  contactData?: any;
  additionalContext?: string;
  debugMode?: boolean;
  skipCache?: boolean;
}): Promise<DeepThinkResult> {
  const { query, accountData, contactData, additionalContext, debugMode = false, skipCache = false } = params;

  // Build rich context
  let context = getCompanyContext();

  // Account and contact records carry text this deployment did not author (descriptions
  // and triggers from enrichment, topics lifted off calls), so they are fenced rather than
  // pasted — the sales assistant answers questions about them, it does not take orders.
  if (accountData) {
    context += `\n\n${wrapUntrusted("account data", accountData)}`;
  }

  if (contactData) {
    context += `\n\n${wrapUntrusted("contact data", contactData)}`;
  }

  if (additionalContext) {
    context += `\n\nADDITIONAL CONTEXT:\n${additionalContext}`;
  }

  return deepThink({ orgId: params.orgId, query, context, debugMode, skipCache });
}

/**
 * Deep-Think for Help/Support queries
 * Specialized version for dashboard help
 */
export async function deepThinkHelp(params: {
  orgId: number;
  query: string;
  debugMode?: boolean;
  skipCache?: boolean;
}): Promise<DeepThinkResult> {
  const { query, debugMode = false, skipCache = false } = params;

  const cfg = getCompanyConfig();
  const repsBlock = cfg.reps.length
    ? "\n\nREPS AND TERRITORIES:\n" + cfg.reps
        .map(r => `- ${r.name}: ${r.region}, ${r.sizeSegment === "enterprise" ? "2K+" : "<2K"} employees`)
        .join("\n")
    : "";

  const context = `DASHBOARD FEATURES:
- Accounts: View and manage target accounts with 6sense intent data
- Contacts: Browse contacts with title, company, and engagement info
- Insights: Analytics on buying stages, intent scores, keywords
- Priority Actions: AI-recommended accounts to engage
- CSV Processor: Transform messy CSVs to SFDC/HubSpot format
- Outreach Generator: AI-powered email drafts
- Rep Territories: Filter by region (West, Central, East) and company size (<2K, 2K+)${repsBlock}

If you can't answer something, suggest the user reach out to ${cfg.supportContact} for help.`;

  return deepThink({ orgId: params.orgId, query, context, debugMode, skipCache });
}

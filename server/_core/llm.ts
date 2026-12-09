import { ENV } from "./env";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: "audio/mpeg" | "audio/wav" | "application/pdf" | "audio/mp4" | "video/mp4";
  };
};

export type MessageContent = string | TextContent | ImageContent | FileContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice =
  | ToolChoicePrimitive
  | ToolChoiceByName
  | ToolChoiceExplicit;

export type ModelTier = "fast" | "standard" | "large";

export type InvokeParams = {
  messages: Message[];
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  temperature?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  /** Optional routing hint for local models: fast (phi3:mini), standard, or large. */
  tier?: ModelTier;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: Role;
      content: string | Array<TextContent | ImageContent | FileContent>;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

const ensureArray = (
  value: MessageContent | MessageContent[]
): MessageContent[] => (Array.isArray(value) ? value : [value]);

const normalizeContentPart = (
  part: MessageContent
): TextContent | ImageContent | FileContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map(part => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility
  if (contentParts.length === 1 && contentParts[0].type === "text") {
    return {
      role,
      name,
      content: contentParts[0].text,
    };
  }

  return {
    role,
    name,
    content: contentParts,
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error(
        "tool_choice 'required' was provided but no tools were configured"
      );
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly"
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

type LLMProvider = {
  url: string;
  apiKey: string;
  model: string;
  isForge: boolean;
  isOpenRouter?: boolean;
  isAnthropic?: boolean;
  isLocal?: boolean;
  localModels?: string[];
};

/**
 * Inspect the prompt, schema, and requested budget to choose the right local model tier:
 * - "fast" (phi3:mini): short chat replies, search interpretation, quick Q&A
 * - "standard" (Qwopus3.5:9b / qwen3.5:9b -> phi3:mini): structured JSON extraction, email drafts, call analysis
 * - "large" (Bonsai 27B -> Qwopus3.5:9b -> phi3:mini): heavy synthesis (account briefs, webinars, bulk insights, deep research)
 */
export function classifyPromptTier(
  params: Pick<
    InvokeParams,
    "messages" | "tier" | "maxTokens" | "max_tokens" | "responseFormat" | "response_format" | "outputSchema" | "output_schema"
  >
): ModelTier {
  if (params.tier) return params.tier;

  const combined = params.messages
    .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "")))
    .join("\n");
  const lower = combined.toLowerCase();
  const maxTok = params.maxTokens ?? params.max_tokens ?? 0;

  const isLargeTask =
    combined.length >= 4500 ||
    maxTok >= 4096 ||
    /\b(deep research|webinar|case study|company brain|comprehensive|full brief|signalpack|multi-account|bulk insights)\b/.test(lower);

  if (isLargeTask) return "large";

  const hasStructuredOutput = Boolean(
    params.responseFormat || params.response_format || params.outputSchema || params.output_schema
  );
  if (hasStructuredOutput || combined.length >= 1600) {
    return "standard";
  }

  return "fast";
}

// Ordered provider chain, tried top to bottom until one answers:
//   1. Anthropic when ANTHROPIC_API_KEY is set.
//   2. OpenAI-compatible hosted endpoint when OPENAI_API_KEY is set.
//   3. OpenRouter when OPENROUTER_API_KEY is set.
//   4. Manus Forge gateway when BUILT_IN_FORGE_API_KEY is set.
//   5. Local models (phi3:mini fast mode when LOCAL_LLM_FORCE_FAST=true, else 3-tier fallback).
const resolveProviders = (tier: ModelTier = "standard"): LLMProvider[] => {
  const providers: LLMProvider[] = [];

  if (ENV.anthropicApiKey && ENV.anthropicApiKey.trim().length > 0) {
    providers.push({
      url: "https://api.anthropic.com/v1/messages",
      apiKey: ENV.anthropicApiKey,
      model: ENV.anthropicModel,
      isForge: false,
      isAnthropic: true,
    });
  }

  if (ENV.openaiApiKey && ENV.openaiApiKey.trim().length > 0) {
    providers.push({
      url: `${ENV.openaiBaseUrl.replace(/\/$/, "")}/chat/completions`,
      apiKey: ENV.openaiApiKey,
      model: ENV.openaiModel,
      isForge: false,
    });
  }

  if (ENV.openrouterApiKey && ENV.openrouterApiKey.trim().length > 0) {
    providers.push({
      url: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: ENV.openrouterApiKey,
      model: ENV.openrouterModel,
      isForge: false,
      isOpenRouter: true,
    });
  }

  if (ENV.forgeApiKey && ENV.forgeApiKey.trim().length > 0) {
    providers.push({
      url:
        ENV.forgeApiUrl && ENV.forgeApiUrl.trim().length > 0
          ? `${ENV.forgeApiUrl.replace(/\/$/, "")}/v1/chat/completions`
          : "https://forge.manus.im/v1/chat/completions",
      apiKey: ENV.forgeApiKey,
      model: "gemini-2.5-flash",
      isForge: true,
    });
  }

  if (ENV.localLlmUrl && ENV.localLlmUrl.trim().length > 0) {
    const baseLocalUrl = `${ENV.localLlmUrl.replace(/\/$/, "")}/chat/completions`;
    const forceFast = ENV.localLlmForceFast || process.env.LOCAL_LLM_FORCE_FAST === "true";

    if (forceFast) {
      const fastModel = (ENV.localLlmFastModel || "phi3:mini").trim();
      providers.push({
        url: baseLocalUrl,
        apiKey: "ollama",
        model: fastModel,
        isForge: false,
        isLocal: true,
        localModels: [fastModel],
      });
    } else {
      if (tier === "large" && ENV.localLlmLargeUrl && ENV.localLlmLargeUrl.trim().length > 0) {
        providers.push({
          url: `${ENV.localLlmLargeUrl.replace(/\/$/, "")}/chat/completions`,
          apiKey: "local",
          model: ENV.localLlmLargeModel,
          isForge: false,
          isLocal: true,
          localModels: [ENV.localLlmLargeModel],
        });
      }

      const tierList =
        tier === "large"
          ? [ENV.localLlmLargeModel, ENV.localLlmModel, ENV.localLlmFastModel]
          : tier === "standard"
            ? [ENV.localLlmModel, ENV.localLlmFastModel]
            : [ENV.localLlmFastModel];

      const deduped = Array.from(new Set(tierList.map((m) => m.trim()).filter(Boolean)));
      providers.push({
        url: baseLocalUrl,
        apiKey: "ollama", // ignored by Ollama; kept non-empty for OpenAI-compatible clients
        model: deduped[0] || ENV.localLlmFastModel,
        isForge: false,
        isLocal: true,
        localModels: deduped,
      });
    }
  }

  return providers;
};

// Hard ceiling on a single request. Without this a rate-limited provider can stall an
// interactive request (an account brief, a chat reply) for minutes.
const REQUEST_TIMEOUT_MS = Number(process.env.LLM_REQUEST_TIMEOUT_MS || 45_000);
const LOCAL_LLM_TIMEOUT_MS = Number(process.env.LLM_LOCAL_TIMEOUT_MS || 45_000);

// OpenRouter's free-tier default (openrouterModel in env.ts) is a comma-separated list
// of THREE models, tried in sequence. Each one gets up to REQUEST_TIMEOUT_MS (45s) by
// default before doFetch's own signal aborts it — three slow-but-not-instantly-failing
// attempts can consume the entire TOTAL_DEADLINE_MS on their own, leaving the local
// Ollama fallback below zero seconds to even attempt a cold model load. Confirmed live:
// with a real local Ollama server running and reachable, two runs still failed with
// "AI is not configured" at exactly the 60s ceiling, because OpenRouter's retry loop
// used the whole budget before Ollama's tier was ever reached. This is a fixed,
// separate cap so the free-tier's own flakiness can't crowd out the "always tried,
// always free" fallback the comment two providers below promises.
const OPENROUTER_REQUEST_TIMEOUT_MS = Number(process.env.LLM_OPENROUTER_REQUEST_TIMEOUT_MS || 12_000);

// Hard ceiling on the WHOLE call, across every provider and fallback model. Per-request
// timeouts alone still stack: three providers that each hang for REQUEST_TIMEOUT_MS add up
// to minutes of dead air. Once this deadline passes we stop trying and degrade.
const TOTAL_DEADLINE_MS = Number(process.env.LLM_TOTAL_DEADLINE_MS || 60_000);

const normalizeResponseFormat = ({
  responseFormat,
  response_format,
  outputSchema,
  output_schema,
}: {
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
}):
  | { type: "json_schema"; json_schema: JsonSchema }
  | { type: "text" }
  | { type: "json_object" }
  | undefined => {
  const explicitFormat = responseFormat || response_format;
  if (explicitFormat) {
    if (
      explicitFormat.type === "json_schema" &&
      !explicitFormat.json_schema?.schema
    ) {
      throw new Error(
        "responseFormat json_schema requires a defined schema object"
      );
    }
    return explicitFormat;
  }

  const schema = outputSchema || output_schema;
  if (!schema) return undefined;

  if (!schema.name || !schema.schema) {
    throw new Error("outputSchema requires both name and schema");
  }

  return {
    type: "json_schema",
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
    },
  };
};

/**
 * The organization this request belongs to, or undefined outside one.
 *
 * Dynamically imported and swallowed: llm.ts is imported by CLI tooling and the connector
 * smoke test, neither of which has a request, an organization, or a database.
 */
async function currentOrgIdSafe(): Promise<number | undefined> {
  try {
    const { currentOrgId } = await import("./org-scope");
    return currentOrgId();
  } catch {
    return undefined;
  }
}

/** Estimate cost in USD for hosted models (0 for local Ollama). */
function estimateCostUsd(provider: LLMProvider, promptTokens: number, completionTokens: number): number {
  if (provider.isLocal || provider.model.endsWith(":free")) return 0;
  if (provider.isAnthropic) {
    return (promptTokens * 0.8 + completionTokens * 4.0) / 1_000_000;
  }
  return (promptTokens * 0.15 + completionTokens * 0.6) / 1_000_000;
}

/** Fire-and-forget. recordUsage never throws; this also never waits. */
async function recordAiCall(
  orgId: number | undefined,
  model: string,
  tokens = 0,
  costUsd = 0
): Promise<void> {
  if (orgId === undefined) return;
  try {
    const { recordUsage } = await import("./entitlements");
    const { getDb } = await import("../db");
    const db = await getDb();
    await recordUsage(db, orgId, "ai_call", model);
    if (tokens > 0) {
      await recordUsage(db, orgId, "ai_tokens", model, Math.round(tokens));
    }
    if (costUsd > 0) {
      await recordUsage(db, orgId, "ai_cost_micros", model, Math.round(costUsd * 1_000_000));
    }
  } catch {
    /* metering must not fail the thing being metered */
  }
}

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  // Metering and the AI-call limit, for whichever organization this request belongs to.
  //
  // Enforced BEFORE the model is called, so an organization over its limit is told so
  // rather than billed for the call that tipped it over. Recorded after, because a call
  // that never happened is not usage.
  //
  // Both halves are best-effort by design: outside a request there is no organization
  // (the CLI, the smoke test, a scheduled job), and a metering failure must never fail
  // the feature being metered — losing a row from an invoice is a far smaller problem
  // than an AI feature that breaks because a usage insert timed out.
  const meteredOrgId = await currentOrgIdSafe();
  if (meteredOrgId !== undefined) {
    const { assertWithinLimit } = await import("./entitlements");
    const { getDb } = await import("../db");
    // Not wrapped in try/catch: assertWithinLimit throws ONLY a LimitExceededError, and
    // that one has to reach the caller. Everything it could fail on internally already
    // fails open inside entitlements.ts.
    await assertWithinLimit(await getDb().catch(() => null), meteredOrgId, "aiCallsPerMonth");
  }

  const tier = classifyPromptTier(params);
  const providers = resolveProviders(tier);

  const {
    messages,
    tools,
    toolChoice,
    tool_choice,
    maxTokens,
    max_tokens,
    temperature,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
  } = params;

  const requestedMaxTokens = maxTokens ?? max_tokens;
  const normalizedMessages = messages.map(normalizeMessage);
  const normalizedToolChoice = normalizeToolChoice(
    toolChoice || tool_choice,
    tools
  );
  const normalizedResponseFormat = normalizeResponseFormat({
    responseFormat,
    response_format,
    outputSchema,
    output_schema,
  });
  const wantsJson =
    normalizedResponseFormat?.type === "json_object" ||
    normalizedResponseFormat?.type === "json_schema";

  // Built per provider: Forge takes a far larger budget and supports strict json_schema,
  // while local SLMs (phi3:mini etc.) need tight max_tokens, low temperature, and plain json_object.
  const payloadFor = (p: LLMProvider, model: string): Record<string, unknown> => {
    if (p.isAnthropic) {
      const systemParts: string[] = [];
      const anthropicMessages: Array<{ role: "user" | "assistant"; content: string }> = [];
      for (const m of normalizedMessages) {
        const text =
          typeof m.content === "string"
            ? m.content
            : Array.isArray(m.content)
              ? m.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")
              : String(m.content ?? "");
        if (m.role === "system") {
          systemParts.push(text);
        } else {
          anthropicMessages.push({
            role: m.role === "assistant" ? "assistant" : "user",
            content: text,
          });
        }
      }
      return {
        model,
        max_tokens: requestedMaxTokens ?? 2048,
        ...(temperature !== undefined ? { temperature } : {}),
        ...(systemParts.length ? { system: systemParts.join("\n\n") } : {}),
        messages: anthropicMessages.length ? anthropicMessages : [{ role: "user", content: "" }],
      };
    }

    const payload: Record<string, unknown> = { model, messages: normalizedMessages };

    if (tools && tools.length > 0) payload.tools = tools;
    if (normalizedToolChoice) payload.tool_choice = normalizedToolChoice;

    if (p.isForge) {
      payload.max_tokens = requestedMaxTokens ?? 32768;
      payload.thinking = { budget_tokens: 128 };
    } else if (p.isLocal) {
      // Keep local SLM outputs fast and bounded so phi3:mini stays snappy in live demos.
      payload.max_tokens = Math.min(requestedMaxTokens ?? 900, 1536);
      payload.temperature = temperature ?? (wantsJson ? 0.1 : 0.25);
    } else {
      payload.max_tokens = requestedMaxTokens ?? 2048;
      if (temperature !== undefined) payload.temperature = temperature;
    }

    if (normalizedResponseFormat) {
      // Smaller models are unreliable with strict json_schema; ask for json_object instead.
      payload.response_format =
        !p.isForge && normalizedResponseFormat.type === "json_schema"
          ? { type: "json_object" }
          : normalizedResponseFormat;
    }

    return payload;
  };

  const deadline = Date.now() + TOTAL_DEADLINE_MS;
  const timeLeft = () => deadline - Date.now();

  const doFetch = (p: LLMProvider, model: string) =>
    fetch(p.url, {
      method: "POST",
      headers: p.isAnthropic
        ? {
            "content-type": "application/json",
            "x-api-key": p.apiKey,
            "anthropic-version": "2023-06-01",
          }
        : {
            "content-type": "application/json",
            authorization: `Bearer ${p.apiKey}`,
            ...(p.isOpenRouter
              ? { "HTTP-Referer": "https://sightline.app", "X-Title": "Sightline" }
              : {}),
          },
      body: JSON.stringify(payloadFor(p, model)),
      // Never wait past the overall deadline, even if the per-request budget is larger.
      // OpenRouter gets a shorter per-attempt cap (see OPENROUTER_REQUEST_TIMEOUT_MS)
      // so its 3-model retry list can't consume the whole deadline before the local
      // Ollama fallback — the last, always-tried tier — ever gets a turn.
      signal: AbortSignal.timeout(
        Math.max(
          1_000,
          Math.min(
            p.isOpenRouter
              ? OPENROUTER_REQUEST_TIMEOUT_MS
              : p.isLocal
                ? LOCAL_LLM_TIMEOUT_MS
                : REQUEST_TIMEOUT_MS,
            timeLeft()
          )
        )
      ),
    });

  let lastError = "";
  let sawForge = false;
  // "Configured" (a URL/key is set) is not the same as "reached" — local Ollama has a
  // default URL even when nothing is running there. Track whether any attempt actually
  // got a response or timed out waiting for one (both mean something was listening) as
  // opposed to failing to connect at all, so the fallback message below can tell "you
  // haven't set anything up" apart from "what's set up isn't responding right now".
  let contactedAnyProvider = false;

  for (const provider of providers) {
    if (provider.isForge) sawForge = true;
    if (timeLeft() <= 0) break;

    // OpenRouter free models rotate through rate limits, so its model setting may be a
    // comma-separated fallback list — try each in order before moving to the next provider.
    const models = provider.isOpenRouter
      ? provider.model.split(",").map((m) => m.trim()).filter(Boolean)
      : provider.isLocal && provider.localModels?.length
        ? provider.localModels
        : [provider.model];

    for (const model of models) {
      if (timeLeft() <= 0) {
        lastError = lastError || `no provider responded within ${TOTAL_DEADLINE_MS}ms`;
        break;
      }
      let response: Response;
      try {
        response = await doFetch(provider, model);
        // One short retry on 429, then move on. Waiting out a long Retry-After here would
        // stall the caller; the next model or provider is almost always faster.
        if (provider.isOpenRouter && response.status === 429) {
          const retryAfter = Math.min(parseInt(response.headers.get("retry-after") || "3"), 5);
          if (retryAfter * 1000 < timeLeft()) {
            await new Promise((r) => setTimeout(r, retryAfter * 1000));
            response = await doFetch(provider, model);
          }
        }
      } catch (err) {
        // Unreachable (connection refused, DNS failure — nothing was ever there) vs timed
        // out (AbortSignal.timeout fired, which only happens once a request is in flight,
        // meaning something accepted the connection and was just slow to answer).
        const e = err as Error;
        if (e?.name === "TimeoutError" || e?.name === "AbortError") contactedAnyProvider = true;
        lastError = `${provider.url}: ${e?.message || "request failed"}`;
        // Previously only the LAST attempt's error ever reached a log — diagnosing "why
        // did this take 48s and fail" meant reproducing the request with curl by hand,
        // one provider at a time, since nothing recorded which of the (up to 4) attempts
        // actually consumed the time or why each one individually failed.
        console.warn(`[llm] ${provider.url} (${model}) failed: ${e?.name || "Error"} – ${e?.message || "request failed"}`);
        continue;
      }

      contactedAnyProvider = true;

      // Body reads can abort too (the timeout signal is still armed). Keep them inside the
      // guarded path so a stalled read falls through to the next provider instead of
      // escaping invokeLLM and crashing the caller.
      try {
        if (response.ok) {
          const rawJson = (await response.json()) as any;
          const result: InvokeResult = provider.isAnthropic
            ? {
                id: rawJson.id || `anthropic_${Date.now()}`,
                created: Math.floor(Date.now() / 1000),
                model: rawJson.model || model,
                choices: [
                  {
                    index: 0,
                    message: {
                      role: "assistant",
                      content: Array.isArray(rawJson.content)
                        ? rawJson.content.map((c: any) => c?.text || "").join("")
                        : "",
                    },
                    finish_reason: rawJson.stop_reason || "stop",
                  },
                ],
                usage: rawJson.usage
                  ? {
                      prompt_tokens: Number(rawJson.usage.input_tokens || 0),
                      completion_tokens: Number(rawJson.usage.output_tokens || 0),
                      total_tokens:
                        Number(rawJson.usage.input_tokens || 0) +
                        Number(rawJson.usage.output_tokens || 0),
                    }
                  : undefined,
              }
            : (rawJson as InvokeResult);

          const promptTokens = result.usage?.prompt_tokens ?? 0;
          const completionTokens = result.usage?.completion_tokens ?? 0;
          const totalTokens = result.usage?.total_tokens ?? promptTokens + completionTokens;
          const costUsd = estimateCostUsd(provider, promptTokens, completionTokens);
          if (totalTokens > 0 || costUsd > 0) {
            console.log(
              `[llm] usage model=${model} tokens=${totalTokens} (in=${promptTokens}, out=${completionTokens}) estCost=$${costUsd.toFixed(6)}`
            );
          }
          // Usage is recorded here, on the success path only. A call that every provider
          // refused is not consumption, and billing a customer for an outage is the
          // fastest way to make them read the invoice line by line.
          void recordAiCall(meteredOrgId, model, totalTokens, costUsd);
          return result;
        }
        lastError = `${provider.url} (${model}): ${response.status} ${response.statusText} – ${await response.text()}`;
        console.warn(`[llm] ${provider.url} (${model}) failed: HTTP ${response.status} ${response.statusText}`);
      } catch (err) {
        lastError = `${provider.url} (${model}): response body read failed – ${(err as Error)?.message}`;
        console.warn(`[llm] ${provider.url} (${model}) failed: response body read failed – ${(err as Error)?.message}`);
        continue;
      }
      // Auth/quota problems affect every model on this provider — stop trying its list.
      if (response.status === 401 || response.status === 403 || response.status === 402) break;
    }
  }

  // Every provider failed. Forge is the only configuration expected to be authoritative,
  // so surface a hard error there; otherwise degrade so AI features never crash the app.
  if (!sawForge) {
    console.error(`[llm] all providers failed. Last error: ${lastError}`);
    return llmUnavailableFallback(normalizedResponseFormat, contactedAnyProvider, lastError);
  }
  throw new Error(`LLM invoke failed: ${lastError}`);
}

/**
 * The text returned when no model could be reached.
 *
 * Exported with a predicate because callers could not previously tell a degraded
 * response from a real one — they took `choices[0].message.content` and passed it
 * on. Content Studio therefore showed a "Content generated" toast, titled the
 * panel "Generated Blog Post", filled it with this apology, and wrote it to the
 * database as a generated asset. Honest text presented as a success is still a lie
 * about what happened.
 */
const LLM_UNAVAILABLE_PREFIX = "AI generation is unavailable right now";

export const LLM_UNAVAILABLE_NOTE =
  `${LLM_UNAVAILABLE_PREFIX}: no API key is set and no local model is reachable. ` +
  "To enable free local AI: install Ollama, run `ollama serve`, then `ollama pull phi3:mini`. " +
  "Or set BUILT_IN_FORGE_API_KEY for hosted AI.";

/**
 * Read an invokeLLM response and say whether it is real output.
 *
 * Every caller in this repo did `response.choices[0].message.content` and passed the
 * result on. Thirteen of fourteen therefore had the same latent bug: with no model
 * reachable, the degradation note below became the account summary, the outreach
 * email, the chat reply — presented as if a model had written it.
 *
 * Use this instead of reaching into `choices`. When `available` is false, say so in
 * whatever way suits the feature; do not render `content` as an answer.
 */
export function llmText(response: InvokeResult): { content: string; available: boolean } {
  const raw = (response as any)?.choices?.[0]?.message?.content;
  const content = typeof raw === "string" ? raw : raw == null ? "" : JSON.stringify(raw);
  return { content, available: content.length > 0 && !isLlmUnavailable(content) };
}

/**
 * Parse JSON out of LLM output that may not be bare JSON.
 *
 * `payloadFor()` above downgrades `response_format: json_schema` to the looser
 * `json_object` for every non-Forge provider — "smaller models are unreliable with
 * strict json_schema". `json_object` mode only guarantees the response CONTAINS valid
 * JSON, not that it IS the entire response with nothing else around it. A model that
 * wraps its answer in a ```json fence, or adds a sentence of preamble before the
 * object, is behaving normally — but every caller in this repo did a bare
 * `JSON.parse(content)`, which throws on both. Confirmed live: tools.generateWebinarContent
 * failed with "wasn't valid JSON" against the exact free-tier chain this app falls back
 * to by default, on a request that had nothing else wrong with it.
 *
 * Tries, in order: the raw text as-is (the common case — this changes nothing for a
 * model that already returns bare JSON), a ```json fenced block, then the outermost
 * {...}/[...] span in the text. If nothing parses, re-runs the plain `JSON.parse` on
 * the original text so the exact same exception a caller's existing catch block
 * expects still fires — this is a wider net, not a replacement error path.
 */
export function parseLlmJson<T = unknown>(text: string): T {
  const trimmed = (text ?? "")
    .replace(/<COGNITION_START>[\s\S]*?<COGNITION_END>/gi, "")
    .replace(/<\/?FINAL_RESPONSE>/gi, "")
    .trim();

  const tryParse = (candidate: string): { ok: true; value: T } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      try {
        const cleaned = candidate.replace(/,\s*([}\]])/g, "$1");
        return { ok: true, value: JSON.parse(cleaned) };
      } catch {
        return { ok: false };
      }
    }
  };

  const direct = tryParse(trimmed);
  if (direct.ok) return direct.value;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const res = tryParse(fenced[1].trim());
    if (res.ok) return res.value;
  }

  const start = trimmed.search(/[{[]/);
  if (start !== -1) {
    const closeChar = trimmed[start] === "{" ? "}" : "]";
    const end = trimmed.lastIndexOf(closeChar);
    if (end > start) {
      const res = tryParse(trimmed.slice(start, end + 1));
      if (res.ok) return res.value;
    }
  }

  return JSON.parse(trimmed);
}

/** True when this text is the degradation note rather than model output. */
export function isLlmUnavailable(text: unknown): boolean {
  if (typeof text !== "string") return false;
  if (text.includes(LLM_UNAVAILABLE_PREFIX)) return true;
  // The JSON form, for callers that asked for structured output.
  try {
    const parsed = JSON.parse(text);
    return parsed?.available === false && typeof parsed?.note === "string";
  } catch {
    return false;
  }
}

/**
 * Read the human-readable reason out of a degradation note, whichever form it's in.
 *
 * `llmText()` only says available/not; callers that want to *show* the reason (not
 * just detect it) need the plain sentence, not the JSON-schema callers' raw
 * `{"available":false,"note":"..."}` string — that's meant for a model to read
 * back, not for a UI to render verbatim.
 */
export function unavailableReason(text: string): string {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.available === false && typeof parsed?.note === "string") return parsed.note;
  } catch { /* not JSON — already plain text */ }
  return text;
}

// Returned when no LLM is available at all (no key + no local Ollama), or when every
// configured provider was tried and failed. Keeps AI features functional-but-honest
// instead of crashing — but the two cases have different remedies (configure something
// vs. retry / check why the configured provider is down), so they get different text.
// A live Ollama that times out under load is not the same problem as no Ollama at all,
// and telling a user with a working setup to go install what they already installed
// sends them chasing a config problem that doesn't exist.
function llmUnavailableFallback(
  responseFormat: { type: string } | undefined,
  contactedAnyProvider: boolean,
  lastError: string
): InvokeResult {
  const note = contactedAnyProvider
    ? `${LLM_UNAVAILABLE_PREFIX}: every configured provider failed to respond` +
      (lastError ? ` — ${lastError}` : "") +
      ". This may be a transient network issue or an overloaded local model; try again shortly."
    : LLM_UNAVAILABLE_NOTE;
  const isJson =
    responseFormat?.type === "json_object" ||
    responseFormat?.type === "json_schema";
  const content = isJson ? JSON.stringify({ available: false, note }) : note;
  return {
    choices: [{ message: { role: "assistant", content } }],
  } as unknown as InvokeResult;
}
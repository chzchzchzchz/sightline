import { describe, it, expect, vi, afterEach } from "vitest";
import { classifyPromptTier, invokeLLM } from "./llm";

describe("3-tier local LLM prompt routing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies short chat prompts as fast", () => {
    expect(
      classifyPromptTier({ messages: [{ role: "user", content: "What accounts are hot today?" }] })
    ).toBe("fast");
  });

  it("classifies structured JSON prompts as standard", () => {
    expect(
      classifyPromptTier({
        messages: [{ role: "user", content: "Extract entities" }],
        responseFormat: { type: "json_object" },
      })
    ).toBe("standard");
  });

  it("classifies heavy brief/research/long prompts as large", () => {
    expect(
      classifyPromptTier({
        messages: [{ role: "user", content: "Run deep research on Northwind Logistics" }],
      })
    ).toBe("large");

    expect(
      classifyPromptTier({
        messages: [{ role: "user", content: "x".repeat(4600) }],
      })
    ).toBe("large");
  });

  it("tries Bonsai 27B -> Qwopus3.5:9b -> phi3:mini on large tier", async () => {
    const modelsTried: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body || "{}"));
      modelsTried.push(body.model);
      if (body.model.includes("Bonsai")) {
        return new Response("not found", { status: 404, statusText: "Not Found" });
      }
      if (body.model.includes("Qwopus")) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "ok from qwopus" } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response("unexpected", { status: 500 });
    });

    const res = await invokeLLM({
      messages: [{ role: "user", content: "Build a comprehensive account brief" }],
    });
    expect(res.choices[0].message.content).toBe("ok from qwopus");
    expect(modelsTried[0]).toContain("Bonsai");
    expect(modelsTried[1]).toContain("Qwopus");
  });
});

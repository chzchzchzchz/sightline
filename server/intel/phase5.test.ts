import { describe, it, expect, vi, beforeEach } from "vitest";
import { appRouter } from "../routers";
import type { TrpcContext } from "../_core/context";

function createAdminContext(orgId = 1): TrpcContext {
  return {
    user: {
      id: 1,
      openId: "admin-user",
      email: "admin@sightline.test",
      name: "Admin User",
      loginMethod: "email",
      role: "admin",
      orgId,
      isApproved: true,
      twoFactorEnabled: false,
      twoFactorSecret: null,
      passwordHash: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    } as any,
    orgId,
    req: { protocol: "https", headers: {}, ip: "127.0.0.1" } as any,
    res: { cookie: vi.fn(), clearCookie: vi.fn() } as any,
  };
}

describe("Phase 5 — Brief utility, feedback, write-back, and pregeneration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("stores and retrieves brief feedback per org", async () => {
    const caller = appRouter.createCaller(createAdminContext(1));
    const res = await caller.intel.submitBriefFeedback({
      accountId: 1,
      section: "actions",
      itemIndex: 0,
      vote: "down",
      reason: "Already contacted yesterday",
    });
    expect(res.ok).toBe(true);

    const feedback = await caller.intel.getBriefFeedback({ accountId: 1 });
    expect(feedback["actions:0"]).toEqual({
      vote: "down",
      reason: "Already contacted yesterday",
    });
  });

  it("keeps Salesforce Task write-back off by default and refuses when disabled", async () => {
    const caller = appRouter.createCaller(createAdminContext(1));
    await caller.intel.setWriteBackSetting({ enabled: false });
    const setting = await caller.intel.getWriteBackSetting();
    expect(setting.enabled).toBe(false);

    const res = await caller.intel.writeBackActionToSalesforce({
      accountId: 1,
      action: "Call champion",
      evidence: "intent.score 92",
    });
    expect(res.ok).toBe(false);
    expect(res.disabled).toBe(true);
  });

  it("surfaces missingWriteScope notice when write-back is enabled without Salesforce credentials", async () => {
    const caller = appRouter.createCaller(createAdminContext(1));
    await caller.intel.setWriteBackSetting({ enabled: true });

    const res = await caller.intel.writeBackActionToSalesforce({
      accountId: 1,
      action: "Call champion",
      evidence: "intent.score 92",
    });
    expect(res.ok).toBe(false);
    expect(res.missingWriteScope).toBe(true);
    await caller.intel.setWriteBackSetting({ enabled: false });
  });

  it("rejects email drafts that fabricate names or amounts", async () => {
    const { draftActionEmail } = await import("./brief");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  subject: "Quick question about your $999,999 deal",
                  body: "Hi Jennifer Whitfield, following up on our call.",
                  usedFacts: ["invented"],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    // Ensure at least one provider URL is tried (local Ollama is default)
    const draft = await draftActionEmail(1, 1, "Follow up with champion");
    expect(draft.available).toBe(false);
    expect(draft.reason).toBeTruthy();
    fetchMock.mockRestore();
  });

  it("pregenerateTop returns summary counts", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const caller = appRouter.createCaller(createAdminContext(1));
    const res = await caller.intel.pregenerateTop({ limit: 2 });
    expect(res.total).toBeLessThanOrEqual(2);
    expect(res.succeeded + res.failed).toBe(res.total);
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
    fetchMock.mockRestore();
  });
});

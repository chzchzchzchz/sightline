import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ORIGINAL = { ...process.env };

/**
 * Every tRPC procedure must be either protected or on an explicit public allowlist.
 * A new publicProcedure added without review is an unintended attack surface — this
 * test forces that review by failing when any public procedure is not on the list.
 *
 * Allowlist (procedures that are intentionally public, no session required):
 *   auth.login, auth.signUp, auth.logout, auth.loginVerify, auth.requestAccess, auth.me
 *   system.health
 *   zapier.webhook (signed webhook)
 *   clayWebhook.receive (signed webhook)
 *   clay.receiveAccount, clay.receiveContact (signed webhooks)
 *   invites.preview, invites.accept (clicked from email links)
 *   tools.getReportByShareId (shared report, public by design)
 *   emailVerification.* (all public entry points)
 */

const PUBLIC_ALLOWLIST = new Set([
  "auth.login",
  "auth.signUp",
  "auth.logout",
  "auth.loginVerify",
  "auth.requestAccess",
  "auth.me",
  "systemRouter.health",
  "zapierRouter.webhook",
  "clayWebhookRouter.receive",
  "clayRouter.receiveAccount",
  "clayRouter.receiveContact",
  "invitesRouter.preview",
  "invitesRouter.accept",
  "toolsRouter.getReportByShareId",
  "emailVerificationRouter.sendVerificationCode",
  "emailVerificationRouter.verifyEmail",
  "emailVerificationRouter.resendVerificationCode",
  "emailVerificationRouter.sendPasswordResetCode",
  "emailVerificationRouter.resetPassword",
]);

describe("tRPC procedure allowlist", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    vi.restoreAllMocks();
  });

  it("every public procedure is on the explicit allowlist", async () => {
    const { collectProcedures } = await import("../inventory");
    const routers = collectProcedures();

    const publicProcedures: string[] = [];
    for (const [routerName, procs] of routers) {
      for (const p of procs) {
        if (p.kind === "public") {
          publicProcedures.push(`${routerName}.${p.name}`);
        }
      }
    }

    const unexpected = publicProcedures.filter((p) => !PUBLIC_ALLOWLIST.has(p));
    expect(unexpected).toEqual([]);
  });
});

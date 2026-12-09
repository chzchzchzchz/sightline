import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ORIGINAL = { ...process.env };

describe("rate limiting and lockout", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    vi.restoreAllMocks();
  });

  it("rate limiter allows requests under the cap", async () => {
    const { rateLimiter } = await import("./security");

    const req: any = { socket: { remoteAddress: "1.2.3.4" }, headers: {}, ip: "1.2.3.4" };
    const res: any = { status: () => res, json: () => res };
    let nextCalled = false;

    // Mock the store to return low counts
    const { getStore } = await import("./shared-store");
    const store = await getStore();
    vi.spyOn(store, "increment").mockResolvedValue(1);

    rateLimiter(req, res, () => {
      nextCalled = true;
    });

    await new Promise((r) => setTimeout(r, 10));
    expect(nextCalled).toBe(true);
  });

  it("login lockout tracks per IP and per account", async () => {
    const { recordFailedLogin, getLoginLockout, clearLoginAttempts } =
      await import("./security");

    const ip = "1.2.3.4";
    const email = "user@example.com";

    // No lockout initially
    const before = await getLoginLockout(ip, email);
    expect(before.locked).toBe(false);

    // Record failures up to the limit
    for (let i = 0; i < 4; i++) {
      await recordFailedLogin(ip, email);
    }
    const beforeLockout = await getLoginLockout(ip, email);
    expect(beforeLockout.locked).toBe(false);

    // 5th failure locks out
    await recordFailedLogin(ip, email);
    const locked = await getLoginLockout(ip, email);
    expect(locked.locked).toBe(true);
    expect(locked.retryAfterSeconds).toBeGreaterThan(0);

    // Different account on same IP is NOT locked
    const otherAccount = await getLoginLockout(ip, "other@example.com");
    expect(otherAccount.locked).toBe(false);

    // Clearing attempts for the locked account clears only that account
    await clearLoginAttempts(ip, email);
    const cleared = await getLoginLockout(ip, email);
    expect(cleared.locked).toBe(false);
  });
});

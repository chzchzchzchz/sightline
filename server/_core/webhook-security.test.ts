import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ORIGINAL = { ...process.env };

describe("webhook security", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    vi.restoreAllMocks();
  });

  it("webhookBodySizeLimit rejects oversized body", async () => {
    const { webhookBodySizeLimit } = await import("./webhook-security");

    let received = 0;
    let destroyed = false;
    let status = 0;
    let jsonBody: any = null;

    const req: any = {
      on: (event: string, handler: any) => {
        if (event === "data") {
          // Simulate chunks exceeding the limit (64KB)
          const big = Buffer.alloc(100 * 1024); // 100KB chunk
          handler(big);
          handler(big);
        } else if (event === "end") {
          handler();
        } else if (event === "error") {
          // ignore
        }
        return req;
      },
      destroy: () => {
        destroyed = true;
      },
    };

    const res: any = {
      status: (code: number) => {
        status = code;
        return res;
      },
      json: (body: any) => {
        jsonBody = body;
      },
    };

    let nextCalled = false;
    webhookBodySizeLimit(req, res, () => {
      nextCalled = true;
    });

    expect(destroyed).toBe(true);
    expect(status).toBe(413);
    expect(jsonBody.error).toBe("Webhook body too large");
    expect(nextCalled).toBe(false);
  });

  it("webhookBodySizeLimit accepts small body", async () => {
    const { webhookBodySizeLimit } = await import("./webhook-security");

    const req: any = {
      on: (event: string, handler: any) => {
        if (event === "data") {
          handler(Buffer.from("small body"));
        } else if (event === "end") {
          handler();
        } else if (event === "error") {
          // ignore
        }
        return req;
      },
    };

    const res: any = {};

    let nextCalled = false;
    webhookBodySizeLimit(req, res, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(true);
    expect(req.body).toBe("small body");
  });

  it("webhookMiddleware rejects missing timestamp", async () => {
    const { webhookMiddleware } = await import("./webhook-security");

    let threw = false;
    try {
      await webhookMiddleware()({
        ctx: {},
        next: async () => ({ ok: true }),
        input: { webhook_secret: "secret", event: "test" },
      } as any);
    } catch (e: any) {
      threw = true;
      expect(e.message).toBe("Webhook timestamp required");
    }
    expect(threw).toBe(true);
  });

  it("webhookMiddleware rejects timestamp outside replay window", async () => {
    const { webhookMiddleware } = await import("./webhook-security");

    const oldTs = Date.now() - 10 * 60 * 1000; // 10 minutes ago

    let threw = false;
    try {
      await webhookMiddleware()({
        ctx: {},
        next: async () => ({ ok: true }),
        input: { webhook_secret: "secret", timestamp: oldTs, event: "test" },
      } as any);
    } catch (e: any) {
      threw = true;
      expect(e.message).toBe("Webhook timestamp outside replay window");
    }
    expect(threw).toBe(true);
  });

  it("webhookMiddleware accepts current timestamp", async () => {
    const { webhookMiddleware } = await import("./webhook-security");

    let nextResult: any = null;
    await webhookMiddleware()({
      ctx: {},
      next: async () => {
        nextResult = { ok: true };
        return nextResult;
      },
      input: { webhook_secret: "secret", timestamp: Date.now(), event: "test" },
    } as any);

    expect(nextResult).toEqual({ ok: true });
  });

  it("webhookMiddleware rejects oversized body", async () => {
    const { webhookMiddleware } = await import("./webhook-security");

    const bigInput = {
      webhook_secret: "secret",
      timestamp: Date.now(),
      event: "test",
      data: { big: "x".repeat(200 * 1024) },
    };

    let threw = false;
    try {
      await webhookMiddleware()({
        ctx: {},
        next: async () => ({ ok: true }),
        input: bigInput,
      } as any);
    } catch (e: any) {
      threw = true;
      expect(e.code).toBe("PAYLOAD_TOO_LARGE");
    }
    expect(threw).toBe(true);
  });
});

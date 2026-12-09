import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ORIGINAL = { ...process.env };

describe("security headers", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL };
    delete process.env.NODE_ENV;
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    vi.restoreAllMocks();
  });

  it("sets nosniff, frame-ancestors, CSP, HSTS in production over HTTPS", async () => {
    process.env.NODE_ENV = "production";

    const { securityHeaders } = await import("./security");

    const headers: Record<string, string> = {};
    const req = {
      protocol: "https",
      headers: { "x-forwarded-proto": "https" },
    } as any;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = String(v);
      },
      getHeader: () => undefined,
      removeHeader: () => undefined,
    } as any;
    let nextCalled = false;
    const next = () => {
      nextCalled = true;
    };

    securityHeaders(req, res, next);

    expect(nextCalled).toBe(true);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    const csp = headers["Content-Security-Policy"];
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("default-src 'self'");
    expect(headers["Strict-Transport-Security"]).toContain("max-age=31536000");
    expect(headers["Strict-Transport-Security"]).toContain("includeSubDomains");
  });

  it("does not set HSTS over plain HTTP", async () => {
    process.env.NODE_ENV = "production";

    const { securityHeaders } = await import("./security");

    const headers: Record<string, string> = {};
    const req = { protocol: "http", headers: {} } as any;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = String(v);
      },
    } as any;

    securityHeaders(req, res, () => {});

    expect(headers["strict-transport-security"]).toBeUndefined();
  });

  it("allows unsafe-inline in dev CSP", async () => {
    process.env.NODE_ENV = "development";

    const { securityHeaders } = await import("./security");

    const headers: Record<string, string> = {};
    const req = { protocol: "http", headers: {} } as any;
    const res = {
      setHeader: (k: string, v: string) => {
        headers[k] = String(v);
      },
    } as any;

    securityHeaders(req, res, () => {});

    const csp = headers["Content-Security-Policy"];
    expect(csp).toContain("'unsafe-inline'");
    expect(csp).toContain("'unsafe-eval'");
  });
});

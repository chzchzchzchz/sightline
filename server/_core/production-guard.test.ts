import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ORIGINAL = { ...process.env };

function resetEnv() {
  process.env = { ...ORIGINAL };
  delete process.env.NODE_ENV;
  delete process.env.DEMO_MODE;
  delete process.env.HOST;
  delete process.env.BIND_HOST;
  delete process.env.ALLOW_PUBLIC_DEMO;
  vi.resetModules();
}

function prodEnv() {
  process.env.NODE_ENV = "production";
  process.env.JWT_SECRET = "P".repeat(48);
  process.env.CREDENTIALS_KEY = Buffer.alloc(32).toString("base64");
  process.env.PUBLIC_BASE_URL = "https://app.example.com";
}

describe("production guard", () => {
  beforeEach(() => {
    resetEnv();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL };
    vi.restoreAllMocks();
  });

  it("refuses DEMO_MODE=true in production", async () => {
    prodEnv();
    process.env.DEMO_MODE = "true";

    const mod = await import("./production-guard");
    expect(() => mod.assertProductionReady()).toThrow(/DEMO_MODE/);
  });

  it("allows DEMO_MODE=true outside production", async () => {
    process.env.NODE_ENV = "development";
    process.env.DEMO_MODE = "true";

    const mod = await import("./production-guard");
    expect(() => mod.assertProductionReadyOrNoop()).not.toThrow();
  });

  it("refuses non-loopback bind without ALLOW_PUBLIC_DEMO", async () => {
    prodEnv();
    process.env.HOST = "0.0.0.0";

    const mod = await import("./production-guard");
    expect(() => mod.assertProductionReady()).toThrow(/ALLOW_PUBLIC_DEMO/);
  });

  it("allows non-loopback bind with ALLOW_PUBLIC_DEMO=true", async () => {
    prodEnv();
    process.env.HOST = "0.0.0.0";
    process.env.ALLOW_PUBLIC_DEMO = "true";

    const mod = await import("./production-guard");
    expect(() => mod.assertProductionReady()).not.toThrow();
  });

  it("allows loopback bind without ALLOW_PUBLIC_DEMO", async () => {
    prodEnv();
    process.env.HOST = "127.0.0.1";

    const mod = await import("./production-guard");
    expect(() => mod.assertProductionReady()).not.toThrow();
  });
});

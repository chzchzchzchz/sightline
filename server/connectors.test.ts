import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import dns from "node:dns/promises";

// The SSRF guard in connectors.ts resolves each webhook hostname via a real DNS
// lookup before posting. Left unmocked, these tests would depend on real network
// access to resolve hooks.slack.com — a hidden dependency the rest of this file
// doesn't have (fetch itself is mocked). Default every hostname to a public-looking
// address; the dedicated SSRF tests below override this per-case.
vi.mock("node:dns/promises", () => ({
  default: { lookup: vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]) },
}));

import { slackNotify, notifyAll, maybeNotifyHotLead, sendWebhook } from "./integrations/connectors";

/**
 * Contract tests for the shared SaaS connectors.
 *
 * These were already sound on the question that mattered: unconfigured returns
 * `{ ok:false, skipped:true }`, a failed request carries its status, and a thrown
 * fetch is caught and returned.
 */

const ORIGINAL = { ...process.env };
let fetchMock: ReturnType<typeof vi.fn>;

const reply = (status = 200, body: unknown = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const NOTIFY_ENV = [
  "SLACK_WEBHOOK_URL",
  "HOT_LEAD_THRESHOLD",
];

beforeEach(() => {
  for (const k of [...NOTIFY_ENV]) delete process.env[k];
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...ORIGINAL };
});

describe("configuration is distinct from failure", () => {
  it("reports unconfigured as skipped, and spends no request", async () => {
    const res = await slackNotify("hello");
    expect(res).toMatchObject({ ok: false, skipped: true });
    expect(res.error).toMatch(/SLACK_WEBHOOK_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a rejected webhook as failed, with the status", async () => {
    // skipped:false is the distinction — a dead webhook URL is not "not set up".
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/services/GONE";
    fetchMock.mockResolvedValue(reply(404));
    const res = await slackNotify("hello");
    expect(res.ok).toBe(false);
    expect(res.skipped).toBeUndefined();
    expect(res.status).toBe(404);
  });

  it("catches a network failure instead of throwing at the caller", async () => {
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/services/x";
    fetchMock.mockRejectedValue(new Error("EAI_AGAIN"));
    const res = await slackNotify("hi");
    expect(res).toMatchObject({ ok: false });
    expect(res.error).toMatch(/EAI_AGAIN/);
  });
});

describe("SSRF guard on caller-supplied webhook URLs", () => {
  // slackNotify/sendWebhook all accept a webhookUrl override from any authenticated
  // (not necessarily admin) user. Without this guard, a rep could point it at an
  // internal service or a cloud metadata endpoint and use ok/status as a reachability
  // oracle.
  it("refuses a literal loopback address without ever calling fetch", async () => {
    const res = await sendWebhook("http://127.0.0.1:8080/admin", {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/private\/internal/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses the cloud metadata address", async () => {
    const res = await sendWebhook("http://169.254.169.254/latest/meta-data/", {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/private\/internal/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses localhost by name", async () => {
    const res = await sendWebhook("http://localhost:5432/", {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/private\/internal/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a hostname that resolves to a private address (DNS rebinding case)", async () => {
    vi.mocked(dns.lookup).mockResolvedValueOnce([{ address: "10.0.0.5", family: 4 }] as any);
    const res = await sendWebhook("https://internal.example.com/hook", {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/private\/internal/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still allows a normal public webhook URL through", async () => {
    fetchMock.mockResolvedValue(reply(200));
    const res = await sendWebhook("https://hooks.slack.com/services/real", { text: "hi" });
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe("notifyAll", () => {
  it("returns a per-channel result rather than one aggregate boolean", async () => {
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/ok";
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(reply(String(url).includes("bad") ? 404 : 200))
    );

    const results = await notifyAll("hot lead");
    expect(results.slack.ok).toBe(true);
    // Not configured is its own state, not a failure.
    expect(results.webhook.skipped).toBe(true);
  });
});

describe("maybeNotifyHotLead", () => {
  it("fires only on the rising edge", async () => {
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/ok";
    fetchMock.mockResolvedValue(reply(200));

    maybeNotifyHotLead("Brightwave", 91, 74); // crossed
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fetchMock.mockClear();
    maybeNotifyHotLead("Brightwave", 93, 91); // already hot — no second ping
    maybeNotifyHotLead("Brightwave", 40, 20); // still cold
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("honours HOT_LEAD_THRESHOLD", async () => {
    process.env.HOT_LEAD_THRESHOLD = "50";
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/ok";
    fetchMock.mockResolvedValue(reply(200));

    maybeNotifyHotLead("Pinnacle", 60, 40);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).text).toMatch(/crossed intent 50/);
  });

  it("logs when every configured channel failed", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/gone";
    fetchMock.mockResolvedValue(reply(404));

    maybeNotifyHotLead("Brightwave", 91, 10);
    await vi.waitFor(() =>
      expect(err).toHaveBeenCalledWith(expect.stringMatching(/every configured channel failed/))
    );
    expect(err.mock.calls[0][0]).toMatch(/slack=404/);
  });

  it("warns, without erroring, when nothing is configured at all", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    maybeNotifyHotLead("Brightwave", 91, 10);
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/no notification channel is configured/))
    );
    expect(err).not.toHaveBeenCalled();
  });

  it("stays quiet when at least one channel delivered", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/ok";
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(reply(String(url).includes("bad") ? 500 : 200))
    );

    maybeNotifyHotLead("Brightwave", 91, 10);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(err).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

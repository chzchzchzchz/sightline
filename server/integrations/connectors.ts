/**
 * Native SaaS connectors — real API clients for the tools a B2B sales team uses.
 * Each is a thin, real HTTP client against the vendor's documented API. They are
 * feature-flagged by env/config: if the relevant key/URL isn't set, the connector
 * reports { ok:false, skipped:true } instead of throwing, so the app runs without them.
 */

import dns from "node:dns/promises";
import net from "node:net";

type Result = { ok: boolean; status?: number; skipped?: boolean; error?: string; id?: string };

// slackNotify/sendWebhook accept a caller-supplied URL — any authenticated (not necessarily
// admin) user's webhookUrl override. Without this, that's a straightforward SSRF: a rep
// could point it at http://169.254.169.254/... (cloud metadata) or an internal-only service
// and use the ok/status response as an oracle for what's reachable on the server's network.
// Resolving the hostname and checking the actual IP (not just the literal string in the URL)
// also blocks the "hostname that DNS-resolves to a private address" bypass a naive string
// check would miss. This is a point-in-time check, not a fully rebinding-proof one — Node's
// fetch does its own resolution after this passes — but it closes the straightforward case,
// which is what every URL here needs.
const BLOCKED_V4 = [
  /^127\./, /^10\./, /^169\.254\./, /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./, /^0\./,
];
function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return BLOCKED_V4.some((re) => re.test(ip));
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    return norm === "::1" || norm.startsWith("fe80:") || norm.startsWith("fc") || norm.startsWith("fd")
      || norm.startsWith("::ffff:127.") || norm.startsWith("::ffff:10.") || norm.startsWith("::ffff:169.254.")
      || norm.startsWith("::ffff:192.168.");
  }
  return false;
}
async function assertPublicUrl(url: string): Promise<void> {
  const { hostname, protocol } = new URL(url);
  if (protocol !== "http:" && protocol !== "https:") throw new Error("Only http(s) webhook URLs are allowed");
  if (hostname === "localhost") throw new Error("Refusing to send a webhook to a private/internal address");
  const literal = net.isIP(hostname) ? hostname : null;
  const addresses = literal ? [literal] : (await dns.lookup(hostname, { all: true })).map((a) => a.address);
  if (addresses.some(isBlockedAddress)) {
    throw new Error("Refusing to send a webhook to a private/internal address");
  }
}

async function post(url: string, body: any, headers: Record<string, string> = {}): Promise<Response> {
  await assertPublicUrl(url);
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

/** Slack — Incoming Webhook (https://api.slack.com/messaging/webhooks). No OAuth. */
export async function slackNotify(text: string): Promise<Result> {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;
  if (!webhookUrl) return { ok: false, skipped: true, error: "SLACK_WEBHOOK_URL not set" };
  try {
    const res = await post(webhookUrl, { text });
    return { ok: res.ok, status: res.status };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

/** Generic outbound webhook (Zapier / Make / n8n / any HTTP endpoint). */
export async function sendWebhook(url: string, payload: any): Promise<Result> {
  if (!url) return { ok: false, skipped: true, error: "no url" };
  try {
    const res = await post(url, payload);
    return { ok: res.ok, status: res.status };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

/**
 * Fan-out: notify every configured chat connector (Slack) plus an optional generic
 * webhook — one event → all your tools.
 */
export async function notifyAll(text: string, webhookUrl?: string): Promise<Record<string, Result>> {
  const [slack, webhook] = await Promise.all([
    slackNotify(text),
    webhookUrl ? sendWebhook(webhookUrl, { text }) : Promise.resolve({ ok: false, skipped: true } as Result),
  ]);
  return { slack, webhook };
}

/**
 * Auto-trigger: when an account's intent score CROSSES the hot threshold
 * (HOT_LEAD_THRESHOLD, default 80), fan out a notification to every configured tool.
 * Fire-and-forget so it never blocks the ingest request. Only fires on the crossing
 * (prev < threshold <= new), so it won't spam on every update.
 */
export function maybeNotifyHotLead(name: string, score?: number | null, prevScore?: number | null): void {
  const threshold = parseInt(process.env.HOT_LEAD_THRESHOLD || "80");
  const s = Number(score) || 0;
  const p = Number(prevScore) || 0;
  if (s < threshold || p >= threshold) return;

  notifyAll(`Hot lead: ${name} crossed intent ${threshold} (now ${s})`)
    .then((results) => {
      const delivered = Object.entries(results).filter(([, r]) => r.ok);
      if (delivered.length) return;

      const configured = Object.entries(results).filter(([, r]) => !r.skipped);
      if (!configured.length) {
        console.warn(
          `[alerts] ${name} crossed intent ${threshold} but no notification channel is configured`
        );
        return;
      }
      console.error(
        `[alerts] ${name} crossed intent ${threshold} and every configured channel failed: ` +
          configured.map(([k, r]) => `${k}=${r.status ?? r.error ?? "failed"}`).join(", ")
      );
    })
    .catch((e) => {
      console.error(`[alerts] hot-lead notification threw for ${name}:`, msg(e));
    });
}

function msg(e: unknown): string { return e instanceof Error ? e.message : "request failed"; }

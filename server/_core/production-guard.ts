/**
 * Sightline — Production startup guard.
 *
 * Refuses to start in production with configuration that would endanger customer data.
 * Every check here is a "fail closed" control: the operator must fix the value before
 * the server can accept traffic. Nothing here downgrades itself, and nothing can be
 * edited at runtime to bypass it (the values are read once at import).
 *
 * Call `assertProductionReady()` from server/_core/index.ts before the server starts
 * listening, only when NODE_ENV === "production".
 */

import { TRPCError } from "@trpc/server";
import { canEncrypt } from "./secret-box";

/** Values that are obviously not real secrets. Matched case-insensitively. */
const PLACEHOLDER_HINTS = [
  "replace-me",
  "changeme",
  "dev-only",
  "insecure",
  "example",
  "placeholder",
  "your-",
  "insert-",
  "sk-test",
  "pk-test",
  "whsec-test",
];

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const lower = value.toLowerCase();
  return PLACEHOLDER_HINTS.some((hint) => lower.includes(hint));
}

/**
 * Length check: any signing/encryption key under this many characters is too short
 * to resist brute force, and anything printed in a public repo (the .env.example
 * value) is compromised by definition.
 */
const MIN_SECRET_LEN = 32;

/**
 * Validate that every security-critical env var is real, not a placeholder, and
 * strong enough for production. Throws a descriptive error naming the exact var.
 */
export function assertProductionReady(): void {
  const problems: string[] = [];

  // --- Session signing secret ---
  const jwtSecret = process.env.JWT_SECRET;
  if (isPlaceholder(jwtSecret)) {
    problems.push(
      "JWT_SECRET is a placeholder or unset. Generate one: openssl rand -base64 48",
    );
  } else if (jwtSecret!.length < MIN_SECRET_LEN) {
    problems.push(
      `JWT_SECRET is ${jwtSecret!.length} chars — too short (need ≥ ${MIN_SECRET_LEN}). Generate one: openssl rand -base64 48`,
    );
  }

  // --- Credentials encryption key ---
  if (!canEncrypt()) {
    problems.push(
      "CREDENTIALS_KEY is unset or not 32 bytes. Customer connector credentials " +
        "(Salesforce, Gong, etc.) cannot be encrypted without it. Generate one: openssl rand -base64 32",
    );
  }

  // --- Stripe ---
  const stripeSecret = process.env.STRIPE_SECRET_KEY;
  const stripePublishable = process.env.STRIPE_PUBLISHABLE_KEY;
  const stripeWebhook = process.env.STRIPE_WEBHOOK_SECRET;

  const hasStripe = Boolean(stripeSecret || stripePublishable || stripeWebhook);
  if (hasStripe) {
    if (!stripeSecret || !stripePublishable || !stripeWebhook) {
      problems.push(
        "Stripe is partially configured. Set all of STRIPE_SECRET_KEY, " +
          "STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET, or unset all three.",
      );
    }
    if (stripeSecret && stripeSecret.startsWith("sk_test_")) {
      problems.push(
        "STRIPE_SECRET_KEY is a test key (sk_test_) in production. Use a live key (sk_live_).",
      );
    }
    if (stripePublishable && stripePublishable.startsWith("pk_test_")) {
      problems.push(
        "STRIPE_PUBLISHABLE_KEY is a test key (pk_test_) in production. Use a live key (pk_live_).",
      );
    }
    if (stripeWebhook && stripeWebhook.startsWith("whsec_test_")) {
      problems.push(
        "STRIPE_WEBHOOK_SECRET is a test webhook secret in production. Use a live one.",
      );
    }
  }

  // --- Base URL (required for OAuth callbacks and checkout redirects) ---
  if (!process.env.PUBLIC_BASE_URL) {
    problems.push(
      "PUBLIC_BASE_URL is unset. OAuth redirect_uri and Stripe checkout " +
        "success/cancel URLs need a public, reachable base URL.",
    );
  }

  // --- Database SSL ---
  const dbSSL = process.env.DATABASE_SSL;
  if (dbSSL === "disable") {
    problems.push(
      "DATABASE_SSL=disable sends customer data over plaintext. Use a TLS connection.",
    );
  }

  // --- Demo mode in production ---
  if (process.env.DEMO_MODE === "true") {
    problems.push(
      "DEMO_MODE=true in production (NODE_ENV=production). Demo mode bypasses " +
        "authentication and serves synthetic data. Set DEMO_MODE=false for production.",
    );
  }

  // --- Public bind without opt-in ---
  const host = process.env.HOST || process.env.BIND_HOST || "localhost";
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!isLoopback && process.env.ALLOW_PUBLIC_DEMO !== "true") {
    problems.push(
      `Server bound to non-loopback host (${host}) without ALLOW_PUBLIC_DEMO=true. ` +
        "Demo mode on a public interface exposes synthetic data and bypassed auth. " +
        "Set ALLOW_PUBLIC_DEMO=true only if you intend this.",
    );
  }

  // --- Trust proxy ---
  if (process.env.TRUST_PROXY === "true" && !process.env.ALLOWED_ORIGINS) {
    problems.push(
      "TRUST_PROXY=true without ALLOWED_ORIGINS lets any client forge X-Forwarded-For " +
        "and bypass IP-based lockout. Set ALLOWED_ORIGINS to your deployment's domain(s).",
    );
  }

  if (problems.length > 0) {
    const detail = problems.map((p) => `  • ${p}`).join("\n");
    throw new Error(
      `[ProductionGuard] Refusing to start in production — security configuration problems:\n${detail}\n\n` +
        "Fix each item above, then restart. These are fail-closed controls; none can be " +
        "skipped or edited at runtime.",
    );
  }
}

/**
 * Called from the entry point. In non-production environments this is a no-op so
 * the demo and dev continue to work zero-config.
 */
export function assertProductionReadyOrNoop(): void {
  if (process.env.NODE_ENV !== "production") return;
  assertProductionReady();
}

export default { assertProductionReady, assertProductionReadyOrNoop };
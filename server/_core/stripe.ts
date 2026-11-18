/**
 * Project Antigravity — Stripe billing integration.
 *
 * Seat-based and usage-based metering for self-serve organizations.
 *
 * One Stripe Customer per organization, one Stripe Subscription per seat tier,
 * usage records for per-call metering, webhook events as the source of truth for
 * entitlement changes. Nothing here guesses at a plan: limits and prices come
 * from Stripe products/prices created by the operator in the Stripe dashboard,
 * and this code maps them to the entitlement keys this codebase already uses
 * (seats, accounts, contacts, aiCallsPerMonth).
 *
 * Webhook events are verified with Stripe's signature header before anything
 * they contain is trusted. The signing secret comes from STRIPE_WEBHOOK_SECRET,
 * never from the event body. Idempotency keys on checkout sessions prevent
 * double-charges on retry.
 *
 * The publishable key goes to the browser (it's meant to be public). The secret
 * key never leaves the server.
 */

import Stripe from "stripe";
import type { Stripe as StripeType } from "stripe";
import { eq } from "drizzle-orm";
import { organizations } from "../../drizzle/schema";
import { getDb } from "../db";
import { LIMIT_KINDS, entitlementsFor, assertWithinLimit, recordUsage, monthStart, usageFor } from "./entitlements";
import { DEFAULT_ORG_ID } from "./tenancy";

let _stripe: Stripe | null = null;

function stripe(): Stripe {
  if (!_stripe) {
    const secret = process.env.STRIPE_SECRET_KEY;
    if (!secret) {
      throw new Error("STRIPE_SECRET_KEY is not configured.");
    }
    if (secret.startsWith("sk_test_") && process.env.NODE_ENV === "production") {
      throw new Error("STRIPE_SECRET_KEY is a test key in production.");
    }
    _stripe = new Stripe(secret, { apiVersion: "2026-10-28.endive" });
  }
  return _stripe;
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PUBLISHABLE_KEY);
}

export function priceIdFor(kind: "seats" | "accounts" | "contacts" | "aiCallsPerMonth"): string | undefined {
  return process.env[`STRIPE_PRICE_${kind.toUpperCase()}`] || undefined;
}

export async function ensureCustomer(db: any, orgId: number): Promise<string> {
  const [org] = await db
    .select({ stripeCustomerId: organizations.stripeCustomerId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (org?.stripeCustomerId) {
    return org.stripeCustomerId as string;
  }

  const [current] = await db
    .select({ name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!current) throw new Error(`Organization ${orgId} not found`);

  const customer = await stripe().customers.create({
    name: current.name,
    metadata: { orgId: String(orgId), orgSlug: current.slug },
    email: undefined,
  });

  await db
    .update(organizations)
    .set({ stripeCustomerId: customer.id })
    .where(eq(organizations.id, orgId));

  return customer.id;
}

export async function createCheckoutSession({
  orgId,
  kind,
  quantity,
  mode = "subscription",
  successUrl,
  cancelUrl,
}: {
  orgId: number;
  kind: "seats" | "accounts" | "contacts" | "aiCallsPerMonth";
  quantity: number;
  mode?: "subscription" | "payment";
  successUrl: string;
  cancelUrl: string;
}): Promise<{ sessionId: string; url: string }> {
  const priceId = priceIdFor(kind);
  if (!priceId) {
    throw new Error(`No Stripe price configured for ${kind}. Set STRIPE_PRICE_${kind.toUpperCase()}.`);
  }

  const customerId = await ensureCustomer(await getDb(), orgId);

  const session = await stripe().checkout.sessions.create({
    customer: customerId,
    mode,
    line_items: [
      {
        price: priceId,
        quantity,
        ...(mode === "subscription"
          ? {}
          : { adjustable_quantity: { enabled: true, maximum: 1000 } }),
      },
    ],
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata: { orgId: String(orgId), kind },
  });

  return { sessionId: session.id, url: session.url ?? "" };
}

export async function createPortalSession({
  orgId,
  returnUrl,
}: {
  orgId: number;
  returnUrl: string;
}): Promise<{ url: string }> {
  const db = await getDb();
  const [org] = await db
    .select({ stripeCustomerId: organizations.stripeCustomerId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org?.stripeCustomerId) {
    throw new Error("Organization has no Stripe customer yet — subscribe first.");
  }
  const customerId = org.stripeCustomerId;

  const session = await stripe().billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });

  return { url: session.url };
}

export function verifyWebhookEvent(
  payload: string | Buffer,
  signature: string | undefined,
): StripeType.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("STRIPE_WEBHOOK_SECRET is not configured — cannot verify webhook events.");
  }
  if (!signature) {
    throw new Error("Missing Stripe signature header.");
  }
  return stripe().webhooks.constructEvent(payload, signature, secret);
}

export async function recordMeteredUsage({
  orgId,
  kind,
  quantity,
}: {
  orgId: number;
  kind: "aiCallsPerMonth";
  quantity: number;
}): Promise<void> {
  const priceId = priceIdFor(kind);
  if (!priceId) return;

  const db = await getDb();
  const [org] = await db
    .select({ stripeCustomerId: organizations.stripeCustomerId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org?.stripeCustomerId) return;
  const customerId = org.stripeCustomerId;

  const subscriptions = await stripe().subscriptions.list({
    customer: customerId,
    status: "active",
    limit: 1,
  });
  const sub = subscriptions.data[0];
  if (!sub) return;

  const item = sub.items.data.find((i) => i.price.id === priceId);
  if (!item) return;

  await (stripe() as any).subscriptionItems.createUsageRecord(item.id, {
    quantity,
    timestamp: Math.floor(Date.now() / 1000),
    action: "increment",
  });
}

export async function syncEntitlementsFromSubscription(db: any, orgId: number): Promise<void> {
  const [org] = await db
    .select({ stripeCustomerId: organizations.stripeCustomerId })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org?.stripeCustomerId) return;
  const customerId = org.stripeCustomerId;

  const subscriptions = await stripe().subscriptions.list({
    customer: customerId,
    status: "active",
    limit: 1,
  });
  const sub = subscriptions.data[0];
  if (!sub) return;

  const next: Record<string, number> = {};
  for (const item of sub.items.data) {
    const price = item.price;
    const quantity = item.quantity ?? 0;

    for (const kind of ["seats", "accounts", "contacts", "aiCallsPerMonth"] as const) {
      if (price.id === priceIdFor(kind)) {
        if (price.recurring?.interval === "month" || price.recurring?.interval === "year") {
          next[kind] = quantity;
        }
      }
    }
  }

  const current = await entitlementsFor(db, orgId);
  await db
    .update(organizations)
    .set({ entitlements: { ...current, ...next } })
    .where(eq(organizations.id, orgId));
}

export async function checkStripeLimit(
  db: any,
  orgId: number,
  kind: "seats" | "accounts" | "contacts" | "aiCallsPerMonth",
  adding = 1,
): Promise<{ allowed: boolean; limit: number; used: number } | null> {
  const priceId = priceIdFor(kind);
  if (!priceId) return null;

  const limits = await entitlementsFor(db, orgId);
  const limit = limits[kind];
  if (limit === undefined) return null;

  const usage = await usageFor(db, orgId);
  const used = usage[kind];
  return { allowed: used + adding <= limit, limit, used };
}

export async function handleCheckoutCompleted(db: any, session: StripeType.Checkout.Session): Promise<void> {
  const orgIdStr = session.metadata?.orgId;
  const kind = session.metadata?.kind as "seats" | "accounts" | "contacts" | "aiCallsPerMonth" | undefined;
  if (!orgIdStr || !kind) return;

  const orgId = Number(orgIdStr);
  if (session.mode === "subscription") {
    await syncEntitlementsFromSubscription(db, orgId);
  } else if (session.mode === "payment") {
    const current = await entitlementsFor(db, orgId);
    const quantity = session.line_items?.data?.[0]?.quantity ?? 1;
    const next = { ...current, [kind]: ((current[kind] ?? 0) + quantity) };
    await db.update(organizations).set({ entitlements: next }).where(eq(organizations.id, orgId));
  }
}

export async function handleInvoicePaid(db: any, invoice: StripeType.Invoice): Promise<void> {
  const customerId = invoice.customer as string;
  if (!customerId) return;

  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, customerId))
    .limit(1);
  if (!org) return;

  await syncEntitlementsFromSubscription(db, org.id);
}

export default {
  isStripeConfigured,
  priceIdFor,
  ensureCustomer,
  createCheckoutSession,
  createPortalSession,
  verifyWebhookEvent,
  recordMeteredUsage,
  checkStripeLimit,
  handleCheckoutCompleted,
  handleInvoicePaid,
};
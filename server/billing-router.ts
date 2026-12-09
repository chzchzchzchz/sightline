/**
 * Sightline — Stripe billing API.
 *
 * Self-serve subscription and metered billing for organizations.
 *
 * Routes:
 *   GET    /billing/status       — subscription status + entitlements vs usage
 *   POST   /billing/checkout     — create a checkout session to subscribe/upgrade
 *   POST   /billing/portal       — create a customer-portal session (self-manage)
 *   POST   /billing/webhook      — Stripe webhook (express route, signature verified)
 *   POST   /billing/meter        — record metered usage (ai calls)
 */

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { webhookBodySizeLimit } from "./_core/webhook-security";
import { router, protectedProcedure, adminProcedure } from "./_core/trpc";
import { getDb } from "./db";
import { organizations } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import type { Stripe as StripeType } from "stripe";
import {
  isStripeConfigured,
  createCheckoutSession,
  createPortalSession,
  verifyWebhookEvent,
  recordMeteredUsage,
  checkStripeLimit,
  handleCheckoutCompleted,
  handleInvoicePaid,
  syncEntitlementsFromSubscription,
} from "./_core/stripe";
import { LIMIT_KINDS, entitlementsFor, usageFor, monthStart, recordUsage } from "./_core/entitlements";
import { assertOrgAllowed } from "./_core/tenancy";
import { DEFAULT_ORG_ID } from "./_core/tenancy";
import { perOrgRateLimiter } from "./_core/security";

/**
 * Billing status: what the org is subscribed to, what they've used, and whether
 * they're over any limit.
 */
export const billingRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => {
    if (!isStripeConfigured()) {
      return {
        configured: false,
        message: "Stripe billing is not configured on this deployment.",
        limits: LIMIT_KINDS,
        usage: await usageFor(await getDb(), ctx.orgId),
        limitsMap: await entitlementsFor(await getDb(), ctx.orgId),
      };
    }

    const db = await getDb();
    if (!db) throw new Error("Database not available");

    const [org] = await db
      .select({ stripeCustomerId: organizations.stripeCustomerId, entitlements: organizations.entitlements })
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);

    const limits = await entitlementsFor(db, ctx.orgId);
    const usage = await usageFor(db, ctx.orgId);

    // Build a per-kind status with Stripe-derived limits.
    const kinds = LIMIT_KINDS.map((k) => ({
      key: k.key,
      label: k.label,
      unit: k.unit,
      limit: limits[k.key],
      used: usage[k.key],
      stripePrice: process.env[`STRIPE_PRICE_${k.key.toUpperCase()}`] ? "configured" : "not-sold",
    }));

    return {
      configured: true,
      hasCustomer: Boolean(org?.stripeCustomerId),
      entitlements: limits,
      usage,
      kinds,
      periodStart: monthStart().toISOString(),
    };
  }),

  /**
   * Create a Stripe Checkout Session to subscribe or add seats.
   * Body: { kind: "seats"|"accounts"|"contacts"|"aiCallsPerMonth", quantity: number }
   */
  checkout: protectedProcedure
    .input(
      z.object({
        kind: z.enum(["seats", "accounts", "contacts", "aiCallsPerMonth"]),
        quantity: z.number().int().min(1).max(10000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!isStripeConfigured()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Stripe billing is not configured on this deployment.",
        });
      }

      // Per-org rate limit: max 20 checkout sessions per 15 minutes per org.
      const store = await (await import("./_core/shared-store")).getStore();
      const checkoutCount = await store.increment(`org-billing-checkout:${ctx.orgId}`, 15 * 60 * 1000);
      if (checkoutCount > 20) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Checkout rate limit exceeded. Please try again later.",
        });
      }

      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const baseUrl = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3333}`;
      const successUrl = `${baseUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${baseUrl}/billing`;

      try {
        const { sessionId, url } = await createCheckoutSession({
          orgId: ctx.orgId,
          kind: input.kind,
          quantity: input.quantity,
          successUrl,
          cancelUrl,
        });
        return { sessionId, url };
      } catch (err) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "Checkout session creation failed",
        });
      }
    }),

  /**
   * Create a Stripe Customer Portal session so the org admin can manage
   * their subscription, payment method, and invoices themselves.
   */
  portal: protectedProcedure.mutation(async ({ ctx }) => {
    if (!isStripeConfigured()) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Stripe billing is not configured on this deployment.",
      });
    }

    // Per-org rate limit: max 30 portal openings per 15 minutes per org.
    const store = await (await import("./_core/shared-store")).getStore();
    const portalCount = await store.increment(`org-billing-portal:${ctx.orgId}`, 15 * 60 * 1000);
    if (portalCount > 30) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Portal rate limit exceeded. Please try again later.",
      });
    }

    const baseUrl = process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3333}`;
    const returnUrl = `${baseUrl}/billing`;

    try {
      const { url } = await createPortalSession({
        orgId: ctx.orgId,
        returnUrl,
      });
      return { url };
    } catch (err) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: err instanceof Error ? err.message : "Portal session creation failed",
      });
    }
  }),

  /**
   * Record metered usage (e.g. an AI call). Called client-side after a billable
   * action completes. Idempotent-ish: Stripe dedupes identical timestamps.
   */
  meter: protectedProcedure
    .input(
      z.object({
        kind: z.enum(["aiCallsPerMonth"]),
        quantity: z.number().int().min(1).max(1000000).default(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      if (isStripeConfigured()) {
        try {
          await recordMeteredUsage({ orgId: ctx.orgId, kind: input.kind, quantity: input.quantity });
          return { recorded: true, stripe: true };
        } catch (err) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: err instanceof Error ? err.message : "Metering failed",
          });
        }
      }

      // Stripe not configured — record locally so the entitlement cap still applies.
      await recordUsage(db, ctx.orgId, input.kind, undefined, input.quantity);
      return { recorded: true, stripe: false };
    }),

  /**
   * Pre-check: would `adding` units of `kind` exceed the Stripe entitlement?
   * Call this before allowing a user to create an account/contact/etc.
   */
  check: protectedProcedure
    .input(
      z.object({
        kind: z.enum(["seats", "accounts", "contacts", "aiCallsPerMonth"]),
        adding: z.number().int().min(1).default(1),
      })
    )
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");

      const stripe = await checkStripeLimit(db, ctx.orgId, input.kind, input.adding);
      const ent = await entitlementsFor(db, ctx.orgId);
      const usage = await usageFor(db, ctx.orgId);

      // Stripe limit takes precedence; fall back to operator-set entitlement.
      const limit = stripe?.limit ?? ent[input.kind];
      const used = usage[input.kind];

      return {
        allowed: stripe?.allowed ?? (ent[input.kind] === undefined || used + input.adding <= (ent[input.kind] ?? 0)),
        limit,
        used,
        adding: input.adding,
      };
    }),
});

/**
 * Express route for Stripe webhooks. Registers in server/_core/index.ts.
 * This is NOT a tRPC procedure because Stripe posts form-encoded signatures
 * and raw bodies, not JSON.
 */
export function registerBillingWebhook(app: any): void {
  app.post("/api/billing/webhook", webhookBodySizeLimit, expressRawBody(), async (req: any, res: any) => {
    const sig = req.headers["stripe-signature"];
    let event: StripeType.Event;

    try {
      event = verifyWebhookEvent(req.body, sig);
    } catch (err) {
      console.error("[Stripe] Webhook signature verification failed:", err);
      res.status(400).send("Webhook signature verification failed");
      return;
    }

    const db = await getDb();
    if (!db) {
      res.status(500).send("Database unavailable");
      return;
    }

    try {
      switch (event.type) {
        case "checkout.session.completed":
          await handleCheckoutCompleted(db, event.data.object as StripeType.Checkout.Session);
          break;
        case "invoice.payment_succeeded":
          await handleInvoicePaid(db, event.data.object as StripeType.Invoice);
          break;
        case "invoice.payment_failed":
          console.warn("[Stripe] Invoice payment failed:", event.data.object.id);
          break;
        case "customer.subscription.deleted":
        case "customer.subscription.updated":
          // Re-sync entitlements whenever the subscription changes.
          const sub = event.data.object as StripeType.Subscription;
          const customerId = sub.customer as string;
          const [org] = await db
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.stripeCustomerId, customerId))
            .limit(1);
          if (org) await syncEntitlementsFromSubscription(db, org.id);
          break;
        default:
          // Unhandled event type — ignore.
          break;
      }

      res.status(200).send("OK");
    } catch (err) {
      console.error("[Stripe] Webhook handler error:", err);
      res.status(500).send("Webhook handler failed");
    }
  });
}

/**
 * Express middleware to capture the raw request body for Stripe signature
 * verification. Stripe signs the raw body, not the parsed JSON.
 */
function expressRawBody() {
  return (req: any, res: any, next: any) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => { data += chunk; });
    req.on("end", () => {
      req.body = data;
      next();
    });
  };
}

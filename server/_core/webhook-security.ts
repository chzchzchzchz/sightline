/**
 * Webhook security: replay window and body size limit for every inbound webhook.
 *
 * Applied BEFORE signature verification so oversized and replayed requests are
 * rejected without touching signature state or doing any business logic.
 */

import type { Request, Response, NextFunction } from "express";
import { TRPCError } from "@trpc/server";

/** Maximum webhook body size: 64 KiB. Stripe events are small; anything larger
 *  is either an attack or a misconfigured sender. */
const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

/** Replay window: a webhook timestamp must be within 5 minutes of now. */
const REPLAY_WINDOW_MS = 5 * 60 * 1000;

/** Applied to express raw-body routes (Stripe). Limits body size before parsing. */
export function webhookBodySizeLimit(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  let received = 0;
  const chunks: Buffer[] = [];
  let responded = false;

  req.on("data", (chunk: Buffer) => {
    if (responded) return;
    received += chunk.length;
    if (received > MAX_WEBHOOK_BODY_BYTES) {
      responded = true;
      req.destroy();
      res.status(413).json({ error: "Webhook body too large" });
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", () => {
    if (responded) return;
    req.body = Buffer.concat(chunks).toString("utf8");
    next();
  });

  req.on("error", () => {
    if (responded) return;
    responded = true;
    res.status(400).json({ error: "Unable to read webhook body" });
  });
}

/** tRPC middleware: replay window + body size for public webhook procedures.
 *  Wrap any public webhook procedure with this to enforce timestamp freshness
 *  and reject oversized bodies. */
export function webhookMiddleware() {
  return (opts: { ctx: any; next: (arg?: { ctx: any }) => any; input: any }) => {
    const { input, next } = opts;

    // Replay window: reject requests older than the window, or with no timestamp.
    const ts = input?.timestamp;
    if (ts === undefined || ts === null) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Webhook timestamp required" });
    }
    const tsMs = typeof ts === "string" ? Number(ts) : ts;
    if (!Number.isFinite(tsMs)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Webhook timestamp invalid" });
    }
    const now = Date.now();
    if (Math.abs(now - tsMs) > REPLAY_WINDOW_MS) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Webhook timestamp outside replay window",
      });
    }

    // Body size: tRPC/Express already parsed via express.json() with its own limit,
    // but this is belt-and-suspenders for the parsed object's serialized size.
    const body = JSON.stringify(input);
    if (body.length > MAX_WEBHOOK_BODY_BYTES) {
      throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Webhook body too large" });
    }

    return next({ ctx: opts.ctx });
  };
}

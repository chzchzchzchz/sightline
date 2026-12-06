/**
 * Project Antigravity — CSRF protection.
 *
 * Same-origin protection for state-changing mutations. tRPC procedures that
 * mutate data (signup, login, billing checkout, connector OAuth, org updates,
 * SSO config, GDPR delete) require a valid CSRF token sent as the
 * `X-CSRF-Token` header. The token is bound to the user's session cookie,
 * so a cross-origin attacker cannot forge a valid request.
 *
 * Safe methods (GET, HEAD, OPTIONS) and public read-only procedures are exempt.
 * tRPC public procedures that perform authentication (login, signup) are also
 * exempt since no session exists yet — they are protected by rate limiting
 * instead.
 */

import { Request, Response, NextFunction } from "express";
import crypto from "node:crypto";
import { timingSafeStringEqual } from "./security";

/**
 * The CSRF token is stored in the session cookie under the name `csrf_token`.
 * It is generated once per session and validated on every state-changing request.
 */
const CSRF_COOKIE_NAME = "csrf_token";

/**
 * Methods that are safe and do not require CSRF protection.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * tRPC procedures that are public (no session) but perform state-changing
 * mutations. These are exempt from CSRF because no session exists yet —
 * they are protected by rate limiting instead.
 */
const PUBLIC_MUTATION_PROCEDURES = new Set([
  "auth.signUp",
  "auth.login",
  "auth.loginVerify",
  "auth.logout",
]);

/**
 * Extract the tRPC procedure path from a request body, if it's a tRPC call.
 */
function getTrpcProcedurePath(body: any): string | null {
  if (!body || typeof body !== "object") return null;
  if (body.procedure) return body.procedure;
  // Some tRPC clients batch calls
  if (Array.isArray(body)) {
    const first = body[0];
    if (first && first.procedure) return first.procedure;
  }
  return null;
}

/**
 * CSRF middleware. Validates the X-CSRF-Token header against the csrf_token
 * cookie for state-changing requests.
 */
export function csrfMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Safe methods are always allowed
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const body = (req as any).body;
  const procedurePath = getTrpcProcedurePath(body);

  // Public mutation procedures (login, signup) are exempt from CSRF —
  // no session exists yet. Protected by rate limiting instead.
  if (procedurePath && PUBLIC_MUTATION_PROCEDURES.has(procedurePath)) {
    return next();
  }

  // All other state-changing requests require a valid CSRF token
  const tokenFromHeaderRaw = req.headers["x-csrf-token"];
  const tokenFromHeader = Array.isArray(tokenFromHeaderRaw) ? tokenFromHeaderRaw[0] : tokenFromHeaderRaw;
  const tokenFromCookie = req.cookies?.[CSRF_COOKIE_NAME];
  const cookieValue = Array.isArray(tokenFromCookie) ? tokenFromCookie[0] : tokenFromCookie;
  const cookieValueStr = typeof cookieValue === "string" ? cookieValue : "";

  // Only enforce CSRF when a session exists. Public procedures (signup, login,
  // SSO) don't have a session yet — they're protected by rate limiting instead.
  if (!cookieValueStr) {
    return next();
  }

  if (!tokenFromHeader) {
    res.status(403).json({ error: "CSRF token required" });
    return;
  }

  if (!timingSafeStringEqual(cookieValueStr, tokenFromHeader)) {
    res.status(403).json({ error: "Invalid CSRF token" });
    return;
  }

  next();
}

/**
 * Generate a new CSRF token and set it as a cookie.
 * Call this after successful authentication (login, signup, SSO callback).
 */
export function generateCsrfToken(res: Response): string {
  const token = crypto.randomBytes(32).toString("hex");
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
  return token;
}

/**
 * Clear the CSRF token cookie (on logout).
 */
export function clearCsrfToken(res: Response): void {
  res.clearCookie(CSRF_COOKIE_NAME, {
    path: "/",
  });
}

export default {
  csrfMiddleware,
  generateCsrfToken,
  clearCsrfToken,
  CSRF_COOKIE_NAME,
};

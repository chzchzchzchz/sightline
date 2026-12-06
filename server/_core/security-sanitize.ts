/**
 * Project Antigravity — Error sanitization.
 *
 * Error messages sent to the client must never leak internal implementation
 * details (stack traces, file paths, database schema, environment variables,
 * etc.). This module provides a helper to sanitize errors before they are
 * returned to the client, while logging the full details server-side.
 */

import { TRPCError } from "@trpc/server";

/**
 * Sanitize an error for client consumption. Returns a safe error message
 * that contains no internal implementation details. The original error is
 * logged server-side for debugging.
 *
 * @param err - The error to sanitize
 * @param logMessage - Optional context to include in the server-side log
 * @returns A safe error object with only a user-facing message
 */
export function sanitizeError(
  err: Error,
  logMessage?: string,
): { message: string; code?: string } {
  // Log the full error server-side for debugging
  if (logMessage) {
    console.error(`[Security] ${logMessage}:`, err);
  } else {
    console.error("[Security]", err);
  }

  // TRPC errors have structured codes and messages that are safe to return
  if (err instanceof TRPCError) {
    return {
      message: err.message,
      code: err.code,
    };
  }

  // For all other errors, return a generic message — never leak the
  // original message, stack trace, or internal details
  return {
    message: "An internal error occurred. Please try again later.",
  };
}

/**
 * Sanitize user input for safe display in HTML. Prevents XSS by encoding
 * HTML special characters.
 */
export function sanitizeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/\//g, "&#x2F;");
}

/**
 * Validate that a string does not contain potentially dangerous content
 * for HTML contexts (script tags, event handlers, etc.).
 */
export function containsDangerousContent(input: string): boolean {
  const dangerousPatterns = [
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
    /<img\b[^>]*onerror\s*=/gi,
    /<svg\b[^>]*onload\s*=/gi,
    /<body\b[^>]*onload\s*=/gi,
    /<div\b[^>]*onclick\s*=/gi,
    /<a\b[^>]*onclick\s*=/gi,
    /<button\b[^>]*onclick\s*=/gi,
    /javascript:/gi,
    /vbscript:/gi,
    /onload\s*=/gi,
    /onerror\s*=/gi,
    /onclick\s*=/gi,
    /onmouseover\s*=/gi,
    /onfocus\s*=/gi,
    /onblur\s*=/gi,
    /onsubmit\s*=/gi,
    /onchange\s*=/gi,
  ];

  return dangerousPatterns.some((pattern) => pattern.test(input));
}

export default {
  sanitizeError,
  sanitizeHtml,
  containsDangerousContent,
};

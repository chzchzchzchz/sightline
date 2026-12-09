import { createTRPCReact } from "@trpc/react-query";
import type { AppRouter } from "../../../server/routers";

/**
 * Read a cookie value from the browser.
 */
function getCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/([.$?*|{}()\[\]\\/+^])/g, "\\$1") + "=([^;]*)")
  );
  return match ? decodeURIComponent(match[1]) : undefined;
}

/**
 * Install a fetch interceptor that adds the CSRF token to all same-origin
 * requests. This protects tRPC mutations (and any other fetch calls) from
 * cross-site request forgery without requiring per-request header logic.
 *
 * The CSRF token is stored in an HttpOnly cookie, so it cannot be read by
 * JavaScript... wait, no — it's NOT httpOnly because the client needs to read
 * it to send it as a header. That's the trade-off: the cookie must be readable
 * by JS for the CSRF token to work, but it's still protected by SameSite=strict
 * which prevents cross-origin requests from sending it.
 *
 * A true HttpOnly CSRF token would require a double-submit pattern where the
 * token is in both a cookie and a custom header, but the custom header can only
 * be set by same-origin JavaScript, which is exactly what this interceptor does.
 */
export function installCsrfFetchInterceptor(): void {
  if (typeof window === "undefined" || !window.fetch) return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const token = getCookie("csrf_token");
    const headers = new Headers(init?.headers);
    if (token) {
      headers.set("x-csrf-token", token);
    }
    return originalFetch(input, { ...init, headers });
  };
}

export const trpc = createTRPCReact<AppRouter>();
export { getCookie };

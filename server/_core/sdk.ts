import { AXIOS_TIMEOUT_MS, COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { ForbiddenError } from "@shared/_core/errors";
import axios, { type AxiosInstance } from "axios";
import { parse as parseCookieHeader } from "cookie";
import type { Request } from "express";
import { SignJWT, jwtVerify } from "jose";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { ENV } from "./env";
import { DEFAULT_ORG_ID } from "./tenancy";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { isWeakSecret, WEAK_SECRET_MESSAGE } from "@shared/weak-secret";
import type {
  ExchangeTokenRequest,
  ExchangeTokenResponse,
  GetUserInfoResponse,
  GetUserInfoWithJwtRequest,
  GetUserInfoWithJwtResponse,
} from "./types/manusTypes";
// Utility function
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export type SessionPayload = {
  openId: string;
  appId: string;
  name: string;
};

const EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
const GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
const GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;

class OAuthService {
  constructor(private client: ReturnType<typeof axios.create>) {
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: OAUTH_SERVER_URL is not configured! Set OAUTH_SERVER_URL environment variable."
      );
    }
  }

  private decodeState(state: string): string {
    const redirectUri = atob(state);
    return redirectUri;
  }

  async getTokenByCode(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    const payload: ExchangeTokenRequest = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state),
    };

    const { data } = await this.client.post<ExchangeTokenResponse>(
      EXCHANGE_TOKEN_PATH,
      payload
    );

    return data;
  }

  async getUserInfoByToken(
    token: ExchangeTokenResponse
  ): Promise<GetUserInfoResponse> {
    const { data } = await this.client.post<GetUserInfoResponse>(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken,
      }
    );

    return data;
  }
}

const createOAuthHttpClient = (): AxiosInstance =>
  axios.create({
    baseURL: ENV.oAuthServerUrl,
    timeout: AXIOS_TIMEOUT_MS,
  });

class SDKServer {
  private readonly client: AxiosInstance;
  private readonly oauthService: OAuthService;

  constructor(client: AxiosInstance = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }

  private deriveLoginMethod(
    platforms: unknown,
    fallback: string | null | undefined
  ): string | null {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set<string>(
      platforms.filter((p): p is string => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (
      set.has("REGISTERED_PLATFORM_MICROSOFT") ||
      set.has("REGISTERED_PLATFORM_AZURE")
    )
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }

  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    return this.oauthService.getTokenByCode(code, state);
  }

  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken: string): Promise<GetUserInfoResponse> {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken,
    } as ExchangeTokenResponse);
    const loginMethod = this.deriveLoginMethod(
      (data as any)?.platforms,
      (data as any)?.platform ?? data.platform ?? null
    );
    return {
      ...(data as any),
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoResponse;
  }

  private parseCookies(cookieHeader: string | undefined) {
    if (!cookieHeader) {
      return new Map<string, string>();
    }

    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }

  private getSessionSecret() {
    const secret = ENV.cookieSecret;
    // An empty or default JWT_SECRET means sessions are trivially forgeable. Refuse to sign
    // with it in production so a deployer can't accidentally ship insecure auth. Demo/dev
    // fall back to a random per-process secret (sessions just don't survive a restart).
    // Shared with preflight so the doctor and the server cannot disagree about what
    // counts as a secret — and so the placeholder .env.example actually ships is caught,
    // which the previous literal-string comparison did not do.
    if (isWeakSecret(secret)) {
      if (ENV.isProduction && ENV.demoMode !== true) {
        throw new Error(WEAK_SECRET_MESSAGE);
      }
      return new TextEncoder().encode(this.getEphemeralSecret());
    }
    return new TextEncoder().encode(secret);
  }

  private _devSecret?: string;

  /**
   * A real secret for dev and demo, generated once per checkout and kept on disk.
   *
   * This used to be `Math.random()` per process, which meant every server restart
   * invalidated every session. Under `pnpm dev` that is a restart on every file save:
   * you sign in, edit something, and are signed out. Tightening the weak-secret check
   * would have made that the default experience for anyone following the README,
   * because the placeholder it ships is now correctly treated as no secret at all.
   *
   * Written to .dev-session-secret (gitignored) so sessions survive a restart, while
   * never being a value that exists in the repository for anyone to read.
   */
  private getEphemeralSecret(): string {
    if (this._devSecret) return this._devSecret;

    const file = path.join(process.cwd(), ".dev-session-secret");
    try {
      if (fs.existsSync(file)) {
        const existing = fs.readFileSync(file, "utf8").trim();
        if (existing.length >= 32) return (this._devSecret = existing);
      }
      const generated = crypto.randomBytes(48).toString("base64");
      fs.writeFileSync(file, generated, { mode: 0o600 });
      console.warn(
        "[auth] JWT_SECRET is unset or still the placeholder. Generated a local " +
          "development secret in .dev-session-secret so sessions survive restarts. " +
          "Run `openssl rand -base64 48` and set JWT_SECRET before deploying."
      );
      return (this._devSecret = generated);
    } catch {
      // Read-only filesystem (a container, CI): fall back to per-process, which still
      // works — it just does not survive a restart.
      return (this._devSecret = crypto.randomBytes(48).toString("base64"));
    }
  }

  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(
    openId: string,
    options: { expiresInMs?: number; name?: string } = {}
  ): Promise<string> {
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || "",
      },
      options
    );
  }

  async signSession(
    payload: SessionPayload,
    options: { expiresInMs?: number } = {}
  ): Promise<string> {
    const issuedAt = Date.now();
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = Math.floor((issuedAt + expiresInMs) / 1000);
    const secretKey = this.getSessionSecret();

    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setExpirationTime(expirationSeconds)
      .sign(secretKey);
  }

  async verifySession(
    cookieValue: string | undefined | null
  ): Promise<{ openId: string; appId: string; name: string } | null> {
    if (!cookieValue) {
      if (process.env.DEMO_MODE !== "true") {
        console.warn("[Auth] Missing session cookie");
      }
      return null;
    }

    try {
      const secretKey = this.getSessionSecret();
      const { payload } = await jwtVerify(cookieValue, secretKey, {
        algorithms: ["HS256"],
      });
      const { openId, appId, name } = payload as Record<string, unknown>;

      if (
        !isNonEmptyString(openId) ||
        !isNonEmptyString(appId) ||
        !isNonEmptyString(name)
      ) {
        console.warn("[Auth] Session payload missing required fields");
        return null;
      }

      return {
        openId,
        appId,
        name,
      };
    } catch (error) {
      console.warn("[Auth] Session verification failed", String(error));
      return null;
    }
  }

  async getUserInfoWithJwt(
    jwtToken: string
  ): Promise<GetUserInfoWithJwtResponse> {
    const payload: GetUserInfoWithJwtRequest = {
      jwtToken,
      projectId: ENV.appId,
    };

    const { data } = await this.client.post<GetUserInfoWithJwtResponse>(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );

    const loginMethod = this.deriveLoginMethod(
      (data as any)?.platforms,
      (data as any)?.platform ?? data.platform ?? null
    );
    return {
      ...(data as any),
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoWithJwtResponse;
  }

  async authenticateRequest(req: Request): Promise<User> {
    // If demo mode is enabled, we bypass OAuth/session cookie requirements if missing
    if (process.env.DEMO_MODE === "true") {
      const cookies = this.parseCookies(req.headers.cookie);
      const sessionCookie = cookies.get(COOKIE_NAME);
      const session = await this.verifySession(sessionCookie);

      if (session) {
        const signedInAt = new Date();
        let user = await db.getUserByOpenId(session.openId);
        if (user) {
          await db.upsertUser({
            openId: user.openId,
            lastSignedIn: signedInAt,
          });
          return user;
        }
      }

      // Default demo admin user fallback
      const demoOpenId = "demo-user-id";
      let user = await db.getUserByOpenId(demoOpenId);
      if (!user) {
        try {
          await db.upsertUser({
            openId: demoOpenId,
            name: "Demo Admin",
            email: "admin@sightline.com",
            loginMethod: "demo",
            role: "admin",
            lastSignedIn: new Date(),
          });
          user = await db.getUserByOpenId(demoOpenId);
        } catch (dbError) {
          console.warn("[Auth] Database not available, using in-memory mock admin user:", dbError);
          return {
            id: 1,
            orgId: DEFAULT_ORG_ID,
            openId: demoOpenId,
            name: "Demo Admin",
            email: "admin@sightline.com",
            passwordHash: null,
            loginMethod: "demo",
            isApproved: true,
            role: "admin",
            twoFactorEnabled: false,
            twoFactorSecret: null,
            twoFactorBackupCodes: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            lastSignedIn: new Date(),
          };
        }
      }
      return user!;
    }

    // Regular authentication flow
    const cookies = this.parseCookies(req.headers.cookie);
    const sessionCookie = cookies.get(COOKIE_NAME);
    const session = await this.verifySession(sessionCookie);

    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }

    const sessionUserId = session.openId;
    const signedInAt = new Date();
    let user = await db.getUserByOpenId(sessionUserId);

    // If user not in DB, sync from OAuth server automatically
    if (!user) {
      try {
        const userInfo = await this.getUserInfoWithJwt(sessionCookie ?? "");
        await db.upsertUser({
          openId: userInfo.openId,
          name: userInfo.name || null,
          email: userInfo.email ?? null,
          loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
          lastSignedIn: signedInAt,
        });
        user = await db.getUserByOpenId(userInfo.openId);
      } catch (error) {
        console.error("[Auth] Failed to sync user from OAuth:", error);
        throw ForbiddenError("Failed to sync user info");
      }
    }

    if (!user) {
      throw ForbiddenError("User not found");
    }

    await db.upsertUser({
      openId: user.openId,
      lastSignedIn: signedInAt,
    });

    return user;
  }
}

export const sdk = new SDKServer();

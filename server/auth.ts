import { betterAuth } from "better-auth";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import type { IncomingHttpHeaders } from "node:http";
import type { RequestHandler } from "express";
import type { Pool } from "pg";
import type { AppConfig } from "./config.js";
import type { AuthUser } from "../shared/types.js";

export interface AuthAccess {
  handler: RequestHandler;
  getUser(headers: IncomingHttpHeaders): Promise<AuthUser | null>;
}

export function createAuth(
  pool: Pool,
  config: Pick<
    AppConfig,
    "origin" | "allowedOrigins" | "BETTER_AUTH_SECRET" | "production"
  >,
) {
  return betterAuth({
    appName: "Mental",
    database: pool,
    baseURL: config.origin,
    secret: config.BETTER_AUTH_SECRET,
    trustedOrigins: config.allowedOrigins,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 20 },
        "/sign-up/email": { window: 60, max: 10 },
      },
    },
    advanced: {
      useSecureCookies: config.production,
      ipAddress: { ipAddressHeaders: ["x-mental-client-ip"] },
    },
  });
}

export function authAccess(auth: ReturnType<typeof createAuth>): AuthAccess {
  return {
    handler: toNodeHandler(auth),
    async getUser(headers) {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(headers),
      });
      return session
        ? {
            id: session.user.id,
            name: session.user.name,
            email: session.user.email,
          }
        : null;
    },
  };
}

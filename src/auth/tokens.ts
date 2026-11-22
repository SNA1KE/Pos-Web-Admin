import { createHash, randomBytes } from "node:crypto";

import { jwtVerify, SignJWT } from "jose";

/**
 * Token primitives.
 *
 * Access token: a short-lived signed JWT (HS256) that proves *which session* is
 * speaking. It deliberately contains no tenant id and no role: those are resolved
 * from the database on every request, so a stale or tampered claim can never grant
 * access to a tenant.
 *
 * Refresh token: an opaque 32-byte random value. Only its SHA-256 hash is stored,
 * so a database disclosure does not yield usable refresh credentials.
 */

const ISSUER = "pos-web-admin";
const AUDIENCE = "pos-api";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Bounded window in which a lost refresh response may be retried once. */
export const REFRESH_GRACE_SECONDS = 10;

export function accessTokenTtlSeconds(): number {
  return ACCESS_TOKEN_TTL_SECONDS;
}

function getSecret(): Uint8Array {
  const secret = process.env.AUTH_JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_JWT_SECRET must be set to at least 32 characters");
  }
  return new TextEncoder().encode(secret);
}

export interface AccessTokenClaims {
  /** Session id. The only thing the token asserts. */
  sessionId: string;
}

export async function signAccessToken(sessionId: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(sessionId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + ACCESS_TOKEN_TTL_SECONDS)
    .setJti(randomBytes(16).toString("base64url"))
    .sign(getSecret());
}

/**
 * Verifies signature, issuer, audience and expiry. Returns the session id, or null.
 * A null result must be treated as unauthenticated *before* touching tenant data.
 */
export async function verifyAccessToken(token: string): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret(), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
    });

    const sessionId = (payload as { sid?: unknown }).sid;
    if (typeof sessionId !== "string" || !sessionId) {
      return null;
    }

    return { sessionId };
  } catch {
    return null;
  }
}

export function generateRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function sessionExpiry(): Date {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
}

export function refreshExpiry(): Date {
  return new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);
}

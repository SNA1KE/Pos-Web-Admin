import { createHash, randomBytes } from "node:crypto";

/**
 * Opaque device credentials.
 *
 * The token is a 32-byte random value (base64url, 43 chars). Only its SHA-256 hash
 * is stored, so a database disclosure cannot be replayed as a device credential.
 * SHA-256 is appropriate here (unlike a password hash) because the input already has
 * 256 bits of entropy and is not guessable.
 */

export const DEVICE_TOKEN_BYTES = 32;

export function generateDeviceToken(): string {
  return randomBytes(DEVICE_TOKEN_BYTES).toString("base64url");
}

export function hashDeviceToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Cheap shape check before hashing a caller-supplied bearer value. */
export function looksLikeDeviceToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) {
    return null;
  }
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header.trim());
  return match ? match[1] : null;
}

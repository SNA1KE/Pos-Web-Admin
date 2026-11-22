import { createHash, randomBytes } from "node:crypto";

/**
 * Opaque employee-session credentials.
 *
 * The raw token is 32 random bytes (43 base64url characters), exactly like a device
 * credential. Only its SHA-256 hash is stored; the raw value is returned once to the
 * terminal and then sent with shift/sale requests.
 */

export const EMPLOYEE_SESSION_HEADER = "x-employee-session";
export const EMPLOYEE_SESSION_TOKEN_BYTES = 32;

export function generateEmployeeSessionToken(): string {
  return randomBytes(EMPLOYEE_SESSION_TOKEN_BYTES).toString("base64url");
}

export function hashEmployeeSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function looksLikeEmployeeSessionToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function extractEmployeeSessionToken(request: Request): string | null {
  const value = request.headers.get(EMPLOYEE_SESSION_HEADER);
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  return looksLikeEmployeeSessionToken(trimmed) ? trimmed : null;
}

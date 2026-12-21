import {
  createSession,
  getLoginRecord,
  registerMerchant,
  requestMerchant,
  revokeRefreshToken,
  revokeSession,
  rotateRefresh,
} from "@/db/auth-store";

import { getDummyHash, hashPassword, verifyPassword } from "./password";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_GRACE_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  generateRefreshToken,
  hashRefreshToken,
  refreshExpiry,
  sessionExpiry,
  signAccessToken,
} from "./tokens";
import { normalizeEmail } from "./validation";

/**
 * Session orchestration.
 *
 * This module owns the sequence "verify credentials -> create session -> mint
 * tokens". It performs no HTTP work, so the same logic is used by route handlers and
 * by tests without duplicating security-relevant branching.
 */

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  accessTokenMaxAge: number;
  refreshTokenMaxAge: number;
  sessionId: string;
}

export class EmailTakenError extends Error {
  constructor() {
    super("An account with that email already exists");
    this.name = "EmailTakenError";
  }
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password");
    this.name = "InvalidCredentialsError";
  }
}

export class InvalidRefreshTokenError extends Error {
  constructor() {
    super("Invalid or expired refresh token");
    this.name = "InvalidRefreshTokenError";
  }
}

/** The company has not been approved yet (0023). */
export class AccountPendingError extends Error {
  constructor() {
    super("This account is waiting for approval");
    this.name = "AccountPendingError";
  }
}

/** The company was paused or its request was declined (0023). */
export class AccountSuspendedError extends Error {
  constructor() {
    super("This account is not active");
    this.name = "AccountSuspendedError";
  }
}

function databaseMessage(error: unknown): string {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    const message = (current as { message?: unknown }).message;
    if (typeof message === "string" && /^TENANT_/.test(message)) return message;
    current = (current as { cause?: unknown }).cause;
  }
  return "";
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    if ((current as { code?: unknown }).code === "23505") {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function mint(sessionId: string, refreshToken: string): Promise<IssuedTokens> {
  const accessToken = await signAccessToken(sessionId);
  return {
    accessToken,
    refreshToken,
    accessTokenMaxAge: ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenMaxAge: REFRESH_TOKEN_TTL_SECONDS,
    sessionId,
  };
}

export interface RegisterInput {
  email: string;
  password: string;
  tenantName: string;
  storeName: string;
}

/**
 * Creates tenant + store + user + owner membership + session atomically inside
 * auth.register_merchant(). If anything fails, nothing is created.
 */
export async function register(input: RegisterInput): Promise<IssuedTokens> {
  // Normalize here, not only at the HTTP boundary: duplicate detection depends on a
  // single canonical form, and the unique index compares exact values.
  const email = normalizeEmail(input.email);
  if (!email) {
    throw new InvalidCredentialsError();
  }

  const passwordHash = await hashPassword(input.password);
  const refreshToken = generateRefreshToken();

  try {
    const result = await registerMerchant({
      email,
      passwordHash,
      tenantName: input.tenantName,
      storeName: input.storeName,
      sessionExpiresAt: sessionExpiry(),
      refreshTokenHash: hashRefreshToken(refreshToken),
      refreshExpiresAt: refreshExpiry(),
    });

    return mint(result.sessionId, refreshToken);
  } catch (error) {
    if (isUniqueViolation(error)) {
      // Same outward result whether or not the email exists elsewhere; the caller
      // maps this to a generic conflict message.
      throw new EmailTakenError();
    }
    throw error;
  }
}

export async function login(email: string, password: string): Promise<IssuedTokens> {
  const normalized = normalizeEmail(email);
  const record = normalized ? await getLoginRecord(normalized) : null;

  if (!record) {
    // Spend comparable time so absence of an account is not observable via timing.
    await verifyPassword(await getDummyHash(), password);
    throw new InvalidCredentialsError();
  }

  const valid = await verifyPassword(record.passwordHash, password);
  if (!valid) {
    throw new InvalidCredentialsError();
  }

  const refreshToken = generateRefreshToken();
  let sessionId: string;
  try {
    sessionId = await createSession({
      userId: record.userId,
      tenantId: record.tenantId,
      sessionExpiresAt: sessionExpiry(),
      refreshTokenHash: hashRefreshToken(refreshToken),
      refreshExpiresAt: refreshExpiry(),
    });
  } catch (error) {
    // Only reached with the right password, so the status is not disclosed to guessers.
    const code = databaseMessage(error);
    if (code === "TENANT_PENDING") throw new AccountPendingError();
    if (code === "TENANT_SUSPENDED") throw new AccountSuspendedError();
    throw error;
  }

  return mint(sessionId, refreshToken);
}

export interface AccountRequestInput extends RegisterInput {
  contactName: string;
  contactPhone: string;
  note: string | null;
}

/**
 * Public sign-up (0023): the company is created 'pending' and cannot sign in until a
 * platform admin approves it. No session is issued.
 */
export async function requestAccount(input: AccountRequestInput): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!email) {
    throw new InvalidCredentialsError();
  }
  try {
    await requestMerchant({
      email,
      passwordHash: await hashPassword(input.password),
      tenantName: input.tenantName,
      storeName: input.storeName,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
      note: input.note,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new EmailTakenError();
    }
    throw error;
  }
}

export type RefreshOutcome =
  | { ok: true; tokens: IssuedTokens; grace: boolean }
  | { ok: false; reason: "invalid" | "reuse" };

/**
 * Rotates a refresh token.
 *
 * Within REFRESH_GRACE_SECONDS a single retry of an already-rotated token is allowed
 * (lost-response case). Outside that window a replay is treated as theft: the session
 * and all its tokens are revoked by the database, and the caller gets a generic
 * failure.
 */
export async function refresh(refreshToken: string): Promise<RefreshOutcome> {
  const newRefreshToken = generateRefreshToken();

  const result = await rotateRefresh({
    oldTokenHash: hashRefreshToken(refreshToken),
    newTokenHash: hashRefreshToken(newRefreshToken),
    newRefreshExpiresAt: refreshExpiry(),
    graceSeconds: REFRESH_GRACE_SECONDS,
  });

  if (result.status === "REUSE") {
    return { ok: false, reason: "reuse" };
  }

  if (result.status === "INVALID" || !result.sessionId) {
    return { ok: false, reason: "invalid" };
  }

  return {
    ok: true,
    tokens: await mint(result.sessionId, newRefreshToken),
    grace: result.status === "GRACE",
  };
}

export async function logout(sessionId: string): Promise<void> {
  await revokeSession(sessionId);
}

/**
 * Logout when the access token is unavailable or expired. Revoking by refresh token
 * guarantees the 30-day session is actually terminated rather than merely forgotten
 * by the browser.
 */
export async function logoutByRefreshToken(refreshToken: string): Promise<void> {
  await revokeRefreshToken(hashRefreshToken(refreshToken));
}

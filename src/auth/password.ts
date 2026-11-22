import { hash, verify } from "@node-rs/argon2";

/**
 * Argon2id password hashing.
 *
 * Parameters follow the OWASP minimum for Argon2id (19 MiB, t=2) with the library's
 * defaults for parallelism. Argon2id is also the library default; it is stated here
 * explicitly in the comment because `Algorithm` is an ambient const enum, which
 * cannot be referenced under `isolatedModules`.
 *
 * The plaintext password is never logged, never stored, and never returned.
 */

const ARGON2_OPTIONS = {
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
};

/** Minimum accepted password length. Long passphrases are encouraged over complexity. */
export const MIN_PASSWORD_LENGTH = 12;
/** Argon2 has no useful truncation; cap it to bound request cost. */
export const MAX_PASSWORD_LENGTH = 256;

export async function hashPassword(plaintext: string): Promise<string> {
  return hash(plaintext, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, plaintext: string): Promise<boolean> {
  try {
    return await verify(passwordHash, plaintext);
  } catch {
    // A malformed stored hash must read as "wrong password", never as an error that
    // reveals hash state to the caller.
    return false;
  }
}

/**
 * Terminal PIN hashes use the same Argon2id parameters and a fresh random salt per
 * hash. The plaintext PIN exists only for the duration of the login request.
 */
export async function hashPin(pin: string): Promise<string> {
  return hash(pin, ARGON2_OPTIONS);
}

export async function verifyPin(pinHash: string, pin: string): Promise<boolean> {
  try {
    return await verify(pinHash, pin);
  } catch {
    return false;
  }
}

/**
 * A fixed hash used to spend comparable time when no account exists, so login timing
 * does not disclose whether an email is registered.
 */
let dummyHashPromise: Promise<string> | null = null;

export function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword("dummy-password-for-timing-equalization");
  }
  return dummyHashPromise;
}

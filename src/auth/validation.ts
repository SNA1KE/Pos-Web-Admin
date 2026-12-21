/**
 * Input validation for authentication endpoints.
 *
 * Hand-rolled rather than schema-library based: the approved dependency set does not
 * include a validator, and these are the only inputs. Every function returns
 * either a normalized value or a field-keyed error message, never an exception that
 * would leak internals.
 */

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: Record<string, string>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

/** Trimmed + lowercased. This is the only form used for storage and lookup. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(normalized)) {
    return null;
  }
  return normalized;
}

export function validateRegistration(body: unknown): ValidationResult<{
  email: string;
  password: string;
  tenantName: string;
  storeName: string;
}> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const email = normalizeEmail(input.email);
  if (!email) {
    errors.email = "Enter a valid email address.";
  }

  const password = typeof input.password === "string" ? input.password : "";
  if (password.length < 12) {
    errors.password = "Password must be at least 12 characters.";
  } else if (password.length > 256) {
    errors.password = "Password must be at most 256 characters.";
  }

  const tenantName = typeof input.tenantName === "string" ? input.tenantName.trim() : "";
  if (tenantName.length < 2 || tenantName.length > 120) {
    errors.tenantName = "Business name must be between 2 and 120 characters.";
  }

  const storeName = typeof input.storeName === "string" ? input.storeName.trim() : "";
  if (storeName.length < 1 || storeName.length > 120) {
    errors.storeName = "Store name must be between 1 and 120 characters.";
  }

  if (Object.keys(errors).length > 0 || !email) {
    return { ok: false, errors };
  }

  return { ok: true, value: { email, password, tenantName, storeName } };
}

/** Public sign-up request (0023): registration fields plus contact details. */
export function validateAccountRequest(body: unknown): ValidationResult<{
  email: string;
  password: string;
  tenantName: string;
  storeName: string;
  contactName: string;
  contactPhone: string;
  note: string | null;
}> {
  const base = validateRegistration(body);
  const errors: Record<string, string> = { ...(base.errors ?? {}) };
  const input = (body ?? {}) as Record<string, unknown>;

  const contactName = typeof input.contactName === "string" ? input.contactName.trim() : "";
  if (contactName.length < 2 || contactName.length > 120) {
    errors.contactName = "Enter your name.";
  }
  const contactPhone = typeof input.contactPhone === "string" ? input.contactPhone.trim() : "";
  if (!/^[+0-9 ()-]{6,30}$/.test(contactPhone)) {
    errors.contactPhone = "Enter a phone number.";
  }
  const rawNote = typeof input.note === "string" ? input.note.trim() : "";
  if (rawNote.length > 1000) {
    errors.note = "Keep the message under 1000 characters.";
  }

  if (Object.keys(errors).length > 0 || !base.value) {
    return { ok: false, errors };
  }
  return { ok: true, value: { ...base.value, contactName, contactPhone, note: rawNote || null } };
}

export function validateLogin(body: unknown): ValidationResult<{ email: string; password: string }> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const email = normalizeEmail(input.email);
  if (!email) {
    // Deliberately identical shape to a wrong password: do not confirm registration.
    errors.email = "Invalid email or password.";
  }

  const password = typeof input.password === "string" ? input.password : "";
  if (!password) {
    errors.password = "Invalid email or password.";
  }

  if (Object.keys(errors).length > 0 || !email) {
    return { ok: false, errors };
  }

  return { ok: true, value: { email, password } };
}

export function validateRefresh(body: unknown): ValidationResult<{ refreshToken: string }> {
  const input = (body ?? {}) as Record<string, unknown>;
  const token = typeof input.refreshToken === "string" ? input.refreshToken.trim() : "";

  if (!token) {
    return { ok: false, errors: { refreshToken: "A refresh token is required." } };
  }

  return { ok: true, value: { refreshToken: token } };
}

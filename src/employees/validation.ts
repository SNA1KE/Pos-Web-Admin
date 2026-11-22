import { normalizeEmail } from "@/auth/validation";

import type { EmployeeRole } from "./service";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PIN_PATTERN = /^\d{4,8}$/;
const ROLES: EmployeeRole[] = ["owner", "manager", "cashier"];

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: Record<string, string>;
}

export interface EmployeeCreateInput {
  email: string;
  displayName: string;
  role: EmployeeRole;
  pin: string;
  storeIds: string[];
}

export interface EmployeeUpdateInput {
  displayName: string;
  role: EmployeeRole;
  storeIds: string[];
}

export interface PinResetInput {
  pin: string;
}

export interface EmployeePinLoginInput {
  employeeUserId: string;
  pin: string;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function normalizePin(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return PIN_PATTERN.test(trimmed) ? trimmed : null;
}

function normalizeDisplayName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > 100 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function parseRole(value: unknown): EmployeeRole | null {
  return typeof value === "string" && ROLES.includes(value as EmployeeRole)
    ? (value as EmployeeRole)
    : null;
}

function parseStoreIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    return null;
  }
  const seen = new Set<string>();
  for (const raw of value) {
    if (!isUuid(raw) || seen.has(raw)) {
      return null;
    }
    seen.add(raw);
  }
  return [...seen];
}

export function validateEmployeeCreate(body: unknown): ValidationResult<EmployeeCreateInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const email = normalizeEmail(input.email);
  if (!email) {
    errors.email = "Enter a valid, unique email address.";
  }

  const displayName = normalizeDisplayName(input.displayName);
  if (!displayName) {
    errors.displayName = "Name must be between 1 and 100 characters.";
  }

  const role = parseRole(input.role);
  if (!role) {
    errors.role = "Choose owner, manager or cashier.";
  }

  const pin = normalizePin(input.pin);
  if (!pin) {
    errors.pin = "PIN must be 4-8 digits.";
  }

  const storeIds = parseStoreIds(input.storeIds);
  if (!storeIds) {
    errors.storeIds = "Select at least one valid store (no duplicates).";
  }

  if (Object.keys(errors).length > 0 || !email || !displayName || !role || !pin || !storeIds) {
    return { ok: false, errors };
  }
  return { ok: true, value: { email, displayName, role, pin, storeIds } };
}

export function validateEmployeeUpdate(body: unknown): ValidationResult<EmployeeUpdateInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const displayName = normalizeDisplayName(input.displayName);
  if (!displayName) {
    errors.displayName = "Name must be between 1 and 100 characters.";
  }
  const role = parseRole(input.role);
  if (!role) {
    errors.role = "Choose owner, manager or cashier.";
  }
  const storeIds = parseStoreIds(input.storeIds);
  if (!storeIds) {
    errors.storeIds = "Select at least one valid store (no duplicates).";
  }

  if (Object.keys(errors).length > 0 || !displayName || !role || !storeIds) {
    return { ok: false, errors };
  }
  return { ok: true, value: { displayName, role, storeIds } };
}

export function validatePinReset(body: unknown): ValidationResult<PinResetInput> {
  const input = (body ?? {}) as Record<string, unknown>;
  const pin = normalizePin(input.pin);
  if (!pin) {
    return { ok: false, errors: { pin: "PIN must be 4-8 digits." } };
  }
  return { ok: true, value: { pin } };
}

export function validateEmployeePinLogin(
  body: unknown,
): ValidationResult<EmployeePinLoginInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;
  const employeeUserId = input.employeeUserId;
  if (!isUuid(employeeUserId)) {
    errors.employeeUserId = "Select an active employee.";
  }
  const pin = normalizePin(input.pin);
  if (!pin) {
    errors.pin = "Enter your 4-8 digit PIN.";
  }
  if (Object.keys(errors).length > 0 || !isUuid(employeeUserId) || !pin) {
    return { ok: false, errors };
  }
  return { ok: true, value: { employeeUserId, pin } };
}

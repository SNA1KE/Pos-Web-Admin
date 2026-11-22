/**
 * Inventory validation and exact decimal helpers.
 *
 * Inventory quantity is not money. Inputs are strings and are normalized as exact
 * decimals; they are never parsed into a JavaScript number. The storage column is
 * PostgreSQL `numeric` without a fixed scale, and the validation ceiling below is a
 * practical input bound, not a claim that every product uses two (or three) decimals.
 */

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: Record<string, string>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL_PATTERN = /^\d{1,15}(?:\.\d{1,12})?$/;

export type AdjustmentDirection = "increase" | "decrease";

export interface AdjustmentInput {
  storeId: string;
  variantId: string;
  direction: AdjustmentDirection;
  /** Positive exact decimal string. */
  quantity: string;
  reason: string;
  reference: string | null;
  note: string | null;
  idempotencyKey: string;
  /** undefined = keep, null = clear, string = set. */
  lowStockThreshold: string | null | undefined;
}

export interface StockListQuery {
  storeId: string;
  query: string | null;
  lowStockOnly: boolean;
  limit: number;
  offset: number;
}

export interface MovementListQuery {
  storeId: string;
  variantId: string;
  limit: number;
  offset: number;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function canonicalInteger(value: string): string {
  const stripped = value.replace(/^0+(?=\d)/, "");
  return stripped === "" ? "0" : stripped;
}

/**
 * Returns a canonical exact decimal string, e.g. `001.5000` -> `1.5`.
 * Rejects numbers, exponent notation, negatives and values beyond the input bound.
 */
export function normalizeDecimal(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!DECIMAL_PATTERN.test(trimmed)) {
    return null;
  }
  const [integer, fraction = ""] = trimmed.split(".");
  const normalizedInteger = canonicalInteger(integer);
  if (normalizedInteger.length > 15) {
    return null;
  }
  const normalizedFraction = fraction.replace(/0+$/, "");
  if (normalizedFraction === "") {
    return normalizedInteger;
  }
  return `${normalizedInteger}.${normalizedFraction}`;
}

function decimalParts(value: string): { negative: boolean; integer: string; fraction: string } {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [integer = "0", fraction = ""] = unsigned.split(".");
  return { negative, integer, fraction };
}

/** Exact decimal addition/subtraction without floating point. */
export function addDecimals(a: string, b: string): string {
  const left = decimalParts(a);
  const right = decimalParts(b);
  const scale = Math.max(left.fraction.length, right.fraction.length);
  const leftValue = BigInt(
    `${left.integer}${left.fraction.padEnd(scale, "0")}`,
  ) * (left.negative ? BigInt(-1) : BigInt(1));
  const rightValue = BigInt(
    `${right.integer}${right.fraction.padEnd(scale, "0")}`,
  ) * (right.negative ? BigInt(-1) : BigInt(1));
  const total = leftValue + rightValue;
  const negative = total < BigInt(0);
  const digits = (negative ? -total : total).toString().padStart(scale + 1, "0");
  const integer = digits.slice(0, digits.length - scale);
  const fraction = scale === 0 ? "" : digits.slice(digits.length - scale);
  return normalizeSignedDecimal(negative, integer, fraction);
}

export function negateDecimal(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value === "0" ? "0" : `-${value}`;
}

export function isZeroDecimal(value: string): boolean {
  return normalizeDecimal(value.replace(/^-/, "")) === "0";
}

export function isNegativeDecimal(value: string): boolean {
  return value.startsWith("-") && !isZeroDecimal(value);
}

export function formatQuantity(value: string): string {
  return normalizeDecimal(value.replace(/^-/, "")) === "0" ? "0" : value;
}

function normalizeSignedDecimal(negative: boolean, integer: string, fraction: string): string {
  const normalizedInteger = canonicalInteger(integer);
  const normalizedFraction = fraction.replace(/0+$/, "");
  const unsigned =
    normalizedFraction === "" ? normalizedInteger : `${normalizedInteger}.${normalizedFraction}`;
  if (isZeroDecimal(unsigned)) {
    return "0";
  }
  return negative ? `-${unsigned}` : unsigned;
}

function normalizeText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function parsePositiveInt(raw: string | null, fallback: number, max: number): number | null {
  if (raw === null || raw === "") {
    return fallback;
  }
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    return null;
  }
  return parsed;
}

export function parseStockListQuery(searchParams: URLSearchParams): ValidationResult<StockListQuery> {
  const errors: Record<string, string> = {};
  const storeId = searchParams.get("storeId");
  if (!isUuid(storeId)) {
    errors.storeId = "Select a valid store.";
  }

  const query = searchParams.get("query");
  const normalizedQuery = query === null || query.trim() === "" ? null : query.trim().slice(0, 100);
  if (query !== null && query.trim().length > 100) {
    errors.query = "Search text must be at most 100 characters.";
  }

  const lowStockOnly = searchParams.get("lowStock") === "1";
  const limit = parsePositiveInt(searchParams.get("limit"), 50, 100);
  if (limit === null) {
    errors.limit = "Limit must be between 1 and 100.";
  }
  const offsetRaw = searchParams.get("offset");
  const offset = offsetRaw === null || offsetRaw === "" ? 0 : Number(offsetRaw);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    errors.offset = "Offset must be a non-negative integer.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      storeId: storeId as string,
      query: normalizedQuery,
      lowStockOnly,
      limit: limit as number,
      offset,
    },
  };
}

export function parseMovementListQuery(
  searchParams: URLSearchParams,
): ValidationResult<MovementListQuery> {
  const errors: Record<string, string> = {};
  const storeId = searchParams.get("storeId");
  const variantId = searchParams.get("variantId");
  if (!isUuid(storeId)) {
    errors.storeId = "Select a valid store.";
  }
  if (!isUuid(variantId)) {
    errors.variantId = "Select a valid product variant.";
  }
  const limit = parsePositiveInt(searchParams.get("limit"), 50, 100);
  if (limit === null) {
    errors.limit = "Limit must be between 1 and 100.";
  }
  const offsetRaw = searchParams.get("offset");
  const offset = offsetRaw === null || offsetRaw === "" ? 0 : Number(offsetRaw);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    errors.offset = "Offset must be a non-negative integer.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      storeId: storeId as string,
      variantId: variantId as string,
      limit: limit as number,
      offset,
    },
  };
}

export function validateAdjustment(body: unknown): ValidationResult<AdjustmentInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const storeId = input.storeId;
  if (!isUuid(storeId)) {
    errors.storeId = "Select a valid store.";
  }
  const variantId = input.variantId;
  if (!isUuid(variantId)) {
    errors.variantId = "Select a valid product variant.";
  }
  const direction = input.direction;
  if (direction !== "increase" && direction !== "decrease") {
    errors.direction = "Choose increase or decrease.";
  }
  const quantity = normalizeDecimal(input.quantity);
  if (quantity === null || isZeroDecimal(quantity)) {
    errors.quantity = "Quantity must be a positive decimal number.";
  }

  const reason = normalizeText(input.reason, 200);
  if (reason === null) {
    errors.reason = "Reason must be between 1 and 200 characters.";
  }

  let reference: string | null = null;
  if (input.reference !== undefined && input.reference !== null && input.reference !== "") {
    reference = normalizeText(input.reference, 100);
    if (reference === null) {
      errors.reference = "Reference must be between 1 and 100 characters.";
    }
  }

  let note: string | null = null;
  if (input.note !== undefined && input.note !== null && input.note !== "") {
    note = normalizeText(input.note, 1000);
    if (note === null) {
      errors.note = "Note must be between 1 and 1000 characters.";
    }
  }

  const idempotencyKey = input.idempotencyKey;
  if (!isUuid(idempotencyKey)) {
    errors.idempotencyKey = "A valid idempotency key is required.";
  }

  let lowStockThreshold: string | null | undefined;
  if (input.lowStockThreshold !== undefined) {
    if (input.lowStockThreshold === null || input.lowStockThreshold === "") {
      lowStockThreshold = null;
    } else {
      const normalized = normalizeDecimal(input.lowStockThreshold);
      if (normalized === null) {
        errors.lowStockThreshold = "Low-stock threshold must be a non-negative decimal.";
      } else {
        lowStockThreshold = normalized;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      storeId: storeId as string,
      variantId: variantId as string,
      direction: direction as AdjustmentDirection,
      quantity: quantity as string,
      reason: reason as string,
      reference,
      note,
      idempotencyKey: idempotencyKey as string,
      lowStockThreshold,
    },
  };
}

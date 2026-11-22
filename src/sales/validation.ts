import {
  MAX_CURRENCY_SCALE,
  isNonNegativeDecimal,
  normalizeDecimal,
  roundToScale,
  SUPPORTED_TAX_ROUNDING,
  type TaxRounding,
} from "./money";

/**
 * Validation for SALE-01. All monetary and quantity values are exact decimal
 * strings. The server rejects values that cannot be stored without changing them.
 */

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: Record<string, string>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY_PATTERN = /^\d{1,15}(?:\.\d{1,6})?$/;
const QUANTITY_PATTERN = /^\d{1,15}(?:\.\d{1,12})?$/;
const TAX_RATE_PATTERN = /^\d(?:\.\d{1,6})?$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export type TenderType = "cash" | "check" | "external_terminal";

export interface SaleLineInput {
  variantId: string;
  quantity: string;
  unitPrice: string;
}

export interface SaleTenderInput {
  tenderType: TenderType;
  amount: string;
  reference: string | null;
  externalResult: string | null;
  tipAmount?: string | null;
}

export interface SaleInput {
  clientSaleId: string;
  clientCreatedAt: string;
  employeeUserId: string;
  /** Open shift that must be linked to the authenticated employee session. */
  shiftId: string;
  /**
   * The checkout configuration the terminal actually used. The server compares these
   * values with its current store configuration and rejects a mismatch rather than
   * committing a receipt whose totals differ from the one already shown offline.
   */
  currencyCode: string;
  currencyScale: number;
  taxRate: string;
  taxInclusive: boolean;
  taxRounding: TaxRounding;
  lines: SaleLineInput[];
  tenders: SaleTenderInput[];
}

export interface CheckoutSettingsInput {
  storeId: string;
  currencyCode: string;
  currencyScale: number;
  taxRate: string;
  taxInclusive: boolean;
  taxRounding: TaxRounding;
}

export interface SaleListQuery {
  storeId: string | null;
  query: string | null;
  status: "completed" | null;
  from: string | null;
  to: string | null;
  limit: number;
  offset: number;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function normalizeMoney(raw: unknown): string | null {
  if (typeof raw !== "string" || !MONEY_PATTERN.test(raw.trim())) {
    return null;
  }
  try {
    return normalizeDecimal(raw.trim());
  } catch {
    return null;
  }
}

export function normalizeQuantity(raw: unknown): string | null {
  if (typeof raw !== "string" || !QUANTITY_PATTERN.test(raw.trim())) {
    return null;
  }
  try {
    const normalized = normalizeDecimal(raw.trim());
    return normalized === "0" ? null : normalized;
  } catch {
    return null;
  }
}

function normalizeText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function optionalText(raw: unknown, max: number): string | null | undefined {
  if (raw === undefined || raw === null || raw === "") {
    return null;
  }
  const text = normalizeText(raw, max);
  return text === null ? undefined : text;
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

function normalizeTaxRate(raw: unknown): string | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!TAX_RATE_PATTERN.test(text)) {
    return null;
  }
  try {
    const normalized = normalizeDecimal(text);
    if (normalized !== "1" && !/^0(?:\.\d{1,6})?$/.test(normalized)) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

export function validateCheckoutSettings(body: unknown): ValidationResult<CheckoutSettingsInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const storeId = input.storeId;
  if (!isUuid(storeId)) {
    errors.storeId = "Select a valid store.";
  }

  const currencyCode = typeof input.currencyCode === "string" ? input.currencyCode.trim().toUpperCase() : "";
  if (!CURRENCY_PATTERN.test(currencyCode)) {
    errors.currencyCode = "Currency must be a three-letter ISO code, e.g. USD or EUR.";
  }

  const scaleRaw = input.currencyScale;
  const currencyScale =
    typeof scaleRaw === "number"
      ? scaleRaw
      : typeof scaleRaw === "string" && /^\d+$/.test(scaleRaw)
        ? Number(scaleRaw)
        : NaN;
  if (
    !Number.isInteger(currencyScale) ||
    currencyScale < 0 ||
    currencyScale > MAX_CURRENCY_SCALE
  ) {
    errors.currencyScale = "Currency precision must be between 0 and 4 decimal places.";
  }

  const taxRateRaw = typeof input.taxRate === "string" ? input.taxRate.trim() : "";
  const taxRate = normalizeTaxRate(taxRateRaw);
  if (taxRate === null) {
    errors.taxRate = "Tax rate must be a decimal fraction between 0 and 1, e.g. 0.0825.";
  }

  if (typeof input.taxInclusive !== "boolean") {
    errors.taxInclusive = "Choose whether catalog prices include tax.";
  }
  if (input.taxRounding !== SUPPORTED_TAX_ROUNDING) {
    errors.taxRounding = "The supported tax rounding mode is half_up.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      storeId: storeId as string,
      currencyCode,
      currencyScale,
      taxRate: taxRate as string,
      taxInclusive: input.taxInclusive as boolean,
      taxRounding: SUPPORTED_TAX_ROUNDING,
    },
  };
}

export function validateSale(body: unknown): ValidationResult<SaleInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const clientSaleId = input.clientSaleId;
  if (!isUuid(clientSaleId)) {
    errors.clientSaleId = "A valid client sale id is required.";
  }

  const clientCreatedAt =
    typeof input.clientCreatedAt === "string" ? input.clientCreatedAt : "";
  if (!Number.isFinite(Date.parse(clientCreatedAt))) {
    errors.clientCreatedAt = "A valid client timestamp is required.";
  }

  const employeeUserId = input.employeeUserId;
  if (!isUuid(employeeUserId)) {
    errors.employeeUserId = "Select an active employee.";
  }

  const shiftId = input.shiftId;
  if (!isUuid(shiftId)) {
    errors.shiftId = "An open shift is required.";
  }

  const currencyCode =
    typeof input.currencyCode === "string" ? input.currencyCode.trim().toUpperCase() : "";
  if (!CURRENCY_PATTERN.test(currencyCode)) {
    errors.currencyCode = "A configured three-letter currency code is required.";
  }

  const scaleRaw = input.currencyScale;
  const currencyScale =
    typeof scaleRaw === "number"
      ? scaleRaw
      : typeof scaleRaw === "string" && /^\d+$/.test(scaleRaw)
        ? Number(scaleRaw)
        : NaN;
  if (
    !Number.isInteger(currencyScale) ||
    currencyScale < 0 ||
    currencyScale > MAX_CURRENCY_SCALE
  ) {
    errors.currencyScale = "Currency precision must be between 0 and 4.";
  }

  const taxRate = normalizeTaxRate(input.taxRate);
  if (taxRate === null) {
    errors.taxRate = "Tax rate must be the configured decimal fraction between 0 and 1.";
  }
  if (typeof input.taxInclusive !== "boolean") {
    errors.taxInclusive = "A configured tax-inclusive setting is required.";
  }
  if (input.taxRounding !== SUPPORTED_TAX_ROUNDING) {
    errors.taxRounding = "The supported tax rounding mode is half_up.";
  }

  const rawLines = Array.isArray(input.lines) ? input.lines : null;
  const lines: SaleLineInput[] = [];
  if (!rawLines || rawLines.length < 1 || rawLines.length > 200) {
    errors.lines = "A sale requires between 1 and 200 lines.";
  } else {
    const seen = new Set<string>();
    rawLines.forEach((raw, index) => {
      const line = (raw ?? {}) as Record<string, unknown>;
      const variantId = line.variantId;
      const quantity = normalizeQuantity(line.quantity);
      const unitPrice = normalizeMoney(line.unitPrice);
      if (!isUuid(variantId)) {
        errors[`lines.${index}.variantId`] = "Select a valid variant.";
      } else if (seen.has(variantId)) {
        errors[`lines.${index}.variantId`] = "Each variant may appear only once.";
      } else {
        seen.add(variantId);
      }
      if (quantity === null) {
        errors[`lines.${index}.quantity`] = "Quantity must be a positive exact decimal.";
      }
      if (unitPrice === null) {
        errors[`lines.${index}.unitPrice`] = "Unit price must be a non-negative exact decimal.";
      }
      if (isUuid(variantId) && quantity !== null && unitPrice !== null) {
        lines.push({ variantId, quantity, unitPrice });
      }
    });
  }

  const rawTenders = Array.isArray(input.tenders) ? input.tenders : null;
  const tenders: SaleTenderInput[] = [];
  if (!rawTenders || rawTenders.length < 1 || rawTenders.length > 20) {
    errors.tenders = "A sale requires between 1 and 20 tenders.";
  } else {
    rawTenders.forEach((raw, index) => {
      const tender = (raw ?? {}) as Record<string, unknown>;
      const tenderType = tender.tenderType;
      if (tenderType !== "cash" && tenderType !== "check" && tenderType !== "external_terminal") {
        errors[`tenders.${index}.tenderType`] = "Choose cash, check or external terminal.";
      }
      const amount = normalizeMoney(tender.amount);
      if (amount === null || amount === "0") {
        errors[`tenders.${index}.amount`] = "Tender amount must be greater than zero.";
      }
      const reference = optionalText(tender.reference, 200);
      const externalResult = optionalText(tender.externalResult, 2000);
      if (reference === undefined) {
        errors[`tenders.${index}.reference`] = "Reference must be at most 200 characters.";
      }
      if (externalResult === undefined) {
        errors[`tenders.${index}.externalResult`] =
          "External terminal result must be at most 2000 characters.";
      }
      if (tenderType === "check" && !reference) {
        errors[`tenders.${index}.reference`] = "A check number or reference is required.";
      }
      if (tenderType === "external_terminal" && !reference && !externalResult) {
        errors[`tenders.${index}.reference`] =
          "Record the external terminal reference or result.";
      }
      if (
        (tenderType === "cash" || tenderType === "check" || tenderType === "external_terminal") &&
        amount !== null &&
        amount !== "0" &&
        reference !== undefined &&
        externalResult !== undefined
      ) {
        tenders.push({
          tenderType,
          amount,
          reference: reference ?? null,
          externalResult: externalResult ?? null,
        });
      }
    });
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      clientSaleId: clientSaleId as string,
      clientCreatedAt: new Date(clientCreatedAt).toISOString(),
      employeeUserId: employeeUserId as string,
      shiftId: shiftId as string,
      currencyCode,
      currencyScale,
      taxRate: taxRate as string,
      taxInclusive: input.taxInclusive as boolean,
      taxRounding: SUPPORTED_TAX_ROUNDING,
      lines,
      tenders,
    },
  };
}

export function parseSaleListQuery(searchParams: URLSearchParams): ValidationResult<SaleListQuery> {
  const errors: Record<string, string> = {};
  const storeIdRaw = searchParams.get("storeId");
  const storeId = storeIdRaw === null || storeIdRaw === "" ? null : storeIdRaw;
  if (storeId !== null && !isUuid(storeId)) {
    errors.storeId = "Select a valid store.";
  }

  const rawQuery = searchParams.get("query");
  const query = rawQuery === null || rawQuery.trim() === "" ? null : rawQuery.trim().slice(0, 100);
  if (rawQuery !== null && rawQuery.trim().length > 100) {
    errors.query = "Search text must be at most 100 characters.";
  }

  const statusRaw = searchParams.get("status");
  const status = statusRaw === null || statusRaw === "" ? null : statusRaw;
  if (status !== null && status !== "completed") {
    errors.status = "Only completed sales are implemented.";
  }

  const fromRaw = searchParams.get("from");
  const toRaw = searchParams.get("to");
  const from = fromRaw === null || fromRaw === "" ? null : fromRaw;
  const to = toRaw === null || toRaw === "" ? null : toRaw;
  if (from !== null && !Number.isFinite(Date.parse(from))) {
    errors.from = "From date is invalid.";
  }
  if (to !== null && !Number.isFinite(Date.parse(to))) {
    errors.to = "To date is invalid.";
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
      storeId,
      query,
      status: status as "completed" | null,
      from: from === null ? null : new Date(from).toISOString(),
      to: to === null ? null : new Date(to).toISOString(),
      limit: limit as number,
      offset,
    },
  };
}

/** Ensures a value is exactly storable at six fractional digits. */
export function assertSixDecimalMoney(raw: string): boolean {
  try {
    return roundToScale(raw, 6) === normalizeDecimal(raw);
  } catch {
    return false;
  }
}

export function isNonNegativeMoney(raw: string): boolean {
  return isNonNegativeDecimal(raw);
}

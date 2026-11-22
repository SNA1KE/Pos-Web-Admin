/**
 * Catalog input validation and normalization.
 *
 * Hand-rolled, matching `src/auth/validation.ts`: no validator dependency is
 * approved, and the goal is a normalized value or field-keyed messages, never a
 * thrown internal error.
 *
 * Money rules (CAT-01 decision): amounts arrive as **strings**, are matched exactly
 * as decimals and are normalized to six fractional digits. JavaScript numbers are
 * rejected because binary floating point cannot represent decimal money exactly and
 * every currency is not 2-decimal (OPEN-DECISIONS #5). Six digits is a storage
 * superset, not a claim about display precision or rounding.
 */

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: Record<string, string>;
}

export interface VariantWriteInput {
  /** Present when updating an existing variant; null for a new one. */
  id: string | null;
  name: string;
  sku: string;
  barcode: string | null;
  /** Canonical decimal string with six fractional digits. */
  sellingPrice: string;
  cost: string | null;
  attributes: Record<string, string> | null;
}

export interface ProductWriteInput {
  name: string;
  description: string | null;
  variants: VariantWriteInput[];
}

export const MAX_VARIANTS = 50;
export const MAX_ATTRIBUTES = 20;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 13 integer digits is the most `numeric(19,6)` can hold. */
const MONEY_PATTERN = /^\d{1,13}(?:\.\d{1,6})?$/;

const BARCODE_PATTERN = /^[\x21-\x7e]{1,64}$/;

/**
 * Canonical SKU: trimmed and upper-cased so the per-tenant unique index behaves
 * case-insensitively without an expression index (which drizzle snapshots cannot
 * represent). The canonical form is what is stored and displayed.
 */
export function normalizeSku(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized.length < 1 || normalized.length > 64) {
    return null;
  }
  // Reject control characters; printable text is allowed so merchants can use
  // their own conventions (letters, digits, dashes, slashes, spaces).
  if (/[\x00-\x1f\x7f]/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function normalizeBarcode(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  return BARCODE_PATTERN.test(trimmed) ? trimmed : null;
}

function canonicalInteger(value: string): string {
  const stripped = value.replace(/^0+(?=\d)/, "");
  return stripped === "" ? "0" : stripped;
}

/**
 * Accepts an exact decimal string and returns it padded to six fractional digits.
 * Returns null for floats, negatives, exponent notation, oversized values and
 * anything with more precision than the column can store (never silently rounds).
 */
export function normalizeMoney(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!MONEY_PATTERN.test(trimmed)) {
    return null;
  }
  const [integer, fraction = ""] = trimmed.split(".");
  const normalizedInteger = canonicalInteger(integer);
  if (normalizedInteger.length > 13) {
    return null;
  }
  return `${normalizedInteger}.${fraction.padEnd(6, "0")}`;
}

/** Shortest exact representation, e.g. `12.500000` -> `12.5`. Display only. */
export function trimMoney(value: string): string {
  if (!value.includes(".")) {
    return value;
  }
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

function normalizeName(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 200) {
    return null;
  }
  return trimmed;
}

function normalizeVariantName(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 120) {
    return null;
  }
  return trimmed;
}

function normalizeDescription(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return null;
  }
  return trimmed.length <= 2000 ? trimmed : null;
}

function normalizeAttributes(
  raw: unknown,
  field: string,
  errors: Record<string, string>,
): Record<string, string> | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    errors[field] = "Attributes must be a set of name/value pairs.";
    return null;
  }

  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_ATTRIBUTES) {
    errors[field] = `At most ${MAX_ATTRIBUTES} attributes are allowed.`;
    return null;
  }

  const normalized: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim();
    if (key.length < 1 || key.length > 40) {
      errors[field] = "Attribute names must be between 1 and 40 characters.";
      return null;
    }
    if (typeof rawValue !== "string" || rawValue.trim().length > 80) {
      errors[field] = "Attribute values must be text of at most 80 characters.";
      return null;
    }
    normalized[key] = rawValue.trim();
  }

  return Object.keys(normalized).length > 0 ? normalized : null;
}

/**
 * Validates and normalizes a create/update payload.
 *
 * `variantIdsRequired` is false for create and true for update: an update may add new
 * variants (no id) but any id it supplies must be a UUID belonging to this product,
 * which the service verifies against the database.
 */
export function validateProductWrite(
  body: unknown,
  options: { variantIdsRequired: boolean },
): ValidationResult<ProductWriteInput> {
  const errors: Record<string, string> = {};
  const input = (body ?? {}) as Record<string, unknown>;

  const name = normalizeName(input.name);
  if (!name) {
    errors.name = "Product name must be between 1 and 200 characters.";
  }

  let description: string | null = null;
  if (input.description !== undefined && input.description !== null) {
    description = normalizeDescription(input.description);
    if (description === null && typeof input.description === "string" && input.description.trim() !== "") {
      errors.description = "Description must be at most 2000 characters.";
    }
  }

  const rawVariants = input.variants;
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
    errors.variants = "Add at least one variant.";
  } else if (rawVariants.length > MAX_VARIANTS) {
    errors.variants = `At most ${MAX_VARIANTS} variants are allowed.`;
  }

  const variants: VariantWriteInput[] = [];
  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();

  if (Array.isArray(rawVariants)) {
    rawVariants.forEach((rawVariant, index) => {
      const prefix = `variants.${index}`;
      const variant = (rawVariant ?? {}) as Record<string, unknown>;

      let id: string | null = null;
      if (variant.id !== undefined && variant.id !== null && variant.id !== "") {
        if (typeof variant.id !== "string" || !UUID_PATTERN.test(variant.id)) {
          errors[`${prefix}.id`] = "Invalid variant reference.";
          return;
        }
        if (!options.variantIdsRequired) {
          // Creating a product must never accept a caller-chosen variant id; ids are
          // assigned by the database.
          errors[`${prefix}.id`] = "New products cannot reference existing variants.";
          return;
        }
        id = variant.id;
      }

      const variantName = normalizeVariantName(variant.name);
      if (!variantName) {
        errors[`${prefix}.name`] = "Variant name must be between 1 and 120 characters.";
      }

      const sku = normalizeSku(variant.sku);
      if (!sku) {
        errors[`${prefix}.sku`] = "SKU must be between 1 and 64 characters.";
      } else if (seenSkus.has(sku)) {
        errors[`${prefix}.sku`] = "This SKU is used twice in this product.";
      } else {
        seenSkus.add(sku);
      }

      const barcode = normalizeBarcode(variant.barcode);
      if (variant.barcode !== undefined && variant.barcode !== null && variant.barcode !== "") {
        const rawBarcode = typeof variant.barcode === "string" ? variant.barcode.trim() : "";
        if (barcode === null && rawBarcode !== "") {
          errors[`${prefix}.barcode`] = "Barcode must be 1 to 64 printable characters with no spaces.";
        }
      }
      if (barcode) {
        if (seenBarcodes.has(barcode)) {
          errors[`${prefix}.barcode`] = "This barcode is used twice in this product.";
        } else {
          seenBarcodes.add(barcode);
        }
      }

      const sellingPrice = normalizeMoney(variant.sellingPrice);
      if (!sellingPrice) {
        errors[`${prefix}.sellingPrice`] =
          "Enter a price as a decimal with at most 6 decimal places (for example 12.50).";
      }

      let cost: string | null = null;
      if (variant.cost !== undefined && variant.cost !== null && variant.cost !== "") {
        cost = normalizeMoney(variant.cost);
        if (!cost) {
          errors[`${prefix}.cost`] =
            "Enter a cost as a decimal with at most 6 decimal places, or leave it blank.";
        }
      }

      const attributes = normalizeAttributes(variant.attributes, `${prefix}.attributes`, errors);

      if (
        variantName &&
        sku &&
        sellingPrice &&
        (!variant.cost || cost) &&
        !errors[`${prefix}.name`] &&
        !errors[`${prefix}.sku`] &&
        !errors[`${prefix}.barcode`] &&
        !errors[`${prefix}.sellingPrice`] &&
        !errors[`${prefix}.cost`] &&
        !errors[`${prefix}.attributes`]
      ) {
        variants.push({
          id,
          name: variantName,
          sku,
          barcode,
          sellingPrice,
          cost,
          attributes,
        });
      }
    });
  }

  if (Object.keys(errors).length > 0 || !name) {
    return { ok: false, errors };
  }

  return { ok: true, value: { name, description, variants } };
}

export interface ListQuery {
  query: string | null;
  status: "active" | "archived" | "all";
  limit: number;
  offset: number;
}

export function parseListQuery(params: URLSearchParams): ListQuery {
  const rawQuery = params.get("query")?.trim() ?? "";
  const query = rawQuery === "" ? null : rawQuery.slice(0, 100);

  const rawStatus = params.get("status");
  const status =
    rawStatus === "archived" || rawStatus === "all" || rawStatus === "active"
      ? rawStatus
      : "active";

  const rawLimit = Number(params.get("limit") ?? "25");
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 100 ? rawLimit : 25;

  const rawOffset = Number(params.get("offset") ?? "0");
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 && rawOffset <= 1_000_000 ? rawOffset : 0;

  return { query, status, limit, offset };
}

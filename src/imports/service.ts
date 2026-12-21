import { createHash } from "node:crypto";

import { and, asc, eq, isNull, sql } from "drizzle-orm";

import {
  CatalogConflictError,
  CatalogForbiddenError,
  createProduct,
  isCatalogWriter,
} from "@/catalog/service";
import { normalizeSku, validateProductWrite } from "@/catalog/validation";
import { withSession } from "@/db/client";
import { products, productVariants } from "@/db/schema";
import { recordAdjustment } from "@/inventory/service";
import { isZeroDecimal, normalizeDecimal } from "@/inventory/validation";

import { generateCSV, parseCSV, unguard } from "./csv";

/**
 * Spreadsheet imports. Each product or stock row commits on its own, so one bad row
 * never blocks the rest, and every rejected row is reported with its line number.
 */

const MAX_ROWS = 1000;
const PRODUCT_COLUMNS = [
  "name",
  "description",
  "variant",
  "sku",
  "barcode",
  "selling_price",
  "cost",
] as const;
const STOCK_COLUMNS = ["sku", "quantity"] as const;

export const PRODUCT_TEMPLATE = generateCSV([
  [...PRODUCT_COLUMNS],
  ["T-shirt", "Cotton", "Small", "TS-S", "", "12.50", "5.00"],
  ["T-shirt", "Cotton", "Large", "TS-L", "", "12.50", "5.00"],
]);
export const STOCK_TEMPLATE = generateCSV([[...STOCK_COLUMNS], ["TS-S", "20"]]);

export class ImportError extends Error {}

export type ImportResult = {
  imported: number;
  errors: Array<{ row: number; message: string }>;
};

type Row<K extends string> = Record<K, string> & { row: number };

function readRows<K extends string>(text: string, columns: readonly K[], required: K[]): Row<K>[] {
  const [header, ...body] = parseCSV(text);
  const names = (header ?? []).map((name) => name.trim().toLowerCase());
  const missing = required.filter((name) => !names.includes(name));
  if (missing.length > 0) {
    throw new ImportError(`The first row must name these columns: ${missing.join(", ")}.`);
  }
  if (body.length === 0) throw new ImportError("The file has no rows.");
  if (body.length > MAX_ROWS) {
    throw new ImportError(`Import at most ${MAX_ROWS} rows at a time.`);
  }
  return body.map((cells, index) => {
    const row = { row: index + 2 } as Row<K>;
    for (const name of columns) {
      const at = names.indexOf(name);
      (row as Record<string, unknown>)[name] = at < 0 ? "" : unguard((cells[at] ?? "").trim());
    }
    return row;
  });
}

/** Rows sharing a product name become variants of one product. Existing SKUs are reported, not changed. */
export async function importProducts(sessionId: string, text: string): Promise<ImportResult> {
  const groups = new Map<string, Row<(typeof PRODUCT_COLUMNS)[number]>[]>();
  for (const row of readRows(text, PRODUCT_COLUMNS, ["name", "sku", "selling_price"])) {
    groups.set(row.name, [...(groups.get(row.name) ?? []), row]);
  }
  const result: ImportResult = { imported: 0, errors: [] };
  for (const [name, group] of groups) {
    const checked = validateProductWrite(
      {
        name,
        description: group[0]!.description || null,
        variants: group.map((row) => ({
          name: row.variant || "Default",
          sku: row.sku,
          barcode: row.barcode || null,
          sellingPrice: row.selling_price,
          cost: row.cost || null,
          attributes: null,
        })),
      },
      { variantIdsRequired: false },
    );
    if (!checked.ok || !checked.value) {
      for (const [field, message] of Object.entries(checked.errors ?? {})) {
        const at = /^variants\.(\d+)/.exec(field);
        result.errors.push({ row: group[at ? Number(at[1]) : 0]!.row, message });
      }
      continue;
    }
    try {
      await createProduct(sessionId, checked.value);
      result.imported += 1;
    } catch (error) {
      if (!(error instanceof CatalogConflictError)) throw error;
      result.errors.push({ row: group[0]!.row, message: error.message });
    }
  }
  return result;
}

/** Same file + store + row always gives the same key, so importing a file twice adds stock once. */
function rowKey(storeId: string, text: string, row: number): string {
  const hex = createHash("sha256").update(`${storeId}\n${row}\n${text}`, "utf8").digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Adds the given quantities to what the store already has. */
export async function importStock(
  sessionId: string,
  storeId: string,
  text: string,
): Promise<ImportResult> {
  const rows = readRows(text, STOCK_COLUMNS, ["sku", "quantity"]);
  const variants = await withSession(sessionId, async (db, context) => {
    if (!isCatalogWriter(context.role)) throw new CatalogForbiddenError();
    const access = await db.execute(
      sql`SELECT auth.actor_can_use_store(${storeId}::uuid) AS allowed`,
    );
    if ((access.rows as Array<{ allowed: boolean }>)[0]?.allowed !== true) {
      throw new CatalogForbiddenError("You cannot manage stock for this store.");
    }
    const found = await db
      .select({ id: productVariants.id, sku: productVariants.sku })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.tenantId, context.tenantId),
          isNull(productVariants.archivedAt),
          isNull(products.archivedAt),
        ),
      );
    return new Map(found.map((variant) => [variant.sku, variant.id]));
  });

  const result: ImportResult = { imported: 0, errors: [] };
  for (const row of rows) {
    const variantId = variants.get(normalizeSku(row.sku) ?? "");
    const quantity = normalizeDecimal(row.quantity);
    if (!variantId) {
      result.errors.push({ row: row.row, message: `No product has the SKU "${row.sku}".` });
    } else if (!quantity || isZeroDecimal(quantity)) {
      result.errors.push({ row: row.row, message: "Quantity must be a number above zero." });
    } else {
      await recordAdjustment(sessionId, {
        storeId,
        variantId,
        direction: "increase",
        quantity,
        reason: "Stock import",
        reference: null,
        note: null,
        idempotencyKey: rowKey(storeId, text, row.row),
        lowStockThreshold: undefined,
      });
      result.imported += 1;
    }
  }
  return result;
}

/** Same columns as the import, so a file can be exported and loaded elsewhere. */
export async function exportProducts(sessionId: string): Promise<string> {
  const rows = await withSession(sessionId, async (db, context) => {
    if (!isCatalogWriter(context.role)) throw new CatalogForbiddenError();
    return db
      .select({ product: products, variant: productVariants })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.tenantId, context.tenantId),
          isNull(productVariants.archivedAt),
          isNull(products.archivedAt),
        ),
      )
      .orderBy(asc(products.name), asc(products.id), asc(productVariants.sku));
  });
  return generateCSV([
    [...PRODUCT_COLUMNS],
    ...rows.map(({ product, variant }) => [
      product.name,
      product.description ?? "",
      variant.name,
      variant.sku,
      variant.barcode ?? "",
      variant.sellingPrice,
      variant.cost ?? "",
    ]),
  ]);
}

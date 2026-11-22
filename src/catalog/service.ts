import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { withSession, type Db, type SessionContext } from "@/db/client";
import { appendOutboxEvent } from "@/db/outbox";
import { productVariants, products } from "@/db/schema";

import type { ProductWriteInput, VariantWriteInput } from "./validation";
import type { ListQuery } from "./validation";

/**
 * Product catalog domain service.
 *
 * Every function takes a session id, never a tenant id. `withSession()` proves the
 * session against the database and exposes the resolved tenant + role; PostgreSQL RLS
 * is the isolation boundary. Queries also filter `tenant_id` explicitly: that does
 * not replace RLS, it makes the intent readable and keeps `id` lookups deterministic
 * instead of relying on "no row because RLS".
 *
 * Writes, their variant rows and the outbox event share one transaction, because the
 * whole body of every exported function runs inside a single `withSession()` call.
 */

export interface VariantDto {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  /** Exact decimal string; never a JSON number. */
  sellingPrice: string;
  cost: string | null;
  attributes: Record<string, string> | null;
  archivedAt: string | null;
}

export interface ProductDto {
  id: string;
  name: string;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  variants: VariantDto[];
}

export interface ProductListResult {
  items: ProductDto[];
  total: number;
  limit: number;
  offset: number;
}

export class CatalogForbiddenError extends Error {
  constructor(message = "Your role cannot modify the product catalog.") {
    super(message);
    this.name = "CatalogForbiddenError";
  }
}

export class ProductNotFoundError extends Error {
  constructor(message = "Product not found.") {
    super(message);
    this.name = "ProductNotFoundError";
  }
}

export class CatalogConflictError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "CatalogConflictError";
    this.field = field;
  }
}

const CATALOG_WRITE_ROLES = new Set(["owner", "manager"]);

export function isCatalogWriter(role: string): boolean {
  return CATALOG_WRITE_ROLES.has(role);
}

function assertCanWrite(context: SessionContext): void {
  if (!isCatalogWriter(context.role)) {
    throw new CatalogForbiddenError();
  }
}

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

type VariantRow = typeof productVariants.$inferSelect;
type ProductRow = typeof products.$inferSelect;

function toVariantDto(row: VariantRow): VariantDto {
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    barcode: row.barcode,
    sellingPrice: row.sellingPrice,
    cost: row.cost,
    attributes: row.attributes ?? null,
    archivedAt: toIso(row.archivedAt),
  };
}

function toProductDto(product: ProductRow, variants: VariantRow[]): ProductDto {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    archivedAt: toIso(product.archivedAt),
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
    variants: variants.map(toVariantDto),
  };
}

async function loadVariants(db: Db, productId: string): Promise<VariantRow[]> {
  return db
    .select()
    .from(productVariants)
    .where(eq(productVariants.productId, productId))
    .orderBy(asc(productVariants.createdAt), asc(productVariants.name));
}

/**
 * Finds the offending PostgreSQL error (drizzle wraps driver errors in `cause`).
 * Mapping happens before the error leaves the service so route handlers never parse
 * database internals.
 */
function mapDatabaseError(error: unknown): never {
  let current: unknown = error;
  let code: string | undefined;
  let constraint: string | undefined;

  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === "string") {
      code = candidate.code;
      constraint = typeof candidate.constraint === "string" ? candidate.constraint : undefined;
      break;
    }
    current = candidate.cause;
  }

  if (code === "23505" && constraint === "product_variants_tenant_sku_unique") {
    throw new CatalogConflictError(
      "variants",
      "One of these SKUs is already used by another active variant in this business.",
    );
  }
  if (code === "23505" && constraint === "product_variants_tenant_barcode_unique") {
    throw new CatalogConflictError(
      "variants",
      "One of these barcodes is already used by another active variant in this business.",
    );
  }
  if (code === "23505") {
    throw new CatalogConflictError("variants", "A duplicate value conflicts with an existing variant.");
  }
  if (code === "23503") {
    throw new CatalogConflictError("variants", "A variant could not be linked to this product.");
  }
  if (code === "23514") {
    throw new CatalogConflictError("variants", "A value is outside the range this field allows.");
  }

  throw error;
}

async function run<T>(sessionId: string, work: (db: Db, context: SessionContext) => Promise<T>): Promise<T> {
  try {
    return await withSession(sessionId, work);
  } catch (error) {
    return mapDatabaseError(error);
  }
}

function variantValues(
  context: SessionContext,
  productId: string,
  variant: VariantWriteInput,
): typeof productVariants.$inferInsert {
  return {
    tenantId: context.tenantId,
    productId,
    name: variant.name,
    sku: variant.sku,
    barcode: variant.barcode,
    sellingPrice: variant.sellingPrice,
    cost: variant.cost,
    attributes: variant.attributes,
  };
}

/** Package the event snapshot. The writer adds the `v` version marker. */
function eventPayload(dto: ProductDto): Record<string, unknown> {
  return { product: dto };
}

export async function listProducts(sessionId: string, query: ListQuery): Promise<ProductListResult> {
  return run(sessionId, async (db, context) => {
    const filters: SQL[] = [];

    if (query.status === "active") {
      filters.push(sql`${products.archivedAt} is null`);
    } else if (query.status === "archived") {
      filters.push(sql`${products.archivedAt} is not null`);
    }

    if (query.query) {
      // position() rather than LIKE: no wildcard metacharacters to escape, so a user
      // typing `%` or `_` searches for those characters literally.
      filters.push(sql`(
        position(lower(${query.query}) in lower(${products.name})) > 0
        or exists (
          select 1 from ${productVariants}
          where ${productVariants.productId} = ${products.id}
            and ${productVariants.tenantId} = ${products.tenantId}
            and (
              position(lower(${query.query}) in lower(${productVariants.sku})) > 0
              or position(lower(${query.query}) in lower(coalesce(${productVariants.barcode}, ''))) > 0
            )
        )
      )`);
    }

    filters.push(sql`${products.tenantId} = ${context.tenantId}`);
    const where = and(...filters);

    const totalRows = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(products)
      .where(where);
    const total = totalRows[0]?.total ?? 0;

    const rows = await db
      .select()
      .from(products)
      .where(where)
      .orderBy(desc(products.createdAt), asc(products.id))
      .limit(query.limit)
      .offset(query.offset);

    const variantsByProduct = new Map<string, VariantRow[]>();
    if (rows.length > 0) {
      const variantRows = await db
        .select()
        .from(productVariants)
        .where(inArray(productVariants.productId, rows.map((row) => row.id)))
        .orderBy(asc(productVariants.createdAt), asc(productVariants.name));
      for (const variant of variantRows) {
        const list = variantsByProduct.get(variant.productId) ?? [];
        list.push(variant);
        variantsByProduct.set(variant.productId, list);
      }
    }

    return {
      items: rows.map((row) => toProductDto(row, variantsByProduct.get(row.id) ?? [])),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });
}

export async function getProduct(sessionId: string, productId: string): Promise<ProductDto> {
  return run(sessionId, async (db, context) => {
    const rows = await db
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.tenantId, context.tenantId)))
      .limit(1);

    const product = rows[0];
    if (!product) {
      throw new ProductNotFoundError();
    }

    const variants = await db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, product.id))
      .orderBy(asc(productVariants.createdAt), asc(productVariants.name));

    return toProductDto(product, variants);
  });
}

export async function createProduct(sessionId: string, input: ProductWriteInput): Promise<ProductDto> {
  return run(sessionId, async (db, context) => {
    assertCanWrite(context);

    const productRows = await db
      .insert(products)
      .values({
        tenantId: context.tenantId,
        name: input.name,
        description: input.description,
      })
      .returning();
    const product = productRows[0];

    await db
      .insert(productVariants)
      .values(input.variants.map((variant) => variantValues(context, product.id, variant)));

    // Re-read with the same deterministic ordering every read path uses, so the
    // create response is byte-for-byte the same shape as a subsequent GET.
    const variantRows = await loadVariants(db, product.id);

    const dto = toProductDto(product, variantRows);


    await appendOutboxEvent(db, {
      eventType: "product.created",
      aggregateType: "product",
      aggregateId: product.id,
      payload: eventPayload(dto),
    });

    return dto;
  });
}

export async function updateProduct(
  sessionId: string,
  productId: string,
  input: ProductWriteInput,
): Promise<ProductDto> {
  return run(sessionId, async (db, context) => {
    assertCanWrite(context);

    const productRows = await db
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.tenantId, context.tenantId)))
      .limit(1);
    const existing = productRows[0];
    if (!existing) {
      throw new ProductNotFoundError();
    }

    const existingVariants = await db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, existing.id));

    const byId = new Map(existingVariants.map((variant) => [variant.id, variant]));

    // A supplied id must already belong to this product (and therefore this tenant).
    // Anything else is a 404, not a validation message, so foreign ids cannot be
    // probed for existence.
    for (const variant of input.variants) {
      if (variant.id && !byId.has(variant.id)) {
        throw new ProductNotFoundError("Variant not found in this product.");
      }
    }

    const keptIds = new Set(
      input.variants.map((variant) => variant.id).filter((id): id is string => Boolean(id)),
    );

    // Archive first: the unique indexes are partial on `archived_at IS NULL`, so a
    // removed variant's SKU/barcode is free for a replacement in the same payload.
    const toArchive = existingVariants
      .filter((variant) => variant.archivedAt === null && !keptIds.has(variant.id))
      .map((variant) => variant.id);

    if (toArchive.length > 0) {
      await db
        .update(productVariants)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(inArray(productVariants.id, toArchive));
    }

    for (const variant of input.variants) {
      if (variant.id) {
        await db
          .update(productVariants)
          .set({
            name: variant.name,
            sku: variant.sku,
            barcode: variant.barcode,
            sellingPrice: variant.sellingPrice,
            cost: variant.cost,
            attributes: variant.attributes,
            archivedAt: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(productVariants.id, variant.id),
              eq(productVariants.productId, existing.id),
              eq(productVariants.tenantId, context.tenantId),
            ),
          );
      } else {
        await db
          .insert(productVariants)
          .values(variantValues(context, existing.id, variant))
          .returning();
      }
    }

    const updatedRows = await db
      .update(products)
      .set({ name: input.name, description: input.description, updatedAt: new Date() })
      .where(and(eq(products.id, existing.id), eq(products.tenantId, context.tenantId)))
      .returning();
    if (!updatedRows[0]) {
      throw new ProductNotFoundError();
    }

    const finalVariants = await db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, existing.id))
      .orderBy(asc(productVariants.createdAt), asc(productVariants.name));

    const dto = toProductDto(updatedRows[0], finalVariants);

    await appendOutboxEvent(db, {
      eventType: "product.updated",
      aggregateType: "product",
      aggregateId: dto.id,
      payload: eventPayload(dto),
    });

    return dto;
  });
}

/**
 * Archive a product. Idempotent: a second call returns the unchanged product and does
 * **not** emit a duplicate event, so a retried request cannot advance the cursor twice.
 * Historical rows are never deleted and no DELETE privilege exists for the app role.
 */
export async function archiveProduct(sessionId: string, productId: string): Promise<ProductDto> {
  return run(sessionId, async (db, context) => {
    assertCanWrite(context);

    const productRows = await db
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.tenantId, context.tenantId)))
      .limit(1);
    const existing = productRows[0];
    if (!existing) {
      throw new ProductNotFoundError();
    }

    const variants = await db
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, existing.id))
      .orderBy(asc(productVariants.createdAt), asc(productVariants.name));

    if (existing.archivedAt) {
      return toProductDto(existing, variants);
    }

    const updatedRows = await db
      .update(products)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(products.id, existing.id), eq(products.tenantId, context.tenantId)))
      .returning();
    const updated = updatedRows[0];
    if (!updated) {
      throw new ProductNotFoundError();
    }

    const dto = toProductDto(updated, variants);

    await appendOutboxEvent(db, {
      eventType: "product.archived",
      aggregateType: "product",
      aggregateId: dto.id,
      payload: eventPayload(dto),
    });

    return dto;
  });
}

/** Re-exported where a caller needs the row shape without reaching into the schema. */
export type { ProductRow, VariantRow };

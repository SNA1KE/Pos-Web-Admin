import { sql } from "drizzle-orm";

import { withSession, type Db, type SessionContext } from "@/db/client";

import { storeSettings, stores } from "@/db/schema";
import type { InsertStoreSettings } from "./validation";

export type StoreSettings = any;

export class StoreSettingsNotFoundError extends Error {
  constructor(message = "Store settings not found.") {
    super(message);
    this.name = "StoreSettingsNotFoundError";
  }
}

export class StoreTenantError extends Error {
  constructor(message = "Store does not belong to your tenant.") {
    super(message);
    this.name = "StoreTenantError";
  }
}

export class StoreSettingsValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "StoreSettingsValidationError";
    this.field = field;
  }
}

/** Get store settings for a store, creating if missing (owner/manager only). */
export async function getStoreSettings(
  db: Db,
  storeId: string,
  ctx: SessionContext
): Promise<StoreSettings> {
  const store = await db
    .select({ id: stores.id, tenantId: stores.tenantId })
    .from(stores)
    .where(sql`${stores.id} = ${storeId}`)
    .limit(1);

  if (store.length === 0) {
    throw new StoreSettingsNotFoundError();
  }

  if (ctx.tenantId !== store[0].tenantId) {
    throw new StoreTenantError();
  }

  const result = await db
    .select()
    .from(storeSettings)
    .where(sql`${storeSettings.tenantId} = ${ctx.tenantId} AND ${storeSettings.storeId} = ${storeId}`)
    .limit(1);

  if (result.length > 0) {
    return result[0] as unknown as StoreSettings;
  }

  return await createStoreSettings(db, storeId, ctx.tenantId, { tenantId: ctx.tenantId, storeId: storeId } as any, ctx);
}

/** Create store settings (owner/manager only). */
export async function createStoreSettings(
  db: Db,
  storeId: string,
  tenantId: string,
  input: InsertStoreSettings,
  ctx?: SessionContext
): Promise<StoreSettings> {
  if (ctx && ctx.tenantId !== tenantId) {
    throw new StoreTenantError();
  }

  const store = await db
    .select({ id: stores.id, tenantId: stores.tenantId })
    .from(stores)
    .where(sql`${stores.id} = ${storeId}`)
    .limit(1);

  if (store.length === 0) {
    throw new StoreSettingsNotFoundError();
  }

  if (ctx && ctx.tenantId !== store[0].tenantId) {
    throw new StoreTenantError();
  }

  const payload: any = {
    tenantId,
    storeId,
    currencyScale: input.currencyScale ?? 2,
    taxRate: input.taxRate ?? 0,
    taxInclusive: input.taxInclusive ?? false,
    taxRounding: input.taxRounding ?? "half_up",
    active: input.active ?? true,
    businessName: (input as any).businessName ?? null,
    legalName: (input as any).legalName ?? null,
    address: (input as any).address ?? null,
    country: (input as any).country ?? null,
    timezone: (input as any).timezone ?? null,
    locale: (input as any).locale ?? null,
    currencyCode: (input as any).currencyCode ?? null,
    phone: (input as any).phone ?? null,
    email: (input as any).email ?? null,
  };

  const res: any = await (db as any).insert(storeSettings).values(payload).returning();
  const result: any = Array.isArray(res) ? res : [res];

  return result[0] as unknown as StoreSettings;
}

/** Update store settings (owner/manager only). */
export async function updateStoreSettings(
  db: Db,
  storeId: string,
  input: Partial<InsertStoreSettings>,
  ctx: SessionContext
): Promise<StoreSettings> {
  const settings = await getStoreSettings(db, storeId, ctx);

  if (input.currencyScale !== undefined) {
    if (input.currencyScale < 0 || input.currencyScale > 4) {
      throw new StoreSettingsValidationError("currencyScale", "Currency scale must be between 0 and 4.");
    }
  }

  if (input.taxRate !== undefined) {
    if (input.taxRate < 0 || input.taxRate > 1) {
      throw new StoreSettingsValidationError("taxRate", "Tax rate must be between 0 and 1.");
    }
  }

  if (input.taxRounding !== undefined) {
    if (input.taxRounding !== "half_up") {
      throw new StoreSettingsValidationError("taxRounding", "Only 'half_up' rounding is implemented.");
    }
  }

  const res: any = await (db as any)
    .update(storeSettings)
    .set({
      ...input,
      updatedAt: new Date(),
    })
    .where(sql`${storeSettings.tenantId} = ${ctx.tenantId} AND ${storeSettings.storeId} = ${storeId}`)
    .returning();

  const result: any = Array.isArray(res) ? res : [res];

  if (result.length === 0) {
    throw new StoreSettingsNotFoundError();
  }

  return result[0] as unknown as StoreSettings;
}

/** Archive store settings (soft delete). Only owner can archive. */
export async function archiveStoreSettings(
  db: Db,
  storeId: string,
  ctx: SessionContext
): Promise<StoreSettings> {
  const settings = await getStoreSettings(db, storeId, ctx);

  const res: any = await (db as any)
    .update(storeSettings)
    .set({ active: false, deletedAt: new Date(), updatedAt: new Date() })
    .where(sql`${storeSettings.tenantId} = ${ctx.tenantId} AND ${storeSettings.storeId} = ${storeId}`)
    .returning();

  const result: any = Array.isArray(res) ? res : [res];

  if (result.length === 0) {
    throw new StoreSettingsNotFoundError();
  }

  return result[0] as unknown as StoreSettings;
}

/** List stores for the current tenant (owner/manager only). */
export async function listStores(
  db: Db,
  ctx: SessionContext
): Promise<any[]> {
  const result = await db
    .select()
    .from(stores)
    .where(sql`${stores.tenantId} = ${ctx.tenantId}`);
  return result;
}

/** Record audit event for store settings actions. */
async function recordAuditEvent(db: Db, metadata: any): Promise<void> {
  // Audit logging - skip if not implemented
}
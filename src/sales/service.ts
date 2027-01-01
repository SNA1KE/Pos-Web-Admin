import { and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";

import { withDevice, withSession, type Db, type DeviceContext } from "@/db/client";
import { appendOutboxEvent } from "@/db/outbox";
import type { CompanyColors } from "@/company/colors";
import { readCompanyColors } from "@/company/service";
import { accrueCommission, recordTip } from "@/commissions/service";
import {
  inventoryBalances,
  inventoryMovements,
  productVariants,
  products,
  saleLines,
  sales,
  saleTenders,
  shifts,
  storeCheckoutSettings,
  stores,
} from "@/db/schema";
import { resolveEmployeeSession } from "@/employees/session";
import {
  addDecimals,
  negateDecimal,
  normalizeDecimal as normalizeQuantity,
} from "@/inventory/validation";

import { saleRequestFingerprint } from "./fingerprint";
import {
  calculateLine,
  calculateTotals,
  compareMoney,
  multiplyMoney,
  normalizeDecimal as normalizeMoney,
  roundToScale,
  subtractMoney,
  sumMoney,
  type SaleLineCalculation,
} from "./money";
import type {
  CheckoutSettingsInput,
  SaleInput,
  SaleLineInput,
  SaleListQuery,
  SaleTenderInput,
} from "./validation";

/**
 * SALE-01 domain service.
 *
 * The device credential proves tenant and store. The employee is validated against an
 * active membership in the same tenant. Catalog prices are re-read server-side; a
 * stale offline price is rejected rather than trusted. Prices, descriptions and tax
 * configuration are snapshotted on immutable sale lines, so later catalog edits do
 * not rewrite receipts.
 *
 * Sale, lines, tenders, inventory movements and the outbox event are one transaction.
 * A client sale id is the idempotency key. Same key + same canonical request returns
 * the original sale; same key + different request is a conflict with no side effects.
 */

export class SaleCheckoutNotConfiguredError extends Error {
  constructor(message = "Checkout is not configured for this store.") {
    super(message);
    this.name = "SaleCheckoutNotConfiguredError";
  }
}

export class SaleCheckoutSettingsChangedError extends Error {
  constructor(
    message = "Checkout settings changed since this sale was recorded. Refresh checkout and retry.",
  ) {
    super(message);
    this.name = "SaleCheckoutSettingsChangedError";
  }
}

export class SaleForbiddenError extends Error {
  constructor(message = "Your role cannot manage checkout settings.") {
    super(message);
    this.name = "SaleForbiddenError";
  }
}

export class SaleStoreNotFoundError extends Error {
  constructor(message = "Store not found in this business.") {
    super(message);
    this.name = "SaleStoreNotFoundError";
  }
}

export class SaleEmployeeNotFoundError extends Error {
  constructor(message = "The selected employee is not active in this business.") {
    super(message);
    this.name = "SaleEmployeeNotFoundError";
  }
}

export class SaleShiftNotFoundError extends Error {
  constructor(message = "An open shift is required before taking a sale.") {
    super(message);
    this.name = "SaleShiftNotFoundError";
  }
}

export class SaleShiftClosedError extends Error {
  constructor(message = "This shift has closed. The queued sale was not uploaded; ask a manager to review it.") {
    super(message);
    this.name = "SaleShiftClosedError";
  }
}

export class SaleVariantNotFoundError extends Error {
  constructor(message = "A product variant is unavailable.") {
    super(message);
    this.name = "SaleVariantNotFoundError";
  }
}

export class SalePriceChangedError extends Error {
  readonly variantIds: string[];

  constructor(variantIds: string[]) {
    super("A product price changed. Refresh the catalog and try the sale again.");
    this.name = "SalePriceChangedError";
    this.variantIds = variantIds;
  }
}

export class SaleInsufficientStockError extends Error {
  readonly variantIds: string[];

  constructor(variantIds: string[]) {
    super("Some products do not have enough stock at this store.");
    this.name = "SaleInsufficientStockError";
    this.variantIds = variantIds;
  }
}

export class SaleConflictError extends Error {
  constructor(message = "This client sale id was already used with different details.") {
    super(message);
    this.name = "SaleConflictError";
  }
}

export class SaleNotFoundError extends Error {
  constructor(message = "Sale not found.") {
    super(message);
    this.name = "SaleNotFoundError";
  }
}

export class SaleTenderError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "SaleTenderError";
    this.field = field;
  }
}

const SETTINGS_ROLES = new Set(["owner", "manager"]);

export function canManageCheckout(role: string): boolean {
  return SETTINGS_ROLES.has(role);
}

export interface CheckoutSettingsDto {
  storeId: string;
  currencyCode: string;
  currencyScale: number;
  taxRate: string;
  taxInclusive: boolean;
  taxRounding: "half_up";
  updatedAt: string;
}

export interface EmployeeDto {
  id: string;
  email: string;
  displayName: string | null;
  role: string;
}

export interface CheckoutConfigDto {
  storeId: string;
  storeName: string;
  settings: CheckoutSettingsDto | null;
  employees: EmployeeDto[];
  /** null while the company uses the default look. */
  colors: CompanyColors | null;
}

export interface SaleLineDto {
  id: string;
  lineNumber: number;
  productId: string;
  variantId: string;
  sku: string;
  productName: string;
  variantName: string;
  description: string | null;
  quantity: string;
  unitPrice: string;
  discount: string;
  subtotal: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
}

export interface SaleTenderDto {
  id: string;
  tenderType: "cash" | "check" | "external_terminal";
  amount: string;
  reference: string | null;
  externalResult: string | null;
}

export interface SaleSummaryDto {
  id: string;
  saleNumber: number;
  status: "completed";
  storeId: string;
  storeName: string;
  employeeUserId: string;
  employeeEmail: string | null;
  shiftId: string | null;
  currencyCode: string;
  currencyScale: number;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
  tendersTotal: string;
  changeTotal: string;
  clientSaleId: string;
  clientCreatedAt: string;
  serverCreatedAt: string;
}

export interface SaleDto extends SaleSummaryDto {
  taxRate: string;
  taxInclusive: boolean;
  taxRounding: "half_up";
  lines: SaleLineDto[];
  tenders: SaleTenderDto[];
}

export interface SaleListResult {
  items: SaleSummaryDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateSaleResult {
  sale: SaleDto;
  idempotentReplay: boolean;
}

export interface SaleStoresResult {
  stores: Array<{ id: string; name: string; settings: CheckoutSettingsDto | null }>;
}

function toIso(value: Date): string {
  return value.toISOString();
}

function storedMoney(value: string): string {
  return normalizeMoney(value);
}

function storedQuantity(value: string): string {
  return normalizeQuantity(value) ?? "0";
}

function settingsDto(
  row: typeof storeCheckoutSettings.$inferSelect,
): CheckoutSettingsDto {
  return {
    storeId: row.storeId,
    currencyCode: row.currencyCode,
    currencyScale: row.currencyScale,
    taxRate: normalizeMoney(row.taxRate),
    taxInclusive: row.taxInclusive,
    taxRounding: "half_up",
    updatedAt: toIso(row.updatedAt),
  };
}

async function getStoreOrThrow(
  db: Db,
  context: { tenantId: string },
  storeId: string,
): Promise<{ id: string; name: string }> {
  const rows = await db
    .select({ id: stores.id, name: stores.name })
    .from(stores)
    .where(and(eq(stores.id, storeId), eq(stores.tenantId, context.tenantId), isNull(stores.deletedAt)))
    .limit(1);
  if (!rows[0]) {
    throw new SaleStoreNotFoundError();
  }
  return rows[0];
}

async function listEmployees(db: Db): Promise<EmployeeDto[]> {
  const result = await db.execute(sql`
    SELECT user_id, email, display_name, role
      FROM auth.list_tenant_members()
  `);
  return (
    result.rows as Array<{
      user_id: string;
      email: string;
      display_name: string | null;
      role: string;
    }>
  ).map((row) => ({
    id: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
  }));
}

async function getSettings(
  db: Db,
  tenantId: string,
  storeId: string,
): Promise<CheckoutSettingsDto | null> {
  const rows = await db
    .select()
    .from(storeCheckoutSettings)
    .where(
      and(
        eq(storeCheckoutSettings.tenantId, tenantId),
        eq(storeCheckoutSettings.storeId, storeId),
      ),
    )
    .limit(1);
  return rows[0] ? settingsDto(rows[0]) : null;
}

export async function listSaleStores(sessionId: string): Promise<SaleStoresResult> {
  return withSession(sessionId, async (db, context) => {
    const storeRows = await db
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(isNull(stores.deletedAt))
      .orderBy(asc(stores.name), asc(stores.id));
    const settingRows = await db
      .select()
      .from(storeCheckoutSettings)
      .where(eq(storeCheckoutSettings.tenantId, context.tenantId));
    const byStore = new Map(settingRows.map((row) => [row.storeId, settingsDto(row)]));
    return {
      stores: storeRows.map((store) => ({
        ...store,
        settings: byStore.get(store.id) ?? null,
      })),
    };
  });
}

export async function updateCheckoutSettings(
  sessionId: string,
  input: CheckoutSettingsInput,
): Promise<CheckoutSettingsDto> {
  return withSession(sessionId, async (db, context) => {
    if (!canManageCheckout(context.role)) {
      throw new SaleForbiddenError();
    }
    await getStoreOrThrow(db, context, input.storeId);

    const rows = await db
      .insert(storeCheckoutSettings)
      .values({
        tenantId: context.tenantId,
        storeId: input.storeId,
        currencyCode: input.currencyCode,
        currencyScale: input.currencyScale,
        taxRate: input.taxRate,
        taxInclusive: input.taxInclusive,
        taxRounding: input.taxRounding,
      })
      .onConflictDoUpdate({
        target: [storeCheckoutSettings.tenantId, storeCheckoutSettings.storeId],
        set: {
          currencyCode: input.currencyCode,
          currencyScale: input.currencyScale,
          taxRate: input.taxRate,
          taxInclusive: input.taxInclusive,
          taxRounding: input.taxRounding,
          updatedAt: new Date(),
        },
      })
      .returning();
    if (!rows[0]) {
      throw new Error("Checkout settings could not be saved.");
    }
    return settingsDto(rows[0]);
  });
}

export async function getDeviceCheckoutConfig(tokenHash: string): Promise<CheckoutConfigDto> {
  return withDevice(tokenHash, async (db, context) => {
    await db.execute(sql`SELECT auth.touch_current_device()`);
    const store = await getStoreOrThrow(db, context, context.storeId);
    return {
      storeId: store.id,
      storeName: store.name,
      settings: await getSettings(db, context.tenantId, context.storeId),
      employees: await listEmployees(db),
      colors: await readCompanyColors(db, context.tenantId),
    };
  });
}

interface PricedLine {
  input: SaleLineInput;
  lineNumber: number;
  productId: string;
  sku: string;
  productName: string;
  variantName: string;
  description: string | null;
  calculation: SaleLineCalculation;
}

async function toSummary(
  db: Db,
  row: typeof sales.$inferSelect,
  storeName: string,
  employeeEmail: string | null,
): Promise<SaleSummaryDto> {
  return {
    id: row.id,
    saleNumber: row.saleNumber,
    status: "completed",
    storeId: row.storeId,
    storeName,
    employeeUserId: row.employeeUserId,
    employeeEmail,
    shiftId: row.shiftId,
    currencyCode: row.currencyCode,
    currencyScale: row.currencyScale,
    subtotal: storedMoney(row.subtotal),
    discountTotal: storedMoney(row.discountTotal),
    taxTotal: storedMoney(row.taxTotal),
    total: storedMoney(row.total),
    tendersTotal: storedMoney(row.tendersTotal),
    changeTotal: storedMoney(row.changeTotal),
    clientSaleId: row.clientSaleId,
    clientCreatedAt: toIso(row.clientCreatedAt),
    serverCreatedAt: toIso(row.serverCreatedAt),
  };
}

export async function loadSale(
  db: Db,
  tenantId: string,
  saleId: string,
  employeeEmail?: string | null,
): Promise<SaleDto> {
  const saleRows = await db
    .select({ sale: sales, storeName: stores.name })
    .from(sales)
    .innerJoin(
      stores,
      and(eq(stores.id, sales.storeId), eq(stores.tenantId, sales.tenantId)),
    )
    .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
    .limit(1);
  const found = saleRows[0];
  if (!found) {
    throw new SaleNotFoundError();
  }

  const [lineRows, tenderRows] = await Promise.all([
    db
      .select()
      .from(saleLines)
      .where(and(eq(saleLines.tenantId, tenantId), eq(saleLines.saleId, saleId)))
      .orderBy(asc(saleLines.lineNumber)),
    db
      .select()
      .from(saleTenders)
      .where(and(eq(saleTenders.tenantId, tenantId), eq(saleTenders.saleId, saleId)))
      .orderBy(asc(saleTenders.createdAt), asc(saleTenders.id)),
  ]);

  let email = employeeEmail;
  if (email === undefined) {
    const employees = await listEmployees(db);
    email = employees.find((employee) => employee.id === found.sale.employeeUserId)?.email ?? null;
  }

  return {
    ...(await toSummary(db, found.sale, found.storeName, email)),
    taxRate: normalizeMoney(found.sale.taxRate),
    taxInclusive: found.sale.taxInclusive,
    taxRounding: "half_up",
    lines: lineRows.map((line) => ({
      id: line.id,
      lineNumber: line.lineNumber,
      productId: line.productId,
      variantId: line.variantId,
      sku: line.sku,
      productName: line.productName,
      variantName: line.variantName,
      description: line.description,
      quantity: storedQuantity(line.quantity),
      unitPrice: storedMoney(line.unitPrice),
      discount: storedMoney(line.discount),
      subtotal: storedMoney(line.subtotal),
      taxRate: normalizeMoney(line.taxRate),
      taxAmount: storedMoney(line.taxAmount),
      lineTotal: storedMoney(line.lineTotal),
    })),
    tenders: tenderRows.map((tender) => ({
      id: tender.id,
      tenderType: tender.tenderType as SaleTenderDto["tenderType"],
      amount: storedMoney(tender.amount),
      reference: tender.reference,
      externalResult: tender.externalResult,
    })),
  };
}

export async function getSale(sessionId: string, saleId: string): Promise<SaleDto> {
  return withSession(sessionId, async (db, context) => {
    return loadSale(db, context.tenantId, saleId);
  });
}

export async function listSales(
  sessionId: string,
  query: SaleListQuery,
): Promise<SaleListResult> {
  return withSession(sessionId, async (db, context) => {
    if (query.storeId) {
      await getStoreOrThrow(db, context, query.storeId);
    }
    const employees = await listEmployees(db);
    const emailById = new Map(employees.map((employee) => [employee.id, employee.email]));

    const filters: SQL[] = [eq(sales.tenantId, context.tenantId)];
    if (query.storeId) filters.push(eq(sales.storeId, query.storeId));
    if (query.status) filters.push(eq(sales.status, query.status));
    if (query.from) filters.push(gte(sales.serverCreatedAt, new Date(query.from)));
    if (query.to) filters.push(lte(sales.serverCreatedAt, new Date(query.to)));
    if (query.query) {
      const term = query.query.toLowerCase();
      filters.push(sql`(
        position(${term} in lower(${sales.saleNumber}::text)) > 0
        or exists (
          select 1 from ${saleLines}
           where ${saleLines.tenantId} = ${sales.tenantId}
             and ${saleLines.saleId} = ${sales.id}
             and (
               position(${term} in lower(${saleLines.productName})) > 0
               or position(${term} in lower(${saleLines.variantName})) > 0
               or position(${term} in lower(${saleLines.sku})) > 0
             )
        )
      )`);
    }
    const where = and(...filters);

    const totalRows = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(sales)
      .where(where);
    const total = totalRows[0]?.total ?? 0;

    const rows = await db
      .select({ sale: sales, storeName: stores.name })
      .from(sales)
      .innerJoin(
        stores,
        and(eq(stores.id, sales.storeId), eq(stores.tenantId, sales.tenantId)),
      )
      .where(where)
      .orderBy(desc(sales.serverCreatedAt), desc(sales.saleNumber))
      .limit(query.limit)
      .offset(query.offset);

    return {
      items: await Promise.all(
        rows.map((row) =>
          toSummary(db, row.sale, row.storeName, emailById.get(row.sale.employeeUserId) ?? null),
        ),
      ),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });
}

async function loadExistingSale(
  db: Db,
  tenantId: string,
  existing: typeof sales.$inferSelect,
): Promise<SaleDto> {
  return loadSale(db, tenantId, existing.id);
}

async function priceLines(
  db: Db,
  context: { tenantId: string },
  input: SaleInput,
  settings: CheckoutSettingsDto,
): Promise<{ lines: PricedLine[]; totals: ReturnType<typeof calculateTotals> }> {
  const variantIds = input.lines.map((line) => line.variantId);
  const rows = await db
    .select({
      id: productVariants.id,
      productId: productVariants.productId,
      name: productVariants.name,
      sku: productVariants.sku,
      sellingPrice: productVariants.sellingPrice,
      productName: products.name,
      description: products.description,
    })
    .from(productVariants)
    .innerJoin(
      products,
      and(eq(products.id, productVariants.productId), eq(products.tenantId, productVariants.tenantId)),
    )
    .where(
      and(
        eq(productVariants.tenantId, context.tenantId),
        inArray(productVariants.id, variantIds),
        isNull(productVariants.archivedAt),
        isNull(products.archivedAt),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const missing = variantIds.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new SaleVariantNotFoundError();
  }

  const changed: string[] = [];
  const priced = input.lines.map((line, index) => {
    const variant = byId.get(line.variantId)!;
    if (compareMoney(normalizeMoney(variant.sellingPrice), line.unitPrice) !== 0) {
      changed.push(line.variantId);
    }
    return {
      input: line,
      lineNumber: index + 1,
      productId: variant.productId,
      sku: variant.sku,
      productName: variant.productName,
      variantName: variant.name,
      description: variant.description,
      calculation: calculateLine({
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        currencyScale: settings.currencyScale,
        taxRate: settings.taxRate,
        taxInclusive: settings.taxInclusive,
      }),
    };
  });
  if (changed.length > 0) {
    throw new SalePriceChangedError(changed);
  }

  return {
    lines: priced,
    totals: calculateTotals(priced.map((line) => line.calculation), settings.currencyScale),
  };
}

function validateTenders(
  tenders: SaleTenderInput[],
  total: string,
  scale: number,
): { tendersTotal: string; changeTotal: string } {
  const tendersTotal = sumMoney(tenders.map((tender) => tender.amount), scale);
  if (compareMoney(tendersTotal, total) < 0) {
    throw new SaleTenderError("tenders", "Tenders do not cover the sale total.");
  }
  const changeTotal = subtractMoney(tendersTotal, total, scale);
  if (compareMoney(changeTotal, "0") > 0) {
    const cash = sumMoney(
      tenders.filter((tender) => tender.tenderType === "cash").map((tender) => tender.amount),
      scale,
    );
    if (compareMoney(cash, changeTotal) < 0) {
      throw new SaleTenderError(
        "tenders",
        "Only cash tenders can produce change; reduce non-cash amounts.",
      );
    }
  }
  return { tendersTotal, changeTotal };
}

async function lockAndDecrementStock(
  db: Db,
  context: DeviceContext,
  saleId: string,
  saleNumber: number,
  employeeUserId: string,
  lines: PricedLine[],
): Promise<void> {
  const ordered = [...lines].sort((a, b) => a.input.variantId.localeCompare(b.input.variantId));
  const insufficient: string[] = [];

  for (const line of ordered) {
    const balanceRows = await db
      .select()
      .from(inventoryBalances)
      .where(
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, context.storeId),
          eq(inventoryBalances.variantId, line.input.variantId),
        ),
      )
      .for("update")
      .limit(1);
    const balance = balanceRows[0];
    const before = balance ? storedQuantity(balance.quantity) : "0";
    if (!balance || compareMoney(before, line.input.quantity) < 0) {
      insufficient.push(line.input.variantId);
      continue;
    }
    const delta = negateDecimal(line.input.quantity);
    const after = addDecimals(before, delta);
    await db
      .update(inventoryBalances)
      .set({ quantity: after, updatedAt: new Date() })
      .where(
        and(
          eq(inventoryBalances.tenantId, context.tenantId),
          eq(inventoryBalances.storeId, context.storeId),
          eq(inventoryBalances.variantId, line.input.variantId),
        ),
      );
    const movementRows = await db
      .insert(inventoryMovements)
      .values({
        tenantId: context.tenantId,
        storeId: context.storeId,
        variantId: line.input.variantId,
        saleId,
        quantityDelta: delta,
        quantityBefore: before,
        quantityAfter: after,
        reason: "sale",
        reference: `SALE-${saleNumber}`,
        note: null,
        actorUserId: employeeUserId,
      })
      .returning();
    const movement = movementRows[0];
    if (!movement) {
      throw new Error("The inventory movement could not be recorded.");
    }

    await appendOutboxEvent(db, {
      eventType: "inventory.balance_changed",
      aggregateType: "inventory",
      aggregateId: line.input.variantId,
      payload: {
        v: 1,
        movementId: movement.id,
        storeId: context.storeId,
        variantId: line.input.variantId,
        delta,
        resultingBalance: after,
        reason: "sale",
        sourceType: "sale",
        sourceId: saleId,
        createdAt: new Date().toISOString(),
      },
    });
  }

  if (insufficient.length > 0) {
    throw new SaleInsufficientStockError(insufficient);
  }
}

export async function createSaleFromDevice(
  tokenHash: string,
  employeeSessionTokenHash: string,
  input: SaleInput,
): Promise<CreateSaleResult> {
  return withDevice(tokenHash, async (db, context) => {
    await db.execute(sql`SELECT auth.touch_current_device()`);

    const fingerprint = saleRequestFingerprint(input);
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${context.tenantId}:sale:${input.clientSaleId}`}, 0))`,
    );

    const existingRows = await db
      .select()
      .from(sales)
      .where(
        and(eq(sales.tenantId, context.tenantId), eq(sales.clientSaleId, input.clientSaleId)),
      )
      .limit(1);
    const existing = existingRows[0];
    if (existing) {
      // Idempotency is tenant-scoped in storage, but a device may only replay a
      // sale recorded for its own store. Without this check a device at another
      // store could retrieve another store's receipt by reusing the client UUID.
      if (existing.storeId !== context.storeId) {
        throw new SaleConflictError(
          "This client sale id belongs to a sale recorded at another store.",
        );
      }
      if (existing.requestFingerprint !== fingerprint) {
        throw new SaleConflictError();
      }
      return { sale: await loadExistingSale(db, context.tenantId, existing), idempotentReplay: true };
    }

    const session = await resolveEmployeeSession(
      db,
      employeeSessionTokenHash,
      new Date(input.clientCreatedAt),
    );
    if (session.userId !== input.employeeUserId) {
      throw new SaleForbiddenError("The sale employee does not match the signed-in employee.");
    }

    const settings = await getSettings(db, context.tenantId, context.storeId);
    if (!settings) {
      throw new SaleCheckoutNotConfiguredError();
    }
    if (
      settings.currencyCode !== input.currencyCode ||
      settings.currencyScale !== input.currencyScale ||
      compareMoney(settings.taxRate, input.taxRate) !== 0 ||
      settings.taxInclusive !== input.taxInclusive ||
      settings.taxRounding !== input.taxRounding
    ) {
      throw new SaleCheckoutSettingsChangedError();
    }

    const shiftRows = await db
      .select()
      .from(shifts)
      .where(
        and(
          eq(shifts.id, input.shiftId),
          eq(shifts.tenantId, context.tenantId),
          eq(shifts.storeId, context.storeId),
          eq(shifts.deviceId, context.deviceId),
          eq(shifts.employeeUserId, session.userId),
        ),
      )
      .for("share")
      .limit(1);
    const shift = shiftRows[0];
    if (!shift) {
      throw new SaleShiftNotFoundError();
    }
    if (shift.status !== "open") {
      throw new SaleShiftClosedError();
    }
    // A small tolerance absorbs terminal clock skew while still rejecting sales that
    // were recorded before the drawer opened.
    if (new Date(input.clientCreatedAt).getTime() < shift.openedAt.getTime() - 10 * 60 * 1000) {
      throw new SaleShiftNotFoundError("This sale predates the open shift.");
    }
    if (
      shift.currencyCode !== settings.currencyCode ||
      shift.currencyScale !== settings.currencyScale
    ) {
      throw new SaleCheckoutSettingsChangedError();
    }

    const { lines, totals } = await priceLines(db, context, input, settings);
    const { tendersTotal, changeTotal } = validateTenders(
      input.tenders,
      totals.total,
      settings.currencyScale,
    );

    const saleRows = await db
      .insert(sales)
      .values({
        tenantId: context.tenantId,
        storeId: context.storeId,
        employeeUserId: input.employeeUserId,
        shiftId: input.shiftId,
        deviceId: context.deviceId,
        status: "completed",
        currencyCode: settings.currencyCode,
        currencyScale: settings.currencyScale,
        taxRate: settings.taxRate,
        taxInclusive: settings.taxInclusive,
        taxRounding: settings.taxRounding,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxTotal: totals.taxTotal,
        total: totals.total,
        tendersTotal,
        changeTotal,
        clientSaleId: input.clientSaleId,
        requestFingerprint: fingerprint,
        clientCreatedAt: new Date(input.clientCreatedAt),
      })
      .returning();
    const sale = saleRows[0];
    if (!sale) {
      throw new Error("The sale could not be recorded.");
    }

    await db.insert(saleLines).values(
      lines.map((line) => ({
        tenantId: context.tenantId,
        saleId: sale.id,
        lineNumber: line.lineNumber,
        productId: line.productId,
        variantId: line.input.variantId,
        sku: line.sku,
        productName: line.productName,
        variantName: line.variantName,
        description: line.description,
        quantity: line.input.quantity,
        unitPrice: line.input.unitPrice,
        discount: line.calculation.discount,
        subtotal: line.calculation.subtotal,
        taxRate: settings.taxRate,
        taxAmount: line.calculation.tax,
        lineTotal: line.calculation.total,
      })),
    );

    await db.insert(saleTenders).values(
      input.tenders.map((tender) => ({
        tenantId: context.tenantId,
        saleId: sale.id,
        tenderType: tender.tenderType,
        amount: tender.amount,
        reference: tender.reference,
        externalResult: tender.externalResult,
      })),
    );

    await lockAndDecrementStock(
      db,
      context,
      sale.id,
      sale.saleNumber,
      input.employeeUserId,
      lines,
    );

    await appendOutboxEvent(db, {
      eventType: "sale.completed",
      aggregateType: "sale",
      aggregateId: sale.id,
      payload: {
        v: 3,
        saleId: sale.id,
        saleNumber: sale.saleNumber,
        storeId: context.storeId,
        employeeUserId: input.employeeUserId,
        employeeSessionId: session.employeeSessionId,
        shiftId: input.shiftId,
        currencyCode: settings.currencyCode,
        currencyScale: settings.currencyScale,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxTotal: totals.taxTotal,
        total: totals.total,
        tendersTotal,
        changeTotal,
        clientSaleId: input.clientSaleId,
        serverCreatedAt: sale.serverCreatedAt.toISOString(),
        // Lets every other till in the store show the full receipt.
        lines: lines.map((line) => ({
          variantId: line.input.variantId,
          sku: line.sku,
          productName: line.productName,
          variantName: line.variantName,
          quantity: line.input.quantity,
          unitPrice: line.input.unitPrice,
          taxAmount: line.calculation.tax,
          lineTotal: line.calculation.total,
        })),
        tenders: input.tenders.map(({ tenderType, amount }) => ({ tenderType, amount })),
      },
    });

    // Commissions and tips are best-effort: a failure must not lose the sale. A failed
    // statement aborts the whole PostgreSQL transaction, so each runs behind a savepoint.
    await bestEffort(db, "commission accrual", () =>
      accrueCommission(
        db,
        sale.id,
        context.tenantId,
        context.storeId,
        input.employeeUserId,
        parseFloat(totals.total),
        settings.currencyCode,
      ),
    );

    // Record tips from tenders
    for (const tender of input.tenders) {
      const tipAmount = tender.tipAmount;
      if (tipAmount && parseFloat(tipAmount) > 0) {
        await bestEffort(db, "tip recording", () =>
          recordTip(
            db,
            context.tenantId,
            context.storeId,
            input.employeeUserId,
            sale.id,
            sale.id, // tenderId placeholder
            parseFloat(tipAmount),
            settings.currencyCode,
          ),
        );
      }
    }

    return {
      sale: await loadSale(
        db,
        context.tenantId,
        sale.id,
        session.email,
      ),
      idempotentReplay: false,
    };
  });
}

export function saleLineAmountForDisplay(
  unitPrice: string,
  quantity: string,
  scale: number,
): string {
  return multiplyMoney(unitPrice, quantity, scale);
}

export function saleAmountIsZero(value: string, scale: number): boolean {
  return roundToScale(value, scale) === roundToScale("0", scale);
}

/** Runs an optional step behind a savepoint so its failure cannot abort the sale. */
async function bestEffort(db: Db, label: string, step: () => Promise<unknown>): Promise<void> {
  await db.execute(sql`SAVEPOINT best_effort`);
  try {
    await step();
    await db.execute(sql`RELEASE SAVEPOINT best_effort`);
  } catch (error) {
    await db.execute(sql`ROLLBACK TO SAVEPOINT best_effort`);
    console.error(`[sales] ${label} failed:`, error);
  }
}

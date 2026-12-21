import { and, asc, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";

import { recordAuditEvent } from "@/audit/service";
import { appendOutboxEvent } from "@/db/outbox";
import {
  withDevice,
  withSession,
  type Db,
  type DeviceContext,
} from "@/db/client";
import { shiftEvents, shifts, storeCheckoutSettings, stores } from "@/db/schema";
import { addMoney, compareMoney, formatMoney, roundToScale, subtractMoney } from "@/sales/money";
import { normalizeMoney } from "@/sales/validation";

import {
  EmployeeSessionInvalidError,
  resolveCurrentEmployeeSession,
  resolveEmployeeSession,
  type ResolvedEmployeeSession,
} from "@/employees/session";

/**
 * OPS-01 shift lifecycle.
 *
 * One open shift per (tenant, store, employee) and one per (tenant, device) is enforced
 * by partial unique indexes. Expected cash is exactly:
 *
 *   opening float + cash tender amounts - change - cash refunds paid from this drawer
 *
 * Sales are linked to the shift; cash-in/out is not implemented and is never guessed.
 * A sale is admitted only while the shift is open. Closing takes `FOR UPDATE` while a
 * sale takes `FOR SHARE`, so a concurrently processed sale is either included in the
 * close or rejected after the close, never silently omitted.
 */

const SHIFT_REVIEW_ROLES = new Set(["owner", "manager"]);

export class ShiftForbiddenError extends Error {
  constructor(message = "Your role cannot manage shifts.") {
    super(message);
    this.name = "ShiftForbiddenError";
  }
}

export class ShiftNotFoundError extends Error {
  constructor(message = "Shift not found.") {
    super(message);
    this.name = "ShiftNotFoundError";
  }
}

export class ShiftAlreadyOpenError extends Error {
  constructor(message = "This terminal or employee already has an open shift.") {
    super(message);
    this.name = "ShiftAlreadyOpenError";
  }
}

export class ShiftClosedError extends Error {
  constructor(message = "This shift is already closed.") {
    super(message);
    this.name = "ShiftClosedError";
  }
}

export class ShiftValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "ShiftValidationError";
    this.field = field;
  }
}

export interface ShiftTotals {
  cashTendersTotal: string;
  changeTotal: string;
  cashRefundsTotal: string;
  expectedCash: string;
  saleCount: number;
}

export interface ShiftEventDto {
  id: string;
  eventType: "opened" | "closed";
  actorUserId: string;
  deviceId: string;
  occurredAt: string;
  metadata: Record<string, unknown>;
}

export interface ShiftDto {
  id: string;
  status: "open" | "closed";
  storeId: string;
  storeName: string;
  deviceId: string;
  employeeUserId: string;
  employeeEmail: string | null;
  employeeDisplayName: string | null;
  employeeSessionId: string;
  currencyCode: string;
  currencyScale: number;
  openingFloat: string;
  openedAt: string;
  closedAt: string | null;
  cashTendersTotal: string;
  changeTotal: string;
  cashRefundsTotal: string;
  expectedCash: string;
  closingCountedCash: string | null;
  variance: string | null;
  saleCount: number;
  closedByUserId: string | null;
  closedByEmail: string | null;
  closingNote: string | null;
}

export interface ShiftDetailDto extends ShiftDto {
  events: ShiftEventDto[];
}

export interface ShiftListQuery {
  storeId?: string | null;
  status?: "open" | "closed" | null;
  from?: string | null;
  to?: string | null;
  limit: number;
  offset: number;
}

export interface ShiftListResult {
  items: ShiftDto[];
  total: number;
  limit: number;
  offset: number;
}

interface DirectoryRow {
  user_id: string;
  email: string;
  display_name: string | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null): string | null {
  return value ? toIso(value) : null;
}

function money(value: string | null | undefined): string {
  return normalizeMoney(value ?? "0") ?? "0";
}

/**
 * Variance is the one signed amount on a shift. `normalizeMoney` deliberately
 * rejects negatives, so it must not be used here or every short drawer becomes 0.
 */
function signedMoney(value: string | null | undefined): string {
  if (value === null || value === undefined) return "0";
  try {
    return roundToScale(value, 4);
  } catch {
    return value;
  }
}

function parseCash(raw: unknown, field: string, scale: number): string {
  const normalized = normalizeMoney(raw);
  if (!normalized) {
    throw new ShiftValidationError(field, "Enter a valid amount.");
  }
  if (compareMoney(normalized, "0") < 0) {
    throw new ShiftValidationError(field, "Amount cannot be negative.");
  }
  if (compareMoney(normalized, "999999999999") >= 0) {
    throw new ShiftValidationError(field, "Amount is too large.");
  }
  if (compareMoney(roundToScale(normalized, scale), normalized) !== 0) {
    throw new ShiftValidationError(
      field,
      `Use at most ${scale} decimal place${scale === 1 ? "" : "s"}.`,
    );
  }
  return normalized;
}

function parseNote(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") {
    throw new ShiftValidationError("note", "Note must be text.");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > 500) {
    throw new ShiftValidationError("note", "Note must be 500 characters or fewer.");
  }
  return trimmed;
}

async function directory(db: Db, forDevice = false): Promise<Map<string, DirectoryRow>> {
  const result = forDevice
    ? await db.execute(sql`SELECT user_id, email, display_name FROM auth.list_tenant_members()`)
    : await db.execute(sql`SELECT user_id, email, display_name FROM auth.list_employees()`);
  return new Map(
    (result.rows as unknown as DirectoryRow[]).map((row) => [row.user_id, row]),
  );
}

export async function totalsFor(db: Db, tenantId: string, shiftId: string, scale: number) {
  const result = await db.execute(sql`
    SELECT
      (SELECT count(*)::int FROM public.sales s
        WHERE s.tenant_id = ${tenantId}::uuid AND s.shift_id = ${shiftId}::uuid) AS sale_count,
      (SELECT coalesce(sum(s.change_total), 0)::text FROM public.sales s
        WHERE s.tenant_id = ${tenantId}::uuid AND s.shift_id = ${shiftId}::uuid) AS change_total,
      (SELECT coalesce(sum(t.amount), 0)::text
         FROM public.sale_tenders t
         JOIN public.sales s ON s.id = t.sale_id AND s.tenant_id = t.tenant_id
        WHERE s.tenant_id = ${tenantId}::uuid
          AND s.shift_id = ${shiftId}::uuid
          AND t.tender_type = 'cash') AS cash_tenders_total,
      (SELECT coalesce(sum(r.amount), 0)::text FROM public.refunds r
        WHERE r.tenant_id = ${tenantId}::uuid AND r.shift_id = ${shiftId}::uuid
          AND r.refund_method = 'cash' AND r.status = 'completed') AS cash_refunds_total
  `);
  const row = (result.rows as Array<{
    sale_count: number;
    change_total: string;
    cash_tenders_total: string;
    cash_refunds_total: string;
  }>)[0];
  const cash = money(row?.cash_tenders_total);
  const change = money(row?.change_total);
  const refunded = money(row?.cash_refunds_total);
  return {
    saleCount: row?.sale_count ?? 0,
    cashTendersTotal: cash,
    changeTotal: change,
    cashRefundsTotal: refunded,
    expectedCash: subtractMoney(subtractMoney(cash, change, scale), refunded, scale),
  };
}

function dto(
  row: typeof shifts.$inferSelect,
  storeName: string,
  employee: DirectoryRow | undefined,
  closer: DirectoryRow | undefined,
  totals: ShiftTotals,
): ShiftDto {
  const expected =
    row.status === "closed" && row.expectedCash
      ? money(row.expectedCash)
      : addMoney(money(row.openingFloat), totals.expectedCash, row.currencyScale);
  const counted = row.closingCountedCash ? money(row.closingCountedCash) : null;
  return {
    id: row.id,
    status: row.status as "open" | "closed",
    storeId: row.storeId,
    storeName,
    deviceId: row.deviceId,
    employeeUserId: row.employeeUserId,
    employeeEmail: employee?.email ?? null,
    employeeDisplayName: employee?.display_name ?? null,
    employeeSessionId: row.employeeSessionId,
    currencyCode: row.currencyCode,
    currencyScale: row.currencyScale,
    openingFloat: money(row.openingFloat),
    openedAt: toIso(row.openedAt),
    closedAt: toIsoOrNull(row.closedAt),
    cashTendersTotal: totals.cashTendersTotal,
    changeTotal: totals.changeTotal,
    cashRefundsTotal: totals.cashRefundsTotal,
    expectedCash: expected,
    closingCountedCash: counted,
    variance:
      row.variance !== null
        ? signedMoney(row.variance)
        : counted !== null
          ? subtractMoney(counted, expected, row.currencyScale)
          : null,
    saleCount: totals.saleCount,
    closedByUserId: row.closedByUserId,
    closedByEmail: closer?.email ?? null,
    closingNote: row.closingNote,
  };
}

export function formatShiftMoney(value: string, shift: Pick<ShiftDto, "currencyScale" | "currencyCode">) {
  return formatMoney(value, shift.currencyScale, shift.currencyCode);
}

async function loadShift(
  db: Db,
  tenantId: string,
  shiftId: string,
  forDevice = false,
  lock: "share" | "update" | null = null,
): Promise<{ row: typeof shifts.$inferSelect; dto: ShiftDto }> {
  const base = db
    .select({ shift: shifts, storeName: stores.name })
    .from(shifts)
    .innerJoin(
      stores,
      and(eq(stores.id, shifts.storeId), eq(stores.tenantId, shifts.tenantId)),
    )
    .where(and(eq(shifts.id, shiftId), eq(shifts.tenantId, tenantId)))
    .limit(1);
  const rows =
    lock === "update" ? await base.for("update") : lock === "share" ? await base.for("share") : await base;
  const found = rows[0];
  if (!found) {
    throw new ShiftNotFoundError();
  }
  const people = await directory(db, forDevice);
  const totals = await totalsFor(db, tenantId, shiftId, found.shift.currencyScale);
  return {
    row: found.shift,
    dto: dto(
      found.shift,
      found.storeName,
      people.get(found.shift.employeeUserId),
      found.shift.closedByUserId ? people.get(found.shift.closedByUserId) : undefined,
      totals,
    ),
  };
}

export async function openShiftWithEmployeeToken(
  deviceTokenHash: string,
  employeeTokenHash: string,
  openingFloatRaw: unknown,
): Promise<ShiftDto> {
  return withDevice(deviceTokenHash, async (db, context) => {
    const session = await resolveCurrentEmployeeSession(db, context, employeeTokenHash);
    return openShiftForSession(db, context, session, openingFloatRaw);
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A drawer the till opened without internet, uploaded later (offline PIN, 0022).
 * The till chose the shift id, so a retried upload returns the same drawer. The
 * employee must have been signed in on this till (online or with an offline pass) at
 * `openedAt`. Such drawers may overlap another open drawer; they are never refused for that.
 */
export async function uploadOfflineShiftWithEmployeeToken(
  deviceTokenHash: string,
  employeeTokenHash: string,
  input: { shiftId: unknown; openedAt: unknown; openingFloat: unknown },
): Promise<{ shift: ShiftDto; replay: boolean }> {
  if (typeof input.shiftId !== "string" || !UUID.test(input.shiftId)) {
    throw new ShiftValidationError("shiftId", "shiftId must be a UUID.");
  }
  const openedAt = typeof input.openedAt === "string" ? new Date(input.openedAt) : new Date(NaN);
  const now = Date.now();
  if (
    Number.isNaN(openedAt.getTime()) ||
    openedAt.getTime() > now + 10 * 60 * 1000 ||
    openedAt.getTime() < now - 8 * 24 * 60 * 60 * 1000
  ) {
    throw new ShiftValidationError("openedAt", "openedAt must be a recent ISO time.");
  }
  const shiftId = input.shiftId.toLowerCase();
  return withDevice(deviceTokenHash, async (db, context) => {
    const session = await resolveEmployeeSession(db, employeeTokenHash, openedAt);
    if (session.tenantId !== context.tenantId || session.storeId !== context.storeId) {
      throw new EmployeeSessionInvalidError();
    }
    const existing = await db
      .select()
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.tenantId, context.tenantId)))
      .limit(1);
    if (existing[0]) {
      if (existing[0].deviceId !== context.deviceId || existing[0].employeeUserId !== session.userId) {
        throw new ShiftForbiddenError("This shift id belongs to another drawer.");
      }
      return { shift: (await loadShift(db, context.tenantId, shiftId, true)).dto, replay: true };
    }
    const shift = await openShiftForSession(db, context, session, input.openingFloat, {
      id: shiftId,
      openedAt,
    });
    return { shift, replay: false };
  });
}

async function openShiftForSession(
  db: Db,
  context: DeviceContext,
  session: ResolvedEmployeeSession,
  openingFloatRaw: unknown,
  offline?: { id: string; openedAt: Date },
): Promise<ShiftDto> {
  const settingsRows = await db
    .select()
    .from(storeCheckoutSettings)
    .where(
      and(
        eq(storeCheckoutSettings.tenantId, context.tenantId),
        eq(storeCheckoutSettings.storeId, context.storeId),
      ),
    )
    .limit(1);
  const settings = settingsRows[0];
  if (!settings) {
    throw new ShiftValidationError("openingFloat", "Configure checkout before opening a shift.");
  }
  const openingFloat = parseCash(openingFloatRaw, "openingFloat", settings.currencyScale);

  try {
    const inserted = await db
      .insert(shifts)
      .values({
        tenantId: context.tenantId,
        storeId: context.storeId,
        employeeUserId: session.userId,
        deviceId: context.deviceId,
        employeeSessionId: session.employeeSessionId,
        status: "open",
        currencyCode: settings.currencyCode,
        currencyScale: settings.currencyScale,
        openingFloat,
        ...(offline ? { id: offline.id, openedAt: offline.openedAt, openedOffline: true } : {}),
      })
      .returning();
    const shift = inserted[0];
    if (!shift) {
      throw new Error("The shift could not be opened.");
    }

    await db.insert(shiftEvents).values({
      tenantId: context.tenantId,
      storeId: context.storeId,
      shiftId: shift.id,
      eventType: "opened",
      actorUserId: session.userId,
      deviceId: context.deviceId,
      metadata: { openingFloat, currencyCode: settings.currencyCode },
    });
    await appendShiftEvent(db, shift, "shift.opened", null);
    await recordAuditEvent(db, {
      tenantId: context.tenantId,
      storeId: context.storeId,
      actorUserId: session.userId,
      actorType: "employee",
      action: offline ? "shift.opened_offline" : "shift.opened",
      entityType: "shift",
      entityId: shift.id,
      metadata: { openingFloat, deviceId: context.deviceId, ...(offline ? { uploadedAt: new Date().toISOString() } : {}) },
    });

    const loaded = await loadShift(db, context.tenantId, shift.id, true);
    return loaded.dto;
  } catch (error) {
    if (findPgCode(error) === "23505") {
      throw new ShiftAlreadyOpenError();
    }
    throw error;
  }
}

function findPgCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (typeof candidate.code === "string") return candidate.code;
    current = candidate.cause;
  }
  return undefined;
}

export async function getCurrentShiftWithEmployeeToken(
  deviceTokenHash: string,
  employeeTokenHash: string,
): Promise<ShiftDto | null> {
  return withDevice(deviceTokenHash, async (db, context) => {
    await resolveCurrentEmployeeSession(db, context, employeeTokenHash);
    const rows = await db
      .select({ id: shifts.id })
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, context.tenantId),
          eq(shifts.deviceId, context.deviceId),
          eq(shifts.status, "open"),
        ),
      )
      .limit(1);
    if (!rows[0]) return null;
    const loaded = await loadShift(db, context.tenantId, rows[0].id, true);
    // The caller may see who holds the drawer, but only that employee (or a manager)
    // can close it. Keeping the employee id in the response makes that explicit.
    return loaded.dto;
  });
}

export async function closeShiftWithEmployeeToken(
  deviceTokenHash: string,
  employeeTokenHash: string,
  shiftId: string,
  countedCashRaw: unknown,
  noteRaw: unknown,
): Promise<ShiftDto> {
  return withDevice(deviceTokenHash, async (db, context) => {
    const session = await resolveCurrentEmployeeSession(db, context, employeeTokenHash);
    const loaded = await loadShift(db, context.tenantId, shiftId, true, "update");
    if (loaded.row.storeId !== context.storeId || loaded.row.deviceId !== context.deviceId) {
      throw new ShiftNotFoundError();
    }
    if (loaded.row.employeeUserId !== session.userId) {
      throw new ShiftForbiddenError("Only the employee who opened this shift can close it.");
    }
    const result = await closeLockedShift(
      db,
      context.tenantId,
      context.deviceId,
      loaded.row,
      session.userId,
      "employee",
      countedCashRaw,
      noteRaw,
    );
    await db.execute(sql`SELECT auth.revoke_employee_session(${employeeTokenHash})`);
    return result;
  });
}

async function closeLockedShift(
  db: Db,
  tenantId: string,
  deviceId: string,
  row: typeof shifts.$inferSelect,
  closedByUserId: string,
  actorType: "web" | "employee",
  countedCashRaw: unknown,
  noteRaw: unknown,
): Promise<ShiftDto> {
  if (row.status !== "open") {
    throw new ShiftClosedError();
  }
  const counted = parseCash(countedCashRaw, "countedCash", row.currencyScale);
  const note = parseNote(noteRaw);
  const totals = await totalsFor(db, tenantId, row.id, row.currencyScale);
  const expected = addMoney(money(row.openingFloat), totals.expectedCash, row.currencyScale);
  const variance = subtractMoney(counted, expected, row.currencyScale);
  const closedAt = new Date();

  const updated = await db
    .update(shifts)
    .set({
      status: "closed",
      closedAt,
      closingCountedCash: counted,
      expectedCash: expected,
      variance,
      closedByUserId,
      closingNote: note,
    })
    .where(
      and(
        eq(shifts.id, row.id),
        eq(shifts.tenantId, tenantId),
        eq(shifts.status, "open"),
      ),
    )
    .returning();
  if (!updated[0]) {
    throw new ShiftClosedError();
  }

  await db.insert(shiftEvents).values({
    tenantId,
    storeId: row.storeId,
    shiftId: row.id,
    eventType: "closed",
    actorUserId: closedByUserId,
    deviceId,
    metadata: { expectedCash: expected, countedCash: counted, variance, saleCount: totals.saleCount },
  });
  await appendShiftEvent(db, updated[0], "shift.closed", actorType === "web" ? "manager" : "terminal");
  await recordAuditEvent(db, {
    tenantId,
    storeId: row.storeId,
    actorUserId: closedByUserId,
    actorType,
    action: "shift.closed",
    entityType: "shift",
    entityId: row.id,
    metadata: {
      expectedCash: expected,
      countedCash: counted,
      variance,
      saleCount: totals.saleCount,
      deviceId,
    },
  });

  return (await loadShift(db, tenantId, row.id, actorType === "employee")).dto;
}

export async function closeShiftFromAdmin(
  sessionId: string,
  shiftId: string,
  countedCashRaw: unknown,
  noteRaw: unknown,
): Promise<ShiftDto> {
  return withSession(sessionId, async (db, context) => {
    if (!SHIFT_REVIEW_ROLES.has(context.role)) {
      throw new ShiftForbiddenError();
    }
    const loaded = await loadShift(db, context.tenantId, shiftId, false, "update");
    const allowed = await db.execute(sql`
      SELECT auth.actor_can_use_store(${loaded.row.storeId}::uuid) AS allowed
    `);
    if ((allowed.rows as Array<{ allowed: boolean }>)[0]?.allowed !== true) {
      throw new ShiftForbiddenError();
    }
    return closeLockedShift(
      db,
      context.tenantId,
      loaded.row.deviceId,
      loaded.row,
      context.userId,
      "web",
      countedCashRaw,
      noteRaw,
    );
  });
}

export async function listShifts(
  sessionId: string,
  query: ShiftListQuery,
): Promise<ShiftListResult> {
  return withSession(sessionId, async (db, context) => {
    if (!SHIFT_REVIEW_ROLES.has(context.role)) {
      throw new ShiftForbiddenError();
    }
    const filters: SQL[] = [eq(shifts.tenantId, context.tenantId)];
    if (query.storeId) filters.push(eq(shifts.storeId, query.storeId));
    if (query.status) filters.push(eq(shifts.status, query.status));
    if (query.from) filters.push(gte(shifts.openedAt, new Date(query.from)));
    if (query.to) filters.push(lte(shifts.openedAt, new Date(query.to)));
    const where = and(...filters);

    const totalRows = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(shifts)
      .where(where);
    const total = totalRows[0]?.total ?? 0;
    const rows = await db
      .select({ shift: shifts, storeName: stores.name })
      .from(shifts)
      .innerJoin(
        stores,
        and(eq(stores.id, shifts.storeId), eq(stores.tenantId, shifts.tenantId)),
      )
      .where(where)
      .orderBy(desc(shifts.openedAt), desc(shifts.id))
      .limit(query.limit)
      .offset(query.offset);

    const people = await directory(db, false);
    const items: ShiftDto[] = [];
    for (const row of rows) {
      const totals = await totalsFor(db, context.tenantId, row.shift.id, row.shift.currencyScale);
      items.push(
        dto(
          row.shift,
          row.storeName,
          people.get(row.shift.employeeUserId),
          row.shift.closedByUserId ? people.get(row.shift.closedByUserId) : undefined,
          totals,
        ),
      );
    }
    return { items, total, limit: query.limit, offset: query.offset };
  });
}

export async function getShift(
  sessionId: string,
  shiftId: string,
): Promise<ShiftDetailDto> {
  return withSession(sessionId, async (db, context) => {
    if (!SHIFT_REVIEW_ROLES.has(context.role)) {
      throw new ShiftForbiddenError();
    }
    const loaded = await loadShift(db, context.tenantId, shiftId, false);
    const events = await db
      .select()
      .from(shiftEvents)
      .where(and(eq(shiftEvents.tenantId, context.tenantId), eq(shiftEvents.shiftId, shiftId)))
      .orderBy(asc(shiftEvents.occurredAt), asc(shiftEvents.id));
    return {
      ...loaded.dto,
      events: events.map((event) => ({
        id: event.id,
        eventType: event.eventType as "opened" | "closed",
        actorUserId: event.actorUserId,
        deviceId: event.deviceId,
        occurredAt: toIso(event.occurredAt),
        metadata: event.metadata as Record<string, unknown>,
      })),
    };
  });
}

export interface ZReportDto {
  shift: ShiftDto;
  salesTotal: string;
  discountTotal: string;
  taxTotal: string;
  tenders: Array<{ type: string; count: number; amount: string }>;
  refunds: Array<{ method: string; count: number; amount: string }>;
  /** Sales total less every refund recorded against this shift's sales. */
  netTotal: string;
}

/** End-of-shift summary. Figures come from the shift's own sales, never a time window. */
export async function getZReport(sessionId: string, shiftId: string): Promise<ZReportDto> {
  return withSession(sessionId, async (db, context) => {
    if (!SHIFT_REVIEW_ROLES.has(context.role)) {
      throw new ShiftForbiddenError();
    }
    const { dto: shift } = await loadShift(db, context.tenantId, shiftId);
    const inShift = sql`s.tenant_id = ${context.tenantId}::uuid AND s.shift_id = ${shiftId}::uuid`;
    const totals = (
      await db.execute(sql`
        SELECT coalesce(sum(s.total), 0)::text AS sales,
               coalesce(sum(s.discount_total), 0)::text AS discounts,
               coalesce(sum(s.tax_total), 0)::text AS tax
          FROM public.sales s WHERE ${inShift}`)
    ).rows[0] as { sales: string; discounts: string; tax: string };
    const tenders = (
      await db.execute(sql`
        SELECT t.tender_type AS type, count(*)::int AS count, sum(t.amount)::text AS amount
          FROM public.sale_tenders t
          JOIN public.sales s ON s.id = t.sale_id AND s.tenant_id = t.tenant_id
         WHERE ${inShift} GROUP BY t.tender_type ORDER BY t.tender_type`)
    ).rows as unknown as ZReportDto["tenders"];
    const refunded = (
      await db.execute(sql`
        SELECT r.refund_method AS method, count(*)::int AS count, sum(r.amount)::text AS amount
          FROM public.refunds r
          JOIN public.sales s ON s.id = r.sale_id AND s.tenant_id = r.tenant_id
         WHERE ${inShift} AND r.status = 'completed'
         GROUP BY r.refund_method ORDER BY r.refund_method`)
    ).rows as unknown as ZReportDto["refunds"];
    return {
      shift,
      salesTotal: money(totals.sales),
      discountTotal: money(totals.discounts),
      taxTotal: money(totals.tax),
      tenders: tenders.map((row) => ({ ...row, amount: money(row.amount) })),
      refunds: refunded.map((row) => ({ ...row, amount: money(row.amount) })),
      netTotal: refunded.reduce(
        (net, row) => subtractMoney(net, row.amount, shift.currencyScale),
        money(totals.sales),
      ),
    };
  });
}

export function shiftReviewAllowed(role: string): boolean {
  return SHIFT_REVIEW_ROLES.has(role);
}

export function shiftSessionContext(
  session: ResolvedEmployeeSession,
): Pick<ShiftDto, "employeeUserId" | "employeeEmail" | "employeeDisplayName"> {
  return {
    employeeUserId: session.userId,
    employeeEmail: session.email,
    employeeDisplayName: session.displayName,
  };
}

/**
 * Lets every till in the store see who has a drawer open, and lets a till learn that a
 * manager closed its shift from the web. Cash figures stay out of the payload.
 */
async function appendShiftEvent(
  db: Db,
  shift: typeof shifts.$inferSelect,
  eventType: "shift.opened" | "shift.closed",
  closedBy: "terminal" | "manager" | null,
): Promise<void> {
  await appendOutboxEvent(db, {
    eventType,
    aggregateType: "shift",
    aggregateId: shift.id,
    payload: {
      v: 1,
      shiftId: shift.id,
      storeId: shift.storeId,
      deviceId: shift.deviceId,
      employeeUserId: shift.employeeUserId,
      status: shift.status,
      openedAt: shift.openedAt.toISOString(),
      closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
      closedBy,
    },
  });
}

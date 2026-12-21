import { sql, type SQL } from "drizzle-orm";

import { withSession, type Db, type SessionContext } from "@/db/client";

/**
 * REP-01 sales report.
 *
 * Definitions, always per currency and never added across currencies:
 *  - sales     = what customers were charged, tax included, after discounts;
 *  - returns   = value of completed returns and voids, counted on the day approved;
 *  - net       = sales - returns;
 *  - tax       = tax charged minus tax on returned goods.
 *
 * A sale belongs to the day it was made at the till (`client_created_at`), so an
 * offline sale uploaded the next morning still counts for the right day. All sums are
 * done by PostgreSQL on exact decimals and arrive here as finished text.
 */

export class ReportError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403,
  ) {
    super(message);
    this.name = "ReportError";
  }
}

export interface ReportQuery {
  /** Calendar dates, inclusive, in `timeZone`. */
  from: string;
  to: string;
  timeZone: string;
  storeId: string | null;
}

export interface ReportGroup {
  label: string;
  currency: string;
  saleCount: number;
  sales: string;
}

export interface SalesReport {
  summary: Array<{
    currency: string;
    saleCount: number;
    sales: string;
    discounts: string;
    returns: string;
    net: string;
    tax: string;
    averageSale: string | null;
  }>;
  byDay: ReportGroup[];
  byStore: ReportGroup[];
  byEmployee: ReportGroup[];
  byPayment: Array<{ method: string; currency: string; received: string; refunded: string }>;
  topProducts: Array<{
    sku: string;
    name: string;
    currency: string;
    quantity: string;
    sales: string;
  }>;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return /^[A-Za-z]/.test(value);
  } catch {
    return false;
  }
}

/** Today's calendar date in a time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function check(context: SessionContext, query: ReportQuery): void {
  if (context.role !== "owner" && context.role !== "manager") {
    throw new ReportError("Only an owner or manager can see reports.", 403);
  }
  if (!validDate(query.from) || !validDate(query.to) || query.from > query.to) {
    throw new ReportError("Choose a valid date range.", 400);
  }
  if (!isTimeZone(query.timeZone)) throw new ReportError("Unknown time zone.", 400);
}

async function rows<T>(db: Db, query: SQL): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}

export async function getSalesReport(sessionId: string, query: ReportQuery): Promise<SalesReport> {
  return withSession(sessionId, async (db, context) => {
    check(context, query);
    const { from, to, timeZone } = query;
    // Managers only see the stores they are assigned to.
    const allowed = sql`store_id in (
      select id from stores
       where auth.actor_can_use_store(id)
         and (${query.storeId}::uuid is null or id = ${query.storeId}::uuid))`;
    const inRange = (column: SQL) => sql`
      ${column} >= (${from}::date)::timestamp at time zone ${timeZone}
      and ${column} < (${to}::date + 1)::timestamp at time zone ${timeZone}`;
    const sold = sql`sold as (
      select * from sales
       where tenant_id = ${context.tenantId} and ${allowed} and ${inRange(sql`client_created_at`)})`;
    const returned = sql`returned as (
      select * from sales_returns
       where tenant_id = ${context.tenantId} and status = 'completed'
         and ${allowed} and ${inRange(sql`completed_at`)})`;

    const summary = await rows<SalesReport["summary"][number]>(
      db,
      sql`with ${sold}, ${returned},
        s as (select currency_code c, max(currency_scale)::int scale, count(*)::int n,
                     sum(total) total, sum(discount_total) discount, sum(tax_total) tax
                from sold group by 1),
        r as (select returned.currency_code c, max(returned.currency_scale)::int scale,
                     sum(l.line_total) total, sum(l.tax_amount) tax
                from returned join sales_return_lines l on l.return_id = returned.id group by 1)
        select coalesce(s.c, r.c) as currency,
               coalesce(s.n, 0) as "saleCount",
               round(coalesce(s.total, 0), x.scale)::text as sales,
               round(coalesce(s.discount, 0), x.scale)::text as discounts,
               round(coalesce(r.total, 0), x.scale)::text as returns,
               round(coalesce(s.total, 0) - coalesce(r.total, 0), x.scale)::text as net,
               round(coalesce(s.tax, 0) - coalesce(r.tax, 0), x.scale)::text as tax,
               round(s.total / s.n, x.scale)::text as "averageSale"
          from s full join r on r.c = s.c
          cross join lateral (select greatest(s.scale, r.scale) as scale) x
         order by 1`,
    );

    const grouped = (label: SQL, order: SQL, join: SQL = sql``) =>
      rows<ReportGroup>(
        db,
        sql`with ${sold}, labelled as (
              select ${label} as label, sold.currency_code, sold.currency_scale, sold.total
                from sold ${join})
            select label, currency_code as currency, count(*)::int as "saleCount",
                   round(sum(total), max(currency_scale)::int)::text as sales
              from labelled group by label, currency_code order by ${order}`,
      );
    const byDay = await grouped(
      sql`(sold.client_created_at at time zone ${timeZone})::date::text`,
      sql`1, 2`,
    );
    const byStore = await grouped(
      sql`stores.name`,
      sql`2, sum(total) desc`,
      sql`join stores on stores.id = sold.store_id`,
    );
    const byEmployee = await grouped(
      sql`coalesce(nullif(m.display_name, ''), m.email, 'Former employee')`,
      sql`2, sum(total) desc`,
      sql`left join auth.list_tenant_members() m on m.user_id = sold.employee_user_id`,
    );

    const byPayment = await rows<SalesReport["byPayment"][number]>(
      db,
      sql`with ${sold}, ${returned},
        paid as (
          select t.tender_type as method, sold.currency_code c, sold.currency_scale scale,
                 t.amount, 0::numeric as refund
            from sold join sale_tenders t on t.sale_id = sold.id
          union all
          select 'cash', currency_code, currency_scale, -change_total, 0
            from sold where change_total > 0
          union all
          select f.refund_method, returned.currency_code, returned.currency_scale, 0, f.amount
            from returned join refunds f on f.return_id = returned.id)
        select method, c as currency,
               round(sum(amount), max(scale)::int)::text as received,
               round(sum(refund), max(scale)::int)::text as refunded
          from paid group by 1, 2 order by 2, sum(amount) desc`,
    );

    const topProducts = await rows<SalesReport["topProducts"][number]>(
      db,
      sql`with ${sold}
        select l.sku, max(l.product_name || ' · ' || l.variant_name) as name,
               sold.currency_code as currency,
               trim_scale(sum(l.quantity))::text as quantity,
               round(sum(l.line_total), max(sold.currency_scale)::int)::text as sales
          from sold join sale_lines l on l.sale_id = sold.id
         group by l.variant_id, l.sku, sold.currency_code
         order by sum(l.line_total) desc limit 20`,
    );

    return { summary, byDay, byStore, byEmployee, byPayment, topProducts };
  });
}

/** Active variants at or below their warning level, in stores the actor manages. */
export async function countLowStock(sessionId: string): Promise<number> {
  return withSession(sessionId, async (db, context) => {
    const result = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n
            from inventory_balances b
            join product_variants v on v.id = b.variant_id and v.archived_at is null
            join products p on p.id = v.product_id and p.archived_at is null
           where b.tenant_id = ${context.tenantId}
             and b.quantity <= b.low_stock_threshold
             and b.store_id in (select id from stores where auth.actor_can_use_store(id))`,
    );
    return result[0]?.n ?? 0;
  });
}

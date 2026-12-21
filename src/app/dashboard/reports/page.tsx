import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getCurrentPrincipal } from "@/auth/principal";
import { listInventoryStores } from "@/inventory/service";
import {
  getSalesReport,
  isTimeZone,
  ReportError,
  todayIn,
  type ReportGroup,
  type SalesReport,
} from "@/reports/sales-report";

import { PageShell } from "../page-shell";
import { TimeZone } from "../time-zone";

export const dynamic = "force-dynamic";

const FIELD =
  "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950";
const PAYMENT: Record<string, string> = {
  cash: "Cash (after change)",
  check: "Check",
  external_terminal: "Card terminal",
};

function Table({
  title,
  columns,
  rows,
}: {
  title: string;
  columns: string[];
  rows: ReactNode[][];
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{title}</h2>
      <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        <table className="min-w-full divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
          <thead className="bg-zinc-50 text-xs font-medium uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
            <tr>
              {columns.map((name, index) => (
                <th className={`px-4 py-3 ${index ? "text-right" : "text-left"}`} key={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {rows.map((cells, row) => (
              <tr key={row}>
                {cells.map((cell, index) => (
                  <td
                    className={`px-4 py-3 ${index ? "text-right tabular-nums" : "text-left"}`}
                    key={index}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** One bar chart per currency; the figures beside the bars are the table view. */
function DailySales({ days, currency }: { days: ReportGroup[]; currency: string }) {
  const largest = Math.max(...days.map((day) => Number(day.sales)), 0);
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">Charged by day, {currency}</h2>
      <table className="w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th>Day</th>
            <th>Bar</th>
            <th>Charged</th>
            <th>Number of sales</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr
              key={day.label}
              title={`${day.label}: ${currency} ${day.sales}, ${day.saleCount} sales`}
            >
              <td className="w-28 py-1 whitespace-nowrap">{day.label}</td>
              <td aria-hidden className="py-1">
                <div
                  className="h-4 rounded-r bg-[#257de0] dark:bg-[#338ced]"
                  style={{ width: `${largest > 0 ? (Number(day.sales) / largest) * 100 : 0}%` }}
                />
              </td>
              <td className="w-32 py-1 text-right tabular-nums">{day.sales}</td>
              <td className="w-24 py-1 text-right tabular-nums text-zinc-500">
                {day.saleCount} {day.saleCount === 1 ? "sale" : "sales"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const groupRows = (groups: ReportGroup[]) =>
  groups.map((group) => [group.label, group.saleCount, `${group.currency} ${group.sales}`]);

function Report({ report }: { report: SalesReport }) {
  if (report.summary.length === 0) {
    return (
      <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
        No sales or returns in these dates.
      </p>
    );
  }
  return (
    <>
      <Table
        columns={[
          "Currency",
          "Sales",
          "Charged",
          "Discounts",
          "Returns",
          "Net",
          "Tax",
          "Average sale",
        ]}
        rows={report.summary.map((row) => [
          row.currency,
          row.saleCount,
          row.sales,
          row.discounts,
          row.returns,
          <strong key="net">{row.net}</strong>,
          row.tax,
          row.averageSale ?? "—",
        ])}
        title="Totals"
      />
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Charged includes tax and is after discounts, before returns. Net is charged minus the
        returns and voids approved in these dates.
      </p>
      {report.summary
        .filter((row) => row.saleCount > 0)
        .map((row) => (
          <DailySales
            currency={row.currency}
            days={report.byDay.filter((day) => day.currency === row.currency)}
            key={row.currency}
          />
        ))}
      <div className="grid items-start gap-8 lg:grid-cols-2">
        <Table
          columns={["Payment", "Received", "Refunded"]}
          rows={report.byPayment.map((row) => [
            PAYMENT[row.method] ?? row.method,
            `${row.currency} ${row.received}`,
            `${row.currency} ${row.refunded}`,
          ])}
          title="Payments"
        />
        <Table
          columns={["Store", "Sales", "Charged"]}
          rows={groupRows(report.byStore)}
          title="Stores"
        />
        <Table
          columns={["Employee", "Sales", "Charged"]}
          rows={groupRows(report.byEmployee)}
          title="Employees"
        />
        <Table
          columns={["Product", "Sold", "Charged"]}
          rows={report.topProducts.map((row) => [
            row.name,
            row.quantity,
            `${row.currency} ${row.sales}`,
          ])}
          title="Top 20 products"
        />
      </div>
    </>
  );
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const principal = await getCurrentPrincipal();
  if (!principal) redirect("/login");
  if (principal.role !== "owner" && principal.role !== "manager") redirect("/dashboard");

  const params = await searchParams;
  const text = (name: string) => {
    const value = params[name];
    return typeof value === "string" ? value : "";
  };
  const cookieZone = (await cookies()).get("tz")?.value ?? "";
  const timeZone = isTimeZone(cookieZone) ? cookieZone : "UTC";
  const today = todayIn(timeZone);
  const from = text("from") || `${today.slice(0, 8)}01`;
  const to = text("to") || today;

  const stores = await listInventoryStores(principal.sessionId);
  const storeId = stores.find((store) => store.id === text("storeId"))?.id ?? null;

  let report: SalesReport | null = null;
  let problem = "";
  try {
    report = await getSalesReport(principal.sessionId, { from, to, timeZone, storeId });
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    problem = error.message;
  }

  return (
    <PageShell intro={`Days are in the ${timeZone} time zone.`} title="Reports">
      <TimeZone current={timeZone} />
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          From
          <input className={FIELD} defaultValue={from} name="from" type="date" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          To
          <input className={FIELD} defaultValue={to} name="to" type="date" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Store
          <select className={FIELD} defaultValue={storeId ?? ""} name="storeId">
            <option value="">All my stores</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
          type="submit"
        >
          Show
        </button>
      </form>
      {report ? (
        <Report report={report} />
      ) : (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {problem}
        </p>
      )}
    </PageShell>
  );
}

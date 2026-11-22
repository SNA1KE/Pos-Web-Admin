import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { formatMoney } from "@/sales/money";
import { listSales, listSaleStores, SaleStoreNotFoundError } from "@/sales/service";
import { parseSaleListQuery } from "@/sales/validation";

import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

function single(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value[0] !== undefined) return value[0];
  return null;
}

function dateInput(value: string | null): string {
  return value ? value.slice(0, 10) : "";
}

function toDateBoundary(value: string | null, endOfDay: boolean): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const params = await searchParams;
  let stores;
  try {
    stores = await listSaleStores(principal.sessionId);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  if (stores.stores.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Link className="text-sm text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              Merchant workspace
            </Link>
            <h1 className="text-2xl font-semibold tracking-tight">Sales</h1>
          </div>
          <LogoutButton />
        </header>
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">No store yet</h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            Sales are recorded against a store. Create a store and enroll a terminal first.
          </p>
          <Link className="text-sm underline underline-offset-4" href="/dashboard/devices">
            Manage POS devices
          </Link>
        </section>
      </main>
    );
  }

  const requestedStoreId = single(params.storeId);
  const selectedStoreId =
    requestedStoreId && stores.stores.some((store) => store.id === requestedStoreId)
      ? requestedStoreId
      : null;
  const rawQuery = single(params.query) ?? "";
  const from = dateInput(single(params.from));
  const to = dateInput(single(params.to));
  const status = single(params.status) ?? "";

  const queryParams = new URLSearchParams();
  if (selectedStoreId) queryParams.set("storeId", selectedStoreId);
  if (rawQuery.trim()) queryParams.set("query", rawQuery.trim());
  if (from) {
    const boundary = toDateBoundary(from, false);
    if (boundary) queryParams.set("from", boundary);
  }
  if (to) {
    const boundary = toDateBoundary(to, true);
    if (boundary) queryParams.set("to", boundary);
  }
  if (status) queryParams.set("status", status);
  queryParams.set("limit", "50");

  const validation = parseSaleListQuery(queryParams);
  if (!validation.ok || !validation.value) {
    redirect("/dashboard/sales");
  }
  const query = validation.value;

  let result;
  try {
    result = await listSales(principal.sessionId, query);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof SaleStoreNotFoundError) {
      redirect("/dashboard/sales");
    }
    throw error;
  }

  const filtered = query.storeId !== null || query.query !== null || query.from !== null || query.to !== null || query.status !== null;
  const first = result.total === 0 ? 0 : query.offset + 1;
  const last = Math.min(query.offset + result.items.length, result.total);

  function pageHref(offset: number): string {
    const next = new URLSearchParams();
    if (query.storeId) next.set("storeId", query.storeId);
    if (query.query) next.set("query", query.query);
    if (from) next.set("from", from);
    if (to) next.set("to", to);
    if (query.status) next.set("status", query.status);
    if (offset > 0) next.set("offset", String(offset));
    return `/dashboard/sales?${next.toString()}`;
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Sales</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Completed sales and immutable receipts from your POS terminals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
            href="/dashboard/sales/settings"
          >
            Checkout settings
          </Link>
          <LogoutButton />
        </div>
      </header>

      <form
        className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
        method="get"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 lg:col-span-2">
            Store
            <select
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={query.storeId ?? ""}
              name="storeId"
            >
              <option value="">All stores</option>
              {stores.stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 lg:col-span-2">
            Search
            <input
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={query.query ?? ""}
              maxLength={100}
              name="query"
              placeholder="Sale number, product, variant or SKU"
              type="search"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            From
            <input
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={from}
              name="from"
              type="date"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            To
            <input
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={to}
              name="to"
              type="date"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Status
              <select
                className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                defaultValue={query.status ?? ""}
                name="status"
              >
                <option value="">All statuses</option>
                <option value="completed">Completed</option>
              </select>
            </label>
            <button
              className="self-end rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              type="submit"
            >
              Apply filters
            </button>
          </div>
          {filtered ? (
            <Link className="text-xs text-zinc-500 underline underline-offset-4" href="/dashboard/sales">
              Clear filters
            </Link>
          ) : null}
        </div>
      </form>

      {result.items.length === 0 ? (
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">
            {filtered ? "No sales match these filters" : "No sales yet"}
          </h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            {filtered
              ? "Try a different store, date range, status or search term."
              : "Completed sales from enrolled terminals will appear here. Configure checkout before taking the first sale."}
          </p>
          <Link className="text-sm underline underline-offset-4" href="/dashboard/sales/settings">
            Configure checkout
          </Link>
        </section>
      ) : (
        <section className="flex flex-col gap-4">
          <p className="text-xs text-zinc-500">
            Showing {first} to {last} of {result.total}
          </p>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="min-w-full divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
              <thead className="bg-zinc-50 text-left text-xs font-medium uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
                <tr>
                  <th className="px-4 py-3">Sale</th>
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Store</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {result.items.map((sale) => (
                  <tr key={sale.id}>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs">
                      SALE-{sale.saleNumber}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-zinc-600 dark:text-zinc-400">
                      {new Date(sale.serverCreatedAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">{sale.storeName}</td>
                    <td className="max-w-56 truncate px-4 py-3 text-xs text-zinc-600 dark:text-zinc-400">
                      {sale.employeeEmail ?? sale.employeeUserId}
                    </td>
                    <td className="px-4 py-3 capitalize text-xs">{sale.status}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">
                      {formatMoney(sale.total, sale.currencyScale, sale.currencyCode)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                        href={`/dashboard/sales/${sale.id}`}
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-sm">
            <div>
              {query.offset > 0 ? (
                <Link className="underline underline-offset-4" href={pageHref(Math.max(0, query.offset - query.limit))}>
                  Previous
                </Link>
              ) : null}
            </div>
            <div>
              {query.offset + result.items.length < result.total ? (
                <Link className="underline underline-offset-4" href={pageHref(query.offset + query.limit)}>
                  Next
                </Link>
              ) : null}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

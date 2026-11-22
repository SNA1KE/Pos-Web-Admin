import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { listAssignableStores } from "@/employees/service";
import { formatMoney } from "@/sales/money";
import {
  listShifts,
  ShiftForbiddenError,
  type ShiftListQuery,
} from "@/shifts/service";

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

function toBoundary(value: string | null, endOfDay: boolean): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export default async function ShiftsPage({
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
    stores = await listAssignableStores(principal.sessionId);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof ShiftForbiddenError) {
      redirect("/dashboard");
    }
    throw error;
  }

  const requestedStoreId = single(params.storeId);
  const selectedStoreId =
    requestedStoreId && stores.some((store) => store.id === requestedStoreId)
      ? requestedStoreId
      : null;
  const statusRaw = single(params.status);
  const status = statusRaw === "open" || statusRaw === "closed" ? statusRaw : null;
  const from = dateInput(single(params.from));
  const to = dateInput(single(params.to));
  const offsetRaw = Number(single(params.offset) ?? "0");

  const query: ShiftListQuery = {
    storeId: selectedStoreId,
    status,
    from: toBoundary(from, false),
    to: toBoundary(to, true),
    limit: 50,
    offset: Number.isInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0,
  };

  let result;
  try {
    result = await listShifts(principal.sessionId, query);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof ShiftForbiddenError) {
      redirect("/dashboard");
    }
    throw error;
  }

  const filtered = selectedStoreId !== null || status !== null || from !== "" || to !== "";
  const first = result.total === 0 ? 0 : query.offset + 1;
  const last = Math.min(query.offset + result.items.length, result.total);

  function pageHref(offset: number): string {
    const next = new URLSearchParams();
    if (query.storeId) next.set("storeId", query.storeId);
    if (query.status) next.set("status", query.status);
    if (from) next.set("from", from);
    if (to) next.set("to", to);
    if (offset > 0) next.set("offset", String(offset));
    return `/dashboard/shifts?${next.toString()}`;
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
          <h1 className="text-2xl font-semibold tracking-tight">Shifts</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Drawer history with server-computed expected cash and variance. Cash-in/out is not
            recorded in this release.
          </p>
        </div>
        <LogoutButton />
      </header>

      <form
        className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
        method="get"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Store
            <select
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={selectedStoreId ?? ""}
              name="storeId"
            >
              <option value="">All stores</option>
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Status
            <select
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={status ?? ""}
              name="status"
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </select>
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
          <button
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            type="submit"
          >
            Apply filters
          </button>
          {filtered ? (
            <Link className="text-xs text-zinc-500 underline underline-offset-4" href="/dashboard/shifts">
              Clear filters
            </Link>
          ) : null}
        </div>
      </form>

      {result.items.length === 0 ? (
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">
            {filtered ? "No shifts match these filters" : "No shifts yet"}
          </h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            Shifts appear after an employee opens a drawer on an enrolled terminal.
          </p>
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
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Opened</th>
                  <th className="px-4 py-3">Store</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3 text-right">Sales</th>
                  <th className="px-4 py-3 text-right">Expected cash</th>
                  <th className="px-4 py-3 text-right">Variance</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {result.items.map((shift) => (
                  <tr key={shift.id}>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs ${
                          shift.status === "open"
                            ? "border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400"
                            : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
                        }`}
                      >
                        {shift.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-zinc-600 dark:text-zinc-400">
                      {new Date(shift.openedAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">{shift.storeName}</td>
                    <td className="max-w-56 truncate px-4 py-3 text-xs text-zinc-600 dark:text-zinc-400">
                      {shift.employeeDisplayName ?? shift.employeeEmail ?? shift.employeeUserId}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{shift.saleCount}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      {formatMoney(shift.expectedCash, shift.currencyScale, shift.currencyCode)}
                    </td>
                    <td
                      className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${
                        shift.variance && shift.variance !== "0"
                          ? "font-medium text-red-600 dark:text-red-400"
                          : ""
                      }`}
                    >
                      {shift.variance === null
                        ? "—"
                        : formatMoney(shift.variance, shift.currencyScale, shift.currencyCode)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                        href={`/dashboard/shifts/${shift.id}`}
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
                <Link
                  className="underline underline-offset-4"
                  href={pageHref(Math.max(0, query.offset - query.limit))}
                >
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

import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import {
  isInventoryWriter,
  listInventoryStores,
  listStock,
  InventoryStoreNotFoundError,
} from "@/inventory/service";
import { parseStockListQuery } from "@/inventory/validation";

import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

function single(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value[0] !== undefined) return value[0];
  return null;
}

function displayDate(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "No stock movements yet";
}

export default async function InventoryPage({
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
    stores = await listInventoryStores(principal.sessionId);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  if (stores.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Link className="text-sm text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
            <h1 className="text-2xl font-semibold tracking-tight">Inventory</h1>
          </div>
          <LogoutButton />
        </header>
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">No store yet</h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            Inventory is tracked per store. A store must exist before stock can be recorded.
          </p>
        </section>
      </main>
    );
  }

  const requestedStoreId = single(params.storeId);
  const selectedStore =
    stores.find((store) => store.id === requestedStoreId) ?? stores[0]!;
  const requestedQuery = single(params.query) ?? "";
  const lowStock = single(params.lowStock) === "1";

  const queryParams = new URLSearchParams({ storeId: selectedStore.id });
  if (requestedQuery.trim() !== "") queryParams.set("query", requestedQuery);
  if (lowStock) queryParams.set("lowStock", "1");

  const validation = parseStockListQuery(queryParams);
  if (!validation.ok || !validation.value) {
    redirect("/dashboard/inventory");
  }
  const query = validation.value;

  let result;
  try {
    result = await listStock(principal.sessionId, query);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof InventoryStoreNotFoundError) {
      redirect("/dashboard/inventory");
    }
    throw error;
  }

  const canWrite = isInventoryWriter(principal.role);
  const filtered = query.query !== null || query.lowStockOnly;
  const first = result.total === 0 ? 0 : query.offset + 1;
  const last = Math.min(query.offset + result.items.length, result.total);

  function pageHref(offset: number): string {
    const next = new URLSearchParams({ storeId: selectedStore.id });
    if (query.query) next.set("query", query.query);
    if (query.lowStockOnly) next.set("lowStock", "1");
    if (offset > 0) next.set("offset", String(offset));
    return `/dashboard/inventory?${next.toString()}`;
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Inventory</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Current stock for {selectedStore.name}. Every adjustment is an immutable movement.
          </p>
        </div>
        <LogoutButton />
      </header>

      <form
        method="get"
        className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]">
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Store
            <select
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={selectedStore.id}
              name="storeId"
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Search product, SKU or barcode
            <input
              className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              defaultValue={query.query ?? ""}
              maxLength={100}
              name="query"
              placeholder="e.g. espresso or ESP-250"
              type="search"
            />
          </label>
          <button
            className="self-end rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            type="submit"
          >
            Apply
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <label className="flex items-center gap-2 text-zinc-600 dark:text-zinc-400">
            <input defaultChecked={query.lowStockOnly} name="lowStock" type="checkbox" value="1" />
            Low stock only
          </label>
          {filtered ? (
            <Link
              className="text-xs text-zinc-500 underline underline-offset-4"
              href={`/dashboard/inventory?storeId=${selectedStore.id}`}
            >
              Clear search and filters
            </Link>
          ) : null}
        </div>
      </form>

      {!canWrite ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Your role can view inventory but not adjust it. Ask an owner or manager for access.
        </p>
      ) : null}

      {result.items.length === 0 ? (
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">
            {filtered ? "No stock matches this search" : "No active product variants"}
          </h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            {filtered
              ? "Try a different product, SKU or barcode, or turn off the low-stock filter."
              : "Add a product and at least one variant in the catalog before recording stock."}
          </p>
          {filtered ? (
            <Link
              className="text-sm underline underline-offset-4"
              href={`/dashboard/inventory?storeId=${selectedStore.id}`}
            >
              Clear search and filters
            </Link>
          ) : (
            <Link className="text-sm underline underline-offset-4" href="/dashboard/catalog">
              Go to product catalog
            </Link>
          )}
        </section>
      ) : (
        <section className="flex flex-col gap-4">
          <p className="text-xs text-zinc-500">
            Showing {first}–{last} of {result.total}
          </p>
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {result.items.map((item) => (
              <li
                key={item.variantId}
                className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{item.productName}</span>
                    <span className="text-zinc-500">/</span>
                    <span className="truncate text-sm text-zinc-600 dark:text-zinc-400">
                      {item.variantName}
                    </span>
                    {item.isLowStock ? (
                      <span className="rounded-full border border-amber-500 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                        Low stock
                      </span>
                    ) : null}
                  </div>
                  <p className="font-mono text-xs text-zinc-500">
                    {item.sku}
                    {item.barcode ? ` · ${item.barcode}` : ""}
                  </p>
                  <p className="text-xs text-zinc-500">{displayDate(item.updatedAt)}</p>
                </div>
                <div className="flex items-baseline gap-2 sm:justify-end">
                  <span className="text-2xl font-semibold tabular-nums">{item.quantity}</span>
                  <span className="text-xs text-zinc-500">
                    {item.lowStockThreshold
                      ? `alert at ${item.lowStockThreshold}`
                      : "no alert"}
                  </span>
                </div>
                <div className="sm:justify-self-end">
                  <Link
                    className="inline-flex rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
                    href={`/dashboard/inventory/${item.variantId}?storeId=${selectedStore.id}`}
                  >
                    View / adjust
                  </Link>
                </div>
              </li>
            ))}
          </ul>

          <nav className="flex items-center justify-between text-sm">
            {query.offset > 0 ? (
              <Link className="underline underline-offset-4" href={pageHref(Math.max(0, query.offset - query.limit))}>
                ← Previous
              </Link>
            ) : (
              <span />
            )}
            {query.offset + result.items.length < result.total ? (
              <Link className="underline underline-offset-4" href={pageHref(query.offset + query.limit)}>
                Next →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        </section>
      )}
    </main>
  );
}

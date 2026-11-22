import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import {
  getStockItem,
  InventoryStoreNotFoundError,
  InventoryVariantNotFoundError,
  isInventoryWriter,
  listInventoryStores,
  listMovements,
} from "@/inventory/service";
import { isUuid } from "@/inventory/validation";

import { AdjustmentForm } from "./adjustment-form";

export const dynamic = "force-dynamic";

const HISTORY_PAGE_SIZE = 25;

interface PageContext {
  params: Promise<{ variantId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function single(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value[0] !== undefined) return value[0];
  return null;
}

function displayDate(value: string): string {
  return new Date(value).toLocaleString();
}

export default async function InventoryVariantPage({ params, searchParams }: PageContext) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const { variantId } = await params;
  if (!isUuid(variantId)) {
    notFound();
  }

  const queryParams = await searchParams;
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
    redirect("/dashboard/inventory");
  }

  const requestedStoreId = single(queryParams.storeId);
  const selectedStore =
    stores.find((store) => store.id === requestedStoreId) ?? stores[0]!;
  const rawOffset = Number(single(queryParams.historyOffset) ?? "0");
  const historyOffset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  let stock;
  let history;
  try {
    [stock, history] = await Promise.all([
      getStockItem(principal.sessionId, selectedStore.id, variantId),
      listMovements(principal.sessionId, {
        storeId: selectedStore.id,
        variantId,
        limit: HISTORY_PAGE_SIZE,
        offset: historyOffset,
      }),
    ]);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof InventoryVariantNotFoundError) {
      notFound();
    }
    if (error instanceof InventoryStoreNotFoundError) {
      redirect("/dashboard/inventory");
    }
    throw error;
  }

  const canWrite = isInventoryWriter(principal.role);
  const archived = stock.productArchived || stock.variantArchived;

  function historyHref(offset: number): string {
    const next = new URLSearchParams({ storeId: selectedStore.id });
    if (offset > 0) next.set("historyOffset", String(offset));
    return `/dashboard/inventory/${variantId}?${next.toString()}`;
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link
              className="text-zinc-500 underline-offset-4 hover:underline"
              href={`/dashboard/inventory?storeId=${selectedStore.id}`}
            >
              ← Inventory
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{stock.productName}</h1>
            <span className="text-zinc-500">/</span>
            <span className="text-lg text-zinc-600 dark:text-zinc-400">{stock.variantName}</span>
            {archived ? (
              <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs text-zinc-500 dark:border-zinc-700">
                Archived
              </span>
            ) : null}
          </div>
          <p className="font-mono text-xs text-zinc-500">
            {stock.sku}
            {stock.barcode ? ` · ${stock.barcode}` : ""}
          </p>
        </div>
        <form className="flex items-end gap-2" method="get">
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
          <button
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
            type="submit"
          >
            Switch
          </button>
        </form>
      </header>

      <section className="grid gap-4 rounded-lg border border-zinc-200 p-5 sm:grid-cols-3 dark:border-zinc-800">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Current stock</p>
          <p className="text-3xl font-semibold tabular-nums">{stock.quantity}</p>
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Low-stock alert</p>
          <p className="text-lg font-medium tabular-nums">
            {stock.lowStockThreshold ? `At ${stock.lowStockThreshold}` : "Not set"}
          </p>
          {stock.isLowStock ? (
            <span className="w-fit rounded-full border border-amber-500 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
              Low stock
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Last movement</p>
          <p className="text-sm">{stock.updatedAt ? displayDate(stock.updatedAt) : "None yet"}</p>
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <AdjustmentForm stock={stock} canWrite={canWrite} />

        <section className="flex flex-col gap-4">
          <div className="flex items-end justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-medium">Movement history</h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Append-only; corrections create a new movement.
              </p>
            </div>
            <span className="text-xs text-zinc-500">{history.total} movement{history.total === 1 ? "" : "s"}</span>
          </div>

          {history.items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-300 px-5 py-12 text-center dark:border-zinc-700">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                No movements for this variant at {selectedStore.name} yet.
              </p>
            </div>
          ) : (
            <>
              <ol className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                {history.items.map((movement) => {
                  const increase = !movement.quantityDelta.startsWith("-");
                  return (
                    <li key={movement.id} className="flex flex-col gap-2 p-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span
                          className={`text-lg font-semibold tabular-nums ${
                            increase
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-red-700 dark:text-red-400"
                          }`}
                        >
                          {increase ? "+" : ""}
                          {movement.quantityDelta}
                        </span>
                        <time className="text-xs text-zinc-500" dateTime={movement.createdAt}>
                          {displayDate(movement.createdAt)}
                        </time>
                      </div>
                      <p className="text-sm">
                        {movement.reason}
                        {movement.reference ? (
                          <span className="text-zinc-500"> · Ref {movement.reference}</span>
                        ) : null}
                      </p>
                      <p className="font-mono text-xs text-zinc-500">
                        {movement.quantityBefore} → {movement.quantityAfter}
                      </p>
                      {movement.note ? (
                        <p className="rounded bg-zinc-50 px-2 py-1 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
                          {movement.note}
                        </p>
                      ) : null}
                      <p className="font-mono text-[11px] text-zinc-400">
                        actor {movement.actorUserId}
                      </p>
                    </li>
                  );
                })}
              </ol>

              <nav className="flex items-center justify-between text-sm">
                {historyOffset > 0 ? (
                  <Link
                    className="underline underline-offset-4"
                    href={historyHref(Math.max(0, historyOffset - HISTORY_PAGE_SIZE))}
                  >
                    ← Newer
                  </Link>
                ) : (
                  <span />
                )}
                {historyOffset + history.items.length < history.total ? (
                  <Link
                    className="underline underline-offset-4"
                    href={historyHref(historyOffset + HISTORY_PAGE_SIZE)}
                  >
                    Older →
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

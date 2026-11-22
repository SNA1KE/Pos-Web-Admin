import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { isCatalogWriter, listProducts } from "@/catalog/service";
import { parseListQuery, trimMoney } from "@/catalog/validation";
import { SessionInvalidError } from "@/db/client";

import { LogoutButton } from "../logout-button";
import { CatalogSearch } from "./catalog-search";

export const dynamic = "force-dynamic";

function toSearchParams(source: Record<string, string | string[] | undefined>): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string") {
      params.set(key, value);
    } else if (Array.isArray(value) && value[0] !== undefined) {
      params.set(key, value[0]);
    }
  }
  return params;
}

/**
 * Catalog list/search. Data is read through the catalog service with the session id
 * resolved on the server, so the page never talks to its own HTTP API and no tenant id
 * is ever in the URL. Mutations go through the protected routes.
 */
export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const query = parseListQuery(toSearchParams(await searchParams));

  let result;
  try {
    result = await listProducts(principal.sessionId, query);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  const canWrite = isCatalogWriter(principal.role);
  const filtered = query.query !== null || query.status !== "active";
  const first = result.total === 0 ? 0 : query.offset + 1;
  const last = Math.min(query.offset + result.items.length, result.total);

  function pageHref(offset: number): string {
    const params = new URLSearchParams();
    if (query.query) params.set("query", query.query);
    if (query.status !== "active") params.set("status", query.status);
    if (offset > 0) params.set("offset", String(offset));
    return `/dashboard/catalog${params.size > 0 ? `?${params.toString()}` : ""}`;
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Product catalog</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Parent products and their sellable variants.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {canWrite ? (
            <Link
              className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              href="/dashboard/catalog/new"
            >
              New product
            </Link>
          ) : null}
          <LogoutButton />
        </div>
      </header>

      <CatalogSearch initialQuery={query.query ?? ""} initialStatus={query.status} />

      {!canWrite ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Your role can view the catalog but not change it. Ask an owner or manager for access.
        </p>
      ) : null}

      {result.items.length === 0 ? (
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">
            {filtered ? "No products match this search" : "No products yet"}
          </h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            {filtered
              ? "Try a different name, SKU or barcode, or change the status filter."
              : "Create your first product with at least one variant. Prices are stored exactly, as decimals."}
          </p>
          {filtered ? (
            <Link className="text-sm underline underline-offset-4" href="/dashboard/catalog">
              Clear search and filters
            </Link>
          ) : canWrite ? (
            <Link
              className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              href="/dashboard/catalog/new"
            >
              Create a product
            </Link>
          ) : null}
        </section>
      ) : (
        <section className="flex flex-col gap-4">
          <p className="text-xs text-zinc-500">
            Showing {first}–{last} of {result.total}
          </p>
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {result.items.map((product) => {
              const activeVariants = product.variants.filter((variant) => variant.archivedAt === null);
              return (
                <li key={product.id} className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Link
                        className="font-medium underline-offset-4 hover:underline"
                        href={`/dashboard/catalog/${product.id}`}
                      >
                        {product.name}
                      </Link>
                      {product.archivedAt ? (
                        <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs text-zinc-500 dark:border-zinc-700">
                          Archived
                        </span>
                      ) : null}
                    </div>
                    <span className="text-xs text-zinc-500">
                      {activeVariants.length} active variant{activeVariants.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  {activeVariants.length > 0 ? (
                    <div className="flex flex-wrap gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                      {activeVariants.slice(0, 4).map((variant) => (
                        <span
                          key={variant.id}
                          className="rounded border border-zinc-200 px-2 py-1 dark:border-zinc-800"
                        >
                          {variant.name} · {variant.sku} · {trimMoney(variant.sellingPrice)}
                        </span>
                      ))}
                      {activeVariants.length > 4 ? (
                        <span className="px-2 py-1">+{activeVariants.length - 4} more</span>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">No active variants — archived.</p>
                  )}
                </li>
              );
            })}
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

import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { listSaleStores } from "@/sales/service";

import { LogoutButton } from "../../logout-button";
import { CheckoutSettingsForm } from "./checkout-settings-form";

export const dynamic = "force-dynamic";

function single(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value[0] !== undefined) return value[0];
  return null;
}

export default async function CheckoutSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const params = await searchParams;
  let result;
  try {
    result = await listSaleStores(principal.sessionId);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  const requestedStoreId = single(params.storeId);
  const selected =
    result.stores.find((store) => store.id === requestedStoreId) ?? result.stores[0] ?? null;
  const canManage = principal.role === "owner" || principal.role === "manager";

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard/sales">
              Sales
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Checkout settings</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Currency precision and tax are explicit per store. There are no built-in defaults.
          </p>
        </div>
        <LogoutButton />
      </header>

      {!selected ? (
        <section className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
          <h2 className="text-lg font-medium">No store yet</h2>
          <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-400">
            Create a store before configuring checkout.
          </p>
        </section>
      ) : (
        <>
          <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-medium">{selected.name}</h2>
                <p className="text-xs text-zinc-500">
                  {selected.settings
                    ? `Last saved ${new Date(selected.settings.updatedAt).toLocaleString()}`
                    : "Not configured - this store cannot complete sales yet."}
                </p>
              </div>
              {result.stores.length > 1 ? (
                <form method="get" className="flex items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Store
                    <select
                      className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      defaultValue={selected.id}
                      name="storeId"
                    >
                      {result.stores.map((store) => (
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
              ) : null}
            </div>

            {!selected.settings ? (
              <p className="rounded-md border border-amber-500/50 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                Checkout is blocked for this store until an owner or manager saves the settings
                below. No default currency or tax rate is assumed.
              </p>
            ) : null}
          </section>

          <section className="rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
            <CheckoutSettingsForm
              canManage={canManage}
              key={selected.id}
              store={{
                id: selected.id,
                name: selected.name,
                settings: selected.settings
                  ? {
                      currencyCode: selected.settings.currencyCode,
                      currencyScale: selected.settings.currencyScale,
                      taxRate: selected.settings.taxRate,
                      taxInclusive: selected.settings.taxInclusive,
                      taxRounding: "half_up",
                    }
                  : null,
              }}
            />
          </section>

          <p className="text-xs text-zinc-500">
            Tax calculations use exact decimal arithmetic and round HALF_UP to the selected currency
            precision. Existing sales keep the configuration they were recorded with.
          </p>
        </>
      )}
    </main>
  );
}

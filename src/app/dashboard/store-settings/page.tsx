import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError, withSession } from "@/db/client";
import {
  StoreSettingsNotFoundError,
  StoreTenantError,
  listStores,
} from "@/store-settings/service";

import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

/**
 * Store configuration and business profile management.
 * Tenant and role scope are enforced by PostgreSQL RLS and server-side validation.
 */
export default async function StoreSettingsPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  let settings;
  let stores;
  try {
    [settings, stores] = await Promise.all([
      // Try to get settings for the first accessible store
      fetchStoreSettings(principal.sessionId, principal.tenantId, principal.role),
      withSession(principal.sessionId, (db, ctx) => listStores(db, ctx)),
    ]);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof StoreTenantError || error instanceof StoreSettingsNotFoundError) {
      // Settings will be created fresh
      settings = null;
    }
    throw error;
  }

  // Determine which store's settings to display
  const store = stores.find((s: any) => s.id === settings?.storeId) || stores[0];

  // Compute currency scale value and selected state
  const currencyScaleValue = settings?.currencyScale ?? 2;
  const currencyScaleOptions = [
    { value: 1, label: "1 (tenths)", selected: currencyScaleValue === 1 },
    { value: 2, label: "2 (hundredths)", selected: currencyScaleValue === 2 },
    { value: 3, label: "3 (thousandths)", selected: currencyScaleValue === 3 },
    { value: 4, label: "4 (ten-thousandths)", selected: currencyScaleValue === 4 },
  ];

  // Compute tax rounding value and selected state
  const taxRoundingValue = settings?.taxRounding ?? "half_up";
  const taxRoundingOptions = [
    { value: "half_up", label: "half_up (only implemented)", selected: taxRoundingValue === "half_up" },
  ];

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            {store ? store.name : "Store Settings"}
          </h1>
        </div>
        <LogoutButton />
      </header>

      {settings ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Business profile */}
          <div>
            <h2 className="text-lg font-medium text-zinc-600 dark:text-zinc-300 mb-4">
              Business Profile
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.target as HTMLFormElement);
                const data: any = {};
                data.businessName = formData.get("businessName") as string;
                data.legalName = formData.get("legalName") as string;
                data.address = formData.get("address") as string;
                data.country = formData.get("country") as string;
                data.timezone = formData.get("timezone") as string;
                data.locale = formData.get("locale") as string;
                data.currencyCode = formData.get("currencyCode") as string;
                data.currencyScale = parseInt(formData.get("currencyScale") as string, 10);
                data.taxRate = parseFloat(formData.get("taxRate") as string);
                data.taxInclusive = formData.get("taxInclusive") === "on";
                data.taxRounding = formData.get("taxRounding") as string;
                data.phone = formData.get("phone") as string;
                data.email = formData.get("email") as string;
                data.active = formData.get("active") === "on";

                // Navigate to update action
                const storeId = formData.get("storeId") as string || store?.id;
                window.location.href = `/api/store-settings?method=PUT&storeId=${storeId}`;
              }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Business Name
                  </label>
                  <input
                    name="businessName"
                    value={settings.businessName || ""}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="e.g. Main Street Store"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Legal Name
                  </label>
                  <input
                    name="legalName"
                    value={settings.legalName || ""}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="e.g. Main Street Retail Inc."
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Address
                  </label>
                  <input
                    name="address"
                    value={settings.address || ""}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="123 Main Street"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Country
                  </label>
                  <input
                    name="country"
                    value={settings.country || "US"}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    pattern="[A-Z]{2}"
                    title="Two-letter ISO country code"
                    placeholder="US"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Time Zone
                  </label>
                  <input
                    name="timezone"
                    value={settings.timezone || "America/New_York"}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="America/New_York"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Locale
                  </label>
                  <input
                    name="locale"
                    value={settings.locale || "en-US"}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="en-US"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Currency Code
                  </label>
                  <input
                    name="currencyCode"
                    value={settings.currencyCode || "USD"}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    pattern="[A-Z]{3}"
                    title="Three-letter ISO 4217 code"
                    placeholder="USD"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Currency Scale
                  </label>
                  <select
                    name="currencyScale"
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                  >
                    {currencyScaleOptions.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={opt.selected}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Tax Rate
                  </label>
                  <input
                    name="taxRate"
                    type="number"
                    step="0.0001"
                    min={0}
                    max={1}
                    value={Number(settings.taxRate ?? 0)}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="0.0825"
                  />
                  <p className="text-xs text-zinc-500 mt-1">
                    Tax rate as decimal (0.0 = no tax, 1.0 = 100%)
                  </p>
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Tax Rounding
                  </label>
                  <select
                    name="taxRounding"
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                  >
                    {taxRoundingOptions.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={opt.selected}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Phone
                  </label>
                  <input
                    name="phone"
                    value={settings.phone || ""}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="555-123-4567"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Email
                  </label>
                  <input
                    name="email"
                    value={settings.email || ""}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    type="email"
                    placeholder="store@example.com"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Active
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      name="active"
                      type="checkbox"
                      checked={settings.active !== false}
                      className="rounded border border-zinc-300 w-4 h-4 dark:border-zinc-800 cursor-pointer"
                    />
                    <span className="text-zinc-600 dark:text-zinc-400">
                      Accept new sales
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-6">
                <button
                  type="submit"
                  className="rounded-md background-zinc-600 px-4 py-2 text-sm font-medium text-white hover:opacity-90 dark:bg-zinc-500 dark:hover:opacity-80"
                >
                  Update store settings
                </button>
              </div>
            </form>
          </div>

          {/* Store selector */}
          <div>
            <h2 className="text-lg font-medium text-zinc-600 dark:text-zinc-300 mb-4">
              Select Store
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mb-4">
              Each store has independent configuration. Changes affect new sales only;
              historical sale snapshots are preserved.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.target as HTMLFormElement);
                const storeId = formData.get("storeSelect") as string;
                if (storeId) {
                  // Reload page with selected store's settings
                  window.location.href = `/store-settings?store=${storeId}`;
                }
              }}
            >
              <select
                name="storeSelect"
                className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
              >
                <option value="">-- Select a store --</option>
                {stores.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </form>
          </div>
        </div>
      ) : (
        /* No settings yet - show setup form */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <h2 className="text-lg font-medium text-zinc-600 dark:text-zinc-300 mb-4">
              Store Not Configured
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mb-4">
              This store does not have configuration settings yet. Please set up the
              business profile, currency, and tax rules before accepting sales.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.target as HTMLFormElement);
                const data: any = {};
                data.businessName = formData.get("businessName") as string;
                data.legalName = formData.get("legalName") as string;
                data.address = formData.get("address") as string;
                data.country = formData.get("country") as string;
                data.timezone = formData.get("timezone") as string;
                data.locale = formData.get("locale") as string;
                data.currencyCode = formData.get("currencyCode") as string;
                data.currencyScale = parseInt(formData.get("currencyScale") as string, 10);
                data.taxRate = parseFloat(formData.get("taxRate") as string);
                data.taxInclusive = formData.get("taxInclusive") === "on";
                data.taxRounding = formData.get("taxRounding") as string;
                data.active = true;

                // Create settings and redirect
                const storeId = formData.get("storeId") as string || "";
                if (storeId) {
                  window.location.href = `/api/store-settings`, {
                    method: "POST",
                    body: JSON.stringify(data),
                  };
                }
              }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Business Name
                  </label>
                  <input
                    name="businessName"
                    required
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="e.g. Main Street Store"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Country
                  </label>
                  <input
                    name="country"
                    required
                    pattern="[A-Z]{2}"
                    title="Two-letter ISO country code"
                    value="US"
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="US"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Time Zone
                  </label>
                  <input
                    name="timezone"
                    required
                    value="America/New_York"
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="America/New_York"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Currency Code
                  </label>
                  <input
                    name="currencyCode"
                    required
                    pattern="[A-Z]{3}"
                    title="Three-letter ISO 4217 code"
                    value="USD"
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="USD"
                  />
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Currency Scale
                  </label>
                  <select
                    name="currencyScale"
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                  >
                    <option value={2} selected>
                      2 (hundredths)
                    </option>
                    <option value={1}>1 (tenths)</option>
                    <option value={3}>3 (thousandths)</option>
                    <option value={4}>4 (ten-thousandths)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                    Tax Rate
                  </label>
                  <input
                    name="taxRate"
                    type="number"
                    step="0.0001"
                    min={0}
                    max={1}
                    value={0}
                    className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
                    placeholder="0.0825"
                  />
                  <p className="text-xs text-zinc-500 mt-1">
                    Tax rate as decimal (0.0 = no tax, 1.0 = 100%)
                  </p>
                </div>
              </div>
              <button
                type="submit"
                className="rounded-md background-zinc-600 px-4 py-2 text-sm font-medium text-white hover:opacity-90 dark:bg-zinc-500 dark:hover:opacity-80 mt-4 w-full"
              >
                Create store configuration
              </button>
            </form>
          </div>

          <div>
            <h2 className="text-lg font-medium text-zinc-600 dark:text-zinc-300 mb-4">
              Store Selection
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              If you have multiple stores, select which store to configure below.
            </p>
            <form onSubmit={(e) => e.preventDefault()}>
              <select
                onChange={(e) => {
                  const storeId = e.target.value;
                  if (storeId) {
                    window.location.href = `/store-settings?store=${storeId}`;
                  }
                }}
                className="mt-1 block w-full rounded-md border border-zinc-300 shadow-sm dark:bg-zinc-800 dark:text-zinc-200 focus:ring-zinc-500 focus:border-zinc-500 sm:text-sm"
              >
                <option value="">-- Select a store --</option>
                {stores.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}

/** Fetch store settings for a store. */
async function fetchStoreSettings(
  sessionId: string,
  tenantId: string,
  role: string
): Promise<any> {
  // In a real implementation, this would call the API
  // For now, return null to trigger the setup UI
  return null;
}
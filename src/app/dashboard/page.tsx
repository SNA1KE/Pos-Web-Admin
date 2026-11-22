import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { LogoutButton } from "./logout-button";

export const dynamic = "force-dynamic";

/**
 * Protected landing page. Access is decided on the server by the single principal
 * resolver, which validates the session against the database; the page never reads a
 * tenant from the URL or from client state.
 */
export default async function DashboardPage() {
  const principal = await getCurrentPrincipal();

  if (!principal) {
    redirect("/login");
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Merchant workspace</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Signed in as <span className="font-medium">{principal.role}</span>.
          </p>
        </div>
        <LogoutButton />
      </header>

      <dl className="grid gap-4 rounded-lg border border-zinc-200 p-5 text-sm dark:border-zinc-800">
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-zinc-500">Tenant</dt>
          <dd className="font-mono text-xs break-all">{principal.tenantId}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-zinc-500">User</dt>
          <dd className="font-mono text-xs break-all">{principal.userId}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-zinc-500">Session expires</dt>
          <dd className="font-mono text-xs">{principal.sessionExpiresAt.toISOString()}</dd>
        </div>
      </dl>

      <nav aria-label="Workspace" className="grid gap-3">
        <Link
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          href="/dashboard/catalog"
        >
          <span className="font-medium">Product catalog</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Manage products, variants, SKUs, barcodes and prices.
          </span>
        </Link>
        <Link
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          href="/dashboard/sales"
        >
          <span className="font-medium">Sales</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Review completed receipts, tenders and device uploads.
          </span>
        </Link>
        {principal.role === "owner" || principal.role === "manager" ? (
          <>
            <Link
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
              href="/dashboard/employees"
            >
              <span className="font-medium">Employees</span>
              <span className="text-zinc-600 dark:text-zinc-400">
                Add cashiers and managers, assign stores and reset terminal PINs.
              </span>
            </Link>
            <Link
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
              href="/dashboard/shifts"
            >
              <span className="font-medium">Shifts</span>
              <span className="text-zinc-600 dark:text-zinc-400">
                Open drawers, expected cash, counted cash and variance.
              </span>
            </Link>
          </>
        ) : null}
        <Link
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          href="/dashboard/devices"
        >
          <span className="font-medium">POS devices</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Enroll or revoke terminals that sync the catalog.
          </span>
        </Link>
        <>
          <Link
            className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
            href="/dashboard/inventory"
          >
            <span className="font-medium">Inventory</span>
            <span className="text-zinc-600 dark:text-zinc-400">
              Track stock by store, adjust quantities and review movement history.
            </span>
          </Link>
          {(principal.role === "owner" || principal.role === "manager") ? (
            <Link
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
              href="/dashboard/transfers"
            >
              <span className="font-medium">Stock Transfers</span>
              <span className="text-zinc-600 dark:text-zinc-400">
                Transfer inventory between stores.
              </span>
            </Link>
          ) : null}
        </>
        {(principal.role === "owner" || principal.role === "manager") ? (
          <Link
            className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
            href="/dashboard/promotions"
          >
            <span className="font-medium">Promotions</span>
            <span className="text-zinc-600 dark:text-zinc-400">
              Discounts, promotions, and coupon codes.
            </span>
          </Link>
        ) : null}
        <Link
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          href="/dashboard/store-settings"
        >
          <span className="font-medium">Store Settings</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Business profile, currency, tax, and regional configuration.
          </span>
        </Link>
        <Link
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          href="/dashboard/customers"
        >
          <span className="font-medium">Customers</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Customer management and loyalty.
          </span>
        </Link>
        {(principal.role === "owner" || principal.role === "manager") ? (
          <>
            <Link
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
              href="/dashboard/imports"
            >
              <span className="font-medium">Imports & Exports</span>
              <span className="text-zinc-600 dark:text-zinc-400">
                Bulk import products and opening stock.
              </span>
            </Link>
            <Link
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
              href="/dashboard/stores"
            >
              <span className="font-medium">Store Management</span>
              <span className="text-zinc-600 dark:text-zinc-400">
                Multi-store management and operations.
              </span>
            </Link>
            {principal.role === "owner" ? (
              <Link
                className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
                href="/dashboard/centralized"
              >
                <span className="font-medium">Centralized Operations</span>
                <span className="text-zinc-600 dark:text-zinc-400">
                  Multi-store dashboard and consolidated reporting.
                </span>
              </Link>
            ) : null}
          </>
        ) : null}
      </nav>
    </main>
  );
}

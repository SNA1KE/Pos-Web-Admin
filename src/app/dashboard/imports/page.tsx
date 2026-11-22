import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

export default async function ImportsPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }
  if (principal.role !== "owner" && principal.role !== "manager") {
    redirect("/dashboard");
  }

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Imports & Exports</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Bulk import products and opening stock, export catalog.
          </p>
        </div>
        <LogoutButton />
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <Link
          href="/dashboard/imports/products"
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <span className="font-medium">Product Import</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Import products and variants from CSV
          </span>
        </Link>
        <Link
          href="/dashboard/imports/opening-stock"
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <span className="font-medium">Opening Stock Import</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Import initial inventory quantities
          </span>
        </Link>
        <Link
          href="/dashboard/imports/export"
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <span className="font-medium">Export Catalog</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            Export products and variants to CSV
          </span>
        </Link>
        <Link
          href="/dashboard/imports/history"
          className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <span className="font-medium">Import History</span>
          <span className="text-zinc-600 dark:text-zinc-400">
            View past imports and results
          </span>
        </Link>
      </div>
    </main>
  );
}
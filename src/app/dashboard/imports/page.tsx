import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { listInventoryStores } from "@/inventory/service";

import { PageShell } from "../page-shell";
import { ImportForm } from "./import-form";

export const dynamic = "force-dynamic";

export default async function ImportsPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) redirect("/login");
  if (principal.role !== "owner" && principal.role !== "manager") redirect("/dashboard");

  const stores = await listInventoryStores(principal.sessionId);
  return (
    <PageShell
      intro="Load products and stock from a spreadsheet saved as CSV, up to 1,000 rows at a time."
      title="Imports and exports"
    >
      <div className="grid items-start gap-4 md:grid-cols-2">
        <ImportForm stores={stores} type="products" />
        <ImportForm stores={stores} type="stock" />
      </div>
      <a
        className="w-fit rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700"
        href="/api/imports?file=catalog"
      >
        Export all products
      </a>
    </PageShell>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { isCatalogWriter } from "@/catalog/service";

import { ProductForm } from "../product-form";

export const dynamic = "force-dynamic";

export default async function NewProductPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-1">
        <p className="text-sm">
          <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard/catalog">
            ← Product catalog
          </Link>
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">New product</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          A product needs at least one sellable variant with a unique SKU.
        </p>
      </header>

      {isCatalogWriter(principal.role) ? (
        <ProductForm mode="create" />
      ) : (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Your role cannot create products. Ask an owner or manager for access.
        </p>
      )}
    </main>
  );
}

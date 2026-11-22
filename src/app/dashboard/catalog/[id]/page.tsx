import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { getProduct, isCatalogWriter, ProductNotFoundError } from "@/catalog/service";
import { trimMoney } from "@/catalog/validation";
import { SessionInvalidError } from "@/db/client";

import { ArchiveProductButton } from "./archive-product-button";
import { ProductForm } from "../product-form";

export const dynamic = "force-dynamic";

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const { id } = await params;

  let product;
  try {
    product = await getProduct(principal.sessionId, id);
  } catch (error) {
    if (error instanceof ProductNotFoundError) {
      notFound();
    }
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  const canWrite = isCatalogWriter(principal.role);
  const activeVariants = product.variants.filter((variant) => variant.archivedAt === null);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-1">
        <p className="text-sm">
          <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard/catalog">
            ← Product catalog
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{product.name}</h1>
          {product.archivedAt ? (
            <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs text-zinc-500 dark:border-zinc-700">
              Archived
            </span>
          ) : null}
        </div>
        <p className="text-xs text-zinc-500">
          {activeVariants.length} active variant{activeVariants.length === 1 ? "" : "s"} · created{" "}
          {new Date(product.createdAt).toLocaleDateString()}
        </p>
      </header>

      {product.archivedAt ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          This product is archived. It no longer appears in the active catalog and cannot be sold on a
          terminal. Its record and variants are kept; nothing was deleted.
        </p>
      ) : null}

      {canWrite ? (
        <>
          <ProductForm mode="edit" product={product} />
          {!product.archivedAt ? (
            <section className="flex flex-col gap-2 border-t border-zinc-200 pt-6 dark:border-zinc-800">
              <h2 className="text-lg font-medium">Archive</h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Archiving keeps the product for history, removes it from the active catalog, and is
                recorded as a catalog change. It is not a deletion.
              </p>
              <ArchiveProductButton productId={product.id} />
            </section>
          ) : null}
        </>
      ) : (
        <section className="flex flex-col gap-3">
          <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
            Your role can view this product but not change it.
          </p>
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {product.variants.map((variant) => (
              <li key={variant.id} className="flex items-center justify-between gap-4 p-4 text-sm">
                <span>
                  {variant.name} · <span className="font-mono text-xs">{variant.sku}</span>
                </span>
                <span className="font-mono">{trimMoney(variant.sellingPrice)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { LogoutButton } from "../logout-button";

export const dynamic = "force-dynamic";

export default async function PromotionsPage() {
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
          <h1 className="text-2xl font-semibold tracking-tight">Promotions & Discounts</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Manage discounts, promotions, and coupon codes.
          </p>
        </div>
        <LogoutButton />
      </header>

      <div className="flex gap-4">
        <Link
          href="/dashboard/promotions/new"
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          Create Promotion
        </Link>
      </div>

      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800">
        <div className="p-6">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Promotions management interface. Create percentage or fixed-amount discounts with various scopes (order, line, product).
          </p>
        </div>
      </div>
    </main>
  );
}
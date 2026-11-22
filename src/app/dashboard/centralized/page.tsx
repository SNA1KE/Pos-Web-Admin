import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { LogoutButton } from "../logout-button";
import { withSession } from "@/db/client";
import { stores, sales } from "@/db/schema";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function CentralizedDashboardPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }
  if (principal.role !== "owner") {
    redirect("/dashboard");
  }

  const data = await withSession(principal.sessionId, async (db, ctx) => {
    const storesList = await db
      .select()
      .from(stores)
      .where(sql`${stores.tenantId} = ${ctx.tenantId} AND ${stores.deletedAt} IS NULL`);

    const salesData = await db
      .select({
        storeId: sales.storeId,
        currencyCode: sales.currencyCode,
        count: sql<number>`count(*)`,
        total: sql<string>`sum(${sales.total})`,
      })
      .from(sales)
      .where(sql`${sales.tenantId} = ${ctx.tenantId}`)
      .groupBy(sales.storeId, sales.currencyCode);

    return { storesList, salesData };
  });

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Centralized Operations</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Multi-store overview and consolidated reporting.
          </p>
        </div>
        <LogoutButton />
      </header>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
          <div className="text-sm text-zinc-600 dark:text-zinc-400">Active Stores</div>
          <div className="text-2xl font-semibold">{data.storesList.length}</div>
        </div>
      </div>

      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800">
        <div className="p-5 border-b border-zinc-200 dark:border-zinc-800">
          <h2 className="font-medium">Sales by Store</h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Currencies shown separately</p>
        </div>
        <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {data.storesList.map((store) => {
            const storeSales = data.salesData.filter(s => s.storeId === store.id);
            return (
              <div key={store.id} className="p-5">
                <div className="font-medium mb-2">{store.name}</div>
                {storeSales.length === 0 ? (
                  <div className="text-sm text-zinc-600 dark:text-zinc-400">No sales yet</div>
                ) : (
                  <div className="space-y-1">
                    {storeSales.map((s, i) => (
                      <div key={i} className="flex justify-between text-sm">
                        <span className="text-zinc-600 dark:text-zinc-400">
                          {s.count} transactions
                        </span>
                        <span className="font-medium">
                          {s.currencyCode} {parseFloat(s.total || '0').toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}

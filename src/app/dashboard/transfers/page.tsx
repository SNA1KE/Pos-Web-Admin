import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { LogoutButton } from "../logout-button";
import { withSession } from "@/db/client";
import { inventoryTransfers } from "@/db/schema";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function TransfersPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }
  if (principal.role !== "owner" && principal.role !== "manager") {
    redirect("/dashboard");
  }

  const transfers = await withSession(principal.sessionId, async (db, ctx) => {
    return await db
      .select()
      .from(inventoryTransfers)
      .where(sql`${inventoryTransfers.tenantId} = ${ctx.tenantId}`)
      .orderBy(sql`${inventoryTransfers.createdAt} DESC`)
      .limit(50);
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
          <h1 className="text-2xl font-semibold tracking-tight">Stock Transfers</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Transfer inventory between stores.
          </p>
        </div>
        <LogoutButton />
      </header>

      <div className="flex gap-4">
        <Link
          href="/dashboard/transfers/new"
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          Create Transfer
        </Link>
      </div>

      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 dark:bg-zinc-900">
            <tr>
              <th className="text-left p-4 font-medium">Created</th>
              <th className="text-left p-4 font-medium">Status</th>
              <th className="text-left p-4 font-medium">Quantity</th>
              <th className="text-right p-4 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {transfers.map((transfer) => (
              <tr key={transfer.id} className="border-t border-zinc-200 dark:border-zinc-800">
                <td className="p-4 text-zinc-600 dark:text-zinc-400">
                  {new Date(transfer.createdAt).toLocaleString()}
                </td>
                <td className="p-4">
                  <span className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${
                    transfer.status === 'received' ? 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400' :
                    transfer.status === 'dispatched' ? 'bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400' :
                    transfer.status === 'cancelled' ? 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400' :
                    'bg-zinc-50 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                  }`}>
                    {transfer.status}
                  </span>
                </td>
                <td className="p-4">{transfer.quantity}</td>
                <td className="p-4 text-right">
                  <Link
                    href={`/dashboard/transfers/${transfer.id}`}
                    className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  >
                    View
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {transfers.length === 0 && (
          <div className="p-8 text-center text-zinc-600 dark:text-zinc-400">
            No transfers yet.
          </div>
        )}
      </div>
    </main>
  );
}

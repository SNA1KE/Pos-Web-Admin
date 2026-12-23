import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { listReturnsForSale } from "@/returns/service";
import { formatMoney } from "@/sales/money";
import { getSale, SaleNotFoundError } from "@/sales/service";
import { isUuid } from "@/sales/validation";
import { listShifts, shiftReviewAllowed } from "@/shifts/service";

import { ReturnsPanel } from "./returns-panel";

export const dynamic = "force-dynamic";

export default async function SaleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  const { id } = await params;
  if (!isUuid(id)) {
    notFound();
  }

  let sale;
  try {
    sale = await getSale(principal.sessionId, id);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof SaleNotFoundError) {
      notFound();
    }
    throw error;
  }

  const canManage = shiftReviewAllowed(principal.role);
  const returns = await listReturnsForSale(principal.sessionId, sale.id);
  const drawers = canManage
    ? (
        await listShifts(principal.sessionId, {
          storeId: sale.storeId,
          status: "open",
          limit: 100,
          offset: 0,
        })
      ).items
    : [];
  const voided = returns.some((ret) => ret.kind === "void");

  const money = (value: string) => formatMoney(value, sale.currencyScale, sale.currencyCode);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard/sales">
              Sales
            </Link>
          </p>
          <h1 className="font-mono text-2xl font-semibold tracking-tight">SALE-{sale.saleNumber}</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {new Date(sale.serverCreatedAt).toLocaleString()} · {sale.storeName}
          </p>
        </div>
      </header>

      <section className="grid gap-4 rounded-lg border border-zinc-200 p-5 text-sm dark:border-zinc-800 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Status</span>
          <span className="capitalize">{voided ? "voided" : sale.status}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Employee</span>
          <span className="break-all">{sale.employeeEmail ?? sale.employeeUserId}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Terminal time</span>
          <span>{new Date(sale.clientCreatedAt).toLocaleString()}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Currency / tax</span>
          <span>
            {sale.currencyCode} · {sale.taxRate} {sale.taxInclusive ? "inclusive" : "exclusive"}
          </span>
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Client sale id</span>
          <span className="break-all font-mono text-xs">{sale.clientSaleId}</span>
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs font-medium uppercase tracking-wide text-zinc-500">Server sale id</span>
          <span className="break-all font-mono text-xs">{sale.id}</span>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Receipt lines</h2>
        <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          <table className="min-w-full divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            <thead className="bg-zinc-50 text-left text-xs font-medium uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
              <tr>
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3 text-right">Unit price</th>
                <th className="px-4 py-3 text-right">Subtotal</th>
                <th className="px-4 py-3 text-right">Tax</th>
                <th className="px-4 py-3 text-right">Line total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {sale.lines.map((line) => (
                <tr key={line.id}>
                  <td className="px-4 py-3">
                    <div className="flex flex-col gap-1">
                      <span className="font-medium">
                        {line.productName} / {line.variantName}
                      </span>
                      <span className="font-mono text-xs text-zinc-500">{line.sku}</span>
                      {line.description ? (
                        <span className="text-xs text-zinc-500">{line.description}</span>
                      ) : null}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{line.quantity}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(line.unitPrice)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(line.subtotal)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{money(line.taxAmount)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">
                    {money(line.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-medium">Tenders</h2>
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
            {sale.tenders.map((tender) => (
              <li key={tender.id} className="flex flex-col gap-1 p-4">
                <div className="flex items-center justify-between gap-4">
                  <span className="capitalize">{tender.tenderType.replace("_", " ")}</span>
                  <span className="font-medium tabular-nums">{money(tender.amount)}</span>
                </div>
                {tender.reference ? (
                  <span className="text-xs text-zinc-500">Reference: {tender.reference}</span>
                ) : null}
                {tender.externalResult ? (
                  <span className="break-all text-xs text-zinc-500">{tender.externalResult}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-2 self-start rounded-lg border border-zinc-200 p-5 text-sm dark:border-zinc-800">
          <h2 className="text-lg font-medium">Totals</h2>
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-600 dark:text-zinc-400">Subtotal</span>
            <span className="tabular-nums">{money(sale.subtotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-600 dark:text-zinc-400">Discounts</span>
            <span className="tabular-nums">{money(sale.discountTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-zinc-600 dark:text-zinc-400">
              Tax ({sale.taxRate} {sale.taxInclusive ? "included" : "added"})
            </span>
            <span className="tabular-nums">{money(sale.taxTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-zinc-200 pt-2 text-base font-semibold dark:border-zinc-800">
            <span>Total</span>
            <span className="tabular-nums">{money(sale.total)}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-zinc-600 dark:text-zinc-400">
            <span>Tendered</span>
            <span className="tabular-nums">{money(sale.tendersTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-zinc-600 dark:text-zinc-400">
            <span>Change</span>
            <span className="tabular-nums">{money(sale.changeTotal)}</span>
          </div>
        </section>
      </div>

      <ReturnsPanel
        canManage={canManage}
        canVoid={
          canManage &&
          returns.every((ret) => ret.status === "rejected") &&
          drawers.some((drawer) => drawer.id === sale.shiftId)
        }
        currencyCode={sale.currencyCode}
        currencyScale={sale.currencyScale}
        drawers={drawers.map((drawer) => ({
          id: drawer.id,
          label: `${drawer.employeeDisplayName ?? drawer.employeeEmail ?? "open"} drawer`,
        }))}
        lines={sale.lines.map((line) => ({
          id: line.id,
          label: `${line.productName} / ${line.variantName}`,
          quantity: line.quantity,
        }))}
        returns={returns}
        saleId={sale.id}
      />
    </main>
  );
}

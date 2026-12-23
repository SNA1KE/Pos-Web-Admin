import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { isUuid } from "@/employees/validation";
import { formatMoney } from "@/sales/money";
import {
  getShift,
  ShiftForbiddenError,
  ShiftNotFoundError,
} from "@/shifts/service";

import { ShiftCloseForm } from "./shift-close-form";

export const dynamic = "force-dynamic";

function formatSignedMoney(value: string, scale: number, currency: string): string {
  return formatMoney(value, scale, currency);
}

export default async function ShiftDetailPage({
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

  let shift;
  try {
    shift = await getShift(principal.sessionId, id);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    if (error instanceof ShiftNotFoundError) {
      notFound();
    }
    if (error instanceof ShiftForbiddenError) {
      redirect("/dashboard");
    }
    throw error;
  }

  const money = (value: string) =>
    formatMoney(value, shift.currencyScale, shift.currencyCode);
  const signed = (value: string) =>
    formatSignedMoney(value, shift.currencyScale, shift.currencyCode);
  const hasVariance = shift.variance !== null && shift.variance !== "0";
  const canClose = shift.status === "open";

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard/shifts">
              ← Shifts
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            Shift {shift.id.slice(0, 8)}
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {shift.storeName} ·{" "}
            {shift.employeeDisplayName ?? shift.employeeEmail ?? shift.employeeUserId} ·{" "}
            <span
              className={
                shift.status === "open"
                  ? "font-medium text-amber-700 dark:text-amber-400"
                  : "font-medium"
              }
            >
              {shift.status}
            </span>
          </p>
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <p className="text-xs text-zinc-500">Opening float</p>
          <p className="mt-1 text-lg font-medium tabular-nums">{money(shift.openingFloat)}</p>
        </div>
        <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <p className="text-xs text-zinc-500">Cash tenders</p>
          <p className="mt-1 text-lg font-medium tabular-nums">{money(shift.cashTendersTotal)}</p>
          <p className="text-xs text-zinc-500">
            Change: {money(shift.changeTotal)} · Refunds: {money(shift.cashRefundsTotal)}
          </p>
        </div>
        <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <p className="text-xs text-zinc-500">Expected cash</p>
          <p className="mt-1 text-lg font-medium tabular-nums">{money(shift.expectedCash)}</p>
          <p className="text-xs text-zinc-500">{shift.saleCount} completed sale(s)</p>
        </div>
        <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <p className="text-xs text-zinc-500">Counted / variance</p>
          <p className="mt-1 text-lg font-medium tabular-nums">
            {shift.closingCountedCash === null ? "—" : money(shift.closingCountedCash)}
          </p>
          <p
            className={`text-xs ${
              hasVariance ? "font-medium text-red-600 dark:text-red-400" : "text-zinc-500"
            }`}
          >
            {shift.variance === null
              ? "Not closed"
              : `Variance: ${signed(shift.variance)}`}
          </p>
        </div>
      </section>

      <section className="grid gap-4 rounded-lg border border-zinc-200 p-5 text-sm dark:border-zinc-800 sm:grid-cols-2">
        <dl className="flex flex-col gap-3">
          <div className="flex justify-between gap-4">
            <dt className="text-zinc-500">Opened</dt>
            <dd>{new Date(shift.openedAt).toLocaleString()}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-zinc-500">Closed</dt>
            <dd>{shift.closedAt ? new Date(shift.closedAt).toLocaleString() : "—"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-zinc-500">Closed by</dt>
            <dd>{shift.closedByEmail ?? "—"}</dd>
          </div>
        </dl>
        <dl className="flex flex-col gap-3">
          <div className="flex justify-between gap-4">
            <dt className="text-zinc-500">Device</dt>
            <dd className="font-mono text-xs">{shift.deviceId}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-zinc-500">Employee session</dt>
            <dd className="font-mono text-xs">{shift.employeeSessionId.slice(0, 8)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-zinc-500">Closing note</dt>
            <dd className="max-w-64 whitespace-pre-wrap text-right">
              {shift.closingNote ?? "—"}
            </dd>
          </div>
        </dl>
      </section>

      {canClose ? <ShiftCloseForm shiftId={shift.id} /> : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Shift events</h2>
        <ol className="flex flex-col gap-2">
          {shift.events.map((event) => (
            <li
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800"
              key={event.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{event.eventType}</span>
                <span className="text-xs text-zinc-500">
                  {new Date(event.occurredAt).toLocaleString()}
                </span>
              </div>
              <p className="font-mono text-xs text-zinc-500">
                actor {event.actorUserId.slice(0, 8)} · device {event.deviceId.slice(0, 8)}
              </p>
              {Object.keys(event.metadata).length > 0 ? (
                <pre className="overflow-x-auto rounded-md bg-zinc-50 p-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
                  {JSON.stringify(event.metadata, null, 2)}
                </pre>
              ) : null}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

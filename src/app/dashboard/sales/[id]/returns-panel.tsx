"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { ReturnDto } from "@/returns/service";
import { formatMoney } from "@/sales/money";

interface Props {
  saleId: string;
  currencyCode: string;
  currencyScale: number;
  lines: Array<{ id: string; label: string; quantity: string }>;
  returns: ReturnDto[];
  /** Open drawers in this store; empty for cashiers. */
  drawers: Array<{ id: string; label: string }>;
  canManage: boolean;
  /** The drawer that took the sale is still open and nothing was returned. */
  canVoid: boolean;
}

const INPUT =
  "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950";
const BUTTON =
  "w-fit rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900";
const DANGER =
  "w-fit rounded-md border border-red-300 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/30";

export function ReturnsPanel(props: Props) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Reused until a request succeeds, so a retry after a lost response is not a second return.
  const [clientReturnId, setClientReturnId] = useState<string | null>(null);

  async function send(action: string, body: Record<string, unknown>): Promise<boolean> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(`/api/sales/return?action=${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "The request could not be completed.");
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("The server could not be reached. Try again.");
      return false;
    } finally {
      setPending(false);
    }
  }

  async function submitReturn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const id = clientReturnId ?? crypto.randomUUID();
    setClientReturnId(id);
    const sent = await send("create", {
      clientReturnId: id,
      saleId: props.saleId,
      reason: data.get("reason"),
      disposition: data.get("disposition"),
      lines: props.lines
        .map((line) => ({
          saleLineId: line.id,
          quantity: String(data.get(`qty-${line.id}`) ?? "").trim(),
        }))
        .filter((line) => line.quantity !== "" && Number(line.quantity) !== 0),
    });
    if (sent) {
      setClientReturnId(null);
      form.reset();
    }
  }

  function approve(event: React.FormEvent<HTMLFormElement>, returnId: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const [refundMethod, shiftId] = String(data.get("payout")).split(":");
    void send("complete", { returnId, refundMethod, shiftId: shiftId || null });
  }

  function reject(returnId: string) {
    const reason = window.prompt("Why is this return rejected?");
    if (reason) void send("reject", { returnId, reason });
  }

  function voidSale() {
    const reason = window.prompt("Void the whole sale and refund every payment. Reason?");
    if (reason) void send("void", { saleId: props.saleId, reason });
  }

  const voided = props.returns.some((ret) => ret.kind === "void");

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-lg font-medium">Returns and refunds</h2>
        {props.canVoid ? (
          <button className={DANGER} disabled={pending} onClick={voidSale} type="button">
            Void sale
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      {props.returns.map((ret) => (
        <article
          className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800"
          key={ret.id}
        >
          <div className="flex flex-wrap justify-between gap-2">
            <span className="font-medium capitalize">
              {ret.kind} · {ret.status}
            </span>
            <span className="tabular-nums">
              {formatMoney(ret.total, props.currencyScale, props.currencyCode)}
            </span>
          </div>
          <span className="text-zinc-600 dark:text-zinc-400">
            {ret.lines.map((line) => `${line.returnedQuantity} × ${line.sku}`).join(", ")} ·{" "}
            {ret.disposition} · {ret.reason}
          </span>
          {ret.refunds.map((refund) => (
            <span className="text-xs text-zinc-500" key={refund.id}>
              Refunded {formatMoney(refund.amount, props.currencyScale, props.currencyCode)} by{" "}
              {refund.method.replace("_", " ")}
            </span>
          ))}
          {ret.status === "requested" && props.canManage ? (
            <form className="flex flex-wrap gap-2" onSubmit={(event) => approve(event, ret.id)}>
              <select aria-label="Refund from" className={INPUT} name="payout">
                {props.drawers.map((drawer) => (
                  <option key={drawer.id} value={`cash:${drawer.id}`}>
                    Cash from {drawer.label}
                  </option>
                ))}
                <option value="cash:">Cash, not from a drawer</option>
                <option value="external_terminal:">Card terminal</option>
                <option value="check:">Check</option>
              </select>
              <button className={BUTTON} disabled={pending} type="submit">
                Approve and refund
              </button>
              <button
                className={DANGER}
                disabled={pending}
                onClick={() => reject(ret.id)}
                type="button"
              >
                Reject
              </button>
            </form>
          ) : null}
        </article>
      ))}

      {voided ? null : (
        <form
          className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800"
          onSubmit={submitReturn}
        >
          <h3 className="font-medium">New return</h3>
          {props.lines.map((line) => (
            <label className="flex items-center justify-between gap-4" key={line.id}>
              <span>
                {line.label} (sold {line.quantity})
              </span>
              <input
                className={`${INPUT} w-28 text-right font-mono`}
                inputMode="decimal"
                name={`qty-${line.id}`}
                placeholder="0"
              />
            </label>
          ))}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              Reason
              <input className={INPUT} maxLength={200} name="reason" required />
            </label>
            <label className="flex flex-col gap-1">
              Goods
              <select className={INPUT} name="disposition">
                <option value="restock">Put back in stock</option>
                <option value="damaged">Damaged</option>
                <option value="unsellable">Unsellable</option>
              </select>
            </label>
          </div>
          <button className={BUTTON} disabled={pending} type="submit">
            {pending ? "Saving…" : "Request return"}
          </button>
        </form>
      )}
    </section>
  );
}

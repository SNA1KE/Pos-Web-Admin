"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import type { StockItemDto } from "@/inventory/service";

/**
 * Stock adjustment form.
 *
 * The idempotency key is generated once per logical attempt. A network failure keeps
 * the same key and payload, so retrying cannot double-apply the movement. Editing a
 * field rotates the key, because that is a different request. On success the form
 * rotates the key for the next adjustment.
 */

interface AdjustmentFormProps {
  stock: StockItemDto;
  canWrite: boolean;
}

function newKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export function AdjustmentForm({ stock, canWrite }: AdjustmentFormProps) {
  const router = useRouter();
  const [direction, setDirection] = useState("increase");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [threshold, setThreshold] = useState(stock.lowStockThreshold ?? "");
  const [idempotencyKey, setIdempotencyKey] = useState(newKey);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const disabled = !canWrite || stock.productArchived || stock.variantArchived;

  function rotateKey(): void {
    setIdempotencyKey(newKey());
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (disabled || pending) return;

    setPending(true);
    setError(null);
    setSuccess(null);
    setFieldErrors({});

    try {
      const response = await fetch("/api/inventory/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId: stock.storeId,
          variantId: stock.variantId,
          direction,
          quantity,
          reason,
          reference: reference.trim() === "" ? null : reference,
          note: note.trim() === "" ? null : note,
          lowStockThreshold: threshold.trim() === "" ? null : threshold,
          idempotencyKey,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
        balanceAfter?: string;
        idempotentReplay?: boolean;
      };

      if (!response.ok) {
        setFieldErrors(body.fields ?? {});
        setError(body.error ?? "The adjustment could not be recorded.");
        return;
      }

      setSuccess(
        body.idempotentReplay
          ? `Retry matched the original movement. Stock is ${body.balanceAfter}.`
          : `Adjustment recorded. Stock is now ${body.balanceAfter}.`,
      );
      setQuantity("");
      setReason("");
      setReference("");
      setNote("");
      rotateKey();
      router.refresh();
    } catch {
      setError("The server could not be reached. Retry the same adjustment safely.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
      onSubmit={onSubmit}
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">Adjust stock</h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Current quantity: <span className="font-medium tabular-nums">{stock.quantity}</span>. A
          decrease cannot take stock below zero.
        </p>
      </div>

      {disabled ? (
        <p className="rounded-md border border-zinc-200 px-3 py-2 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          {stock.productArchived || stock.variantArchived
            ? "Archived products and variants cannot be adjusted. Their history remains visible below."
            : "Your role can view inventory but not adjust it."}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Direction
          <select
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal dark:border-zinc-700 dark:bg-zinc-950"
            disabled={disabled}
            onChange={(event) => {
              setDirection(event.target.value);
              rotateKey();
            }}
            value={direction}
          >
            <option value="increase">Increase</option>
            <option value="decrease">Decrease</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Quantity
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
            disabled={disabled}
            inputMode="decimal"
            onChange={(event) => {
              setQuantity(event.target.value);
              rotateKey();
            }}
            placeholder="e.g. 1.5"
            required
            value={quantity}
          />
          {fieldErrors.quantity ? (
            <span className="text-xs font-normal text-red-600 dark:text-red-400">
              {fieldErrors.quantity}
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Reason
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal dark:border-zinc-700 dark:bg-zinc-950"
            disabled={disabled}
            maxLength={200}
            onChange={(event) => {
              setReason(event.target.value);
              rotateKey();
            }}
            placeholder="Opening stock, cycle count, damage…"
            required
            value={reason}
          />
          {fieldErrors.reason ? (
            <span className="text-xs font-normal text-red-600 dark:text-red-400">
              {fieldErrors.reason}
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Reference <span className="font-normal text-zinc-500">(optional)</span>
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal dark:border-zinc-700 dark:bg-zinc-950"
            disabled={disabled}
            maxLength={100}
            onChange={(event) => {
              setReference(event.target.value);
              rotateKey();
            }}
            placeholder="Delivery note, count sheet…"
            value={reference}
          />
          {fieldErrors.reference ? (
            <span className="text-xs font-normal text-red-600 dark:text-red-400">
              {fieldErrors.reference}
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Low-stock threshold <span className="font-normal text-zinc-500">(optional)</span>
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
            disabled={disabled}
            inputMode="decimal"
            onChange={(event) => {
              setThreshold(event.target.value);
              rotateKey();
            }}
            placeholder="e.g. 5"
            value={threshold}
          />
          {fieldErrors.lowStockThreshold ? (
            <span className="text-xs font-normal text-red-600 dark:text-red-400">
              {fieldErrors.lowStockThreshold}
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
          Note <span className="font-normal text-zinc-500">(optional)</span>
          <textarea
            className="min-h-20 rounded-md border border-zinc-300 bg-white px-3 py-2 font-normal dark:border-zinc-700 dark:bg-zinc-950"
            disabled={disabled}
            maxLength={1000}
            onChange={(event) => {
              setNote(event.target.value);
              rotateKey();
            }}
            placeholder="Context for the next person reviewing this movement."
            value={note}
          />
          {fieldErrors.note ? (
            <span className="text-xs font-normal text-red-600 dark:text-red-400">
              {fieldErrors.note}
            </span>
          ) : null}
        </label>
      </div>

      {error ? (
        <p className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:text-red-400">
          {error}
        </p>
      ) : null}
      {success ? (
        <p className="rounded-md border border-emerald-300 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:text-emerald-400">
          {success}
        </p>
      ) : null}

      <div className="flex items-center gap-3">
        <button
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          disabled={disabled || pending}
          type="submit"
        >
          {pending ? "Recording…" : "Record adjustment"}
        </button>
        <span className="text-xs text-zinc-500">
          This action is append-only. Correct a mistake with another adjustment.
        </span>
      </div>
    </form>
  );
}

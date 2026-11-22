"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface CheckoutSettingsFormStore {
  id: string;
  name: string;
  settings: {
    currencyCode: string;
    currencyScale: number;
    taxRate: string;
    taxInclusive: boolean;
    taxRounding: "half_up";
  } | null;
}

export function CheckoutSettingsForm({
  store,
  canManage,
}: {
  store: CheckoutSettingsFormStore;
  canManage: boolean;
}) {
  const router = useRouter();
  const [currencyCode, setCurrencyCode] = useState(store.settings?.currencyCode ?? "");
  const [currencyScale, setCurrencyScale] = useState(
    store.settings ? String(store.settings.currencyScale) : "2",
  );
  const [taxRate, setTaxRate] = useState(store.settings?.taxRate ?? "");
  const [taxInclusive, setTaxInclusive] = useState(store.settings?.taxInclusive ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setMessage(null);
    setPending(true);
    try {
      const response = await fetch("/api/sales/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId: store.id,
          currencyCode,
          currencyScale: Number(currencyScale),
          taxRate,
          taxInclusive,
          taxRounding: "half_up",
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok) {
        setErrors(body.fields ?? {});
        setMessage(body.error ?? "Checkout settings could not be saved.");
        return;
      }
      setMessage("Checkout settings saved. New sales will snapshot this configuration.");
      router.refresh();
    } catch {
      setMessage("Network error. Checkout settings were not saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Currency code
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-mono text-sm text-zinc-900 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            disabled={!canManage || pending}
            maxLength={3}
            onChange={(event) => setCurrencyCode(event.target.value.toUpperCase())}
            placeholder="USD"
            required
            value={currencyCode}
          />
          {errors.currencyCode ? <span className="text-xs text-red-600">{errors.currencyCode}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Currency precision
          <select
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            disabled={!canManage || pending}
            onChange={(event) => setCurrencyScale(event.target.value)}
            value={currencyScale}
          >
            <option value="0">0 decimal places (e.g. JPY)</option>
            <option value="2">2 decimal places (e.g. USD)</option>
            <option value="3">3 decimal places</option>
            <option value="4">4 decimal places</option>
          </select>
          {errors.currencyScale ? <span className="text-xs text-red-600">{errors.currencyScale}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Tax rate as a decimal fraction
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-mono text-sm text-zinc-900 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            disabled={!canManage || pending}
            inputMode="decimal"
            onChange={(event) => setTaxRate(event.target.value)}
            placeholder="0.0825 for 8.25%"
            required
            value={taxRate}
          />
          <span className="text-xs font-normal text-zinc-500">
            Zero is valid only when explicitly configured. Tax law remains the merchant&apos;s responsibility.
          </span>
          {errors.taxRate ? <span className="text-xs text-red-600">{errors.taxRate}</span> : null}
        </label>

        <label className="flex flex-col gap-1 text-sm font-medium">
          Tax rounding
          <input
            className="rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
            disabled
            value="HALF_UP"
          />
          <span className="text-xs font-normal text-zinc-500">
            This release supports only HALF_UP at the configured currency precision.
          </span>
          {errors.taxRounding ? <span className="text-xs text-red-600">{errors.taxRounding}</span> : null}
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          checked={taxInclusive}
          disabled={!canManage || pending}
          onChange={(event) => setTaxInclusive(event.target.checked)}
          type="checkbox"
        />
        Catalog prices already include tax
      </label>

      {message ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-700 dark:border-zinc-800 dark:text-zinc-300">
          {message}
        </p>
      ) : null}

      {canManage ? (
        <div>
          <button
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            disabled={pending}
            type="submit"
          >
            {pending ? "Saving..." : "Save checkout settings"}
          </button>
        </div>
      ) : (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Only an owner or manager can change checkout settings.
        </p>
      )}
    </form>
  );
}

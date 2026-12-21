"use client";

import { useState } from "react";

import { BUTTON, INPUT, LINK, useSend } from "../use-send";

export interface TransferItem {
  id: string;
  status: string;
  quantity: string;
  note: string | null;
  sentAt: string;
  fromStore: string;
  toStore: string;
  sku: string;
  product: string;
  variant: string;
}

const STATUS: Record<string, string> = {
  in_transit: "On the way",
  received: "Received",
  cancelled: "Cancelled",
};

export function TransferManager({
  stores,
  transfers,
}: {
  stores: Array<{ id: string; name: string }>;
  transfers: TransferItem[];
}) {
  const { send, pending, error } = useSend();
  // Kept until the server accepts the form, so a retry cannot send the stock twice.
  const [id, setId] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const transferId = id ?? crypto.randomUUID();
    setId(transferId);
    const values = Object.fromEntries(new FormData(form));
    if (await send("/api/inventory/transfers", "POST", { id: transferId, ...values })) {
      form.reset();
      setId(null);
    }
  }

  function close(transferId: string, outcome: "received" | "cancelled") {
    void send("/api/inventory/transfers", "POST", { id: transferId, outcome });
  }

  return (
    <>
      {error ? (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      {stores.length < 2 ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800">
          You need at least two stores to move stock between them.
        </p>
      ) : (
        <form
          className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
          onChange={() => setId(null)}
          onSubmit={submit}
        >
          <h2 className="text-lg font-medium">Send stock</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["fromStoreId", "toStoreId"] as const).map((name, index) => (
              <label className="flex flex-col gap-1 text-sm" key={name}>
                {index === 0 ? "From store" : "To store"}
                <select className={INPUT} defaultValue={stores[index]!.id} name={name}>
                  {stores.map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className="flex flex-col gap-1 text-sm">
              SKU
              <input className={INPUT} maxLength={64} name="sku" required />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Quantity
              <input
                className={INPUT}
                inputMode="decimal"
                name="quantity"
                pattern="\d+(\.\d+)?"
                required
                title="A number above zero"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2">
              Note (optional)
              <input className={INPUT} maxLength={1000} name="note" />
            </label>
          </div>
          <button className={BUTTON} disabled={pending} type="submit">
            {pending ? "Sending…" : "Send stock"}
          </button>
        </form>
      )}

      {transfers.length === 0 ? (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          No transfers yet.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          <table className="min-w-full divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            <thead className="bg-zinc-50 text-left text-xs font-medium uppercase tracking-wide text-zinc-500 dark:bg-zinc-900">
              <tr>
                {["Sent", "Product", "Quantity", "From", "To", "Status", "Actions"].map((name) => (
                  <th className="px-4 py-3" key={name}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {transfers.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3 whitespace-nowrap" suppressHydrationWarning>
                    {new Date(item.sentAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium">{item.product}</span> · {item.variant}
                    <span className="block text-xs text-zinc-500">{item.sku}</span>
                    {item.note ? <span className="block text-xs">{item.note}</span> : null}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{item.quantity}</td>
                  <td className="px-4 py-3">{item.fromStore}</td>
                  <td className="px-4 py-3">{item.toStore}</td>
                  <td className="px-4 py-3">{STATUS[item.status] ?? item.status}</td>
                  <td className="px-4 py-3">
                    {item.status === "in_transit" ? (
                      <span className="flex gap-4">
                        <button
                          className={LINK}
                          disabled={pending}
                          onClick={() => close(item.id, "received")}
                          type="button"
                        >
                          Receive
                        </button>
                        <button
                          className={LINK}
                          disabled={pending}
                          onClick={() => close(item.id, "cancelled")}
                          type="button"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

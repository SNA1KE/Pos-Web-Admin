"use client";

import Link from "next/link";
import { useState } from "react";

import { BUTTON, INPUT, LINK, useSend } from "../use-send";

type Store = { id: string; name: string };

export function StoreManager({ stores, canManage }: { stores: Store[]; canManage: boolean }) {
  const { send, pending, error } = useSend();
  const [editing, setEditing] = useState<Store | null>(null);
  const [formKey, setFormKey] = useState(0);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    const saved = editing
      ? await send(`/api/stores/${editing.id}`, "PUT", body)
      : await send("/api/stores", "POST", body);
    if (saved) {
      setEditing(null);
      setFormKey((key) => key + 1);
    }
  }

  return (
    <>
      <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
        {stores.map((store) => (
          <li className="flex flex-wrap items-center justify-between gap-4 px-4 py-3" key={store.id}>
            <span className="font-medium">{store.name}</span>
            <span className="flex gap-4">
              <Link className={LINK} href={`/dashboard/sales/settings?storeId=${store.id}`}>
                Currency and tax
              </Link>
              <Link className={LINK} href={`/dashboard/inventory?storeId=${store.id}`}>
                Stock
              </Link>
              {canManage ? (
                <button className={LINK} onClick={() => setEditing(store)} type="button">
                  Rename
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>

      {canManage ? (
        <form
          className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
          key={`${editing?.id ?? "new"}-${formKey}`}
          onSubmit={submit}
        >
          <h2 className="text-lg font-medium">
            {editing ? `Rename ${editing.name}` : "Add a store"}
          </h2>
          {error ? (
            <p className="text-sm text-red-700 dark:text-red-400" role="alert">
              {error}
            </p>
          ) : null}
          <label className="flex max-w-md flex-col gap-1 text-sm">
            Store name
            <input
              className={INPUT}
              defaultValue={editing?.name ?? ""}
              maxLength={200}
              name="name"
              required
            />
          </label>
          {editing ? null : (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              A new store cannot sell until you set its currency and tax.
            </p>
          )}
          <div className="flex gap-4">
            <button className={BUTTON} disabled={pending} type="submit">
              {pending ? "Saving…" : "Save store"}
            </button>
            {editing ? (
              <button className={LINK} onClick={() => setEditing(null)} type="button">
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </>
  );
}

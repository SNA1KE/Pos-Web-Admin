"use client";

import { useState } from "react";

import { BUTTON, INPUT, LINK, useSend } from "../use-send";

interface Result {
  imported: number;
  errors: Array<{ row: number; message: string }>;
}

export function ImportForm({
  type,
  stores,
}: {
  type: "products" | "stock";
  stores: Array<{ id: string; name: string }>;
}) {
  const { send, pending, error } = useSend();
  const [result, setResult] = useState<Result | null>(null);
  const products = type === "products";

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    setResult(null);
    if (!(file instanceof File)) return;
    setResult(
      await send<Result>("/api/imports", "POST", {
        type,
        storeId: data.get("storeId"),
        csv: await file.text(),
      }),
    );
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
      onSubmit={submit}
    >
      <h2 className="text-lg font-medium">{products ? "Import products" : "Import stock"}</h2>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {products
          ? "Rows with the same name become variants of one product. SKUs you already have are skipped and listed."
          : "Quantities are added to what the store already has. Importing the same file twice only counts once."}
      </p>
      <a className={`${LINK} w-fit underline`} href={`/api/imports?file=${products ? "product" : "stock"}-template`}>
        Download the example file
      </a>
      {products ? null : (
        <label className="flex flex-col gap-1 text-sm">
          Store
          <select className={INPUT} name="storeId" required>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm">
        CSV file
        <input accept=".csv,text/csv" className={INPUT} name="file" required type="file" />
      </label>
      <button className={BUTTON} disabled={pending} type="submit">
        {pending ? "Importing…" : "Import"}
      </button>
      {error ? (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="text-sm" role="status">
          <p className="font-medium">
            Imported {products ? "products" : "stock rows"}: {result.imported}. Problems:{" "}
            {result.errors.length}.
          </p>
          <ul className="mt-1 max-h-60 list-disc overflow-y-auto pl-5">
            {result.errors.map((item, index) => (
              <li key={index}>
                Row {item.row}: {item.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}

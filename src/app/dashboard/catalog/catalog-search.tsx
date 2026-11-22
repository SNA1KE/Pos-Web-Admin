"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/**
 * Search/filter form. It builds a URL and asks the App Router to navigate, so the
 * server component re-renders with the new query in a real request. `isPending` gives
 * the loading feedback while the server answers.
 */
export function CatalogSearch({
  initialQuery,
  initialStatus,
}: {
  initialQuery: string;
  initialStatus: "active" | "archived" | "all";
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState(initialStatus);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set("query", query.trim());
    if (status !== "active") params.set("status", status);
    const target = `/dashboard/catalog${params.size > 0 ? `?${params.toString()}` : ""}`;
    startTransition(() => router.push(target));
  }

  const changed = initialQuery !== "" || initialStatus !== "active";

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={submit} role="search">
      <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm">
        <span className="text-zinc-600 dark:text-zinc-400">Search</span>
        <input
          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
          name="query"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Name, SKU or barcode"
          type="search"
          value={query}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-zinc-600 dark:text-zinc-400">Status</span>
        <select
          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-700"
          name="status"
          onChange={(event) => setStatus(event.target.value as typeof status)}
          value={status}
        >
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="all">All</option>
        </select>
      </label>
      <button
        className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-900"
        disabled={isPending}
        type="submit"
      >
        {isPending ? "Searching…" : "Search"}
      </button>
      {changed ? (
        <Link
          className="px-1 py-2 text-sm underline underline-offset-4"
          href="/dashboard/catalog"
          onClick={(event) => {
            event.preventDefault();
            setQuery("");
            setStatus("active");
            startTransition(() => router.push("/dashboard/catalog"));
          }}
        >
          Clear
        </Link>
      ) : null}
    </form>
  );
}

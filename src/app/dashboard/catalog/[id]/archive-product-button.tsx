"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Archive is a state change with history, not a deletion, so the copy says so and the
 * request is idempotent server-side. A retry after a lost response returns the same
 * product and emits no second outbox event.
 */
export function ArchiveProductButton({ productId }: { productId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function archive() {
    if (!window.confirm("Archive this product? It will leave the active catalog but keep its history.")) {
      return;
    }

    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/catalog/products/${productId}/archive`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "The product could not be archived.");
        return;
      }
      router.refresh();
    } catch {
      setError("The server could not be reached. The product was not archived.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        className="self-start rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-900"
        disabled={pending}
        onClick={archive}
        type="button"
      >
        {pending ? "Archiving…" : "Archive product"}
      </button>
      {error ? (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

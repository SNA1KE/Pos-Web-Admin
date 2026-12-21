"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export const INPUT =
  "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950";
export const BUTTON =
  "w-fit rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900";
export const LINK = "text-sm underline-offset-4 hover:underline disabled:opacity-60";

/** Sends JSON, refreshes the page on success and keeps a readable error on failure. */
export function useSend() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send<T>(url: string, method: string, body: unknown): Promise<T | null> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "That did not work. Please try again.");
        return null;
      }
      router.refresh();
      return payload;
    } catch {
      setError("The server could not be reached.");
      return null;
    } finally {
      setPending(false);
    }
  }

  return { send, pending, error };
}

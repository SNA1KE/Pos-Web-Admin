"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Manager/owner close for an abandoned drawer. The server computes expected cash. */
export function ShiftCloseForm({ shiftId }: { shiftId: string }) {
  const router = useRouter();
  const [countedCash, setCountedCash] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await fetch(`/api/shifts/${shiftId}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countedCash: countedCash.trim(),
          note: note.trim() || null,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "The shift could not be closed.");
        return;
      }
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30"
      onSubmit={submit}
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">Close this drawer</h2>
        <p className="text-sm text-amber-900 dark:text-amber-200">
          Count the physical cash. Expected cash and variance are computed by the server and
          cannot be overridden. Closing revokes the terminal employee session.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-700 dark:text-zinc-300">Counted cash</span>
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 font-mono text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            inputMode="decimal"
            onChange={(event) => setCountedCash(event.target.value)}
            placeholder="0.00"
            required
            value={countedCash}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-700 dark:text-zinc-300">Note (optional)</span>
          <input
            className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            value={note}
          />
        </label>
      </div>
      {error ? (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {error}
        </p>
      ) : null}
      <button
        className="w-fit rounded-md bg-amber-900 px-4 py-2 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-60 dark:bg-amber-200 dark:text-amber-950 dark:hover:bg-amber-300"
        disabled={pending}
        type="submit"
      >
        {pending ? "Closing…" : "Close shift"}
      </button>
    </form>
  );
}

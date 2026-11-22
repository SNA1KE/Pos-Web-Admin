"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { DeviceDto, StoreOption } from "@/devices/service";

/**
 * Enrollment + revocation UI. The browser never sends a tenant id; the server resolves
 * it from the session and validates the selected store against that tenant. The token
 * is kept in component state only and disappears on navigation, matching "shown once".
 */
export function DeviceManager({
  devices,
  stores,
}: {
  devices: DeviceDto[];
  stores: StoreOption[];
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [storeId, setStoreId] = useState(stores[0]?.id ?? "");
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  async function enroll(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setToken(null);

    if (name.trim().length === 0) {
      setError("Enter a device name.");
      return;
    }
    if (!storeId) {
      setError("Select a store.");
      return;
    }

    setPending(true);
    try {
      const response = await fetch("/api/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), storeId }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        token?: string;
      };
      if (!response.ok || !body.token) {
        setError(body.error ?? "The device could not be enrolled.");
        return;
      }
      setToken(body.token);
      setName("");
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setPending(false);
    }
  }

  async function revoke(deviceId: string) {
    setError(null);
    setRevoking(deviceId);
    try {
      const response = await fetch(`/api/devices/${deviceId}/revoke`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "The device could not be revoked.");
        return;
      }
      router.refresh();
    } catch {
      setError("The server could not be reached.");
    } finally {
      setRevoking(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <form
        className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
        onSubmit={enroll}
      >
        <h2 className="text-lg font-medium">Enroll a terminal</h2>
        <p className="text-xs text-zinc-500">
          The token is shown once. Enter it in the POS app&apos;s enrollment screen.
        </p>

        {stores.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No active store is available for this business.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-zinc-600 dark:text-zinc-400">Device name</span>
              <input
                className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
                placeholder="Front counter tablet"
                value={name}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-zinc-600 dark:text-zinc-400">Store</span>
              <select
                className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700"
                onChange={(event) => setStoreId(event.target.value)}
                value={storeId}
              >
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {error ? (
          <p className="text-sm text-red-600 dark:text-red-400" role="alert">
            {error}
          </p>
        ) : null}

        {token ? (
          <div className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-900 dark:bg-amber-950">
            <p className="font-medium text-amber-900 dark:text-amber-200">
              Device token — copy it now, it cannot be shown again
            </p>
            <code className="break-all rounded bg-white/70 p-2 font-mono text-xs dark:bg-black/40">
              {token}
            </code>
          </div>
        ) : null}

        <button
          className="w-fit rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-60 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          disabled={pending || stores.length === 0}
          type="submit"
        >
          {pending ? "Enrolling…" : "Enroll device"}
        </button>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Registered devices</h2>
        {devices.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 px-6 py-10 text-center text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
            No devices yet.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {devices.map((device) => {
              const expired = new Date(device.expiresAt) <= new Date();
              const state = device.revokedAt ? "Revoked" : expired ? "Expired" : "Active";
              return (
                <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-medium">{device.name}</span>
                    <span className="font-mono text-xs text-zinc-500">
                      store {device.storeId} · expires {device.expiresAt.slice(0, 10)}
                      {device.lastSeenAt ? ` · last sync ${device.lastSeenAt.slice(0, 19)}` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="rounded-full border border-zinc-300 px-2 py-0.5 text-xs text-zinc-500 dark:border-zinc-700">
                      {state}
                    </span>
                    {!device.revokedAt ? (
                      <button
                        className="text-sm text-zinc-500 underline underline-offset-4 hover:text-red-600 disabled:opacity-60 dark:hover:text-red-400"
                        disabled={revoking === device.id}
                        onClick={() => revoke(device.id)}
                        type="button"
                      >
                        {revoking === device.id ? "Revoking…" : "Revoke"}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

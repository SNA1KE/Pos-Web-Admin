import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";
import { isDeviceManager, listDevices, listStores } from "@/devices/service";

import { LogoutButton } from "../logout-button";
import { DeviceManager } from "./device-manager";

export const dynamic = "force-dynamic";

/**
 * POS device enrollment. The token is displayed once here and then only its hash
 * exists on the server; an owner/manager can revoke it at any time.
 */
export default async function DevicesPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) {
    redirect("/login");
  }

  let devices;
  let stores;
  try {
    [devices, stores] = await Promise.all([
      listDevices(principal.sessionId),
      listStores(principal.sessionId),
    ]);
  } catch (error) {
    if (error instanceof SessionInvalidError) {
      redirect("/login");
    }
    throw error;
  }

  const canManage = isDeviceManager(principal.role);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">POS devices</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Enroll a terminal for offline catalog sync. Credentials are store-bound and
            revocable.
          </p>
        </div>
        <LogoutButton />
      </header>

      {canManage ? (
        <DeviceManager devices={devices} stores={stores} />
      ) : (
        <p className="rounded-md border border-zinc-200 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          Your role can view devices but not enroll or revoke them. Ask an owner or manager.
        </p>
      )}

      {!canManage ? (
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {devices.map((device) => (
            <li key={device.id} className="flex items-center justify-between gap-3 p-4 text-sm">
              <span>{device.name}</span>
              <span className="text-xs text-zinc-500">
                {device.revokedAt ? "Revoked" : new Date(device.expiresAt) <= new Date() ? "Expired" : "Active"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}

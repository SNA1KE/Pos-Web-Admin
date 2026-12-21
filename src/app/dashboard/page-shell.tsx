import Link from "next/link";
import type { ReactNode } from "react";

import { LogoutButton } from "./logout-button";

/** Page frame shared by the workspace screens. */
export function PageShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <Link className="text-zinc-500 underline-offset-4 hover:underline" href="/dashboard">
              ← Merchant workspace
            </Link>
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{intro}</p>
        </div>
        <LogoutButton />
      </header>
      {children}
    </main>
  );
}

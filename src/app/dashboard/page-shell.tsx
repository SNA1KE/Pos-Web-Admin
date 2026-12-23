import type { ReactNode } from "react";

/** Page frame shared by the workspace screens. Navigation and sign-out live in the sidebar. */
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
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-6 py-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-zinc-500">{intro}</p>
      </header>
      {children}
    </main>
  );
}

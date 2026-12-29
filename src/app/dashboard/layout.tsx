import { getCurrentPrincipal } from "@/auth/principal";

import { KeepSignedIn } from "../keep-signed-in";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";
import { SECTIONS } from "./sections";

export default async function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  // Pages still enforce access themselves; the layout only decides which links to show.
  const principal = await getCurrentPrincipal();
  const manages = principal?.role === "owner" || principal?.role === "manager";
  const items = SECTIONS.filter((section) => manages || !section.managers).map(({ href, title }) => ({
    href,
    title,
  }));

  return (
    <div className="dark flex min-h-screen w-full flex-col bg-[#0a0a0a] text-zinc-100 md:flex-row">
      <KeepSignedIn />
      <aside className="flex shrink-0 flex-col gap-4 border-zinc-800 bg-black px-4 py-4 text-white md:border-r md:sticky md:top-0 md:h-screen md:w-60 md:gap-6 md:py-6">
        <div className="flex items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#00c853]" />
            <span className="text-lg font-bold tracking-tight">POS</span>
          </div>
          {principal ? (
            <span className="rounded-full bg-[#00c853]/15 px-2 py-0.5 text-xs font-medium capitalize text-[#00c853]">
              {principal.role}
            </span>
          ) : null}
        </div>
        {principal ? <NavLinks items={items} /> : null}
        {principal ? (
          <div className="px-3 md:mt-auto [&_button]:w-full [&_button]:border-white/20 [&_button]:text-white">
            <LogoutButton />
          </div>
        ) : null}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

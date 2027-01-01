import Link from "next/link";

import { getCurrentPrincipal } from "@/auth/principal";
import { colorProblem, colorTheme, DEFAULT_COLORS } from "@/company/colors";
import { getCompanyColors } from "@/company/service";

import { KeepSignedIn } from "../keep-signed-in";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";
import { SECTIONS } from "./sections";

export default async function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  // Pages still enforce access themselves; the layout only decides which links to show.
  const principal = await getCurrentPrincipal();
  const manages = principal?.role === "owner" || principal?.role === "manager";
  const items = SECTIONS.filter(
    (section) => (manages || !section.managers) && (principal?.role === "owner" || !section.owner),
  ).map(({ href, title }) => ({
    href,
    title,
  }));

  // Colours are decoration: if they cannot be read, show the default instead of no dashboard.
  const colors = principal
    ? await getCompanyColors(principal.sessionId).catch((error: unknown) => {
        console.error("Company colours could not be read", error);
        return DEFAULT_COLORS;
      })
    : DEFAULT_COLORS;
  const theme = colorTheme(colors);

  return (
    <div
      className={`${theme.className} flex min-h-screen w-full flex-col bg-page text-ink md:flex-row`}
      style={theme.style}
    >
      <KeepSignedIn />
      <aside className="flex shrink-0 flex-col gap-4 border-edge bg-side px-4 py-4 md:border-r md:sticky md:top-0 md:h-screen md:w-60 md:gap-6 md:py-6">
        <div className="flex items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-brand" />
            <span className="text-lg font-bold tracking-tight">POS</span>
          </div>
          {principal ? (
            <span className="rounded-full bg-brand/15 px-2 py-0.5 text-xs font-medium capitalize text-brand-ink">
              {principal.role}
            </span>
          ) : null}
        </div>
        {principal ? <NavLinks items={items} /> : null}
        {principal ? (
          <div className="px-3 md:mt-auto [&_button]:w-full [&_button]:border-edge [&_button]:text-ink">
            <LogoutButton />
          </div>
        ) : null}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Fixed black and white: the way back must be readable whatever was saved. */}
        {principal?.role === "owner" && colorProblem(colors) ? (
          <p className="bg-black px-6 py-2 text-sm text-white md:px-8">
            Your colours are hard to read.{" "}
            <Link className="font-semibold underline underline-offset-4" href="/dashboard/colors">
              Change colours
            </Link>
          </p>
        ) : null}
        {children}
      </div>
    </div>
  );
}

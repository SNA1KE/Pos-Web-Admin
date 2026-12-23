import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { countLowStock, getSalesReport, isTimeZone, todayIn } from "@/reports/sales-report";

import { SECTIONS } from "./sections";
import { TimeZone } from "./time-zone";

export const dynamic = "force-dynamic";


/**
 * Protected landing page. Access is decided on the server by the single principal
 * resolver, which validates the session against the database; the page never reads a
 * tenant from the URL or from client state.
 */
export default async function DashboardPage() {
  const principal = await getCurrentPrincipal();
  if (!principal) redirect("/login");
  const manages = principal.role === "owner" || principal.role === "manager";

  const cookieZone = (await cookies()).get("tz")?.value ?? "";
  const timeZone = isTimeZone(cookieZone) ? cookieZone : "UTC";
  const today = todayIn(timeZone);
  const figures: Array<{ label: string; value: string; href: string }> = [];
  if (manages) {
    const { summary } = await getSalesReport(principal.sessionId, {
      from: today,
      to: today,
      timeZone,
      storeId: null,
    });
    const count = summary.reduce((total, row) => total + row.saleCount, 0);
    figures.push({ label: "Sales today", value: String(count), href: "sales" });
    for (const row of summary) {
      figures.push({
        label: `Net today, ${row.currency}`,
        value: row.net,
        href: `reports?from=${today}&to=${today}`,
      });
    }
    figures.push({
      label: "Products low on stock",
      value: String(await countLowStock(principal.sessionId)),
      href: "inventory",
    });
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-6 py-10">
      <TimeZone current={timeZone} />
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight">Good to see you</h1>
        <p className="text-sm text-zinc-500">Here is how your business is doing today.</p>
      </header>

      {figures.length > 0 ? (
        <dl className="grid gap-4 sm:grid-cols-3">
          {figures.map((figure) => (
            <div
              className="flex flex-col gap-2 rounded-2xl bg-[#0b2a3c] p-5 text-white first:bg-[#ef5b45]"
              key={figure.label}
            >
              <dt className="text-sm text-white/75">{figure.label}</dt>
              <dd className="text-3xl font-bold tracking-tight">
                <Link
                  className="underline-offset-4 hover:underline"
                  href={`/dashboard/${figure.href}`}
                >
                  {figure.value}
                </Link>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <nav aria-label="Workspace" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.filter((section) => manages || !section.managers).map((section) => (
          <Link
            className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm transition hover:-translate-y-0.5 hover:border-[#ef5b45] hover:shadow-md"
            href={`/dashboard/${section.href}`}
            key={section.href}
          >
            <span className="text-base font-semibold">{section.title}</span>
            <span className="text-zinc-500">{section.text}</span>
          </Link>
        ))}
      </nav>
    </main>
  );
}

import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import {
  countLowStock,
  getSalesReport,
  isTimeZone,
  todayIn,
  type SalesReport,
} from "@/reports/sales-report";

import { SECTIONS } from "./sections";
import { TimeZone } from "./time-zone";
import { TopProducts, WeekSales } from "./week-sales";

export const dynamic = "force-dynamic";

/** The calendar dates of the last `count` days, oldest first, ending with `today`. */
function lastDays(today: string, count: number): string[] {
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(end - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10),
  );
}

/** 1482.50 -> 1,482.50, without turning exact amounts into floats. */
function grouped(amount: string): string {
  const [whole, fraction] = amount.split(".");
  const separated = whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return fraction === undefined ? separated : `${separated}.${fraction}`;
}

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
  let week: SalesReport | null = null;
  const days = lastDays(today, 7);
  if (manages) {
    const range = { to: today, timeZone, storeId: null };
    const [{ summary }, weekReport, lowStock] = await Promise.all([
      getSalesReport(principal.sessionId, { ...range, from: today }),
      getSalesReport(principal.sessionId, { ...range, from: days[0] }),
      countLowStock(principal.sessionId),
    ]);
    week = weekReport;
    const count = summary.reduce((total, row) => total + row.saleCount, 0);
    figures.push({ label: "Sales today", value: grouped(String(count)), href: "sales" });
    for (const row of summary) {
      figures.push({
        label: `Net today, ${row.currency}`,
        value: grouped(row.net),
        href: `reports?from=${today}&to=${today}`,
      });
    }
    if (summary.length === 0) {
      figures.push({ label: "Net today", value: "0", href: "reports" });
    }
    figures.push({
      label: "Products low on stock",
      value: grouped(String(lowStock)),
      href: "inventory",
    });
  }

  return (
    <main className="flex w-full flex-1 flex-col gap-6 px-6 py-10 md:px-8">
      <TimeZone current={timeZone} />
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight">Good to see you</h1>
        <p className="text-sm text-zinc-500">Here is how your business is doing today.</p>
      </header>

      {figures.length > 0 ? (
        <dl className="grid gap-4 sm:grid-cols-3">
          {figures.map((figure) => (
            <div
              className="flex flex-col gap-2 group rounded-2xl border border-zinc-800 bg-[#161616] p-5 text-white first:border-[#00c853] first:bg-[#00c853] first:text-black"
              key={figure.label}
            >
              <dt className="text-sm text-zinc-400 group-first:text-black/70">{figure.label}</dt>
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

      {week ? (
        <div className="grid flex-1 items-stretch gap-4 lg:grid-cols-3">
          <WeekSales days={days} format={grouped} report={week} />
          <TopProducts format={grouped} report={week} />
        </div>
      ) : (
        <nav aria-label="Workspace" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SECTIONS.filter((section) => !section.managers).map((section) => (
            <Link
              className="flex flex-col gap-1 rounded-2xl border border-zinc-800 bg-[#161616] p-5 text-sm transition hover:-translate-y-0.5 hover:border-[#00c853]"
              href={`/dashboard/${section.href}`}
              key={section.href}
            >
              <span className="text-base font-semibold">{section.title}</span>
              <span className="text-zinc-400">{section.text}</span>
            </Link>
          ))}
        </nav>
      )}
    </main>
  );
}

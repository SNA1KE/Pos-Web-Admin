import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getCurrentPrincipal } from "@/auth/principal";
import { countLowStock, getSalesReport, isTimeZone, todayIn } from "@/reports/sales-report";

import { LogoutButton } from "./logout-button";
import { TimeZone } from "./time-zone";

export const dynamic = "force-dynamic";

const SECTIONS = [
  { href: "sales", title: "Sales", text: "Receipts, returns, refunds and voids.", managers: false },
  { href: "reports", title: "Reports", text: "Sales by day, store, employee and product.", managers: true },
  { href: "catalog", title: "Products", text: "Products, variants, barcodes and prices.", managers: false },
  { href: "inventory", title: "Stock", text: "Stock by store, adjustments and history.", managers: false },
  { href: "transfers", title: "Stock transfers", text: "Move stock between stores.", managers: true },
  { href: "imports", title: "Imports and exports", text: "Load products and stock from a spreadsheet.", managers: true },
  { href: "customers", title: "Customers", text: "Names and contact details.", managers: false },
  { href: "employees", title: "Employees", text: "Cashiers, managers, stores and PINs.", managers: true },
  { href: "shifts", title: "Shifts", text: "Cash drawers, counts and differences.", managers: true },
  { href: "devices", title: "Tills", text: "Add or remove the devices you sell on.", managers: false },
  { href: "stores", title: "Stores", text: "Add and rename stores.", managers: true },
  { href: "sales/settings", title: "Currency and tax", text: "Checkout settings for each store.", managers: false },
];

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
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-16">
      <TimeZone current={timeZone} />
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Merchant workspace</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Signed in as <span className="font-medium">{principal.role}</span>.
          </p>
        </div>
        <LogoutButton />
      </header>

      {figures.length > 0 ? (
        <dl className="grid gap-4 sm:grid-cols-3">
          {figures.map((figure) => (
            <div
              className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800"
              key={figure.label}
            >
              <dt className="text-sm text-zinc-600 dark:text-zinc-400">{figure.label}</dt>
              <dd className="text-2xl font-semibold">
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
            className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-5 text-sm hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
            href={`/dashboard/${section.href}`}
            key={section.href}
          >
            <span className="font-medium">{section.title}</span>
            <span className="text-zinc-600 dark:text-zinc-400">{section.text}</span>
          </Link>
        ))}
      </nav>
    </main>
  );
}

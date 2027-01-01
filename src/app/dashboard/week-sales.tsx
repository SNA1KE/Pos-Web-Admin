import Link from "next/link";

import type { SalesReport } from "@/reports/sales-report";

const CARD = "flex flex-col gap-5 rounded-2xl border border-zinc-800 bg-[#161616] p-5";

interface Props {
  report: SalesReport;
  format: (amount: string) => string;
}

/** The currency with the most sales; each chart shows one currency, never a mix. */
function mainCurrency(report: SalesReport): string | undefined {
  return [...report.summary].sort((a, b) => b.saleCount - a.saleCount)[0]?.currency;
}

/** Charged per day over the last seven days, with the best day in green. */
export function WeekSales({ report, days, format }: Props & { days: string[] }) {
  const currency = mainCurrency(report);
  const bars = days.map((date) => {
    const day = report.byDay.find((row) => row.label === date && row.currency === currency);
    const noon = new Date(`${date}T12:00:00Z`);
    return {
      date,
      name: noon.toLocaleDateString("en", { weekday: "short", timeZone: "UTC" }),
      full: noon.toLocaleDateString("en", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }),
      sales: day?.sales ?? "0",
      count: day?.saleCount ?? 0,
    };
  });
  const largest = Math.max(...bars.map((bar) => Number(bar.sales)));
  const best = largest > 0 ? bars.findIndex((bar) => Number(bar.sales) === largest) : -1;

  return (
    <section className={`${CARD} lg:col-span-2`}>
      <header className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">
          Sales this week{currency ? <span className="text-zinc-400">, {currency}</span> : null}
        </h2>
        <span className="text-xs text-zinc-400">Last 7 days · All stores</span>
      </header>
      {best < 0 ? (
        <p className="flex min-h-64 flex-1 items-center justify-center text-sm text-zinc-400">
          No sales in the last 7 days.
        </p>
      ) : (
        <ol className="flex min-h-64 flex-1 items-stretch gap-2 sm:gap-4">
          {bars.map((bar, index) => {
            const text = `${currency} ${format(bar.sales)}, ${bar.count} ${bar.count === 1 ? "sale" : "sales"}`;
            return (
              <li className="flex min-w-0 flex-1" key={bar.date}>
                <Link
                  aria-label={`${bar.full}: ${text}`}
                  className="group relative flex flex-1 flex-col gap-3 rounded-lg"
                  href={`/dashboard/reports?from=${bar.date}&to=${bar.date}`}
                >
                  <span className="pointer-events-none absolute left-1/2 top-0 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-zinc-700 bg-black px-3 py-2 text-center text-xs text-zinc-100 group-hover:block group-focus-visible:block">
                    {bar.full}
                    <br />
                    <strong>{text}</strong>
                  </span>
                  <span className="flex flex-1 flex-col justify-end">
                    <span
                      className={`block rounded-md transition-colors ${
                        index === best ? "bg-[#00c853]" : "bg-zinc-700 group-hover:bg-zinc-600"
                      }`}
                      style={{ height: `max(4px, ${(Number(bar.sales) / largest) * 100}%)` }}
                    />
                  </span>
                  <span className="text-center text-xs text-zinc-400">{bar.name}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** The five products that brought in the most over the same seven days. */
export function TopProducts({ report, format }: Props) {
  const currency = mainCurrency(report);
  const top = report.topProducts.filter((row) => row.currency === currency).slice(0, 5);
  return (
    <section className={CARD}>
      <h2 className="font-semibold">Top products</h2>
      {top.length === 0 ? (
        <p className="flex flex-1 items-center justify-center text-sm text-zinc-400">
          Your best sellers will show here.
        </p>
      ) : (
        <ol className="flex flex-col divide-y divide-zinc-800">
          {top.map((row) => (
            <li className="flex items-center justify-between gap-3 py-3 first:pt-0" key={row.sku}>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{row.name}</span>
                <span className="text-xs text-zinc-400">{row.quantity} sold</span>
              </span>
              <span className="text-sm font-semibold tabular-nums">{format(row.sales)}</span>
            </li>
          ))}
        </ol>
      )}
      <Link
        className="mt-auto text-sm font-medium text-[#00c853] underline-offset-4 hover:underline"
        href="/dashboard/reports"
      >
        See all reports
      </Link>
    </section>
  );
}

/** Split screen for sign-in and sign-up: navy brand panel, form on a white card. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen w-full flex-col md:flex-row">
      <aside className="flex flex-col justify-between gap-8 bg-[#0b2a3c] p-8 text-white md:w-[42%] md:p-12">
        <div className="flex items-center gap-2 text-lg font-bold">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ef5b45]" aria-hidden />
          POS
        </div>
        <div className="flex flex-col gap-4">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Run every till, store and shift from one place.
          </h2>
          <ul className="flex flex-col gap-2 text-sm text-white/75">
            <li>✓ Sell even when the internet drops</li>
            <li>✓ Stock, staff and sales in real time</li>
            <li>✓ Every shop&apos;s data kept separate and safe</li>
          </ul>
        </div>
        <p className="hidden text-xs text-white/50 md:block">Point of sale for growing businesses</p>
      </aside>
      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="flex w-full max-w-md flex-col gap-6 rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm">
          {children}
        </div>
      </main>
    </div>
  );
}

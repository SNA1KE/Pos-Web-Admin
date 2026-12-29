/** Split screen for sign-in and sign-up: black brand panel, form on a dark card. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="dark flex min-h-screen w-full flex-col bg-[#0a0a0a] text-zinc-100 md:flex-row">
      <aside className="flex flex-col justify-between gap-8 border-zinc-800 bg-black p-8 text-white md:border-r md:w-[42%] md:p-12">
        <div className="flex items-center gap-2 text-lg font-bold">
          <span className="h-2.5 w-2.5 rounded-full bg-[#00c853]" aria-hidden />
          POS
        </div>
        <div className="flex flex-col gap-4">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Run every till, store and shift from one place.
          </h2>
          <ul className="flex flex-col gap-2 text-sm text-zinc-300 [&_li]:before:mr-2 [&_li]:before:text-[#00c853] [&_li]:before:content-['✓']">
            <li>Sell even when the internet drops</li>
            <li>Stock, staff and sales in real time</li>
            <li>Every shop&apos;s data kept separate and safe</li>
          </ul>
        </div>
        <p className="hidden text-xs text-white/50 md:block">Point of sale for growing businesses</p>
      </aside>
      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="flex w-full max-w-md flex-col gap-6 rounded-2xl border border-zinc-800 bg-[#161616] p-8">
          {children}
        </div>
      </main>
    </div>
  );
}

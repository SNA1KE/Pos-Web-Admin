"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { SectionIcon } from "./section-icon";

/** Sidebar links; the longest matching href is highlighted as the current page. */
export function NavLinks({ items }: { items: Array<{ href: string; title: string }> }) {
  const path = usePathname();
  const all = [{ href: "", title: "Home" }, ...items];
  const current = all
    .filter(({ href }) => (href ? path.startsWith(`/dashboard/${href}`) : path === "/dashboard"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <nav
      aria-label="Workspace"
      className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
    >
      {all.map(({ href, title }) => (
        <Link
          aria-current={href === current ? "page" : undefined}
          className={`flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
            href === current
              ? "bg-[#00c853] font-semibold text-black"
              : "text-zinc-300 hover:bg-white/5 hover:text-white"
          }`}
          href={href ? `/dashboard/${href}` : "/dashboard"}
          key={href}
        >
          <SectionIcon href={href} />
          {title}
        </Link>
      ))}
    </nav>
  );
}

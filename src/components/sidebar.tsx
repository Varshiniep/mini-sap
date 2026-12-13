"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavItem } from "@/lib/portals";

export function Sidebar({ base, title, nav }: { base: string; title: string; nav: NavItem[] }) {
  const path = usePathname();
  return (
    <aside className="flex w-64 shrink-0 flex-col bg-brand-900 text-slate-200">
      <div className="border-b border-white/10 px-5 py-4">
        <div className="text-sm font-bold tracking-wide text-white">HMIL MINI-SAP</div>
        <div className="text-xs text-slate-400">{title}</div>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto p-3">
        {nav.map((item) => {
          const href = item.slug ? `${base}/${item.slug}` : base;
          const hrefs = [href, ...(item.also ?? []).map((a) => `${base}/${a}`)];
          const active = item.slug ? hrefs.some((h) => path === h || path.startsWith(h + "/")) : path === base;
          return (
            <Link
              key={href}
              href={href}
              className={`flex items-center justify-between rounded-md px-3 py-2 text-sm ${
                active ? "bg-white/15 font-medium text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"
              }`}
            >
              <span>{item.label}</span>
              {!item.ready && <span className="rounded bg-white/10 px-1.5 text-[10px] text-slate-400">P{item.phase}</span>}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-white/10 px-5 py-3 text-[11px] text-slate-500">Prototype · mock data only</div>
    </aside>
  );
}

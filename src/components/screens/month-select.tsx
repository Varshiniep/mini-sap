"use client";

import { useRouter } from "next/navigation";

/** Period dropdown for the Production Plan screen: navigates as soon as a month is picked. */
export function MonthSelect({ basePath, value, options, view }: { basePath: string; value: string; options: { value: string; label: string }[]; view?: string }) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      Period
      <select
        name="month"
        value={value}
        onChange={(e) => router.push(`${basePath}?month=${encodeURIComponent(e.target.value)}${view === "4h" ? "&view=4h" : ""}`)}
        className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800"
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

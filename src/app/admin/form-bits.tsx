import type { ReactNode } from "react";

// Small building blocks for the Admin portal's server-action forms.

export const fieldCls = "w-full rounded border border-slate-300 px-2 py-1.5 text-sm text-slate-800";
export const btnCls = "rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700";
export const btnGhost = "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50";
export const btnDanger = "rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700";

/** Shows the ok/err message an admin action redirected back with. */
export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const err = typeof sp.err === "string" ? sp.err : null;
  if (!ok && !err) return null;
  return (
    <div data-flash={err ? "err" : "ok"} role="status" className={`mb-4 rounded-md border px-3 py-2 text-sm ${err ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
      {err ?? ok}
    </div>
  );
}

export function In({ label, children, hint, wide }: { label: string; children: ReactNode; hint?: string; wide?: boolean }) {
  return (
    <label className={`flex flex-col gap-1 text-xs font-medium text-slate-600 ${wide ? "sm:col-span-2" : ""}`}>
      {label}
      {children}
      {hint && <span className="font-normal text-slate-400">{hint}</span>}
    </label>
  );
}

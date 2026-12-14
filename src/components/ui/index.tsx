import Link from "next/link";
import type { ReactNode } from "react";

/** Page title with optional actions on the right. The subtitle is kept for screen readers only, so pages look clean. */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="sr-only">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Card({ title, children, className = "", actions, info }: { title?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode; info?: ReactNode }) {
  return (
    <section className={`rounded-lg border border-slate-200 bg-white shadow-sm ${className}`}>
      {title && (
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
          {actions}
        </div>
      )}
      {info && <p data-card-info className="border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-xs leading-relaxed text-slate-600">{info}</p>}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Kpi({ label, value, hint, href }: { label: string; value: ReactNode; hint?: string; href?: string }) {
  const body = (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:border-brand-600/40">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-400">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const BADGE: Record<string, string> = {
  green: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  yellow: "bg-amber-50 text-amber-800 ring-amber-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  orange: "bg-orange-50 text-orange-800 ring-orange-600/20",
  grey: "bg-slate-100 text-slate-600 ring-slate-500/20",
  blue: "bg-brand-50 text-brand-700 ring-brand-600/20",
};

export function Badge({ tone = "grey", children }: { tone?: keyof typeof BADGE | string; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[tone] ?? BADGE.grey}`}>
      {children}
    </span>
  );
}

export function statusTone(status: string | null | undefined) {
  switch ((status ?? "").toUpperCase()) {
    case "ACTIVE":
    case "APPROVED":
      return "green";
    case "SUPERSEDED":
    case "INACTIVE":
    case "RETIRED":
      return "grey";
    case "LOCKED":
    case "BLOCKED":
      return "red";
    case "DRAFT":
    case "WORKING_BASELINE":
    case "PENDING_APPROVAL":
      return "yellow";
    default:
      return "blue";
  }
}

export type Column<T> = { key: string; header: ReactNode; cell: (row: T) => ReactNode; align?: "right" | "left" };

export function DataTable<T>({ rows, columns, empty = "No records.", rowKey }: { rows: T[]; columns: Column<T>[]; empty?: string; rowKey: (r: T) => string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50">
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={`whitespace-nowrap px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 ${c.align === "right" ? "text-right" : "text-left"}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-8 text-center text-slate-400">{empty}</td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={rowKey(r)} className="hover:bg-slate-50">
              {columns.map((c) => (
                <td key={c.key} className={`whitespace-nowrap px-3 py-2 text-slate-700 ${c.align === "right" ? "text-right tabular-nums" : ""}`}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children ?? <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

export function Pager({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
      <span>
        {total === 0 ? 0 : (page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total.toLocaleString("en-IN")}
      </span>
      <div className="flex gap-2">
        {page > 1 && <Link className="rounded border border-slate-200 bg-white px-3 py-1 hover:bg-slate-50" href={hrefFor(page - 1)}>Previous</Link>}
        {page < pages && <Link className="rounded border border-slate-200 bg-white px-3 py-1 hover:bg-slate-50" href={hrefFor(page + 1)}>Next</Link>}
      </div>
    </div>
  );
}

export function AccessDenied({ message }: { message?: string }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">
      <div className="font-semibold">Access denied</div>
      <p className="mt-1">{message ?? "You do not have permission to view this record."}</p>
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{children}</div>;
}

/** Heatmap colours (V5.1): GREEN, YELLOW, ORANGE, RED, and GREY for missing or pending data. */
export const HEAT_BG: Record<string, string> = {
  GREEN: "bg-emerald-500 text-white",
  YELLOW: "bg-amber-300 text-amber-950",
  ORANGE: "bg-orange-500 text-white",
  RED: "bg-red-600 text-white",
  GREY: "bg-slate-200 text-slate-600",
};

/** What each heat colour means, for tooltips and screen readers. */
export const HEAT_MEANING: Record<string, string> = { GREEN: "OK", YELLOW: "watch", ORANGE: "potential shortage", RED: "critical", GREY: "data missing or pending" };

export function HeatBadge({ colour, children }: { colour: string | null | undefined; children?: ReactNode }) {
  const c = (colour ?? "GREY").toUpperCase();
  // Colour only: the chip carries no colour name (screen readers get the meaning from aria-label).
  return <span aria-label={HEAT_MEANING[c] ?? "no data"} title={HEAT_MEANING[c] ?? "no data"} className={`inline-flex min-h-5 min-w-16 justify-center rounded px-2 py-0.5 text-xs font-semibold ${HEAT_BG[c] ?? HEAT_BG.GREY}`}>{children ?? ""}</span>;
}

export function Dot({ colour, title }: { colour: string | null | undefined; title?: string }) {
  const cls = colour === "GREEN" ? "bg-emerald-500" : colour === "YELLOW" ? "bg-amber-400" : colour === "ORANGE" ? "bg-orange-500" : colour === "RED" ? "bg-red-600" : "bg-slate-300";
  return <span title={title ?? (colour ? HEAT_MEANING[colour] ?? "" : "no norm")} className={`inline-block h-3 w-3 rounded-full ${cls}`} />;
}

export function FilterBar({ children }: { children: ReactNode }) {
  return <form className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">{children}<button className="rounded-md bg-brand-600 px-3 py-1.5 text-white hover:bg-brand-700">Apply</button></form>;
}

export function FilterField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex flex-col gap-1 text-xs font-medium text-slate-500">{label}{children}</label>;
}

export const inputCls = "rounded border border-slate-300 px-2 py-1 text-sm text-slate-800";

export function VendorSelect({ vendors, value }: { vendors: { vendor_code: string; vendor_name: string }[]; value?: string }) {
  return (
    <select name="vendor" defaultValue={value ?? ""} className={inputCls}>
      <option value="">All my vendors</option>
      {vendors.map((v) => <option key={v.vendor_code} value={v.vendor_code}>{v.vendor_code} · {v.vendor_name}</option>)}
    </select>
  );
}

export function RangeSelect({ value }: { value: number }) {
  return (
    <select name="days" defaultValue={String(value)} className={inputCls}>
      {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}
    </select>
  );
}

export function pickDays(v: string | string[] | undefined, fallback = 14) {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return [7, 14, 30, 60, 90].includes(n) ? n : fallback;
}

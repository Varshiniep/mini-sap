"use client";

import { useState } from "react";

export type KdTableRow = {
  id: string; modelCode: string; vendorName: string; endName: string; endSource: string; endNumber: string;
  subName: string; subNumber: string | null; subSource: string; origin: string; transitDays: number; route: string | null;
  stock: number | null; days: number | null; transit: number | null; eta: string; remarks: string;
  updatedOn: string | null; updatedTime: string | null;
};

const th = "whitespace-nowrap border-b border-slate-200 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const thg = "border-b border-slate-200 px-2 py-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 align-top text-sm text-slate-700";
const str = (n: number | null) => (n === null ? "" : String(n));
const parse = (s: string) => {
  const t = s.trim().replaceAll(",", "");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};
const filled = (s: string) => { const v = parse(s); return v !== null && !Number.isNaN(v); };
/** "08/12/2026, 19/12/2026" -> valid when every part is a real dd/mm/yyyy date. */
export function etaValid(s: string) {
  const parts = s.split(/[,;\s]+/).filter(Boolean);
  return parts.length > 0 && parts.every((p) => {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(p);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1;
  });
}

/** Vendor Sub Parts Source Details: line details are read-only, the vendor types the stock figures. */
export function KdTable({ rows }: { rows: KdTableRow[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="min-w-full">
        <thead className="bg-slate-50">
          <tr>
            <th className={th} rowSpan={2}>S.No</th>
            <th className={th} rowSpan={2}>Model Code</th>
            <th className={th} rowSpan={2}>Vendor</th>
            <th className={thg} colSpan={3}>HMI End Item</th>
            <th className={thg} colSpan={2}>Sub Part</th>
            <th className={th} rowSpan={2}>Sub Part Origin</th>
            <th className={th} rowSpan={2}>Transit Time (days)</th>
            <th className={th} rowSpan={2} title="Do not include in-transit qty">Sub Part Stock</th>
            <th className={th} rowSpan={2} title="Only plant end">Coverage Days</th>
            <th className={th} rowSpan={2}>In Transit Qty</th>
            <th className={th} rowSpan={2}>ETA Date to Chennai</th>
            <th className={th} rowSpan={2}>Route to Chennai</th>
            <th className={th} rowSpan={2}>Remarks</th>
            <th className={th} rowSpan={2}>Updated on</th>
            <th className={th} rowSpan={2} title="Ticks automatically when every box in the row is filled">✓</th>
          </tr>
          <tr>
            <th className={th}>Part Name</th><th className={th}>Source</th><th className={th}>Part Number</th>
            <th className={th}>Part Name</th><th className={th}>Source</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => <Row key={r.id} r={r} sno={i + 1} />)}
        </tbody>
      </table>
    </div>
  );
}

function Row({ r, sno }: { r: KdTableRow; sno: number }) {
  const [stock, setStock] = useState(str(r.stock));
  const [days, setDays] = useState(str(r.days));
  const [transit, setTransit] = useState(str(r.transit));
  const [eta, setEta] = useState(r.eta);
  const [remarks, setRemarks] = useState(r.remarks);
  const dv = parse(days);
  const daysOk = dv !== null && Number.isInteger(dv);
  const tv = parse(transit);
  const needEta = tv !== null && !Number.isNaN(tv) && tv > 0;
  const etaOk = eta.trim() === "" ? !needEta : etaValid(eta);
  const complete = filled(stock) && daysOk && filled(transit) && etaOk;

  const input = "w-24 rounded border px-1.5 py-1 text-right text-sm tabular-nums focus:outline-none";
  const ok = "border-slate-300 focus:border-brand-600";
  const bad = "border-red-500 bg-red-50 text-red-700 ring-1 ring-red-500";
  const id = r.id;
  return (
    <tr className={complete ? "bg-emerald-50/40" : undefined} data-sub={r.subName}>
      <td className={`${td} text-right tabular-nums`}>{sno}</td>
      <td className={td}>{r.modelCode}</td>
      <td className={td}>{r.vendorName}</td>
      <td className={td}>{r.endName}</td>
      <td className={td}>{r.endSource}</td>
      <td className={`${td} font-mono text-xs`}>{r.endNumber}</td>
      <td className={td}>{r.subName}{r.subNumber && <div className="font-mono text-[11px] text-slate-400">{r.subNumber}</div>}</td>
      <td className={td}>{r.subSource}</td>
      <td className={td}>{r.origin}</td>
      <td className={`${td} text-right tabular-nums`}>{r.transitDays}</td>
      <td className={td}>
        <input name={`stock.${id}`} inputMode="decimal" aria-label={`Sub part stock ${r.subName}`} value={stock}
          onChange={(e) => setStock(e.target.value)} className={`${input} ${Number.isNaN(parse(stock) ?? 0) ? bad : ok}`} />
      </td>
      <td className={td}>
        <input name={`days.${id}`} inputMode="numeric" placeholder="days" aria-label={`Coverage days ${r.subName}`} value={days}
          onChange={(e) => setDays(e.target.value)} className={`${input} w-16 ${days.trim() !== "" && !daysOk ? bad : ok}`} />
        <div className="mt-0.5 text-[11px] text-slate-500">{daysOk ? `covered for ${dv} day${dv === 1 ? "" : "s"}` : days.trim() !== "" ? "whole days only" : ""}</div>
      </td>
      <td className={td}>
        <input name={`transit.${id}`} inputMode="decimal" aria-label={`In transit qty ${r.subName}`} value={transit} placeholder="0 if none"
          onChange={(e) => setTransit(e.target.value)} className={`${input} ${Number.isNaN(parse(transit) ?? 0) ? bad : ok}`} />
      </td>
      <td className={td}>
        <input name={`eta.${id}`} aria-label={`ETA ${r.subName}`} value={eta} placeholder={needEta ? "dd/mm/yyyy (required)" : "dd/mm/yyyy"}
          required={needEta} onChange={(e) => setEta(e.target.value)}
          className={`w-48 rounded border px-1.5 py-1 text-sm focus:outline-none ${!etaOk && (eta.trim() !== "" || needEta) ? bad : ok}`} />
        <div className="mt-0.5 text-[11px] text-slate-400">several shipments: separate with commas</div>
      </td>
      <td className={`${td} text-xs`}>{r.route ?? "–"}</td>
      <td className={td}>
        <input name={`remarks.${id}`} maxLength={500} aria-label={`Remarks ${r.subName}`} value={remarks}
          onChange={(e) => setRemarks(e.target.value)} className="w-40 rounded border border-slate-300 px-1.5 py-1 text-sm focus:outline-none" />
      </td>
      <td className={`${td} text-xs text-slate-600`}>
        {r.updatedOn ?? "–"}
        {r.updatedTime && <div className="text-[11px] text-slate-400">{r.updatedTime}</div>}
      </td>
      <td className={`${td} text-center`}>
        <input type="checkbox" checked={complete} readOnly tabIndex={-1} aria-label={`Row complete ${r.subName}`} className="h-4 w-4 accent-emerald-600" />
      </td>
    </tr>
  );
}

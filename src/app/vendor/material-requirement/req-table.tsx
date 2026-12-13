"use client";

import { useState } from "react";
import { ExcelGrid } from "@/components/excel-grid";

export type ReqTableRow = {
  allocationId: string; plantCode: string; shopName: string; materialNumber: string; materialName: string; partType: "LP" | "KD";
  plan: (number | null)[]; closing: number | null; wip: number | null; required: (number | null)[];
  updatedOn: string | null; updatedTime: string | null;
};

const th = "whitespace-nowrap border-b border-slate-200 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 align-top text-sm text-slate-700";
const inp = "w-20 px-1.5 py-1 text-right text-sm tabular-nums";
const str = (n: number | null) => (n === null ? "" : String(n));
const parse = (s: string) => {
  const t = s.trim().replaceAll(",", "");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};
const val = (s: string) => { const v = parse(s); return v === null || Number.isNaN(v) ? 0 : v; };
const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

/** Daily Material Requirement Plan: an Excel-style sheet; the 3-day plan works itself out as values are typed. */
export function ReqTable({ rows, dates }: { rows: ReqTableRow[]; dates: string[] }) {
  return (
    <ExcelGrid>
      <table className="min-w-full">
        <thead className="bg-slate-50">
          <tr>
            <th className={th}>S.No</th>
            <th className={th}>Plant</th>
            <th className={th}>Shop</th>
            <th className={th}>Material No</th>
            <th className={th}>Material Description</th>
            <th className={th}>LP / KD</th>
            <th className={`${th} bg-amber-50`}>Closing Stock (Yesterday)</th>
            <th className={`${th} bg-amber-50`}>WIP Qty</th>
            {dates.map((d, k) => <th key={d} className={th} title={`Required qty D+${k}`}>{k === 0 ? "D" : `D+${k}`}<div className="text-[10px] font-normal normal-case">{d}</div></th>)}
            <th className={`${th} bg-brand-50`} title="Closing stock (yesterday) + WIP + D + D+1 + D+2">3-Day Plan</th>
            <th className={th}>Updated On</th>
            <th className={th} title="Ticks automatically when closing stock, WIP and D to D+2 are filled">✓</th>
          </tr>
        </thead>
        <tbody>{rows.map((r, i) => <ReqRow key={r.allocationId} r={r} sno={i + 1} days={dates.length} />)}</tbody>
      </table>
    </ExcelGrid>
  );
}

function ReqRow({ r, sno, days }: { r: ReqTableRow; sno: number; days: number }) {
  const id = r.allocationId;
  const [closing, setClosing] = useState(str(r.closing));
  const [wip, setWip] = useState(str(r.wip));
  const [req, setReq] = useState(Array.from({ length: days }, (_, k) => str(r.required[k] ?? null)));
  const bad = [closing, wip, ...req].some((s) => Number.isNaN(parse(s)));
  const three = val(closing) + val(wip) + val(req[0]) + val(req[1]) + val(req[2]);
  const complete = !bad && [closing, wip, req[0], req[1], req[2]].every((s) => parse(s) !== null);
  return (
    <tr data-material={r.materialNumber} className={complete ? "bg-emerald-50/40" : undefined}>
      <td className={`${td} text-right tabular-nums`}>{sno}</td>
      <td className={td}>{r.plantCode}</td>
      <td className={td}>{r.shopName}</td>
      <td className={`${td} font-mono text-xs`}>{r.materialNumber}</td>
      <td className={td}>{r.materialName}</td>
      <td className={td}>{r.partType}</td>
      <td className={td}><input name={`closing.${id}`} inputMode="decimal" aria-label={`Closing stock ${r.materialNumber}`} value={closing}
        onChange={(e) => setClosing(e.target.value)} className={`${inp} ${Number.isNaN(parse(closing)) ? "bg-red-50" : ""}`} /></td>
      <td className={td}><input name={`wip.${id}`} inputMode="decimal" aria-label={`WIP ${r.materialNumber}`} value={wip}
        onChange={(e) => setWip(e.target.value)} className={`${inp} ${Number.isNaN(parse(wip)) ? "bg-red-50" : ""}`} /></td>
      {req.map((v, k) => (
        <td key={k} className={td}>
          <input name={`d${k}.${id}`} inputMode="decimal" aria-label={`Required D+${k} ${r.materialNumber}`} value={v}
            placeholder={r.plan[k] === null ? "" : String(r.plan[k])} title={r.plan[k] === null ? undefined : `Production plan ${r.plan[k]}`}
            onChange={(e) => setReq((p) => p.map((x, q) => (q === k ? e.target.value : x)))}
            className={`${inp} ${Number.isNaN(parse(v)) ? "bg-red-50" : ""}`} />
        </td>
      ))}
      <td className={`${td} bg-brand-50 text-right font-semibold tabular-nums`} data-three>{fmt(three)}</td>
      <td className={`${td} text-xs text-slate-500`}>{r.updatedOn ? <>{r.updatedOn}<br />{r.updatedTime}</> : "–"}</td>
      <td className={`${td} text-center`}>
        <input type="checkbox" checked={complete} readOnly tabIndex={-1} aria-label={`Row complete ${r.materialNumber}`} className="h-4 w-4 accent-emerald-600" />
      </td>
    </tr>
  );
}

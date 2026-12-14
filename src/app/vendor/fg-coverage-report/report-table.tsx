"use client";

import { useState } from "react";
import { ExcelGrid } from "@/components/excel-grid";
import { ShortAlertHost, shortAlert } from "@/components/short-alert";
import { ThreeDayValue, type ThreeDayParts } from "@/components/three-day";

export type ReportTableRow = {
  allocationId: string;
  materialNumber: string;
  materialName: string;
  plantCode: string;
  department: string;
  values: (number | null)[];
  coverageDays: number | null;
  threeDay: number;           // 3-day plan
  threeParts: ThreeDayParts;  // closing, WIP, D, D+1, D+2
  plan: (number | null)[];    // plan requirement D..D+4
  updatedOn: string | null;   // date of the last save
  updatedTime: string | null; // time of the last save
};

export type Location = {
  vicinity: string | null; region: string | null; village: string | null; town: string | null;
  district: string | null; state: string | null; category: string;
};

const FIELDS = [
  { key: "total", label: "Total stock" },
  { key: "subt1", label: "Sub-part stock" },
  { key: "t1v", label: "T1 vendor stock" },
] as const;

const th = "whitespace-nowrap border-b border-slate-200 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 align-top text-sm text-slate-700";
const str = (n: number | null) => (n === null ? "" : String(n));
const parse = (s: string) => {
  const t = s.trim().replaceAll(",", "");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};

/** Vendor entry sheet: location columns come from the vendor master; the tick appears when the row is complete. */
export function ReportTable({ rows, loc }: { rows: ReportTableRow[]; loc: Location }) {
  return (
    <>
    <ShortAlertHost />
    <ExcelGrid>
      <table className="min-w-full">
        <thead className="bg-slate-50">
          <tr>
            <th className={th}>S.No</th>
            <th className={th}>Material No</th>
            <th className={th}>Buyer Department</th>
            <th className={th}>Vicinity</th>
            <th className={th}>Region</th>
            <th className={th}>Village</th>
            <th className={th}>Town</th>
            <th className={th}>District</th>
            <th className={th}>State</th>
            <th className={th}>Category</th>
            {FIELDS.map((f) => <th key={f.key} className={th}>{f.label}</th>)}
            <th className={`${th} bg-brand-50`}>3-Day Plan</th>
            {[0, 1, 2, 3, 4].map((k) => <th key={k} className={`${th} bg-brand-50`}>{k === 0 ? "D" : `D+${k}`}</th>)}
            <th className={th}>Coverage days</th>
            <th className={th}>Updated on</th>
            <th className={th} title="Ticks automatically when every box in the row is filled">✓</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => <Row key={r.allocationId} r={r} sno={i + 1} loc={loc} />)}
        </tbody>
      </table>
    </ExcelGrid>
    </>
  );
}

function Row({ r, sno, loc }: { r: ReportTableRow; sno: number; loc: Location }) {
  const id = r.allocationId;
  const [vals, setVals] = useState<string[]>(r.values.map(str));
  const [days, setDays] = useState<string>(str(r.coverageDays));
  const dv = parse(days);
  const daysOk = dv !== null && Number.isInteger(dv);
  const complete = vals.every((s) => { const v = parse(s); return v !== null && !Number.isNaN(v); }) && daysOk;
  const input = "w-24 rounded border px-1.5 py-1 text-right text-sm tabular-nums focus:outline-none";
  const dash = (s: string | null) => s || "–";
  return (
    <tr className={complete ? "bg-emerald-50/40" : undefined} data-material={r.materialNumber}>
      <td className={`${td} text-right tabular-nums`}>{sno}</td>
      <td className={td} title={r.materialName}>
        <span className="font-mono text-xs">{r.materialNumber}</span>
        <div className="text-[11px] text-slate-400">{r.materialName}</div>
      </td>
      <td className={td}>{r.department}<div className="text-[11px] text-slate-400">{r.plantCode}</div></td>
      <td className={td}>{dash(loc.vicinity)}</td>
      <td className={td}>{dash(loc.region)}</td>
      <td className={td}>{dash(loc.village)}</td>
      <td className={td}>{dash(loc.town)}</td>
      <td className={td}>{dash(loc.district)}</td>
      <td className={td}>{dash(loc.state)}</td>
      <td className={td}>{loc.category}</td>
      {FIELDS.map((f, j) => (
        <td key={f.key} className={td}>
          <input name={`${f.key}.${id}`} inputMode="decimal" aria-label={`${f.label} ${r.materialNumber}`} value={vals[j]}
            onChange={(e) => setVals((p) => p.map((x, q) => (q === j ? e.target.value : x)))}
            onBlur={(e) => { const v = parse(e.target.value); if (j === 0 && v !== null && !Number.isNaN(v) && v < r.threeDay) shortAlert(`${r.materialNumber}: total stock ${v} is less than the 3-day requirement of ${r.threeDay}.`); }}
            className={`${input} ${Number.isNaN(parse(vals[j]) ?? 0) || (j === 0 && (parse(vals[0]) ?? Infinity) < r.threeDay) ? "border-red-500 bg-red-50 text-red-700" : "border-slate-300 focus:border-brand-600"}`} />
        </td>
      ))}
      <td className={`${td} bg-brand-50 text-right font-semibold tabular-nums`}><ThreeDayValue total={r.threeDay} parts={r.threeParts} /></td>
      {r.plan.map((q, k) => (
        <td key={k} className={`${td} bg-brand-50 text-right tabular-nums`} data-plan={k}>{q === null ? "–" : q.toLocaleString("en-IN")}</td>
      ))}
      <td className={td}>
        <input name={`days.${id}`} inputMode="numeric" placeholder="days" aria-label={`Coverage days ${r.materialNumber}`} value={days}
          onChange={(e) => setDays(e.target.value)}
          className={`${input} w-16 ${days.trim() !== "" && !daysOk ? "border-red-500 bg-red-50" : "border-slate-300 focus:border-brand-600"}`} />
        <div className="mt-0.5 text-[11px] text-slate-500">
          {daysOk ? `covered for ${dv} day${dv === 1 ? "" : "s"}` : days.trim() !== "" ? "whole days only" : ""}
        </div>
      </td>
      <td className={`${td} text-xs text-slate-600`}>
        {r.updatedOn ?? "–"}
        {r.updatedTime && <div className="text-[11px] text-slate-400">{r.updatedTime}</div>}
      </td>
      <td className={`${td} text-center`}>
        <input type="checkbox" checked={complete} readOnly tabIndex={-1} aria-label={`Row complete ${r.materialNumber}`} className="h-4 w-4 accent-emerald-600" />
      </td>
    </tr>
  );
}

"use client";

import { useState } from "react";
import { ExcelGrid } from "@/components/excel-grid";
import { ShortAlertHost, shortAlert } from "@/components/short-alert";
import { ThreeDayValue, type ThreeDayParts } from "@/components/three-day";

export type FgTableRow = {
  allocationId: string;
  plantCode: string;
  shopName: string;
  materialNumber: string;
  materialName: string;
  plan: (number | null)[];
  threeDay: number;
  threeParts: ThreeDayParts;
  fourHour: number | null;
  stock: (number | null)[];
  cover: (number | null)[];
  remarks: (string | null)[];
  coverDays: number | null;
  createdLabel: string | null;
  changedLabel: string | null;
};

const STOCK_COLS = [
  { key: "hmi", label: "HMI stock" },
  { key: "wh", label: "Vendor WH" },
  { key: "t1", label: "T1 vendor" },
  { key: "transit", label: "Vendor transit" },
  { key: "t1transit", label: "T1 transit" },
] as const;

const th = "whitespace-nowrap border-b border-slate-200 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 align-top text-sm text-slate-700";
const fmt = (n: number | null) => (n === null ? "–" : n.toLocaleString("en-IN"));
const str = (n: number | null) => (n === null ? "" : String(n));
const parse = (s: string) => {
  const t = s.trim().replaceAll(",", "");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};

/**
 * One row per material. D+n cells are the vendor's coverage quantity for that
 * day; a cell below the production-plan requirement turns red and asks for a
 * remark for that day only. The last column ticks itself when the row is complete.
 */
export function FgTable({ rows, date, days }: { rows: FgTableRow[]; date: string; days: number }) {
  return (
    <>
    <ShortAlertHost />
    <ExcelGrid>
      <table className="min-w-full">
        <thead className="sticky top-0 bg-slate-50">
          <tr>
            <th className={th}>S.No</th>
            <th className={th}>Date</th>
            <th className={th}>Plant</th>
            <th className={th}>Shop</th>
            <th className={th}>Material No</th>
            <th className={th}>Material Description</th>
            <th className={`${th} bg-brand-50`}>3-day plan</th>
            <th className={`${th} bg-amber-50`}>4-hour plan</th>
            {STOCK_COLS.map((c) => <th key={c.key} className={th}>{c.label}</th>)}
            {Array.from({ length: days }, (_, k) => <th key={k} className={th}>D+{k}</th>)}
            <th className={th}>Stock coverage days</th>
            <th className={th}>Created on</th>
            <th className={th}>Changed on</th>
            <th className={th} title="Ticks automatically when every box in the row is filled">✓</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => <Row key={r.allocationId} r={r} sno={i + 1} date={date} days={days} />)}
        </tbody>
      </table>
    </ExcelGrid>
    </>
  );
}

function Row({ r, sno, date, days }: { r: FgTableRow; sno: number; date: string; days: number }) {
  const id = r.allocationId;
  const [stock, setStock] = useState<string[]>(r.stock.map(str));
  const [cover, setCover] = useState<string[]>(r.cover.map(str));
  const [remarks, setRemarks] = useState<string[]>(r.remarks.map((x) => x ?? ""));
  const [covDays, setCovDays] = useState<string>(str(r.coverDays));
  const daysVal = parse(covDays);
  const daysOk = daysVal !== null && Number.isInteger(daysVal);

  const short = cover.map((s, k) => {
    const v = parse(s), req = r.plan[k];
    return req !== null && v !== null && !Number.isNaN(v) && v < req;
  });
  const stockDone = stock.every((s) => { const v = parse(s); return v !== null && !Number.isNaN(v); });
  const coverDone = cover.every((s, k) => { if (r.plan[k] === null) return true; const v = parse(s); return v !== null && !Number.isNaN(v); });
  const remarksDone = short.every((sh, k) => !sh || remarks[k].trim() !== "");
  const complete = stockDone && coverDone && remarksDone && daysOk;

  const input = "w-20 rounded border px-1.5 py-1 text-right text-sm tabular-nums focus:outline-none";
  return (
    <tr className={complete ? "bg-emerald-50/40" : undefined} data-material={r.materialNumber}>
      <td className={`${td} text-right tabular-nums`}>{sno}</td>
      <td className={td}>{date}</td>
      <td className={td}>{r.plantCode}</td>
      <td className={td}>{r.shopName}</td>
      <td className={`${td} font-mono text-xs`}>{r.materialNumber}</td>
      <td className={td}>{r.materialName}</td>
      <td className={`${td} bg-brand-50 text-right font-semibold tabular-nums`}><ThreeDayValue total={r.threeDay} parts={r.threeParts} /></td>
      <td className={`${td} bg-amber-50 text-right tabular-nums`}>{fmt(r.fourHour)}</td>
      {STOCK_COLS.map((c, j) => (
        <td key={c.key} className={td}>
          <input name={`${c.key}.${id}`} inputMode="decimal" aria-label={`${c.label} ${r.materialNumber}`} value={stock[j]}
            onChange={(e) => setStock((p) => p.map((x, q) => (q === j ? e.target.value : x)))}
            className={`${input} border-slate-300 focus:border-brand-600`} />
        </td>
      ))}
      {Array.from({ length: days }, (_, k) => {
        const req = r.plan[k];
        if (req === null) {
          return <td key={k} className={`${td} text-center text-slate-400`} title="No production on this day">–</td>;
        }
        return (
          <td key={k} className={td}>
            <input name={`d${k}.${id}`} inputMode="decimal" placeholder={String(req)} value={cover[k]}
              aria-label={`D+${k} ${r.materialNumber}`} title={`Plan requirement ${req}`}
              onChange={(e) => setCover((p) => p.map((x, q) => (q === k ? e.target.value : x)))}
              onBlur={(e) => { const v = parse(e.target.value); if (v !== null && !Number.isNaN(v) && v < req) shortAlert(`${r.materialNumber} D+${k}: ${v} is less than the actual requirement of ${req}. Enter a remark for this day.`); }}
              className={`${input} ${short[k] ? "border-red-500 bg-red-50 text-red-700 ring-1 ring-red-500" : "border-slate-300 focus:border-brand-600"}`} />
            <div className="mt-0.5 text-[10px] text-slate-400">plan {req}</div>
            {short[k] && (
              <input name={`remark${k}.${id}`} required maxLength={500} placeholder="Remark (required)"
                aria-label={`D+${k} remark ${r.materialNumber}`} value={remarks[k]}
                onChange={(e) => setRemarks((p) => p.map((x, q) => (q === k ? e.target.value : x)))}
                className="mt-1 w-32 rounded border border-red-400 px-1.5 py-1 text-xs placeholder:text-red-400 focus:outline-none" />
            )}
          </td>
        );
      })}
      <td className={td}>
        <input name={`days.${id}`} inputMode="numeric" aria-label={`Stock coverage days ${r.materialNumber}`} value={covDays}
          onChange={(e) => setCovDays(e.target.value)} placeholder="days"
          className={`${input} w-16 ${covDays.trim() !== "" && !daysOk ? "border-red-500 bg-red-50" : "border-slate-300 focus:border-brand-600"}`} />
        <div className="mt-0.5 text-[11px] text-slate-500">
          {daysOk ? `covered for ${daysVal} day${daysVal === 1 ? "" : "s"}` : covDays.trim() !== "" ? "whole days only" : ""}
        </div>
      </td>
      <td className={`${td} text-xs text-slate-500`}>{r.createdLabel ?? "–"}</td>
      <td className={`${td} text-xs text-slate-500`}>{r.changedLabel ?? "–"}</td>
      <td className={`${td} text-center`}>
        <input type="checkbox" checked={complete} readOnly tabIndex={-1} aria-label={`Row complete ${r.materialNumber}`}
          className="h-4 w-4 accent-emerald-600" />
      </td>
    </tr>
  );
}

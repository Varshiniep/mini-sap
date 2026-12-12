"use client";

import { useState } from "react";

export type L2TableRow = {
  mappingId: string;
  plantCode: string;
  shopName: string;
  fgNumber: string;
  fgName: string;
  vendorFgPart: string | null;
  l2Number: string;
  l2Name: string;
  usage: number;
  subVendor: string;
  location: string | null;
  source: string;
  reference: number | null;   // FG 3-day requirement x usage (guidance only)
  req: number | null;
  avail: number | null;
  transit: number | null;
  expDate: string | null;     // yyyy-mm-dd
  expQty: number | null;
  days: number | null;
  updatedOn: string | null;
  updatedTime: string | null;
};

const th = "whitespace-nowrap border-b border-slate-200 px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 align-top text-sm text-slate-700";
const str = (n: number | null) => (n === null ? "" : String(n));
const parse = (s: string) => {
  const t = s.trim().replaceAll(",", "");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};
const filled = (s: string) => { const v = parse(s); return v !== null && !Number.isNaN(v); };

/**
 * One row per FG-to-L2 mapping: mapping details (read-only) followed by the
 * vendor's figures. If available stock is below the requirement, the box turns
 * red and the expected replenishment date and quantity become required.
 */
export function L2Table({ rows }: { rows: L2TableRow[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="min-w-full">
        <thead className="bg-slate-50">
          <tr>
            <th className={th}>S.No</th>
            <th className={th}>Plant</th>
            <th className={th}>Shop</th>
            <th className={th}>FG Material No</th>
            <th className={th}>Vendor FG part</th>
            <th className={th}>L2 Part No</th>
            <th className={th}>L2 Description</th>
            <th className={th}>Usage / FG</th>
            <th className={th}>Sub-vendor</th>
            <th className={th}>Location</th>
            <th className={th}>Source</th>
            <th className={th} title="FG 3-day plan × usage per FG, for guidance only">Reference req.</th>
            <th className={th}>Required qty</th>
            <th className={th}>Available stock</th>
            <th className={th}>Transit</th>
            <th className={th}>Exp. replen. date</th>
            <th className={th}>Exp. replen. qty</th>
            <th className={th}>Coverage days</th>
            <th className={th}>Updated on</th>
            <th className={th} title="Ticks automatically when every box in the row is filled">✓</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => <Row key={r.mappingId} r={r} sno={i + 1} />)}
        </tbody>
      </table>
    </div>
  );
}

function Row({ r, sno }: { r: L2TableRow; sno: number }) {
  const id = r.mappingId;
  const [req, setReq] = useState(str(r.req));
  const [avail, setAvail] = useState(str(r.avail));
  const [transit, setTransit] = useState(str(r.transit));
  const [expDate, setExpDate] = useState(r.expDate ?? "");
  const [expQty, setExpQty] = useState(str(r.expQty));
  const [days, setDays] = useState(str(r.days));

  const rv = parse(req), av = parse(avail), dv = parse(days);
  const short = rv !== null && av !== null && !Number.isNaN(rv) && !Number.isNaN(av) && av < rv;
  const daysOk = dv !== null && Number.isInteger(dv);
  const replenOk = !short || (expDate !== "" && filled(expQty));
  const complete = filled(req) && filled(avail) && filled(transit) && daysOk && replenOk;

  const input = "w-24 rounded border px-1.5 py-1 text-right text-sm tabular-nums focus:outline-none";
  const ok = "border-slate-300 focus:border-brand-600";
  const bad = "border-red-500 bg-red-50 text-red-700 ring-1 ring-red-500";
  const num = (name: string, label: string, v: string, set: (s: string) => void, cls = ok) => (
    <input name={`${name}.${id}`} inputMode="decimal" aria-label={`${label} ${r.l2Number}`} value={v}
      onChange={(e) => set(e.target.value)} className={`${input} ${Number.isNaN(parse(v) ?? 0) ? bad : cls}`} />
  );
  return (
    <tr className={complete ? "bg-emerald-50/40" : undefined} data-l2={r.l2Number}>
      <td className={`${td} text-right tabular-nums`}>{sno}</td>
      <td className={td}>{r.plantCode}</td>
      <td className={td}>{r.shopName}</td>
      <td className={td}><span className="font-mono text-xs">{r.fgNumber}</span><div className="text-[11px] text-slate-400">{r.fgName}</div></td>
      <td className={`${td} text-xs`}>{r.vendorFgPart ?? "–"}</td>
      <td className={`${td} font-mono text-xs`}>{r.l2Number}</td>
      <td className={td}>{r.l2Name}</td>
      <td className={`${td} text-right tabular-nums`}>{r.usage}</td>
      <td className={td}>{r.subVendor}</td>
      <td className={td}>{r.location ?? "–"}</td>
      <td className={td}>{r.source}</td>
      <td className={`${td} text-right text-xs text-slate-400 tabular-nums`}>{r.reference ?? "–"}</td>
      <td className={td}>{num("req", "Required", req, setReq)}</td>
      <td className={td}>
        {num("avail", "Available", avail, setAvail, short ? bad : ok)}
        {short && <div className="mt-0.5 text-[11px] text-red-600">short {Math.round(((rv as number) - (av as number)) * 1000) / 1000}</div>}
      </td>
      <td className={td}>{num("transit", "Transit", transit, setTransit)}</td>
      <td className={td}>
        <input type="date" name={`expdate.${id}`} aria-label={`Replenishment date ${r.l2Number}`} value={expDate} required={short}
          onChange={(e) => setExpDate(e.target.value)}
          className={`rounded border px-1 py-1 text-sm ${short && expDate === "" ? "border-red-400" : "border-slate-300"}`} />
      </td>
      <td className={td}>{num("expqty", "Replenishment qty", expQty, setExpQty, short && !filled(expQty) ? "border-red-400" : ok)}</td>
      <td className={td}>
        <input name={`days.${id}`} inputMode="numeric" placeholder="days" aria-label={`Coverage days ${r.l2Number}`} value={days}
          onChange={(e) => setDays(e.target.value)}
          className={`${input} w-16 ${days.trim() !== "" && !daysOk ? bad : ok}`} />
        <div className="mt-0.5 text-[11px] text-slate-500">
          {daysOk ? `covered for ${dv} day${dv === 1 ? "" : "s"}` : days.trim() !== "" ? "whole days only" : ""}
        </div>
      </td>
      <td className={`${td} text-xs text-slate-600`}>
        {r.updatedOn ?? "–"}
        {r.updatedTime && <div className="text-[11px] text-slate-400">{r.updatedTime}</div>}
      </td>
      <td className={`${td} text-center`}>
        <input type="checkbox" checked={complete} readOnly tabIndex={-1} aria-label={`Row complete ${r.l2Number}`} className="h-4 w-4 accent-emerald-600" />
      </td>
    </tr>
  );
}

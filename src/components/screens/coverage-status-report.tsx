import Link from "next/link";
import { Card, HEAT_BG } from "@/components/ui";
import { lpColour, kdColour, LP_MIN_DAYS, KD_MIN_DAYS, KD_NORM_TOP, type VendorCoverageRow } from "@/lib/mrp-fg-coverage";
import { fmtDate, fmtDateTime, qs } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700";
const td = "border border-slate-300 px-2 py-1.5 text-sm text-slate-800";
const cellColour = (c: string | null) => (c ? HEAT_BG[c] : "bg-slate-50 text-slate-500");

/** Norm criteria box (LP minimum D+2, KD 35-45 days). */
export function CoverageCriteria({ note = "FG coverage (D+N) is worked out from the vendor's stock and supply against the production plan; each vendor shows the lowest across all its parts, and the overall figure is the lowest across all vendors. The number of parts already at D+1 or below is shown beside it." }: { note?: string }) {
  return (
    <div data-criteria className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 md:grid-cols-2">
      <div>
        <div className="mb-1 font-semibold text-slate-900">Criteria – LP / FG parts (minimum D+{LP_MIN_DAYS})</div>
        <div className="flex flex-wrap gap-2">
          <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.RED}`}>Red: below D+{LP_MIN_DAYS}</span>
          <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.ORANGE}`}>Orange: exactly D+{LP_MIN_DAYS} (critical tomorrow)</span>
          <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.GREEN}`}>Green: above D+{LP_MIN_DAYS}</span>
        </div>
      </div>
      <div>
        <div className="mb-1 font-semibold text-slate-900">Criteria – KD parts ({KD_MIN_DAYS} to {KD_NORM_TOP} days)</div>
        <div className="flex flex-wrap gap-2">
          <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.RED}`}>Red: below {KD_MIN_DAYS} days</span>
          <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.ORANGE}`}>Orange: {KD_MIN_DAYS}–{KD_NORM_TOP} days</span>
          <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.GREEN}`}>Green: above {KD_NORM_TOP} days</span>
        </div>
      </div>
      <div className="md:col-span-2 text-slate-500">{note}</div>
    </div>
  );
}

/**
 * Vendor stock coverage status report (the MRP's daily report): one row per vendor with
 * the lowest FG coverage (D+N) and KD coverage against the norms, the SOP and the sign-off box.
 */
export function CoverageStatusReport({ rows, date, linkBase }: { rows: VendorCoverageRow[]; date: string; linkBase: string }) {
  const totalParts = rows.reduce((a, r) => a + r.partCount, 0);
  const updated = rows.filter((r) => r.updated).length;
  const fgAll = rows.filter((r) => r.fgDays !== null);
  const lowest = fgAll.length ? Math.min(...fgAll.map((r) => r.fgDays!)) : null;
  const lowestBy = lowest === null ? [] : fgAll.filter((r) => r.fgDays === lowest);
  const kdAll = rows.filter((r) => r.hasKd && r.kdDays !== null);
  const kdLowest = kdAll.length ? Math.min(...kdAll.map((r) => r.kdDays!)) : null;
  return (
    <div className="space-y-4">
      <CoverageCriteria />
      <div className={`rounded-lg border px-4 py-3 text-sm ${lowest === null ? "border-slate-200 bg-white" : cellColour(lpColour(lowest))}`} data-lowest-fg={lowest ?? ""}>
        <span className="font-semibold">Overall FG coverage (lowest across all vendors and parts): {lowest === null ? "Not reported" : `D+${lowest}`}</span>
        {lowestBy.length > 0 && <span className="ml-2 text-xs">· {lowestBy.length} vendor{lowestBy.length > 1 ? "s" : ""} at D+{lowest}: {lowestBy.slice(0, 6).map((r) => r.vendorName).join(", ")}{lowestBy.length > 6 ? " …" : ""}</span>}
        {kdLowest !== null && <span className="ml-2 text-xs">· Lowest KD coverage: {kdLowest} days</span>}
      </div>
      <Card title={`Vendor stock coverage status on ${fmtDate(date)}`} actions={<span className="text-xs text-slate-500">{updated} of {rows.length} vendors updated</span>}>
        <div className="overflow-x-auto">
          <table data-coverage-status className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}><span className="sr-only">Checked</span>✓</th>
                <th className={th}>S.No</th>
                <th className={th}>Supplier Code</th>
                <th className={th}>Vendor Name</th>
                <th className={th}>Plant</th>
                <th className={th}>Updated</th>
                <th className={th}>Last Updated</th>
                <th className={th}>FG Cov Days (D+N)</th>
                <th className={th}>KD Parts Cov Days</th>
                <th className={th}>Remarks</th>
                <th className={`${th} text-right`}>Part Count</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td className={td} colSpan={11}>No vendors.</td></tr>}
              {rows.map((r, i) => {
                const fg = r.fgDays === null ? null : lpColour(r.fgDays);
                const kd = r.kdDays === null ? null : kdColour(r.kdDays);
                return (
                  <tr key={r.vendorId} data-vendor={r.vendorCode}>
                    <td className={td}><input type="checkbox" aria-label={`Checked ${r.vendorName}`} /></td>
                    <td className={td}>{i + 1}</td>
                    <td className={td}>{r.supplierCode ?? r.vendorCode}</td>
                    <td className={td}><Link className="text-brand-700 hover:underline" href={linkBase + qs({ date }, { vendor: r.vendorCode })}>{r.vendorName}</Link></td>
                    <td className={td} data-plant>{r.plantCodes}</td>
                    <td className={`${td} text-center`} data-updated={r.updated ? "yes" : "no"}>{r.updated ? <span className="font-bold text-emerald-600">✓</span> : <span className="text-red-600">✗</span>}</td>
                    <td className={td}>{r.lastUpdated ? fmtDateTime(r.lastUpdated) : "—"}</td>
                    <td className={`${td} ${cellColour(fg)}`} data-fg={fg ?? "NONE"}>
                      {r.fgDays === null ? "Not reported" : <span className="font-semibold">D+{r.fgDays}</span>}
                      {r.fgCritical > 0 && <span className="ml-1 text-xs">({r.fgCritical} part{r.fgCritical > 1 ? "s" : ""} at D+1)</span>}
                    </td>
                    <td className={`${td} ${r.hasKd ? cellColour(kd) : ""}`} data-kd={r.hasKd ? (kd ?? "NONE") : "NA"}>
                      {!r.hasKd ? "NA" : r.kdDays === null ? "Not reported" : `${r.kdDays} days`}
                    </td>
                    <td className={td}>{r.remarks}</td>
                    <td className={`${td} text-right`}>{r.partCount}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td className={`${td} font-semibold`} colSpan={10}>Total part count</td>
                <td className={`${td} text-right font-semibold`} data-total-parts>{totalParts}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
      <Card title="Stock coverage requirement (SOP)">
        <div className="overflow-x-auto">
          <table data-sop className="w-full border-collapse">
            <thead>
              <tr>{["Vendor Stock Type", "Vendor Updation Methodology", "Frequency", "HMI Checking System", "Stock Coverage Req. (Minimum)", "Remarks"].map((h) => <th key={h} className={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              <tr><td className={td}>FG stocks</td><td className={td}>HMI portal</td><td className={td}>Daily</td><td className={td}>SAP</td><td className={td}>D+{LP_MIN_DAYS} days</td><td className={td}>Updated by 10:00 every day</td></tr>
              <tr><td className={td}>KD stocks</td><td className={td}>HMI portal</td><td className={td}>Weekly (Monday)</td><td className={td}>HMI portal</td><td className={td}>{KD_MIN_DAYS}–{KD_NORM_TOP} days</td><td className={td}>Only for vendors supplying KD parts</td></tr>
            </tbody>
          </table>
        </div>
      </Card>

      <div data-signoff className="grid grid-cols-4 overflow-hidden rounded-lg border border-slate-300 bg-white text-sm">
        {["", "Prepared", "Checked", "SDH / DH"].map((h) => <div key={h} className="border-b border-r border-slate-300 bg-slate-100 px-3 py-1.5 font-semibold text-slate-700">{h}</div>)}
        {["Sign", "Date"].map((r) => (
          <div key={r} className="contents">
            <div className="border-r border-b border-slate-300 px-3 py-4 font-medium text-slate-600">{r}</div>
            <div className="border-r border-b border-slate-300" /><div className="border-r border-b border-slate-300" /><div className="border-b border-slate-300" />
          </div>
        ))}
      </div>
    </div>
  );
}

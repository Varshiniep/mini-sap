import { Badge } from "@/components/ui";
import { RESULT_LABEL, RESULT_TONE, type PartFeasibility, type Result } from "@/lib/plan-feasibility";
import { fmtDate, fmtQty } from "@/lib/format";
import { FeasibilityPies } from "@/components/screens/feasibility-pies";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 align-top";

type Row = { code: string; name: string; parts: number; feasible: number; monitoring: number; replenish: number; notFeasible: number; short: number; produce: number; firstShort: string | null; result: Result | null };
type Affected = { date: string; plant: string; shop: string; parts: number; short: number; vendors: string[] };

/** One plan checked across MRPs: per-MRP results, where and when shortages come, and each part that needs action with the reasons. */
export function ConsolidatedFeasibility({ date, rows, affected, action, extra, all, hideAction = false }: {
  date: string; rows: Row[]; affected: Affected[]; action: (PartFeasibility & { mrpCode: string })[]; all?: PartFeasibility[]; hideAction?: boolean;
  extra?: (code: string) => React.ReactNode;
}) {
  const dl = (d: string | null) => (d ? `${fmtDate(d)} (D+${Math.round((Date.parse(d) - Date.parse(date)) / 86400000)})` : "-");
  return (
    <div className="space-y-4">
      {all && all.length > 0 && <FeasibilityPies parts={all} />}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead><tr>{["MRP", ...(extra ? ["Plan change file"] : []), "Changed parts", "Feasible", "With monitoring", "After replenishment", "Not feasible", "First shortage", "Shortage qty", "To produce (D+3 on)", "Result"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code}>
                <td className={td}><span className="font-medium">{r.code}</span> {r.name}</td>
                {extra && <td className={td}>{extra(r.code)}</td>}
                <td className={`${td} text-right`}>{r.parts}</td>
                <td className={`${td} text-right`}>{r.feasible}</td>
                <td className={`${td} text-right`}>{r.monitoring || ""}</td>
                <td className={`${td} text-right`}>{r.replenish ? <span className="font-semibold text-orange-600">{r.replenish}</span> : ""}</td>
                <td className={`${td} text-right`}>{r.notFeasible ? <span className="font-semibold text-red-700">{r.notFeasible}</span> : ""}</td>
                <td className={`${td} whitespace-nowrap`}>{dl(r.firstShort)}</td>
                <td className={`${td} text-right ${r.short ? "font-semibold text-red-700" : ""}`}>{r.short ? fmtQty(r.short) : ""}</td>
                <td className={`${td} text-right`}>{r.produce ? fmtQty(r.produce) : ""}</td>
                <td className={td}>{r.result ? <Badge tone={RESULT_TONE[r.result]}>{RESULT_LABEL[r.result]}</Badge> : <span className="text-xs text-slate-400">nothing to check</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Where and when the shortage comes ({affected.length})</div>
        {affected.length === 0 ? <p className="text-sm text-slate-500">No shortage in D+0 to D+5.</p> : (
          <div className="max-h-80 overflow-auto"><table className="w-full border-collapse">
            <thead className="sticky top-0"><tr>{["Date", "Plant / shop", "Parts", "Shortage", "Vendors"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{affected.map((a) => (
              <tr key={`${a.date}|${a.plant}|${a.shop}`}><td className={`${td} whitespace-nowrap`}>{dl(a.date)}</td><td className={td}>{a.plant} {a.shop}</td><td className={`${td} text-right`}>{a.parts}</td>
                <td className={`${td} text-right font-semibold text-red-700`}>{fmtQty(a.short)}</td><td className={td}>{a.vendors.join(", ")}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {!hideAction && <div>
        <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Parts that need action: vendor stock, why, and what to change ({action.length})</div>
        {action.length === 0 ? <p className="text-sm text-slate-500">Every changed part can be met.</p> : (
          <div className="max-h-[36rem] overflow-auto"><table data-feasibility-action className="w-full border-collapse">
            <thead className="sticky top-0"><tr>{["Result", "MRP", "Vendor", "Part", "Plant / shop", "FG stock", "Vendor cover", "Short from", "Shortage", "Remarks (why, and what to change)"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{action.slice(0, 150).map((p) => (
              <tr key={`${p.mrpCode}|${p.allocationId}`}>
                <td className={td}><Badge tone={RESULT_TONE[p.result]}>{RESULT_LABEL[p.result]}</Badge></td>
                <td className={td}>{p.mrpCode}</td>
                <td className={td}><span className="font-medium">{p.vendorCode}</span> {p.vendorName}</td>
                <td className={td}><span className="font-mono text-xs">{p.materialNumber}</span> {p.materialName}</td>
                <td className={`${td} whitespace-nowrap`}>{p.plantCode} {p.shopName}</td>
                <td className={`${td} text-right`}>{p.noData ? <span className="text-red-700">not reported</span> : fmtQty(p.fgAvailable)}{p.reserve ? <div className="text-[11px] text-slate-500">+{fmtQty(p.reserve)} T1 reserve</div> : null}</td>
                <td className={`${td} whitespace-nowrap`}>{p.vendorCoverDays === null ? "-" : `D+${p.vendorCoverDays}`}</td>
                <td className={`${td} whitespace-nowrap`}>{dl(p.firstShort)}</td>
                <td className={`${td} text-right ${p.shortTotal ? "font-semibold text-red-700" : ""}`}>{p.shortTotal ? fmtQty(p.shortTotal) : ""}</td>
                <td className={`${td} text-xs`}><ul className="list-disc pl-4">{p.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>}
    </div>
  );
}

import { Badge } from "@/components/ui";
import { FeasibilityPies } from "@/components/screens/feasibility-pies";
import { RESULT_LABEL, RESULT_TONE, type PartFeasibility, type Result } from "@/lib/plan-feasibility";
import { fmtDate, fmtQty } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 align-top";
const ORDER: Result[] = ["NOT_FEASIBLE", "FEASIBLE_AFTER_REPLENISHMENT", "FEASIBLE_WITH_MONITORING", "FEASIBLE"];

type Part = PartFeasibility & { mrpCode: string };

/** One plain sentence: why the part is (or is not) feasible. */
export function simpleReason(p: PartFeasibility, date: string) {
  const day = (d: string | null) => (d ? `${fmtDate(d)} (D+${Math.round((Date.parse(d) - Date.parse(date)) / 86400000)})` : "");
  const extra = [
    ...p.l2Short.map((l) => `L2 ${l.l2} short${l.need !== null && l.have !== null ? ` (${fmtQty(l.have)} of ${fmtQty(l.need)})` : ""}`),
    ...p.kdLow.map((k) => `KD ${k.sub} only ${k.days} days`),
  ];
  const tail = extra.length ? ` Also: ${extra.slice(0, 2).join("; ")}${extra.length > 2 ? ` and ${extra.length - 2} more` : ""}.` : "";
  switch (p.result) {
    case "FEASIBLE":
      return `FG stock and vendor coverage meet the revised plan up to D+5.${tail}`;
    case "FEASIBLE_WITH_MONITORING":
      return `Covered up to D+${Math.max(p.coveredTo, 0)}. The vendor must still produce ${fmtQty(p.produceTotal)} pcs for D+3 to D+5.${tail}`;
    case "FEASIBLE_AFTER_REPLENISHMENT":
      return `Short ${fmtQty(p.shortTotal)} pcs from ${day(p.firstShort)}. T1 stock and transit (${fmtQty(p.reserve)} pcs) can close the gap if sent now.${tail}`;
    default:
      return p.noData
        ? `The vendor has not reported FG stock or coverage in the last 7 days, so the plan cannot be confirmed.${tail}`
        : `Short ${fmtQty(p.shortTotal)} pcs from ${day(p.firstShort)}. Stock, coverage and T1 reserve (${fmtQty(p.reserve)} pcs) are not enough: more parts are needed from the vendor.${tail}`;
  }
}

/** What the MRP should do about this part, in one sentence. */
export function simpleAction(p: PartFeasibility) {
  const by = p.firstShort ? ` by ${fmtDate(p.firstShort)}` : "";
  switch (p.result) {
    case "FEASIBLE":
      return "No action.";
    case "FEASIBLE_WITH_MONITORING":
      return `Ask ${p.vendorCode} to produce ${fmtQty(p.produceTotal)} pcs for D+3 to D+5 and watch the daily stock.`;
    case "FEASIBLE_AFTER_REPLENISHMENT":
      return `Ask ${p.vendorCode} to send ${fmtQty(p.shortTotal)} pcs from T1 stock or transit${by}.`;
    default:
      return p.noData
        ? `Ask ${p.vendorCode} to report FG stock and coverage today; until then keep the old variant mix for this part.`
        : `Ask ${p.vendorCode} to supply ${fmtQty(p.shortTotal)} more pcs${by}, or keep the old variant mix on that day.`;
  }
}

/** Materials that are short for this part: the FG part itself, L2 sub-parts and low KD parts. */
function shortMaterials(p: PartFeasibility) {
  const out: string[] = [];
  if (p.shortTotal > 0 || p.result === "NOT_FEASIBLE") out.push(`${p.materialNumber} ${p.materialName}`);
  for (const l of p.l2Short) out.push(`L2 ${l.l2}`);
  for (const k of p.kdLow) out.push(`KD ${k.sub}`);
  return out;
}

/**
 * The plan change checked for all MRPs together: one verdict, pie charts, and one table of every changed part
 * with the result, the reason and the material that is short.
 */
export function SimpleFeasibility({ date, parts, mrps }: { date: string; parts: Part[]; mrps: number }) {
  const up = parts.filter((p) => p.prevTotal !== null && p.reqTotal > p.prevTotal).length;
  const down = parts.filter((p) => p.prevTotal !== null && p.reqTotal < p.prevTotal).length;
  const count = (r: Result) => parts.filter((p) => p.result === r).length;
  const short = parts.reduce((a, p) => a + p.shortTotal, 0);
  const firstShort = parts.map((p) => p.firstShort).filter(Boolean).sort()[0] ?? null;
  const notOk = count("NOT_FEASIBLE"), repl = count("FEASIBLE_AFTER_REPLENISHMENT"), mon = count("FEASIBLE_WITH_MONITORING"), ok = count("FEASIBLE");
  const verdict = notOk ? { tone: "border-red-300 bg-red-50 text-red-900", text: "The revised plan cannot be fully met" }
    : repl ? { tone: "border-orange-300 bg-orange-50 text-orange-900", text: "The revised plan can be met if T1 stock is sent now" }
    : mon ? { tone: "border-yellow-300 bg-yellow-50 text-yellow-900", text: "The revised plan can be met; vendors must keep producing" }
    : { tone: "border-green-300 bg-green-50 text-green-900", text: "The revised plan can be met" };
  const sorted = [...parts].sort((a, b) => ORDER.indexOf(a.result) - ORDER.indexOf(b.result) || b.shortTotal - a.shortTotal || a.vendorCode.localeCompare(b.vendorCode));
  const shortList = [...new Set(parts.flatMap(shortMaterials))];
  return (
    <div className="space-y-4">
      <div data-feasibility-verdict className={`rounded-lg border px-4 py-3 ${verdict.tone}`}>
        <div className="text-base font-semibold">{verdict.text}</div>
        <p className="mt-1 text-sm">
          {parts.length} changed parts checked for {mrps === 1 ? "your" : `all ${mrps}`} MRP{mrps === 1 ? "" : "s"} from {fmtDate(date)} (D+0) to D+5: {ok} met from stock and coverage, {mon} need vendor production for D+3 on,
          {" "}{repl} need T1 stock or transit, {notOk} short.
          {short > 0 ? ` Total shortage ${fmtQty(short)} pcs, first on ${fmtDate(firstShort!)}.` : " No shortage."}
        </p>
        <p className="mt-1 text-sm">Variant mix change: cars per day stay the same. {up} parts go up and {down} parts go down.</p>
        {shortList.length > 0 && <p className="mt-1 text-sm"><span className="font-semibold">Short materials:</span> {shortList.slice(0, 12).join(", ")}{shortList.length > 12 ? ` and ${shortList.length - 12} more` : ""}.</p>}
      </div>
      {parts.length > 0 && <FeasibilityPies parts={parts} />}
      <div className="max-h-[70vh] overflow-auto">
        <table data-feasibility-simple className="w-full border-collapse">
          <thead className="sticky top-0 z-10"><tr>{["Result", "MRP", "Vendor", "Part", "Plant / shop", "Plan D+0 to D+5", "FG stock", "Short", "Short materials", "Reason", "What to do"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {sorted.length === 0 && <tr><td colSpan={11} className={td}>No changed parts in D+0 to D+5.</td></tr>}
            {sorted.map((p) => (
              <tr key={`${p.mrpCode}|${p.allocationId}`} data-result={p.result}>
                <td className={td}><Badge tone={RESULT_TONE[p.result]}>{RESULT_LABEL[p.result]}</Badge></td>
                <td className={td}>{p.mrpCode}</td>
                <td className={td}><span className="font-medium">{p.vendorCode}</span><div className="text-[11px] text-slate-500">{p.vendorName}</div></td>
                <td className={td}><span className="font-mono text-xs">{p.materialNumber}</span><div className="text-[11px] text-slate-500">{p.materialName}</div></td>
                <td className={`${td} whitespace-nowrap`}>{p.plantCode} {p.shopName}</td>
                <td className={`${td} whitespace-nowrap text-right`}>{p.prevTotal !== null && p.prevTotal !== p.reqTotal ? <><span className="text-slate-400 line-through">{fmtQty(p.prevTotal)}</span> → </> : null}{fmtQty(p.reqTotal)}</td>
                <td className={`${td} text-right`}>{p.noData ? <span className="text-red-700">not reported</span> : fmtQty(p.fgAvailable)}</td>
                <td className={`${td} text-right ${p.shortTotal ? "font-semibold text-red-700" : ""}`}>{p.shortTotal ? fmtQty(p.shortTotal) : "-"}</td>
                <td className={`${td} text-xs`}>{shortMaterials(p).join(", ") || "-"}</td>
                <td className={`${td} min-w-72 text-xs`}>{simpleReason(p, date)}</td>
                <td className={`${td} min-w-56 text-xs font-medium`}>{simpleAction(p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import { PieChart } from "@/components/pie-chart";
import type { PartFeasibility, Result } from "@/lib/plan-feasibility";

const ORDER: Result[] = ["NOT_FEASIBLE", "FEASIBLE_AFTER_REPLENISHMENT", "FEASIBLE_WITH_MONITORING", "FEASIBLE"];
const COLOR: Record<Result, string> = { FEASIBLE: "#16a34a", FEASIBLE_WITH_MONITORING: "#eab308", FEASIBLE_AFTER_REPLENISHMENT: "#f97316", NOT_FEASIBLE: "#dc2626" };

/**
 * Three pie charts for a plan check: parts by result, vendors by their worst part, and the planned
 * quantity split into what stock and vendor coverage already meet, what vendors still have to make,
 * and what is short.
 */
export function FeasibilityPies({ parts }: { parts: Pick<PartFeasibility, "vendorCode" | "result" | "reqTotal" | "shortTotal" | "produceTotal">[] }) {
  const count = (r: Result) => parts.filter((p) => p.result === r).length;
  const vendorWorst = new Map<string, Result>();
  for (const p of parts) {
    const w = vendorWorst.get(p.vendorCode);
    if (!w || ORDER.indexOf(p.result) < ORDER.indexOf(w)) vendorWorst.set(p.vendorCode, p.result);
  }
  const vCount = (r: Result) => [...vendorWorst.values()].filter((x) => x === r).length;
  const req = parts.reduce((a, p) => a + p.reqTotal, 0);
  const short = parts.reduce((a, p) => a + p.shortTotal, 0);
  const produce = parts.reduce((a, p) => a + p.produceTotal, 0);
  const covered = Math.max(0, req - short - produce);
  return (
    <div data-feasibility-pies className="grid gap-6 md:grid-cols-3">
      <div>
        <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Parts: can the plan be met?</div>
        <PieChart title="Parts by result" unit="parts" slices={[
          { label: "Met from stock and coverage", value: count("FEASIBLE"), color: COLOR.FEASIBLE },
          { label: "Met, vendor must produce D+3 on", value: count("FEASIBLE_WITH_MONITORING"), color: COLOR.FEASIBLE_WITH_MONITORING },
          { label: "Needs T1 stock or transit", value: count("FEASIBLE_AFTER_REPLENISHMENT"), color: COLOR.FEASIBLE_AFTER_REPLENISHMENT },
          { label: "Short: more parts needed", value: count("NOT_FEASIBLE"), color: COLOR.NOT_FEASIBLE },
        ]} />
      </div>
      <div>
        <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Vendors: who must supply more?</div>
        <PieChart title="Vendors by result" unit="vendors" slices={[
          { label: "Can meet the plan", value: vCount("FEASIBLE"), color: COLOR.FEASIBLE },
          { label: "Must produce for D+3 on", value: vCount("FEASIBLE_WITH_MONITORING"), color: COLOR.FEASIBLE_WITH_MONITORING },
          { label: "Must send T1 stock or transit", value: vCount("FEASIBLE_AFTER_REPLENISHMENT"), color: COLOR.FEASIBLE_AFTER_REPLENISHMENT },
          { label: "Cannot meet: parts short", value: vCount("NOT_FEASIBLE"), color: COLOR.NOT_FEASIBLE },
        ]} />
      </div>
      <div>
        <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Quantity D+0 to D+5 (pcs)</div>
        <PieChart title="Planned quantity" unit="pcs" slices={[
          { label: "Covered now (stock + coverage)", value: covered, color: COLOR.FEASIBLE },
          { label: "Vendor still to produce", value: produce, color: COLOR.FEASIBLE_WITH_MONITORING },
          { label: "Short within D+2", value: short, color: COLOR.NOT_FEASIBLE },
        ]} />
      </div>
    </div>
  );
}

import { prisma } from "@/lib/db";
import { assignedVendorIds, businessToday } from "@/lib/scope";
import { affectedPlan, checkFeasibility, resolveScenario, type PartFeasibility, type Result } from "@/lib/plan-feasibility";

export const RESULT_ORDER: Result[] = ["NOT_FEASIBLE", "FEASIBLE_AFTER_REPLENISHMENT", "FEASIBLE_WITH_MONITORING", "FEASIBLE"];
const worst = (rs: Result[]): Result => RESULT_ORDER.find((r) => rs.includes(r)) ?? "FEASIBLE";

/**
 * The plan change checked for every MRP's vendors at once (D+0 to D+5 from today): one summary per MRP,
 * where and when shortages come, and the parts that need action.
 */
export async function consolidatedFeasibility(changeCode: string) {
  const date = businessToday();
  const sc = await resolveScenario(`change:${changeCode}`);
  if (sc.kind !== "change") return null;
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const perMrp = await Promise.all(mrps.map(async (m) => {
    const ids = await assignedVendorIds(m.mrp_id, date);
    const parts = (await checkFeasibility(ids, date, sc)).filter((p) => p.changedInWindow || p.changedLater > 0);
    return { m, parts };
  }));
  const sent = await prisma.feasibility_assessment.groupBy({ by: ["mrp_id"], where: { change_request_id: sc.changeId }, _max: { investigated_at: true } });
  const sentBy = new Map(sent.map((s) => [s.mrp_id, s._max.investigated_at]));
  const rows = perMrp.map(({ m, parts }) => {
    const count = (r: Result) => parts.filter((p) => p.result === r).length;
    return {
      code: m.mrp_code, name: m.mrp_name, parts: parts.length,
      feasible: count("FEASIBLE"), monitoring: count("FEASIBLE_WITH_MONITORING"), replenish: count("FEASIBLE_AFTER_REPLENISHMENT"), notFeasible: count("NOT_FEASIBLE"),
      noData: parts.filter((p) => p.noData && p.reqTotal > 0).length,
      short: parts.reduce((a, p) => a + p.shortTotal, 0), produce: parts.reduce((a, p) => a + p.produceTotal, 0),
      firstShort: parts.map((p) => p.firstShort).filter(Boolean).sort()[0] ?? null,
      result: parts.length ? worst(parts.map((p) => p.result)) : null,
      sentAt: sentBy.get(m.mrp_id) ?? null,
    };
  });
  const all: (PartFeasibility & { mrpCode: string })[] = perMrp.flatMap(({ m, parts }) => parts.map((p) => ({ ...p, mrpCode: m.mrp_code })));
  const action = all.filter((p) => p.result === "NOT_FEASIBLE" || p.result === "FEASIBLE_AFTER_REPLENISHMENT")
    .sort((a, b) => RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result) || (a.firstShort ?? "9").localeCompare(b.firstShort ?? "9") || b.shortTotal - a.shortTotal);
  return {
    date, label: sc.label, rows, action, affected: affectedPlan(all),
    overall: all.length ? worst(all.map((p) => p.result)) : null,
    totals: { parts: all.length, short: all.reduce((a, p) => a + p.shortTotal, 0), produce: all.reduce((a, p) => a + p.produceTotal, 0) },
  };
}

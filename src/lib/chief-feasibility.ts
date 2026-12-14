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
    date, label: sc.label, rows, action, all, affected: affectedPlan(all),
    overall: all.length ? worst(all.map((p) => p.result)) : null,
    totals: { parts: all.length, short: all.reduce((a, p) => a + p.shortTotal, 0), produce: all.reduce((a, p) => a + p.produceTotal, 0) },
  };
}

type MrpParts = { m: { mrp_id: string; mrp_code: string; mrp_name: string }; parts: PartFeasibility[] };

function summarise(perMrp: MrpParts[]) {
  const rows = perMrp.map(({ m, parts }) => {
    const count = (r: Result) => parts.filter((p) => p.result === r).length;
    return {
      code: m.mrp_code, name: m.mrp_name, parts: parts.length,
      feasible: count("FEASIBLE"), monitoring: count("FEASIBLE_WITH_MONITORING"), replenish: count("FEASIBLE_AFTER_REPLENISHMENT"), notFeasible: count("NOT_FEASIBLE"),
      short: parts.reduce((a, p) => a + p.shortTotal, 0), produce: parts.reduce((a, p) => a + p.produceTotal, 0),
      firstShort: parts.map((p) => p.firstShort).filter(Boolean).sort()[0] ?? null,
      result: parts.length ? worst(parts.map((p) => p.result)) : null,
    };
  });
  const all = perMrp.flatMap(({ m, parts }) => parts.map((p) => ({ ...p, mrpCode: m.mrp_code })));
  const action = all.filter((p) => p.result !== "FEASIBLE")
    .sort((a, b) => RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result) || (a.firstShort ?? "9").localeCompare(b.firstShort ?? "9") || b.shortTotal - a.shortTotal);
  return { rows, action, all, affected: affectedPlan(all), overall: all.length ? worst(all.map((p) => p.result)) : null,
    totals: { parts: all.length, short: all.reduce((a, p) => a + p.shortTotal, 0), produce: all.reduce((a, p) => a + p.produceTotal, 0) } };
}

/**
 * The plan change files the MRPs uploaded and checked in their portal (latest file per MRP, last 30 days),
 * checked again now for that MRP's vendors and put together for the Chief MRP.
 */
export async function mrpCheckFeasibility() {
  const date = businessToday();
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const batches = await prisma.$queryRaw<{ import_batch_id: string; uploaded_by: string; file_name: string; imported_at: Date }[]>`
    SELECT DISTINCT ON (uploaded_by) import_batch_id, uploaded_by, file_name, imported_at FROM integration.import_batch
    WHERE status = 'COMPLETED' AND metadata->>'mode' = 'CHECK' AND imported_at >= now() - interval '30 days'
    ORDER BY uploaded_by, imported_at DESC`;
  const byUser = new Map(batches.map((b) => [b.uploaded_by, b]));
  const files: { code: string; name: string; fileName: string | null; uploadedAt: Date | null; reason: string | null; changedLines: number; plan: string | null }[] = [];
  const perMrp: MrpParts[] = [];
  for (const m of mrps) {
    const b = m.user_id ? byUser.get(m.user_id) : undefined;
    if (!b) { files.push({ code: m.mrp_code, name: m.mrp_name, fileName: null, uploadedAt: null, reason: null, changedLines: 0, plan: null }); continue; }
    const sc = await resolveScenario(`check:${b.import_batch_id}`);
    if (sc.kind !== "check") continue;
    const ids = await assignedVendorIds(m.mrp_id, date);
    const parts = (await checkFeasibility(ids, date, sc)).filter((p) => p.changedInWindow || p.changedLater > 0);
    files.push({ code: m.mrp_code, name: m.mrp_name, fileName: b.file_name, uploadedAt: b.imported_at, reason: sc.reason, changedLines: sc.changed.length, plan: sc.label.replace(/^Uploaded file .*? against /, "").replace(/ \(not published\)$/, "") });
    perMrp.push({ m, parts });
  }
  const sum = summarise(perMrp);
  // Every active MRP gets a row; MRPs without a checked file show "no file uploaded".
  const rows = mrps.map((m) => sum.rows.find((r) => r.code === m.mrp_code) ?? {
    code: m.mrp_code, name: m.mrp_name, parts: 0, feasible: 0, monitoring: 0, replenish: 0, notFeasible: 0, short: 0, produce: 0, firstShort: null, result: null,
  });
  return { date, files, ...sum, rows };
}

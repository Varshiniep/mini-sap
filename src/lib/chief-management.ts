import "server-only";
import { prisma } from "@/lib/db";
import { departmentDay } from "@/lib/chief";
import { materialRisks } from "@/lib/chief-risks";
import { trendDays, parameterTrend } from "@/lib/chief-analytics";
import { addDays, fmtDate, fmtDateTime } from "@/lib/format";

/** Core day figures used in the department summary and the previous-day comparison. */
export type DayFigures = {
  vendors: number; parts: number; fgUpdated: number; fgPending: number; red: number; orange: number; green: number; notReported: number; kdRed: number;
  onTime: number; grace: number; after: number; notSubmitted: number; stage1: number; stage2: number; followupsOpen: number; reportsIn: number; reportsReviewed: number;
};

/** The day-wise management report (sections A to L), JSON-safe so it can be stored as a snapshot. */
export type ManagementReport = {
  A: { date: string; generatedAt: string; plants: string[]; mrps: string[]; preparedBy: string };
  B: DayFigures;
  C: { mrp: string; name: string; vendors: number; fgUpdated: number; red: number; orange: number; kdRed: number; onTime: number; notSubmitted: number; stage2: number; report: string }[];
  D: { red: number; orange: number; top: { vendor: string; mrp: string; material: string; plant: string; shop: string; stock: number | null; requirement: number; coverage: string }[] };
  E: { notSubmitted: { vendor: string; mrp: string }[]; late: { vendor: string; mrp: string; at: string; reason: string | null }[] };
  F: { stage1: { vendor: string; mrp: string; at: string }[]; stage2: { vendor: string; mrp: string; at: string }[] };
  G: { days: number; onTimeShare: string; stage1: number; stage2: number; repeatMissed: { vendor: string; days: number }[]; repeatParams: { parameter: string; vendors: number }[] };
  H: { code: string; plan: string; revised: string; status: string; lines: number; vendors: number; materials: number; net: number }[];
  I: { feasible: number; monitoring: number; afterReplenishment: number; notFeasible: number; notInvestigated: number; reviewed: number; pending: number };
  J: string[];
  K: { label: string; today: number; previous: number }[];
  L: { conclusion: string; remarks: string };
};

const time = (d: Date | null) => (d ? fmtDateTime(d).split(", ")[1] : "");

async function figures(date: string): Promise<{ f: DayFigures; dept: Awaited<ReturnType<typeof departmentDay>> }> {
  const dept = await departmentDay(date);
  const t = dept.total;
  return {
    dept,
    f: {
      vendors: t.vendors, parts: t.parts, fgUpdated: t.fgUpdated, fgPending: t.fgPending, red: t.red, orange: t.orange, green: t.green, notReported: t.notReported, kdRed: t.kdRed,
      onTime: t.ck.ON_TIME, grace: t.ck.GRACE, after: t.ck.AFTER, notSubmitted: t.ck.NOT, stage1: t.stage1, stage2: t.stage2,
      followupsOpen: t.followupsOpen, reportsIn: t.reportsIn, reportsReviewed: t.reportsReviewed,
    },
  };
}

export async function managementReport(date: string, preparedBy: string, remarks = ""): Promise<ManagementReport> {
  const prevDate = addDays(date, -1);
  const from = addDays(date, -13);
  const [{ f, dept }, { f: p }] = await Promise.all([figures(date), figures(prevDate)]);
  const ids = dept.vendors.map((v) => v.vendorId);
  const [risks, trend, params, missed, changes, plants] = await Promise.all([
    materialRisks(dept.vendors, date),
    trendDays(ids, from, date),
    parameterTrend(ids, from, date),
    prisma.$queryRaw<{ vendor_code: string; n: number }[]>`
      SELECT v.vendor_code, count(*)::int AS n FROM compliance.vendor_daily_compliance c JOIN core.vendor v USING (vendor_id)
      WHERE c.reporting_date BETWEEN ${from}::date AND ${date}::date AND c.checklist_status = 'MISSED' AND c.vendor_id = ANY(${ids}::uuid[])
      GROUP BY 1 HAVING count(*) >= 2 ORDER BY 1`,
    prisma.plan_change_request.findMany({
      where: { OR: [{ status: { notIn: ["CLOSED", "CANCELLED"] } }, { revision_date: { gte: new Date(from) } }] }, orderBy: { revision_date: "desc" }, take: 10,
      include: { production_plan: true, plan_change_line: { select: { difference_qty: true, vendor_material_allocation: { select: { vendor_id: true, material_id: true } } } }, feasibility_assessment: { select: { feasibility_result: true, review_status: true } } },
    }),
    prisma.plant.findMany({ where: { is_active: true }, orderBy: { plant_code: "asc" }, select: { plant_code: true } }),
  ]);
  const fa = changes.flatMap((c) => c.feasibility_assessment);
  const tr = trend.slice(0, -1); // completed days before the report date
  const sum = (k: (t: (typeof trend)[number]) => number) => tr.reduce((a, t) => a + k(t), 0);
  const checklists = sum((t) => t.on_time + t.in_grace + t.after_grace + t.missed);
  const onTimeShare = checklists ? `${Math.round((100 * sum((t) => t.on_time)) / checklists)}%` : "-";
  const late = dept.vendors.filter((v) => v.checklist === "GRACE" || v.checklist === "AFTER");

  const obs: string[] = [];
  obs.push(`${f.fgUpdated} of ${f.vendors} vendors updated FG stock; ${f.fgPending} had not updated.`);
  obs.push(`${f.red} vendors have a part below D+2 (or KD below 35 days) and ${f.orange} are at D+2; ${risks.length} parts are at or below D+2.`);
  if (f.kdRed) obs.push(`${f.kdRed} vendors have KD coverage below 35 days.`);
  obs.push(`Checklist: ${f.onTime} on time, ${f.grace} in grace, ${f.after} after grace time, ${f.notSubmitted} not submitted; ${f.stage2} vendors were escalated at 10:31.`);
  if (missed.length) obs.push(`${missed.length} vendors missed the checklist on 2 or more of the last 14 days.`);
  const topParam = [...params].sort((a, b) => b.red - a.red)[0];
  if (topParam && topParam.red) obs.push(`The checklist parameter with the most red answers in 14 days is "${topParam.parameter_name}" (${topParam.red} red answers from ${topParam.vendors} vendors).`);
  if (fa.length) obs.push(`${fa.filter((x) => x.feasibility_result === "NOT_FEASIBLE").length} feasibility checks on recent plan changes are not feasible; ${fa.filter((x) => x.review_status === "PENDING").length} await your review.`);
  obs.push(`${f.reportsIn} of ${dept.mrps.length} MRP daily reports are submitted; ${f.reportsReviewed} reviewed.`);

  const K: ManagementReport["K"] = [
    { label: "FG updated", today: f.fgUpdated, previous: p.fgUpdated },
    { label: "Vendors below D+2", today: f.red, previous: p.red },
    { label: "Vendors at D+2", today: f.orange, previous: p.orange },
    { label: "KD below 35 days", today: f.kdRed, previous: p.kdRed },
    { label: "Checklist on time", today: f.onTime, previous: p.onTime },
    { label: "Checklist not submitted", today: f.notSubmitted, previous: p.notSubmitted },
    { label: "10:01 alerts", today: f.stage1, previous: p.stage1 },
    { label: "10:31 escalations", today: f.stage2, previous: p.stage2 },
    { label: "Open follow-ups", today: f.followupsOpen, previous: p.followupsOpen },
  ];
  const better = K.filter((k) => (["FG updated", "Checklist on time"].includes(k.label) ? k.today > k.previous : k.today < k.previous)).map((k) => k.label.toLowerCase());
  const worse = K.filter((k) => (["FG updated", "Checklist on time"].includes(k.label) ? k.today < k.previous : k.today > k.previous)).map((k) => k.label.toLowerCase());
  const conclusion = [
    `On ${fmtDate(date)}, ${f.red} of ${f.vendors} vendors need attention for coverage below norm and ${f.notSubmitted} vendors have not submitted the checklist.`,
    better.length ? `Compared with ${fmtDate(prevDate)}, ${better.join(", ")} improved.` : "",
    worse.length ? `${worse.join(", ").replace(/^./, (c) => c.toUpperCase())} moved the wrong way.` : "",
  ].filter(Boolean).join(" ");

  return {
    A: { date, generatedAt: new Date().toISOString(), plants: plants.map((x) => x.plant_code), mrps: dept.mrps.map((m) => `${m.mrp_code} · ${m.mrp_name}`), preparedBy },
    B: f,
    C: dept.byMrp.map((m) => ({ mrp: m.mrpCode, name: m.mrpName, vendors: m.vendors, fgUpdated: m.fgUpdated, red: m.red, orange: m.orange, kdRed: m.kdRed, onTime: m.ck.ON_TIME, notSubmitted: m.ck.NOT, stage2: m.stage2, report: m.report ? `${m.report.code} (${m.report.status.toLowerCase()})` : "not submitted" })),
    D: {
      red: risks.filter((r) => r.colour === "RED").length, orange: risks.filter((r) => r.colour === "ORANGE").length,
      top: risks.slice(0, 15).map((r) => ({ vendor: r.vendorCode, mrp: r.mrpCode, material: `${r.materialNumber} · ${r.materialName}`, plant: r.plantCode, shop: r.shopName, stock: r.stock, requirement: r.requirement, coverage: r.days === null ? "not reported" : `D+${r.days}` })),
    },
    E: {
      notSubmitted: dept.vendors.filter((v) => v.checklist === "NOT").map((v) => ({ vendor: `${v.vendorCode} · ${v.vendorName}`, mrp: v.mrpCode })),
      late: late.map((v) => ({ vendor: `${v.vendorCode} · ${v.vendorName}`, mrp: v.mrpCode, at: time(v.checklistAt), reason: v.delayReason })),
    },
    F: {
      stage1: dept.vendors.filter((v) => v.stage1At).map((v) => ({ vendor: `${v.vendorCode} · ${v.vendorName}`, mrp: v.mrpCode, at: time(v.stage1At) })),
      stage2: dept.vendors.filter((v) => v.stage2At).map((v) => ({ vendor: `${v.vendorCode} · ${v.vendorName}`, mrp: v.mrpCode, at: time(v.stage2At) })),
    },
    G: {
      days: tr.length, onTimeShare, stage1: sum((t) => t.stage1), stage2: sum((t) => t.stage2),
      repeatMissed: missed.map((m) => ({ vendor: m.vendor_code, days: m.n })),
      repeatParams: params.filter((x) => x.repeat_vendors > 0).map((x) => ({ parameter: `${x.sequence_no}. ${x.parameter_name ?? ""}`, vendors: x.repeat_vendors })),
    },
    H: changes.map((c) => ({
      code: c.change_code, plan: c.production_plan.plan_code, revised: fmtDate(c.revision_date), status: c.status.replaceAll("_", " ").toLowerCase(), lines: c.plan_change_line.length,
      vendors: new Set(c.plan_change_line.map((l) => l.vendor_material_allocation.vendor_id)).size,
      materials: new Set(c.plan_change_line.map((l) => l.vendor_material_allocation.material_id)).size,
      net: c.plan_change_line.reduce((a, l) => a + Number(l.difference_qty ?? 0), 0),
    })),
    I: {
      feasible: fa.filter((x) => x.feasibility_result === "FEASIBLE").length, monitoring: fa.filter((x) => x.feasibility_result === "FEASIBLE_WITH_MONITORING").length,
      afterReplenishment: fa.filter((x) => x.feasibility_result === "FEASIBLE_AFTER_REPLENISHMENT").length, notFeasible: fa.filter((x) => x.feasibility_result === "NOT_FEASIBLE").length,
      notInvestigated: fa.filter((x) => !x.feasibility_result).length, reviewed: fa.filter((x) => x.review_status === "REVIEWED").length, pending: fa.filter((x) => x.review_status === "PENDING").length,
    },
    J: obs,
    K,
    L: { conclusion, remarks },
  };
}

/** Rows for the Excel (CSV) download of a management report: section, item, value. */
export function managementRows(r: ManagementReport): (string | number | null)[][] {
  const out: (string | number | null)[][] = [];
  const add = (sec: string, item: string, value: string | number | null) => out.push([sec, item, value]);
  add("A Header", "Date", fmtDate(r.A.date)); add("A Header", "Plants", r.A.plants.join(", ")); add("A Header", "MRPs", r.A.mrps.join(", ")); add("A Header", "Prepared by", r.A.preparedBy);
  for (const [k, v] of Object.entries(r.B)) add("B Department summary", k, v);
  for (const m of r.C) add("C Individual MRP summary", `${m.mrp} ${m.name}`, `vendors ${m.vendors}, FG updated ${m.fgUpdated}, red ${m.red}, orange ${m.orange}, KD red ${m.kdRed}, checklist on time ${m.onTime}, not submitted ${m.notSubmitted}, 10:31 ${m.stage2}, report ${m.report}`);
  add("D Material risk", "Parts below D+2", r.D.red); add("D Material risk", "Parts at D+2", r.D.orange);
  for (const t of r.D.top) add("D Material risk", `${t.vendor} ${t.material} ${t.plant} ${t.shop}`, `stock ${t.stock ?? "-"} / 3-day requirement ${t.requirement} / ${t.coverage}`);
  for (const v of r.E.notSubmitted) add("E Checklist", "Not submitted", `${v.vendor} (${v.mrp})`);
  for (const v of r.E.late) add("E Checklist", "Late", `${v.vendor} (${v.mrp}) at ${v.at}${v.reason ? `: ${v.reason}` : ""}`);
  for (const v of r.F.stage1) add("F Escalations", "10:01 alert", `${v.vendor} (${v.mrp}) ${v.at}`);
  for (const v of r.F.stage2) add("F Escalations", "10:31 escalation", `${v.vendor} (${v.mrp}) ${v.at}`);
  add("G 14-day observations", "Checklist on time share", r.G.onTimeShare); add("G 14-day observations", "10:01 alerts", r.G.stage1); add("G 14-day observations", "10:31 escalations", r.G.stage2);
  for (const m of r.G.repeatMissed) add("G 14-day observations", "Missed 2+ days", `${m.vendor}: ${m.days} days`);
  for (const p of r.G.repeatParams) add("G 14-day observations", "Parameter red 3+ days", `${p.parameter}: ${p.vendors} vendors`);
  for (const h of r.H) add("H Plan changes", h.code, `${h.plan}, revised ${h.revised}, ${h.status}, ${h.lines} lines, ${h.vendors} vendors, ${h.materials} materials, net ${h.net}`);
  for (const [k, v] of Object.entries(r.I)) add("I Feasibility results", k, v);
  r.J.forEach((o, i) => add("J Management observations", String(i + 1), o));
  for (const k of r.K) add("K Previous-day comparison", k.label, `${k.today} (previous ${k.previous})`);
  add("L Conclusion", "Conclusion", r.L.conclusion); if (r.L.remarks) add("L Conclusion", "Chief MRP remarks", r.L.remarks);
  return out;
}

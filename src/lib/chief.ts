import "server-only";
import { prisma } from "@/lib/db";
import { assignedVendorIds } from "@/lib/scope";
import { moduleSubmissions } from "@/components/screens/compliance";
import { vendorCoverageStatus, lpColour, kdColour, type VendorCoverageRow } from "@/lib/mrp-fg-coverage";

export type CkBucket = "ON_TIME" | "GRACE" | "AFTER" | "NOT";
export const ckBucket = (st: string | null | undefined, submitted: boolean): CkBucket =>
  !submitted ? "NOT" : st === "COMPLETED_IN_GRACE" ? "GRACE" : st === "COMPLETED_AFTER_GRACE" || st === "COMPLETED_LATE" ? "AFTER" : "ON_TIME";

/** One vendor on one day, as the Chief MRP sees it across all MRPs. */
export type DeptVendorRow = VendorCoverageRow & {
  mrpCode: string; mrpName: string; plants: string[];
  fgColour: "RED" | "ORANGE" | "GREEN" | null; kdColour: "RED" | "ORANGE" | "GREEN" | null;
  checklist: CkBucket; checklistAt: Date | null; delayReason: string | null;
  stage1At: Date | null; stage2At: Date | null; missingModules: string[];
};

export type MrpDayRow = {
  mrpId: string; mrpCode: string; mrpName: string; vendors: number;
  fgUpdated: number; fgPending: number; red: number; orange: number; green: number; notReported: number; kdRed: number;
  ck: Record<CkBucket, number>; stage1: number; stage2: number; followupsOpen: number;
  report: { reportId: string; code: string; status: string; submittedAt: Date | null; version: number } | null;
};

/** Everything the Chief MRP screens need for one day: per-vendor rows (each vendor once) and per-MRP totals. */
export async function departmentDay(date: string) {
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const assigned = await Promise.all(mrps.map((m) => assignedVendorIds(m.mrp_id, date)));
  const mrpOf = new Map<string, (typeof mrps)[number]>();
  mrps.forEach((m, i) => assigned[i].forEach((v) => { if (!mrpOf.has(v)) mrpOf.set(v, m); }));
  const ids = [...mrpOf.keys()];

  const [cov, subs, comp, esc, plants, fu, reps] = await Promise.all([
    vendorCoverageStatus(ids, date),
    moduleSubmissions(ids, date),
    prisma.vendor_daily_compliance.findMany({ where: { vendor_id: { in: ids }, reporting_date: new Date(date) } }),
    prisma.$queryRaw<{ vendor_id: string; stage: number; at: Date | null }[]>`
      SELECT d.vendor_id, e.stage, COALESCE(e.triggered_at, e.scheduled_at) AS at
      FROM compliance.escalation_event e
      JOIN compliance.vendor_daily_compliance d ON d.vendor_daily_compliance_id = e.vendor_daily_compliance_id
      WHERE d.reporting_date = ${date}::date AND d.vendor_id = ANY(${ids}::uuid[]) AND e.status <> 'SUPPRESSED'`,
    prisma.$queryRaw<{ vendor_id: string; plants: string[] }[]>`
      SELECT a.vendor_id, array_agg(DISTINCT p.plant_code ORDER BY p.plant_code) AS plants
      FROM core.vendor_material_allocation a JOIN core.shop s ON s.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = s.plant_id
      WHERE a.vendor_id = ANY(${ids}::uuid[]) AND a.status = 'ACTIVE'
        AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
      GROUP BY 1`,
    prisma.vendor_followup.groupBy({ by: ["mrp_id"], where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, _count: true }),
    prisma.report_snapshot.findMany({ where: { report_type: "MRP_DAILY", report_date: new Date(date) }, orderBy: { version_no: "desc" } }),
  ]);
  const delay = await prisma.$queryRaw<{ vendor_id: string; reason: string | null }[]>`
    SELECT DISTINCT ON (s.vendor_id) s.vendor_id, s.delay_reason AS reason FROM vendor_ops.vendor_submission s
    WHERE s.vendor_id = ANY(${ids}::uuid[]) AND s.reporting_date = ${date}::date AND s.module_code = 'CHECKLIST' AND s.status IN ('SUBMITTED','VALIDATED')
    ORDER BY s.vendor_id, s.version_no DESC`;
  const compBy = new Map(comp.map((c) => [c.vendor_id, c]));
  const plantBy = new Map(plants.map((p) => [p.vendor_id, p.plants]));
  const delayBy = new Map(delay.map((d) => [d.vendor_id, d.reason]));
  const escBy = new Map<string, { s1: Date | null; s2: Date | null }>();
  for (const e of esc) {
    const x = escBy.get(e.vendor_id) ?? { s1: null, s2: null };
    if (e.stage === 1) x.s1 = e.at; else x.s2 = e.at;
    escBy.set(e.vendor_id, x);
  }

  const vendors: DeptVendorRow[] = cov.map((r) => {
    const m = mrpOf.get(r.vendorId)!;
    const c = compBy.get(r.vendorId);
    const ckAt = subs.get(r.vendorId)?.get("CHECKLIST") ?? null;
    return {
      ...r, mrpCode: m.mrp_code, mrpName: m.mrp_name, plants: plantBy.get(r.vendorId) ?? [],
      fgColour: r.fgDays === null ? null : (lpColour(r.fgDays) as "RED" | "ORANGE" | "GREEN"),
      kdColour: !r.hasKd || r.kdDays === null ? null : (kdColour(r.kdDays) as "RED" | "ORANGE" | "GREEN"),
      checklist: ckBucket(c?.checklist_status, ckAt !== null), checklistAt: ckAt, delayReason: delayBy.get(r.vendorId) ?? null,
      stage1At: escBy.get(r.vendorId)?.s1 ?? null, stage2At: escBy.get(r.vendorId)?.s2 ?? null,
      missingModules: c?.missing_modules ?? [],
    };
  }).sort((a, b) => a.mrpCode.localeCompare(b.mrpCode) || a.vendorCode.localeCompare(b.vendorCode));

  const byMrp: MrpDayRow[] = mrps.map((m) => {
    const v = vendors.filter((x) => x.mrpCode === m.mrp_code);
    const rep = reps.find((r) => r.mrp_id === m.mrp_id);
    const ck = { ON_TIME: 0, GRACE: 0, AFTER: 0, NOT: 0 } as Record<CkBucket, number>;
    v.forEach((x) => ck[x.checklist]++);
    return {
      mrpId: m.mrp_id, mrpCode: m.mrp_code, mrpName: m.mrp_name, vendors: v.length,
      fgUpdated: v.filter((x) => x.updated).length, fgPending: v.filter((x) => !x.updated).length,
      red: v.filter((x) => x.fgColour === "RED" || x.kdColour === "RED").length,
      orange: v.filter((x) => x.fgColour === "ORANGE" && x.kdColour !== "RED").length,
      green: v.filter((x) => x.fgColour === "GREEN" && x.kdColour !== "RED" && x.kdColour !== "ORANGE").length,
      notReported: v.filter((x) => x.fgDays === null && x.partCount - x.kdCount > 0).length,
      kdRed: v.filter((x) => x.kdColour === "RED").length,
      ck, stage1: v.filter((x) => x.stage1At).length, stage2: v.filter((x) => x.stage2At).length,
      followupsOpen: fu.find((f) => f.mrp_id === m.mrp_id)?._count ?? 0,
      report: rep ? { reportId: rep.report_id, code: rep.report_code, status: rep.status, submittedAt: rep.submitted_at, version: rep.version_no } : null,
    };
  });
  const sum = (k: (r: MrpDayRow) => number) => byMrp.reduce((a, r) => a + k(r), 0);
  const total = {
    mrps: mrps.length, vendors: vendors.length, fgUpdated: sum((r) => r.fgUpdated), fgPending: sum((r) => r.fgPending),
    red: sum((r) => r.red), orange: sum((r) => r.orange), green: sum((r) => r.green), notReported: sum((r) => r.notReported), kdRed: sum((r) => r.kdRed),
    ck: { ON_TIME: sum((r) => r.ck.ON_TIME), GRACE: sum((r) => r.ck.GRACE), AFTER: sum((r) => r.ck.AFTER), NOT: sum((r) => r.ck.NOT) } as Record<CkBucket, number>,
    stage1: sum((r) => r.stage1), stage2: sum((r) => r.stage2), followupsOpen: sum((r) => r.followupsOpen),
    reportsIn: byMrp.filter((r) => r.report).length, reportsReviewed: byMrp.filter((r) => r.report?.status === "REVIEWED").length,
    parts: vendors.reduce((a, r) => a + r.partCount, 0),
  };
  return { mrps, vendors, byMrp, total };
}

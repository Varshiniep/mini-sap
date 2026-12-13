import { prisma } from "@/lib/db";
import { addDays } from "@/lib/format";
import { assignedVendorIds } from "@/lib/scope";
import { coverageTrend } from "@/lib/vendor-coverage-trend";
import { KD_MIN_DAYS, KD_NORM_TOP } from "@/lib/mrp-fg-coverage";

/** Vendor update modules in the order the vendor portal shows them. */
export const UPDATE_MODULES: [string, string][] = [
  ["CHECKLIST", "Daily parameters (checklist)"], ["FG_STOCK", "FG stock"], ["FG_COVERAGE", "FG coverage"], ["ROLLING_PLAN", "Rolling plan"], ["L2_STOCK", "L2 sub-parts"], ["KD_STOCK", "KD parts"],
];
export type StatusCounts = { onTime: number; grace: number; late: number; missed: number };
const zero = (): StatusCounts => ({ onTime: 0, grace: 0, late: 0, missed: 0 });
function bump(c: StatusCounts, status: string, n: number) {
  if (status === "COMPLETED_ON_TIME") c.onTime += n;
  else if (status === "COMPLETED_IN_GRACE") c.grace += n;
  else if (status === "COMPLETED_LATE" || status === "COMPLETED_AFTER_GRACE") c.late += n;
  else if (status === "MISSED") c.missed += n;
}
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Analytics for one MRP over a period: vendor updates, FG coverage, daily parameters, L2 sub-parts and KD parts.
 * Vendors are the MRP's assignment on the last day of the period.
 */
export async function mrpAnalytics(mrpId: string, days: number, to: string, vendorCode?: string) {
  const from = addDays(to, -(days - 1));
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const assigned = await assignedVendorIds(mrpId, to);
  const allVendors = await prisma.vendor.findMany({ where: { vendor_id: { in: assigned } }, orderBy: { vendor_code: "asc" }, select: { vendor_id: true, vendor_code: true, vendor_name: true } });
  const ids = vendorCode ? allVendors.filter((v) => v.vendor_code === vendorCode).map((v) => v.vendor_id) : assigned;
  const di = new Map(dates.map((d, i) => [d, i]));
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  const [vendors, modRows, dayRows, fgRows, ckRed, ckRedLatest, l2Days, l2Short, kdRows] = await Promise.all([
    prisma.vendor.findMany({ where: { vendor_id: { in: ids } }, orderBy: { vendor_code: "asc" }, select: { vendor_id: true, vendor_code: true, vendor_name: true } }),
    prisma.$queryRaw<{ module_code: string; d: Date; status: string; n: number }[]>`
      SELECT module_code, reporting_date AS d, status, count(*)::int AS n FROM reporting.fact_module_compliance
      WHERE vendor_id = ANY(${ids}::uuid[]) AND reporting_date BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2, 3`,
    prisma.$queryRaw<{ d: Date; status: string; checklist_status: string | null; n: number }[]>`
      SELECT reporting_date AS d, status, checklist_status, count(*)::int AS n FROM compliance.vendor_daily_compliance
      WHERE vendor_id = ANY(${ids}::uuid[]) AND reporting_date BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2, 3`,
    prisma.$queryRaw<{ d: Date; below: number; at2: number; d34: number; d5: number }[]>`
      WITH l AS (
        SELECT DISTINCT ON (s.vendor_id, s.reporting_date, x.allocation_id) s.reporting_date AS d, x.coverage_days AS days
        FROM vendor_ops.fg_coverage_report_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
        WHERE s.vendor_id = ANY(${ids}::uuid[]) AND s.reporting_date BETWEEN ${from}::date AND ${to}::date AND s.status IN ('SUBMITTED','VALIDATED') AND x.coverage_days IS NOT NULL
        ORDER BY s.vendor_id, s.reporting_date, x.allocation_id, s.version_no DESC
      )
      SELECT d, sum((days < 2)::int)::int AS below, sum((days = 2)::int)::int AS at2, sum((days BETWEEN 3 AND 4)::int)::int AS d34, sum((days >= 5)::int)::int AS d5 FROM l GROUP BY d`,
    prisma.$queryRaw<{ parameter_code: string; parameter_name: string; n: number; vendors: number }[]>`
      SELECT parameter_code, max(parameter_name) AS parameter_name, count(*)::int AS n, count(DISTINCT vendor_id)::int AS vendors FROM reporting.fact_checklist_response
      WHERE vendor_id = ANY(${ids}::uuid[]) AND reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day AND norm_indicator = 'RED'
      GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ vendor_code: string; vendor_name: string; parameter_code: string; parameter_name: string; answer: string | null; remarks: string | null }[]>`
      SELECT v.vendor_code, v.vendor_name, f.parameter_code, f.parameter_name, f.response_display AS answer, f.remarks FROM reporting.fact_checklist_response f JOIN core.vendor v ON v.vendor_id = f.vendor_id
      WHERE f.vendor_id = ANY(${ids}::uuid[]) AND f.reporting_date = ${to}::date AND f.is_latest_of_day AND f.norm_indicator = 'RED'
      ORDER BY v.vendor_code, f.sequence_no`,
    prisma.$queryRaw<{ d: Date; lines: number; short: number; low: number; vendors: number }[]>`
      SELECT reporting_date AS d, count(*)::int AS lines, sum((shortage_qty > 0)::int)::int AS short, sum((vendor_reported_coverage_days < 2)::int)::int AS low, count(DISTINCT vendor_id)::int AS vendors
      FROM reporting.fact_l2_stock WHERE vendor_id = ANY(${ids}::uuid[]) AND reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day GROUP BY 1`,
    prisma.$queryRaw<{ d: Date; vendor_code: string; fg: string; l2: string; required: unknown; available: unknown; transit: unknown; shortage: unknown; days: unknown; eta: Date | null; remarks: string | null }[]>`
      WITH last AS (SELECT max(reporting_date) AS d FROM reporting.fact_l2_stock WHERE vendor_id = ANY(${ids}::uuid[]) AND reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day)
      SELECT f.reporting_date AS d, v.vendor_code, m.material_number AS fg, l.l2_material_number || ' ' || l.l2_material_name AS l2, f.required_qty AS required, f.available_stock_qty AS available, f.transit_qty AS transit,
             f.shortage_qty AS shortage, f.vendor_reported_coverage_days AS days, f.expected_replenishment_date AS eta, f.remarks
      FROM reporting.fact_l2_stock f JOIN last ON f.reporting_date = last.d JOIN core.vendor v ON v.vendor_id = f.vendor_id
      LEFT JOIN reporting.dim_material m ON m.material_id = f.fg_material_id LEFT JOIN reporting.dim_l2_material l ON l.l2_material_id = f.l2_material_id
      WHERE f.vendor_id = ANY(${ids}::uuid[]) AND f.is_latest_of_day AND f.shortage_qty > 0
      ORDER BY f.shortage_qty DESC LIMIT 25`,
    prisma.$queryRaw<{ vendor_code: string; d: Date; material: string; available: unknown; transit: unknown; required: unknown; days: unknown; remarks: string | null }[]>`
      WITH last AS (
        SELECT vendor_id, max(reporting_date) AS d FROM reporting.fact_kd_stock
        WHERE vendor_id = ANY(${ids}::uuid[]) AND reporting_date BETWEEN ${addDays(to, -13)}::date AND ${to}::date AND is_latest_of_day GROUP BY 1
      )
      SELECT v.vendor_code, f.reporting_date AS d, m.material_number || ' ' || m.material_name AS material, f.available_kd_stock_qty AS available, f.transit_qty AS transit, f.required_qty AS required,
             f.vendor_reported_coverage_days AS days, f.remarks
      FROM reporting.fact_kd_stock f JOIN last ON last.vendor_id = f.vendor_id AND last.d = f.reporting_date JOIN core.vendor v ON v.vendor_id = f.vendor_id
      LEFT JOIN reporting.dim_material m ON m.material_id = f.material_id
      WHERE f.is_latest_of_day ORDER BY f.vendor_reported_coverage_days NULLS FIRST, v.vendor_code`,
  ]);

  // Vendor updates: per module totals and per day overall status.
  const modules = UPDATE_MODULES.map(([code, name]) => ({ code, name, ...zero(), applicable: 0 }));
  for (const r of modRows) {
    const m = modules.find((x) => x.code === r.module_code);
    if (!m || r.status === "NOT_APPLICABLE") continue;
    m.applicable += r.n;
    bump(m, r.status, r.n);
  }
  const updDay = dates.map(zero), ckDay = dates.map(zero);
  for (const r of dayRows) {
    const i = di.get(iso(r.d));
    if (i === undefined) continue;
    bump(updDay[i], r.status, r.n);
    if (r.checklist_status) bump(ckDay[i], r.checklist_status, r.n);
  }

  const fgDay = dates.map(() => ({ below: 0, at2: 0, d34: 0, d5: 0 }));
  for (const r of fgRows) { const i = di.get(iso(r.d)); if (i !== undefined) fgDay[i] = { below: r.below, at2: r.at2, d34: r.d34, d5: r.d5 }; }
  const trend = await coverageTrend(vendors.map((v) => v.vendor_id), from, to);

  const l2Day = dates.map(() => ({ lines: 0, short: 0, low: 0, vendors: 0 }));
  for (const r of l2Days) { const i = di.get(iso(r.d)); if (i !== undefined) l2Day[i] = { lines: r.lines, short: r.short, low: r.low, vendors: r.vendors }; }

  const kd = kdRows.map((r) => ({ vendorCode: r.vendor_code, date: iso(r.d), material: r.material, available: num(r.available), transit: num(r.transit), required: num(r.required), days: num(r.days), remarks: r.remarks }));
  const kdBands = {
    below: kd.filter((k) => k.days !== null && k.days < KD_MIN_DAYS).length,
    norm: kd.filter((k) => k.days !== null && k.days >= KD_MIN_DAYS && k.days <= KD_NORM_TOP).length,
    above: kd.filter((k) => k.days !== null && k.days > KD_NORM_TOP).length,
    none: kd.filter((k) => k.days === null).length,
  };

  const last = dates.length - 1;
  const fgLast = fgDay[last];
  const fgParts = fgLast.below + fgLast.at2 + fgLast.d34 + fgLast.d5;
  const sumC = (cs: StatusCounts[]) => cs.reduce((a, c) => ({ onTime: a.onTime + c.onTime, grace: a.grace + c.grace, late: a.late + c.late, missed: a.missed + c.missed }), zero());
  const ckTot = sumC(ckDay), updTot = sumC(updDay);
  const snapshot = await coverageSnapshot(ids, to);
  return {
    from, to, dates, vendors, allVendors, snapshot, trend, modules, updDay, ckDay, fgDay, l2Day, kd, kdBands,
    ckRed, ckRedLatest,
    l2Short: l2Short.map((r) => ({ date: iso(r.d), vendorCode: r.vendor_code, fg: r.fg, l2: r.l2, required: num(r.required), available: num(r.available), transit: num(r.transit), shortage: num(r.shortage), days: num(r.days), eta: r.eta ? iso(r.eta) : null, remarks: r.remarks })),
    kpi: {
      vendors: vendors.length,
      allUpdatedToday: updDay[last].onTime + updDay[last].grace + updDay[last].late,
      updatesOnTimePct: pctOf(updTot.onTime, updTot.onTime + updTot.grace + updTot.late + updTot.missed),
      checklistOnTimePct: pctOf(ckTot.onTime, ckTot.onTime + ckTot.grace + ckTot.late + ckTot.missed),
      fgParts, fgLow: fgLast.below + fgLast.at2,
      l2Short: l2Day[last].short, l2Lines: l2Day[last].lines,
      kdBelow: kdBands.below, kdParts: kd.length,
      redAnswersToday: ckRedLatest.length,
    },
  };
}
function pctOf(n: number, d: number) { return d ? Math.round((100 * n) / d) : null; }
export type MrpAnalytics = Awaited<ReturnType<typeof mrpAnalytics>>;

/** Coverage buckets of the stock coverage report, lowest first. Hours are the reported coverage in hours. */
export const BUCKETS: { label: string; test: (h: number) => boolean; colour: string }[] = [
  { label: "< 06 Hrs", test: (h) => h < 6, colour: "#b91c1c" },
  { label: "06 - 22 Hrs", test: (h) => h >= 6 && h < 24, colour: "#ef4444" },
  { label: "01 Day", test: (h) => h >= 24 && h < 48, colour: "#f87171" },
  { label: "02 Days", test: (h) => h >= 48 && h < 72, colour: "#f97316" },
  { label: "03 Days", test: (h) => h >= 72 && h < 96, colour: "#f59e0b" },
  { label: "04 Days", test: (h) => h >= 96 && h < 120, colour: "#eab308" },
  { label: "05 - 07 Days", test: (h) => h >= 120 && h < 192, colour: "#84cc16" },
  { label: "08 - 15 Days", test: (h) => h >= 192 && h < 384, colour: "#22c55e" },
  { label: "16 - 45 Days", test: (h) => h >= 384, colour: "#15803d" },
];
export const bucketOf = (h: number) => BUCKETS.findIndex((b) => b.test(h));

export type SnapshotVendor = { vendorId: string; vendorCode: string; vendorName: string; updated: boolean; lastDate: string | null; parts: number; partsUpdated: number; lowest: number | null; counts: number[] };

/** One day's stock coverage report for a set of vendors: per vendor, how many FG parts fall in each coverage bucket. */
export async function coverageSnapshot(vendorIds: string[], date: string) {
  if (!vendorIds.length) return { vendors: [] as SnapshotVendor[], totals: BUCKETS.map(() => 0) };
  const [vendors, last, rows] = await Promise.all([
    prisma.vendor.findMany({ where: { vendor_id: { in: vendorIds } }, orderBy: { vendor_code: "asc" }, select: { vendor_id: true, vendor_code: true, vendor_name: true } }),
    prisma.$queryRaw<{ vendor_id: string; d: Date }[]>`
      SELECT vendor_id, max(reporting_date) AS d FROM vendor_ops.vendor_submission
      WHERE vendor_id = ANY(${vendorIds}::uuid[]) AND module_code = 'FG_COVERAGE' AND reporting_date <= ${date}::date AND status IN ('SUBMITTED','VALIDATED') GROUP BY 1`,
    prisma.$queryRaw<{ vendor_id: string; hours: unknown }[]>`
      WITH alloc AS (
        SELECT a.allocation_id, a.vendor_id FROM core.vendor_material_allocation a
        JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'FG'
        WHERE a.vendor_id = ANY(${vendorIds}::uuid[]) AND a.status = 'ACTIVE'
          AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
      ), rep AS (
        SELECT DISTINCT ON (x.allocation_id) x.allocation_id, x.coverage_days AS days
        FROM vendor_ops.fg_coverage_report_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
        WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED') AND x.coverage_days IS NOT NULL
        ORDER BY x.allocation_id, s.version_no DESC
      ), det AS (
        SELECT DISTINCT ON (d.allocation_id) d.allocation_id, d.vendor_reported_coverage_days AS days, d.vendor_reported_coverage_hours AS hours
        FROM vendor_ops.fg_coverage_detail d JOIN vendor_ops.vendor_submission s ON s.submission_id = d.submission_id
        WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
          AND (d.vendor_reported_coverage_days IS NOT NULL OR d.vendor_reported_coverage_hours IS NOT NULL)
        ORDER BY d.allocation_id, s.version_no DESC
      )
      SELECT a.vendor_id,
             CASE WHEN rep.days >= 1 THEN rep.days * 24 ELSE COALESCE(det.hours, det.days * 24, rep.days * 24) END AS hours
      FROM alloc a LEFT JOIN rep ON rep.allocation_id = a.allocation_id LEFT JOIN det ON det.allocation_id = a.allocation_id`,
  ]);
  const by = new Map<string, (number | null)[]>();
  for (const r of rows) by.set(r.vendor_id, [...(by.get(r.vendor_id) ?? []), num(r.hours)]);
  const lastBy = new Map(last.map((l) => [l.vendor_id, l.d.toISOString().slice(0, 10)]));
  const totals = BUCKETS.map(() => 0);
  const out: SnapshotVendor[] = vendors.map((v) => {
    const hs = by.get(v.vendor_id) ?? [];
    const counts = BUCKETS.map(() => 0);
    for (const h of hs) if (h !== null) { const b = bucketOf(h); counts[b]++; totals[b]++; }
    const reported = hs.filter((h): h is number => h !== null);
    return { vendorId: v.vendor_id, vendorCode: v.vendor_code, vendorName: v.vendor_name, lastDate: lastBy.get(v.vendor_id) ?? null, parts: hs.length, partsUpdated: reported.length, updated: reported.length > 0,
      lowest: reported.length ? bucketOf(Math.min(...reported)) : null, counts };
  });
  return { vendors: out, totals };
}

/** The consolidated FG coverage report: every active MRP's vendors on one day, with each vendor's MRP. */
export async function consolidatedCoverage(date: string, mrpCode?: string, vendorCode?: string) {
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const shown = mrpCode ? mrps.filter((m) => m.mrp_code === mrpCode) : mrps;
  const perMrp = await Promise.all(shown.map(async (m) => ({ m, ids: await assignedVendorIds(m.mrp_id, date) })));
  const mrpOf = new Map<string, { code: string; name: string }>();
  for (const { m, ids } of perMrp) for (const id of ids) if (!mrpOf.has(id)) mrpOf.set(id, { code: m.mrp_code, name: m.mrp_name });
  const snap = await coverageSnapshot([...mrpOf.keys()], date);
  const vendors = snap.vendors.filter((v) => v.parts > 0 && (!vendorCode || v.vendorCode === vendorCode)).map((v) => ({ ...v, mrpCode: mrpOf.get(v.vendorId)!.code, mrpName: mrpOf.get(v.vendorId)!.name }));
  const kdOnly = snap.vendors.filter((v) => v.parts === 0 && (!vendorCode || v.vendorCode === vendorCode)).length;
  const byMrp = perMrp.map(({ m, ids }) => {
    const vs = vendors.filter((v) => v.mrpCode === m.mrp_code);
    const parts = vs.reduce((a, v) => a + v.parts, 0), partsUpdated = vs.reduce((a, v) => a + v.partsUpdated, 0);
    return {
      code: m.mrp_code, name: m.mrp_name, assigned: ids.length, kdOnly: ids.length - vs.length, vendors: vs.length, updated: vs.filter((v) => v.updated).length,
      parts, partsUpdated, lowest: BUCKETS.map((_, i) => vs.filter((v) => v.lowest === i).length),
    };
  });
  const totals = {
    vendors: vendors.length, updated: vendors.filter((v) => v.updated).length, kdOnly,
    parts: vendors.reduce((a, v) => a + v.parts, 0), partsUpdated: vendors.reduce((a, v) => a + v.partsUpdated, 0),
    lowest: BUCKETS.map((_, i) => vendors.filter((v) => v.lowest === i).length),
    partBuckets: BUCKETS.map((_, i) => vendors.reduce((a, v) => a + v.counts[i], 0)),
  };
  return { date, mrps, mrp: mrpCode ? shown[0] : undefined, vendors, byMrp, totals };
}

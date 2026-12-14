import "server-only";
import { prisma } from "@/lib/db";
import { vendorCategory } from "@/lib/coverage-report";

/** Norms for the vendor stock coverage status report. */
export const LP_MIN_DAYS = 2;            // LP / FG parts: minimum D+2
export const KD_MIN_DAYS = 35;           // KD parts: 35 to 45 days
export const KD_NORM_TOP = 45;

export type Colour = "RED" | "ORANGE" | "YELLOW" | "GREEN";
/** LP: below D+2 red, exactly D+2 orange (critical tomorrow), above green. */
export const lpColour = (d: number): Colour => (d < LP_MIN_DAYS ? "RED" : d === LP_MIN_DAYS ? "ORANGE" : "GREEN");
/** KD: below 35 days red, 35-45 orange (critical soon), above 45 green. */
export const kdColour = (d: number): Colour => (d < KD_MIN_DAYS ? "RED" : d <= KD_NORM_TOP ? "ORANGE" : "GREEN");

export type VendorCoverageRow = {
  vendorId: string; vendorCode: string; supplierCode: string | null; vendorName: string;
  updated: boolean; lastUpdated: Date | null;
  fgDays: number | null;          // lowest coverage (whole days) across the vendor's parts that day
  fgCritical: number;             // parts at D+1 or below
  fgReported: number;             // parts with a coverage figure
  kdDays: number | null;          // lowest KD coverage from the latest weekly update
  hasKd: boolean;
  remarks: string;                // location, e.g. "OS - Bengaluru"
  partCount: number;
  kdCount: number;
  plantCodes: string;             // plants the vendor supplies, e.g. "P1, P2"
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function locationRemark(vicinity: string | null, town: string | null) {
  const where = (vicinity ?? "").toLowerCase();
  const tag = where.includes("overseas") ? "Overseas" : where.includes("outside") ? "OS" : "Local";
  return town ? `${tag} - ${town}` : tag;
}

/**
 * Per part: the coverage days the vendor reported for that day (FG Stock Coverage Report,
 * falling back to the FG coverage submission), whole days.
 */
async function partCoverage(vendorIds: string[], date: string) {
  return prisma.$queryRaw<{ vendor_id: string; allocation_id: string; days: unknown }[]>`
    WITH alloc AS (
      SELECT a.allocation_id, a.vendor_id FROM core.vendor_material_allocation a
      JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'FG'
      WHERE a.vendor_id = ANY(${vendorIds}::uuid[]) AND a.status = 'ACTIVE'
        AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
    ), rep AS (
      SELECT DISTINCT ON (x.allocation_id) x.allocation_id, x.coverage_days::numeric AS days
      FROM vendor_ops.fg_coverage_report_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED') AND x.coverage_days IS NOT NULL
      ORDER BY x.allocation_id, s.version_no DESC
    ), det AS (
      SELECT DISTINCT ON (d.allocation_id) d.allocation_id, floor(d.vendor_reported_coverage_days) AS days
      FROM vendor_ops.fg_coverage_detail d JOIN vendor_ops.vendor_submission s ON s.submission_id = d.submission_id
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED') AND d.vendor_reported_coverage_days IS NOT NULL
      ORDER BY d.allocation_id, s.version_no DESC
    )
    SELECT a.vendor_id, a.allocation_id, COALESCE(rep.days, det.days) AS days
    FROM alloc a LEFT JOIN rep ON rep.allocation_id = a.allocation_id LEFT JOIN det ON det.allocation_id = a.allocation_id`;
}

export async function vendorCoverageStatus(vendorIds: string[], date: string): Promise<VendorCoverageRow[]> {
  if (!vendorIds.length) return [];
  const [vendors, parts, subs, kd, kdOld, counts] = await Promise.all([
    prisma.vendor.findMany({ where: { vendor_id: { in: vendorIds } }, orderBy: { vendor_code: "asc" } }),
    partCoverage(vendorIds, date),
    prisma.$queryRaw<{ vendor_id: string; today: boolean; last: Date | null }[]>`
      SELECT s.vendor_id, bool_or(s.reporting_date = ${date}::date AND s.module_code IN ('FG_COVERAGE','FG_STOCK')) AS today, max(s.submitted_at) AS last
      FROM vendor_ops.vendor_submission s
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.module_code IN ('FG_COVERAGE','FG_STOCK')
        AND s.reporting_date <= ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      GROUP BY 1`,
    // KD: the latest weekly update on or before the date (sub-part lines from the vendor portal).
    prisma.$queryRaw<{ vendor_id: string; days: unknown }[]>`
      SELECT DISTINCT ON (s.vendor_id) s.vendor_id, (SELECT min(x.coverage_days) FROM vendor_ops.kd_subpart_stock x WHERE x.submission_id = s.submission_id) AS days
      FROM vendor_ops.vendor_submission s
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.module_code = 'KD_STOCK' AND s.reporting_date <= ${date}::date
        AND s.status IN ('SUBMITTED','VALIDATED')
        AND EXISTS (SELECT 1 FROM vendor_ops.kd_subpart_stock x WHERE x.submission_id = s.submission_id)
      ORDER BY s.vendor_id, s.reporting_date DESC, s.version_no DESC`,
    prisma.$queryRaw<{ vendor_id: string; days: unknown }[]>`
      SELECT DISTINCT ON (s.vendor_id) s.vendor_id, (SELECT floor(min(x.vendor_reported_coverage_days)) FROM vendor_ops.kd_stock_position x WHERE x.submission_id = s.submission_id) AS days
      FROM vendor_ops.vendor_submission s
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.module_code = 'KD_STOCK' AND s.reporting_date <= ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.vendor_id, s.reporting_date DESC, s.version_no DESC`,
    prisma.$queryRaw<{ vendor_id: string; parts: bigint; kd: bigint; plants: string | null }[]>`
      SELECT a.vendor_id, count(*) AS parts, count(*) FILTER (WHERE m.material_type = 'KD') AS kd,
             string_agg(DISTINCT p.plant_code, ', ') AS plants
      FROM core.vendor_material_allocation a JOIN core.material m ON m.material_id = a.material_id
      LEFT JOIN core.shop sh ON sh.shop_id = a.shop_id LEFT JOIN core.plant p ON p.plant_id = sh.plant_id
      WHERE a.vendor_id = ANY(${vendorIds}::uuid[]) AND a.status = 'ACTIVE'
        AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
      GROUP BY 1`,
  ]);
  const byVendor = new Map<string, number[]>();
  for (const p of parts) {
    const d = n(p.days);
    if (d === null) continue;
    byVendor.set(p.vendor_id, [...(byVendor.get(p.vendor_id) ?? []), d]);
  }
  const subBy = new Map(subs.map((x) => [x.vendor_id, x]));
  const kdBy = new Map(kd.map((x) => [x.vendor_id, n(x.days)]));
  const kdOldBy = new Map(kdOld.map((x) => [x.vendor_id, n(x.days)]));
  const countBy = new Map(counts.map((c) => [c.vendor_id, c]));
  return vendors.map((v) => {
    const days = byVendor.get(v.vendor_id) ?? [];
    const c = countBy.get(v.vendor_id);
    const hasKd = Number(c?.kd ?? 0) > 0;
    const sub = subBy.get(v.vendor_id);
    return {
      vendorId: v.vendor_id, vendorCode: v.vendor_code, supplierCode: v.supplier_code, vendorName: v.vendor_name,
      updated: !!sub?.today, lastUpdated: sub?.last ?? null,
      fgDays: days.length ? Math.min(...days) : null,
      fgCritical: days.filter((d) => d <= 1).length,
      fgReported: days.length,
      kdDays: hasKd ? (kdBy.get(v.vendor_id) ?? kdOldBy.get(v.vendor_id) ?? null) : null,
      hasKd,
      remarks: locationRemark(v.vicinity, v.town),
      partCount: Number(c?.parts ?? 0),
      kdCount: Number(c?.kd ?? 0),
      plantCodes: c?.plants ?? "—",
    };
  });
}

export type VendorPartDetail = {
  allocationId: string; vendorCode: string; vendorName: string;
  vicinity: string | null; region: string | null; village: string | null; town: string | null; district: string | null; state: string | null; category: string; materialNumber: string; materialName: string; plantCode: string; shopName: string;
  total: number | null; subpart: number | null; t1v: number | null;
  threeDay: number; plan: (number | null)[]; days: number | null; updatedAt: Date | null;
};

/** Everything the vendors entered in the FG Stock Coverage Report for one day, per part (read-only for the MRP). */
export async function vendorCoverageDetail(vendorIds: string | string[], date: string): Promise<VendorPartDetail[]> {
  const ids = Array.isArray(vendorIds) ? vendorIds : [vendorIds];
  if (!ids.length) return [];
  const rows = await prisma.$queryRaw<{
    allocation_id: string; vendor_code: string; vendor_name: string;
    vicinity: string | null; region: string | null; village: string | null; town: string | null; district: string | null; state: string | null;
    vendor_category: string; country: string | null; material_number: string; material_name: string; plant_code: string; shop_name: string;
    total: unknown; subpart: unknown; t1v: unknown; rep_days: unknown; det_days: unknown; at: Date | null;
    p0: unknown; p1: unknown; p2: unknown; p3: unknown; p4: unknown; mrp3: unknown;
  }[]>`
    SELECT a.allocation_id, v.vendor_code, v.vendor_name, v.vicinity, v.region, v.village, v.town, v.district, v.state, v.vendor_category, v.country,
           m.material_number, m.material_name, p.plant_code, sh.shop_name,
           rep.total_stock_qty AS total, rep.subpart_t1_stock_qty AS subpart, rep.t1_vendor_stock_qty AS t1v, rep.coverage_days AS rep_days, rep.at,
           det.days AS det_days,
           pl.p0, pl.p1, pl.p2, pl.p3, pl.p4, mr.q AS mrp3
    FROM core.vendor_material_allocation a
    JOIN core.vendor v ON v.vendor_id = a.vendor_id
    JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'FG'
    JOIN core.shop sh ON sh.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = sh.plant_id
    LEFT JOIN LATERAL (
      SELECT x.*, s.submitted_at AS at FROM vendor_ops.fg_coverage_report_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE x.allocation_id = a.allocation_id AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.version_no DESC LIMIT 1) rep ON TRUE
    LEFT JOIN LATERAL (
      SELECT floor(d.vendor_reported_coverage_days) AS days FROM vendor_ops.fg_coverage_detail d JOIN vendor_ops.vendor_submission s ON s.submission_id = d.submission_id
      WHERE d.allocation_id = a.allocation_id AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.version_no DESC LIMIT 1) det ON TRUE
    LEFT JOIN LATERAL (
      -- D+0..D+4 are the next plan days from the date (HMI plans every day)
      SELECT (array_agg(q ORDER BY dt))[1] AS p0, (array_agg(q ORDER BY dt))[2] AS p1, (array_agg(q ORDER BY dt))[3] AS p2,
             (array_agg(q ORDER BY dt))[4] AS p3, (array_agg(q ORDER BY dt))[5] AS p4
      FROM (SELECT DISTINCT ON (l.requirement_date) l.requirement_date AS dt, l.requirement_qty AS q
            FROM planning.production_plan_line l JOIN planning.production_plan_version pv ON pv.plan_version_id = l.plan_version_id AND pv.status = 'ACTIVE'
            WHERE l.allocation_id = a.allocation_id AND l.requirement_date >= ${date}::date
            ORDER BY l.requirement_date LIMIT 5) d) pl ON TRUE
    LEFT JOIN LATERAL (
      SELECT (COALESCE(x.closing_stock_qty, 0) + COALESCE(x.wip_qty, 0) + COALESCE(x.required_qty[1], 0) + COALESCE(x.required_qty[2], 0) + COALESCE(x.required_qty[3], 0)) AS q FROM vendor_ops.material_requirement_plan_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE x.allocation_id = a.allocation_id AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.version_no DESC LIMIT 1) mr ON TRUE
    WHERE a.vendor_id = ANY(${ids}::uuid[]) AND a.status = 'ACTIVE'
      AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
    ORDER BY v.vendor_code, p.plant_code, sh.shop_name, m.material_number`;
  return rows.map((r) => {
    const p = [n(r.p0), n(r.p1), n(r.p2), n(r.p3), n(r.p4)];
    return {
      allocationId: r.allocation_id, vendorCode: r.vendor_code, vendorName: r.vendor_name,
      vicinity: r.vicinity, region: r.region, village: r.village, town: r.town, district: r.district, state: r.state,
      category: vendorCategory({ vendor_category: r.vendor_category, country: r.country }),
      materialNumber: r.material_number, materialName: r.material_name, plantCode: r.plant_code, shopName: r.shop_name,
      total: n(r.total), subpart: n(r.subpart), t1v: n(r.t1v),
      threeDay: n(r.mrp3) ?? (p[0] ?? 0) + (p[1] ?? 0) + (p[2] ?? 0),
      plan: p.slice(1),
      days: n(r.rep_days) ?? n(r.det_days),
      updatedAt: r.at,
    };
  });
}

/** The date itself if the production plan has a requirement that day, else the last plan day before it. */
export async function lastWorkingDay(date: string): Promise<string> {
  const [r] = await prisma.$queryRaw<{ d: Date | null }[]>`
    SELECT max(l.requirement_date) AS d FROM planning.production_plan_line l
    JOIN planning.production_plan_version v ON v.plan_version_id = l.plan_version_id AND v.status = 'ACTIVE'
    WHERE l.requirement_date BETWEEN ${date}::date - 14 AND ${date}::date`;
  return r?.d ? r.d.toISOString().slice(0, 10) : date;
}

/** Plants, for the Plant filter on the MRP monitoring pages. */
export async function plantCodes(): Promise<string[]> {
  const rows = await prisma.plant.findMany({ select: { plant_code: true }, orderBy: { plant_code: "asc" } });
  return rows.map((r) => r.plant_code);
}

import "server-only";
import { prisma } from "@/lib/db";
import { fgRows } from "@/lib/vendor-data";
import { savedThreeDayPlans, threeDayOf, type ThreeDayParts } from "@/lib/mat-req-plan";

export const REPORT_FIELDS = [
  { key: "total", label: "Total stock" },
  { key: "subt1", label: "Sub-part stock" },
  { key: "t1v", label: "T1 vendor stock" },
] as const;

export type CoverageReportRow = {
  allocationId: string;
  planLineId: string | null;
  materialNumber: string;
  materialName: string;
  plantCode: string;
  department: string;
  values: (number | null)[];   // today's latest total / sub-part / T1 vendor stock
  coverageDays: number | null; // today's latest, whole days
  threeDay: number;            // 3-day plan (Daily Material Requirement Plan when saved, else plan D + D+1 + D+2)
  threeParts: ThreeDayParts;   // closing, WIP, D, D+1, D+2 that make up the 3-day plan
  plan: (number | null)[];     // plan requirement D..D+4
  planAll: (number | null)[];  // plan requirement D+0..D+14, for the coverage days
  savedAt: string | null;      // last save of this material (any day), ISO
};

export type VendorLocation = {
  vicinity: string | null; region: string | null; village: string | null; town: string | null;
  district: string | null; state: string | null; category: string;
};

/** Category from the vendor master: vendors inside India are General, vendors outside India are KD. */
export function vendorCategory(v: { vendor_category: string; country: string | null }) {
  if (v.vendor_category === "IMPORT_KD") return "KD";
  return (v.country ?? "India").trim().toLowerCase() === "india" ? "General" : "KD";
}

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function vendorLocation(vendorId: string): Promise<VendorLocation | null> {
  const v = await prisma.vendor.findUnique({ where: { vendor_id: vendorId } });
  if (!v) return null;
  return {
    vicinity: v.vicinity, region: v.region, village: v.village, town: v.town, district: v.district, state: v.state,
    category: vendorCategory(v),
  };
}

export async function coverageReportRows(vendorId: string, date: string): Promise<CoverageReportRow[]> {
  const base = await fgRows(vendorId, date);
  if (base.length === 0) return [];
  const ids = base.map((r) => r.allocation_id);
  const [latest, saved, plan, matReq] = await Promise.all([
    prisma.$queryRaw<{ allocation_id: string; total: unknown; subt1: unknown; t1v: unknown; days: number | null }[]>`
      SELECT DISTINCT ON (x.allocation_id) x.allocation_id, x.total_stock_qty AS total, x.subpart_t1_stock_qty AS subt1,
             x.t1_vendor_stock_qty AS t1v, x.coverage_days AS days
      FROM vendor_ops.fg_coverage_report_line x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ${vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY x.allocation_id, s.version_no DESC`,
    prisma.$queryRaw<{ allocation_id: string; at: Date }[]>`
      SELECT x.allocation_id, max(s.submitted_at) AS at
      FROM vendor_ops.fg_coverage_report_line x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE x.vendor_id = ${vendorId}::uuid AND s.status IN ('SUBMITTED','VALIDATED')
      GROUP BY 1`,
    // D+0..D+14 are the next plan days from the date (HMI plans every day).
    prisma.$queryRaw<{ allocation_id: string; k: number; q: unknown }[]>`
      SELECT allocation_id, (row_number() OVER (PARTITION BY allocation_id ORDER BY dt) - 1)::int AS k, q
      FROM (
        SELECT l.allocation_id, l.requirement_date AS dt, sum(l.requirement_qty) AS q,
               dense_rank() OVER (PARTITION BY l.allocation_id ORDER BY l.requirement_date) AS rk
        FROM planning.production_plan_line l
        JOIN planning.production_plan_version v ON v.plan_version_id = l.plan_version_id AND v.status = 'ACTIVE'
        WHERE l.allocation_id = ANY(${ids}::uuid[]) AND l.requirement_date BETWEEN ${date}::date AND ${date}::date + 14
        GROUP BY 1, 2) d
      WHERE rk <= 15`,
    savedThreeDayPlans(vendorId, date),
  ]);
  const planBy = new Map<string, (number | null)[]>();
  for (const p of plan) {
    const arr = planBy.get(p.allocation_id) ?? Array(15).fill(null);
    arr[Number(p.k)] = n(p.q);
    planBy.set(p.allocation_id, arr);
  }
  const latestBy = new Map(latest.map((l) => [l.allocation_id, l]));
  const savedBy = new Map(saved.map((s) => [s.allocation_id, s.at.toISOString()]));
  return base.map((r) => {
    const l = latestBy.get(r.allocation_id);
    const p = planBy.get(r.allocation_id) ?? Array(15).fill(null);
    return {
      allocationId: r.allocation_id,
      planLineId: r.plan_line_id,
      materialNumber: r.material_number,
      materialName: r.material_name,
      plantCode: r.plant_code,
      department: r.shop_name,
      values: l ? [n(l.total), n(l.subt1), n(l.t1v)] : [null, null, null],
      coverageDays: l?.days ?? null,
      threeDay: threeDayOf(matReq.get(r.allocation_id), p).total,
      threeParts: threeDayOf(matReq.get(r.allocation_id), p).parts,
      plan: p.slice(0, 5),
      planAll: p,
      savedAt: savedBy.get(r.allocation_id) ?? null,
    };
  });
}

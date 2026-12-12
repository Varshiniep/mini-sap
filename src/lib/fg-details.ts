import "server-only";
import { prisma } from "@/lib/db";
import { fgRows } from "@/lib/vendor-data";

export const FG_DAYS = 11; // D+0 .. D+10
export const STOCK_FIELDS = ["hmi", "wh", "t1", "transit", "t1transit"] as const;

export type FgDetailRow = {
  allocationId: string;
  planLineId: string | null;
  plantCode: string;
  shopName: string;
  materialNumber: string;
  materialName: string;
  plan: (number | null)[];      // plan requirement D+0..D+10 (ACTIVE plan versions)
  threeDay: number;
  fourHour: number | null;      // qty per 4-hour slot of D+0
  stock: (number | null)[];     // today's latest HMI / WH / T1 / transit / T1 transit
  cover: (number | null)[];     // today's latest coverage qty D+0..D+10
  remarks: (string | null)[];   // today's latest remark per day
  updatedAt: string | null;     // last time this material was submitted (any day), ISO
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * Everything the combined FG Stock Details table needs for one vendor and day:
 * plan figures (read-only) and the vendor's latest saved values for today.
 */
export async function fgDetailRows(vendorId: string, date: string): Promise<FgDetailRow[]> {
  const base = await fgRows(vendorId, date);
  if (base.length === 0) return [];
  const ids = base.map((r) => r.allocation_id);

  const [plan, slots, stock, cover, updated] = await Promise.all([
    prisma.$queryRaw<{ allocation_id: string; k: number; q: unknown }[]>`
      SELECT l.allocation_id, (l.requirement_date - ${date}::date) AS k, l.requirement_qty AS q
      FROM planning.production_plan_line l
      JOIN planning.production_plan_version v ON v.plan_version_id = l.plan_version_id AND v.status = 'ACTIVE'
      WHERE l.allocation_id = ANY(${ids}::uuid[])
        AND l.requirement_date BETWEEN ${date}::date AND ${date}::date + ${FG_DAYS - 1}::int`,
    prisma.$queryRaw<{ allocation_id: string; q: unknown }[]>`
      SELECT sd.allocation_id, CEIL(sum(sd.demand_qty) / count(*)) AS q
      FROM planning.slot_demand sd
      JOIN planning.production_plan_version v ON v.plan_version_id = sd.plan_version_id AND v.status = 'ACTIVE'
      WHERE sd.allocation_id = ANY(${ids}::uuid[]) AND sd.demand_date = ${date}::date
      GROUP BY 1`,
    prisma.$queryRaw<{ allocation_id: string; hmi: unknown; wh: unknown; t1: unknown; transit: unknown; t1transit: unknown }[]>`
      SELECT DISTINCT ON (x.allocation_id) x.allocation_id, x.hmi_stock_qty AS hmi, x.vendor_warehouse_stock_qty AS wh,
             x.t1_vendor_stock_qty AS t1, x.vendor_transit_qty AS transit, x.t1_vendor_transit_qty AS t1transit
      FROM vendor_ops.fg_stock_position x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ${vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY x.allocation_id, s.version_no DESC`,
    prisma.$queryRaw<{ allocation_id: string; day_offset: number; coverage_qty: unknown; remarks: string | null }[]>`
      SELECT c.allocation_id, c.day_offset, c.coverage_qty, c.remarks
      FROM vendor_ops.fg_coverage_day c
      JOIN (SELECT DISTINCT ON (c2.allocation_id) c2.allocation_id, c2.submission_id
            FROM vendor_ops.fg_coverage_day c2
            JOIN vendor_ops.vendor_submission s ON s.submission_id = c2.submission_id
            WHERE s.vendor_id = ${vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
            ORDER BY c2.allocation_id, s.version_no DESC) latest
        ON latest.submission_id = c.submission_id AND latest.allocation_id = c.allocation_id`,
    prisma.$queryRaw<{ allocation_id: string; at: Date }[]>`
      SELECT x.allocation_id, max(s.submitted_at) AS at FROM (
        SELECT submission_id, allocation_id FROM vendor_ops.fg_stock_position WHERE vendor_id = ${vendorId}::uuid
        UNION ALL
        SELECT submission_id, allocation_id FROM vendor_ops.fg_coverage_day WHERE vendor_id = ${vendorId}::uuid
      ) x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.status IN ('SUBMITTED','VALIDATED')
      GROUP BY 1`,
  ]);

  const planBy = new Map<string, (number | null)[]>();
  for (const p of plan) {
    const arr = planBy.get(p.allocation_id) ?? Array(FG_DAYS).fill(null);
    arr[Number(p.k)] = n(p.q);
    planBy.set(p.allocation_id, arr);
  }
  const slotBy = new Map(slots.map((s) => [s.allocation_id, n(s.q)]));
  const stockBy = new Map(stock.map((s) => [s.allocation_id, [n(s.hmi), n(s.wh), n(s.t1), n(s.transit), n(s.t1transit)]]));
  const coverBy = new Map<string, { q: (number | null)[]; r: (string | null)[] }>();
  for (const c of cover) {
    const e = coverBy.get(c.allocation_id) ?? { q: Array(FG_DAYS).fill(null), r: Array(FG_DAYS).fill(null) };
    if (c.day_offset < FG_DAYS) { e.q[c.day_offset] = n(c.coverage_qty); e.r[c.day_offset] = c.remarks; }
    coverBy.set(c.allocation_id, e);
  }
  const updBy = new Map(updated.map((u) => [u.allocation_id, u.at.toISOString()]));

  return base.map((r) => {
    const p = planBy.get(r.allocation_id) ?? Array(FG_DAYS).fill(null);
    const c = coverBy.get(r.allocation_id);
    return {
      allocationId: r.allocation_id,
      planLineId: r.plan_line_id,
      plantCode: r.plant_code,
      shopName: r.shop_name,
      materialNumber: r.material_number,
      materialName: r.material_name,
      plan: p,
      threeDay: (p[0] ?? 0) + (p[1] ?? 0) + (p[2] ?? 0),
      fourHour: slotBy.get(r.allocation_id) ?? (p[0] === null ? null : Math.ceil(p[0] / 6)),
      stock: stockBy.get(r.allocation_id) ?? Array(STOCK_FIELDS.length).fill(null),
      cover: c?.q ?? Array(FG_DAYS).fill(null),
      remarks: c?.r ?? Array(FG_DAYS).fill(null),
      updatedAt: updBy.get(r.allocation_id) ?? null,
    };
  });
}

/** Coverage days from the vendor's day-wise figures: whole days at or above plan, plus the share of the first short day. */
export function coverageDays(plan: (number | null)[], cover: (number | null)[]): number | null {
  if (cover.every((c) => c === null)) return null;
  let days = 0;
  for (let k = 0; k < plan.length; k++) {
    const req = plan[k], q = cover[k];
    if (q === null) break;
    if (req === null || req === 0 || q >= req) { days += 1; continue; }
    days += q / req;
    break;
  }
  return Math.round(days * 100) / 100;
}

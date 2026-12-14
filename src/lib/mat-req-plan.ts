import "server-only";
import { prisma } from "@/lib/db";

export const REQ_DAYS = 15; // D+0 .. D+14

export type MatReqRow = {
  allocationId: string;
  plantCode: string;
  shopName: string;
  materialNumber: string;
  materialName: string;
  partType: "LP" | "KD";
  plan: (number | null)[];        // production plan requirement D+0..D+14 (used to prefill)
  closing: number | null;         // today's latest saved closing stock of yesterday
  wip: number | null;
  required: (number | null)[] | null; // today's latest saved required qty D+0..D+14
  savedAt: string | null;         // ISO
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** 3-day plan = closing stock of yesterday + WIP + D + D+1 + D+2 required qty. */
export function threeDayPlan(closing: number | null, wip: number | null, req: (number | null)[]) {
  return (closing ?? 0) + (wip ?? 0) + (req[0] ?? 0) + (req[1] ?? 0) + (req[2] ?? 0);
}

/** One line per allocated material, with the plan requirement and the vendor's latest values for the day. */
export async function matReqRows(vendorId: string, date: string): Promise<MatReqRow[]> {
  const [base, plan, saved] = await Promise.all([
    prisma.$queryRaw<{ allocation_id: string; plant_code: string; shop_name: string; material_number: string; material_name: string; material_type: string }[]>`
      SELECT a.allocation_id, p.plant_code, sh.shop_name, m.material_number, m.material_name, m.material_type
      FROM core.vendor_material_allocation a
      JOIN core.material m ON m.material_id = a.material_id AND m.material_type IN ('FG','KD')
      JOIN core.shop sh ON sh.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = sh.plant_id
      WHERE a.vendor_id = ${vendorId}::uuid AND a.status = 'ACTIVE'
        AND a.effective_from <= ${date}::date AND (a.effective_to IS NULL OR a.effective_to >= ${date}::date)
      ORDER BY p.plant_code, sh.shop_name, m.material_number`,
    prisma.$queryRaw<{ allocation_id: string; k: number; q: unknown }[]>`
      SELECT l.allocation_id, (l.requirement_date - ${date}::date) AS k, sum(l.requirement_qty) AS q
      FROM planning.production_plan_line l
      JOIN planning.production_plan_version v ON v.plan_version_id = l.plan_version_id AND v.status = 'ACTIVE'
      JOIN core.vendor_material_allocation a ON a.allocation_id = l.allocation_id AND a.vendor_id = ${vendorId}::uuid
      WHERE l.requirement_date BETWEEN ${date}::date AND ${date}::date + ${REQ_DAYS - 1}::int
      GROUP BY 1, 2`,
    prisma.$queryRaw<{ allocation_id: string; closing: unknown; wip: unknown; req: unknown[]; at: Date }[]>`
      SELECT DISTINCT ON (x.allocation_id) x.allocation_id, x.closing_stock_qty AS closing, x.wip_qty AS wip,
             x.required_qty AS req, s.submitted_at AS at
      FROM vendor_ops.material_requirement_plan_line x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ${vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY x.allocation_id, s.version_no DESC`,
  ]);
  const planBy = new Map<string, (number | null)[]>();
  for (const p of plan) {
    const arr = planBy.get(p.allocation_id) ?? Array(REQ_DAYS).fill(null);
    arr[Number(p.k)] = n(p.q);
    planBy.set(p.allocation_id, arr);
  }
  const savedBy = new Map(saved.map((s) => [s.allocation_id, s]));
  return base.map((b) => {
    const s = savedBy.get(b.allocation_id);
    return {
      allocationId: b.allocation_id, plantCode: b.plant_code, shopName: b.shop_name,
      materialNumber: b.material_number, materialName: b.material_name, partType: b.material_type === "KD" ? "KD" : "LP",
      plan: planBy.get(b.allocation_id) ?? Array(REQ_DAYS).fill(null),
      closing: s ? n(s.closing) : null, wip: s ? n(s.wip) : null,
      required: s ? s.req.map(n) : null,
      savedAt: s ? s.at.toISOString() : null,
    };
  });
}

/** The parts of a 3-day plan: closing stock, WIP, D, D+1, D+2 (closing and WIP are null until the vendor saves a plan). */
export type ThreeDayParts = [number | null, number | null, number | null, number | null, number | null];

/** 3-day plan from the vendor's saved plan for the day, else from the production plan (D + D+1 + D+2). */
export function threeDayOf(saved: { total: number; parts: ThreeDayParts } | undefined, plan: (number | null)[]) {
  if (saved) return saved;
  const parts: ThreeDayParts = [null, null, plan[0] ?? null, plan[1] ?? null, plan[2] ?? null];
  return { total: (plan[0] ?? 0) + (plan[1] ?? 0) + (plan[2] ?? 0), parts };
}

/** Today's saved 3-day plan per allocation (from the Daily Material Requirement Plan), if the vendor has saved one. */
export async function savedThreeDayPlans(vendorId: string, date: string): Promise<Map<string, { total: number; parts: ThreeDayParts }>> {
  const rows = await prisma.$queryRaw<{ allocation_id: string; q: unknown; c: unknown; w: unknown; d0: unknown; d1: unknown; d2: unknown }[]>`
    SELECT DISTINCT ON (x.allocation_id) x.allocation_id, (COALESCE(x.closing_stock_qty, 0) + COALESCE(x.wip_qty, 0) + COALESCE(x.required_qty[1], 0) + COALESCE(x.required_qty[2], 0) + COALESCE(x.required_qty[3], 0)) AS q,
           x.closing_stock_qty AS c, x.wip_qty AS w, x.required_qty[1] AS d0, x.required_qty[2] AS d1, x.required_qty[3] AS d2
    FROM vendor_ops.material_requirement_plan_line x
    JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
    WHERE s.vendor_id = ${vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
    ORDER BY x.allocation_id, s.version_no DESC`;
  return new Map(rows.map((r) => [r.allocation_id, { total: Number(r.q), parts: [n(r.c), n(r.w), n(r.d0), n(r.d1), n(r.d2)] as ThreeDayParts }]));
}

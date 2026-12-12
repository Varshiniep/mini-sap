import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

export type FgRow = {
  allocation_id: string;
  allocation_code: string;
  material_number: string;
  material_name: string;
  plant_code: string;
  shop_name: string;
  plan_line_id: string | null;
  plan_code: string | null;
  plan_version_no: number | null;
  d0_qty: Prisma.Decimal | null;
  d1_qty: Prisma.Decimal | null;
  d2_qty: Prisma.Decimal | null;
  three_day_qty: Prisma.Decimal | null;
};

/** The vendor's FG allocations with the plan identity for the reporting date pre-filled. */
export async function fgRows(vendorId: string, date: string, type: "FG" | "KD" = "FG") {
  return prisma.$queryRaw<FgRow[]>`
    SELECT a.allocation_id, a.allocation_code, m.material_number, m.material_name, p.plant_code, s.shop_name,
           f.plan_line_id, f.plan_code, f.plan_version_no, f.d0_qty, f.d1_qty, f.d2_qty, f.three_day_qty
    FROM core.vendor_material_allocation a
    JOIN core.material m ON m.material_id = a.material_id AND m.material_type = ${type}
    JOIN core.shop s ON s.shop_id = a.shop_id
    JOIN core.plant p ON p.plant_id = s.plant_id
    LEFT JOIN reporting.fact_plan_requirement f
      ON f.allocation_id = a.allocation_id AND f.is_active_version AND f.requirement_date = ${date}::date
    WHERE a.vendor_id = ${vendorId}::uuid AND a.status = 'ACTIVE'
      AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
    ORDER BY p.plant_code, s.shop_code, m.material_number`;
}

/** Latest submitted row per key for a module/day: "current position" (blueprint 8.4). */
export async function latestToday<T>(table: "fg_stock_position" | "fg_coverage_detail" | "kd_stock_position" | "l2_stock_position", key: "allocation_id" | "mapping_id", vendorId: string, date: string) {
  const sql = Prisma.sql`
    SELECT DISTINCT ON (x.${Prisma.raw(key)}) x.*, s.version_no, s.submitted_at, s.is_late
    FROM vendor_ops.${Prisma.raw(table)} x
    JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
    WHERE s.vendor_id = ${vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
    ORDER BY x.${Prisma.raw(key)}, s.version_no DESC`;
  const rows = await prisma.$queryRaw<(T & { submitted_at: Date; version_no: number })[]>(sql);
  return new Map(rows.map((r) => [(r as Record<string, unknown>)[key] as string, r]));
}

export type L2Map = {
  mapping_id: string;
  mapping_code: string;
  plant_code: string;
  shop_name: string;
  fg_number: string;
  fg_name: string;
  l2_number: string;
  l2_name: string;
  sub_vendor_code: string;
  sub_vendor_name: string;
  location: string | null;
  source_type: string;
  usage_qty_per_fg: Prisma.Decimal;
  vendor_fg_part_number: string | null;
  plan_line_id: string | null;
  three_day_qty: Prisma.Decimal | null;
};

/** Active FG-to-L2 mappings with the parent FG's plan line for the day (blueprint 8.6/8.7). */
export async function l2Mappings(vendorId: string, date: string) {
  return prisma.$queryRaw<L2Map[]>`
    SELECT mp.mapping_id, mp.mapping_code, p.plant_code, s.shop_name, fm.material_number AS fg_number, fm.material_name AS fg_name,
           lm.material_number AS l2_number, lm.material_name AS l2_name, sv.sub_vendor_code, sv.sub_vendor_name,
           COALESCE(mp.location, sv.location) AS location, mp.source_type, mp.usage_qty_per_fg, mp.vendor_fg_part_number,
           f.plan_line_id, f.three_day_qty
    FROM core.fg_l2_mapping mp
    JOIN core.vendor_material_allocation a ON a.allocation_id = mp.fg_allocation_id
    JOIN core.material fm ON fm.material_id = a.material_id
    JOIN core.material lm ON lm.material_id = mp.l2_material_id
    JOIN core.sub_vendor sv ON sv.sub_vendor_id = mp.sub_vendor_id
    JOIN core.shop s ON s.shop_id = a.shop_id
    JOIN core.plant p ON p.plant_id = s.plant_id
    LEFT JOIN reporting.fact_plan_requirement f ON f.allocation_id = a.allocation_id AND f.is_active_version AND f.requirement_date = ${date}::date
    WHERE mp.vendor_id = ${vendorId}::uuid AND mp.status = 'ACTIVE' AND a.status = 'ACTIVE'
      AND ${date}::date BETWEEN mp.effective_from AND COALESCE(mp.effective_to, 'infinity'::date)
    ORDER BY fm.material_number, lm.material_number`;
}

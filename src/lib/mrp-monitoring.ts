import "server-only";
import { prisma } from "@/lib/db";

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export type L2MonitorRow = {
  mappingId: string; vendorCode: string; vendorName: string; plantCode: string; shopName: string;
  fgNumber: string; fgName: string; vendorFgPart: string | null; l2Number: string; l2Name: string; usage: number;
  subVendor: string; location: string | null; source: string;
  req: number | null; avail: number | null; transit: number | null; expDate: Date | null; expQty: number | null;
  days: number | null; remarks: string | null; updatedAt: Date | null; entryDate: Date | null;
  critical: boolean;
};

/**
 * Every L2 line as the vendors entered it: the latest entry on or before the date (so a
 * Sunday or holiday shows the last working day), with mappings never entered left blank.
 */
export async function l2MonitorRows(vendorIds: string[], date: string): Promise<L2MonitorRow[]> {
  if (!vendorIds.length) return [];
  const rows = await prisma.$queryRaw<{
    mapping_id: string; vendor_code: string; vendor_name: string; plant_code: string; shop_name: string;
    fg_number: string; fg_name: string; vendor_fg_part_number: string | null; l2_number: string; l2_name: string; usage_qty_per_fg: unknown;
    sub_vendor_name: string; location: string | null; source_type: string;
    required_qty: unknown; available_stock_qty: unknown; transit_qty: unknown; expected_replenishment_date: Date | null;
    expected_replenishment_qty: unknown; vendor_reported_coverage_days: unknown; remarks: string | null; at: Date | null; entry_date: Date | null;
  }[]>`
    SELECT mp.mapping_id, v.vendor_code, v.vendor_name, p.plant_code, sh.shop_name,
           fm.material_number AS fg_number, fm.material_name AS fg_name, mp.vendor_fg_part_number,
           lm.material_number AS l2_number, lm.material_name AS l2_name, mp.usage_qty_per_fg,
           sv.sub_vendor_name, COALESCE(mp.location, sv.location) AS location, mp.source_type,
           x.required_qty, x.available_stock_qty, x.transit_qty, x.expected_replenishment_date, x.expected_replenishment_qty,
           x.vendor_reported_coverage_days, x.remarks, x.at, x.entry_date
    FROM core.fg_l2_mapping mp
    JOIN core.vendor v ON v.vendor_id = mp.vendor_id
    JOIN core.vendor_material_allocation a ON a.allocation_id = mp.fg_allocation_id
    JOIN core.material fm ON fm.material_id = a.material_id
    JOIN core.material lm ON lm.material_id = mp.l2_material_id
    JOIN core.sub_vendor sv ON sv.sub_vendor_id = mp.sub_vendor_id
    JOIN core.shop sh ON sh.shop_id = a.shop_id
    JOIN core.plant p ON p.plant_id = sh.plant_id
    LEFT JOIN LATERAL (
      SELECT l.*, s.submitted_at AS at, s.reporting_date AS entry_date FROM vendor_ops.l2_stock_position l
      JOIN vendor_ops.vendor_submission s ON s.submission_id = l.submission_id
      WHERE l.mapping_id = mp.mapping_id AND s.reporting_date <= ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.reporting_date DESC, s.version_no DESC LIMIT 1) x ON TRUE
    WHERE mp.vendor_id = ANY(${vendorIds}::uuid[]) AND mp.status = 'ACTIVE' AND a.status = 'ACTIVE'
      AND ${date}::date BETWEEN mp.effective_from AND COALESCE(mp.effective_to, 'infinity'::date)
    ORDER BY v.vendor_code, fm.material_number, lm.material_number`;
  return rows.map((r) => {
    const req = n(r.required_qty), avail = n(r.available_stock_qty);
    return {
      mappingId: r.mapping_id, vendorCode: r.vendor_code, vendorName: r.vendor_name, plantCode: r.plant_code, shopName: r.shop_name,
      fgNumber: r.fg_number, fgName: r.fg_name, vendorFgPart: r.vendor_fg_part_number, l2Number: r.l2_number, l2Name: r.l2_name,
      usage: Number(r.usage_qty_per_fg), subVendor: r.sub_vendor_name, location: r.location, source: r.source_type,
      req, avail, transit: n(r.transit_qty), expDate: r.expected_replenishment_date, expQty: n(r.expected_replenishment_qty),
      days: n(r.vendor_reported_coverage_days), remarks: r.remarks, updatedAt: r.at, entryDate: r.entry_date,
      // Critical: the stock on hand does not cover what is required.
      critical: req !== null && avail !== null && avail < req,
    };
  });
}

export type KdMonitorRow = {
  id: string; vendorCode: string; vendorName: string; modelCode: string; plantCode: string;
  endName: string; endNumber: string; subName: string; subNumber: string | null; subSource: string;
  origin: string; transitDays: number; route: string | null;
  stock: number | null; days: number | null; inTransit: number | null; eta: Date[]; remarks: string | null;
  week: Date | null; updatedAt: Date | null;
};

/** KD sub-part lines exactly as the vendors entered them, from the latest weekly update on or before the date. */
export async function kdMonitorRows(vendorIds: string[], date: string): Promise<KdMonitorRow[]> {
  if (!vendorIds.length) return [];
  const rows = await prisma.$queryRaw<{
    id: string; vendor_code: string; vendor_name: string; model_code: string; plant_code: string; end_name: string; end_number: string;
    sub_name: string; sub_number: string | null; sub_source: string; origin: string; transit_days: number; route: string | null;
    stock: unknown; days: number | null; transit: unknown; eta: Date[] | null; remarks: string | null; week: Date | null; at: Date | null;
  }[]>`
    SELECT k.kd_subpart_id AS id, v.vendor_code, v.vendor_name, k.model_code, pt.plant_code, m.material_name AS end_name, m.material_number AS end_number,
           k.sub_part_name AS sub_name, k.sub_part_number AS sub_number, k.sub_part_source AS sub_source, k.origin_country AS origin,
           k.transit_days, k.route, t.stock_qty AS stock, t.coverage_days AS days, t.in_transit_qty AS transit, t.eta_dates AS eta,
           t.remarks, t.week, t.at
    FROM core.vendor_kd_subpart k
    JOIN core.vendor v ON v.vendor_id = k.vendor_id
    JOIN core.vendor_material_allocation a ON a.allocation_id = k.end_allocation_id
    JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'KD'
    JOIN core.shop sh ON sh.shop_id = a.shop_id JOIN core.plant pt ON pt.plant_id = sh.plant_id
    LEFT JOIN LATERAL (
      SELECT x.*, s.reporting_date AS week, s.submitted_at AS at FROM vendor_ops.kd_subpart_stock x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE x.kd_subpart_id = k.kd_subpart_id AND s.reporting_date <= ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.reporting_date DESC, s.version_no DESC LIMIT 1) t ON TRUE
    WHERE k.vendor_id = ANY(${vendorIds}::uuid[]) AND k.status = 'ACTIVE' AND a.status = 'ACTIVE'
    ORDER BY v.vendor_code, m.material_number, k.created_at, k.sub_part_name`;
  return rows.map((r) => ({
    id: r.id, vendorCode: r.vendor_code, vendorName: r.vendor_name, modelCode: r.model_code, plantCode: r.plant_code,
    endName: r.end_name, endNumber: r.end_number, subName: r.sub_name, subNumber: r.sub_number, subSource: r.sub_source,
    origin: r.origin, transitDays: r.transit_days, route: r.route,
    stock: n(r.stock), days: r.days, inTransit: n(r.transit), eta: r.eta ?? [], remarks: r.remarks, week: r.week, updatedAt: r.at,
  }));
}

/** KD vendors among the given ones (vendors with at least one active KD part). */
export async function kdVendorIds(vendorIds: string[]): Promise<Set<string>> {
  if (!vendorIds.length) return new Set();
  const rows = await prisma.$queryRaw<{ vendor_id: string }[]>`
    SELECT DISTINCT a.vendor_id FROM core.vendor_material_allocation a
    JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'KD'
    WHERE a.vendor_id = ANY(${vendorIds}::uuid[]) AND a.status = 'ACTIVE'`;
  return new Set(rows.map((r) => r.vendor_id));
}

/** KD colour bands (norm 35-45 days): under 35 red, 35-40 orange, 41-45 yellow, above 45 green. */
export const kdBand = (d: number) => (d < 35 ? "RED" : d <= 40 ? "ORANGE" : d <= 45 ? "YELLOW" : "GREEN");

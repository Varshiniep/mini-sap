import "server-only";
import { prisma } from "@/lib/db";

export type KdLine = {
  id: string;
  modelCode: string;
  vendorName: string;
  endName: string;
  endSource: string;       // LP for FG end items, KD for KD end items
  endNumber: string;
  subName: string;
  subNumber: string | null;
  subSource: string;
  origin: string;
  transitDays: number;
  route: string | null;
  stock: number | null;
  days: number | null;
  transit: number | null;
  eta: string[];           // yyyy-mm-dd
  remarks: string | null;
  savedAt: string | null;  // last save (any day), ISO
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The vendor's KD sub-part lines with today's latest figures. */
export async function kdLines(vendorId: string, date: string): Promise<KdLine[]> {
  const rows = await prisma.$queryRaw<{
    id: string; model_code: string; vendor_name: string; end_name: string; end_type: string; end_number: string;
    sub_name: string; sub_number: string | null; sub_source: string; origin: string; transit_days: number; route: string | null;
    stock: unknown; days: number | null; transit: unknown; eta: Date[] | null; remarks: string | null; saved_at: Date | null;
  }[]>`
    SELECT k.kd_subpart_id AS id, k.model_code, v.vendor_name, m.material_name AS end_name, m.material_type AS end_type,
           m.material_number AS end_number, k.sub_part_name AS sub_name, k.sub_part_number AS sub_number,
           k.sub_part_source AS sub_source, k.origin_country AS origin, k.transit_days, k.route,
           t.stock_qty AS stock, t.coverage_days AS days, t.in_transit_qty AS transit, t.eta_dates AS eta, t.remarks,
           (SELECT max(s2.submitted_at) FROM vendor_ops.kd_subpart_stock x2
              JOIN vendor_ops.vendor_submission s2 ON s2.submission_id = x2.submission_id
             WHERE x2.kd_subpart_id = k.kd_subpart_id AND s2.status IN ('SUBMITTED','VALIDATED')) AS saved_at
    FROM core.vendor_kd_subpart k
    JOIN core.vendor v ON v.vendor_id = k.vendor_id
    JOIN core.vendor_material_allocation a ON a.allocation_id = k.end_allocation_id
    JOIN core.material m ON m.material_id = a.material_id
    LEFT JOIN LATERAL (
      SELECT x.* FROM vendor_ops.kd_subpart_stock x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE x.kd_subpart_id = k.kd_subpart_id AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY s.version_no DESC LIMIT 1) t ON TRUE
    WHERE k.vendor_id = ${vendorId}::uuid AND k.status = 'ACTIVE' AND a.status = 'ACTIVE'
    ORDER BY m.material_number, k.created_at, k.sub_part_name`;
  return rows.map((r) => ({
    id: r.id, modelCode: r.model_code, vendorName: r.vendor_name, endName: r.end_name,
    endSource: r.end_type === "KD" ? "KD" : "LP", endNumber: r.end_number, subName: r.sub_name, subNumber: r.sub_number,
    subSource: r.sub_source, origin: r.origin, transitDays: r.transit_days, route: r.route,
    stock: n(r.stock), days: r.days, transit: n(r.transit),
    eta: (r.eta ?? []).map((d) => d.toISOString().slice(0, 10)), remarks: r.remarks,
    savedAt: r.saved_at ? r.saved_at.toISOString() : null,
  }));
}

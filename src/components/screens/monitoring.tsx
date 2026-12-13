import { prisma } from "@/lib/db";
import { DataTable, HeatBadge, Badge } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";

// MRP monitoring tables. Every query is limited to the vendor IDs the caller passes in,
// which come from lib/scope.visibleVendorIds (an MRP sees only assigned vendors).

const ids = (v: string[]) => v;

export type FgMonRow = {
  allocation_id: string; vendor_code: string; material_number: string; material_name: string; plant_code: string; shop_name: string;
  hmi_stock_qty: unknown; vendor_warehouse_stock_qty: unknown; t1_vendor_stock_qty: unknown; vendor_transit_qty: unknown; wip_qty: unknown;
  submitted_at: Date | null; is_late: boolean | null; coverage_days: unknown; d2_qty: unknown; d3_qty: unknown; three_day_qty: unknown;
  colour: string | null; reason: string | null;
};

export async function fgMonitoring(vendorIds: string[], date: string) {
  if (!vendorIds.length) return [];
  return prisma.$queryRaw<FgMonRow[]>`
    SELECT a.allocation_id, v.vendor_code, m.material_number, m.material_name, ds.plant_code, ds.shop_name,
           f.hmi_stock_qty, f.vendor_warehouse_stock_qty, f.t1_vendor_stock_qty, f.vendor_transit_qty, f.wip_qty,
           f.submitted_at, f.is_late, c.vendor_reported_coverage_days AS coverage_days,
           c.d_plus_2_coverage_qty AS d2_qty, c.d_plus_3_coverage_qty AS d3_qty, pr.three_day_qty,
           rk.heatmap_colour AS colour, rk.reason
    FROM core.vendor_material_allocation a
    JOIN core.vendor v ON v.vendor_id = a.vendor_id
    JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'FG'
    JOIN reporting.dim_shop ds ON ds.shop_id = a.shop_id
    LEFT JOIN reporting.fact_fg_stock f ON f.allocation_id = a.allocation_id AND f.reporting_date = ${date}::date AND f.is_latest_of_day
    LEFT JOIN reporting.fact_fg_coverage c ON c.allocation_id = a.allocation_id AND c.reporting_date = ${date}::date AND c.is_latest_of_day
    LEFT JOIN reporting.fact_plan_requirement pr ON pr.allocation_id = a.allocation_id AND pr.is_active_version AND pr.requirement_date = ${date}::date
    LEFT JOIN reporting.fact_risk rk ON rk.allocation_id = a.allocation_id AND rk.risk_category = 'FG_COVERAGE' AND rk.reporting_date = ${date}::date AND rk.is_latest_of_day
    WHERE a.vendor_id = ANY(${ids(vendorIds)}::uuid[]) AND a.status = 'ACTIVE'
      AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
    ORDER BY rk.risk_severity DESC NULLS FIRST, v.vendor_code, ds.plant_code, m.material_number`;
}

export function FgMonitoringTable({ rows }: { rows: FgMonRow[] }) {
  return (
    <DataTable rows={rows} rowKey={(r) => r.allocation_id} empty="No FG parts." columns={[
      { key: "v", header: "Vendor", cell: (r) => r.vendor_code },
      { key: "p", header: "Plant / shop", cell: (r) => `${r.plant_code} ${r.shop_name}` },
      { key: "m", header: "Material", cell: (r) => <span><span className="font-mono text-xs">{r.material_number}</span> {r.material_name}</span> },
      { key: "req", header: "3-day plan", align: "right", cell: (r) => fmtQty(r.three_day_qty) },
      { key: "hmi", header: "HMI stock", align: "right", cell: (r) => fmtQty(r.hmi_stock_qty) },
      { key: "wh", header: "Vendor WH", align: "right", cell: (r) => fmtQty(r.vendor_warehouse_stock_qty) },
      { key: "t1", header: "T1 stock", align: "right", cell: (r) => fmtQty(r.t1_vendor_stock_qty) },
      { key: "tr", header: "Transit", align: "right", cell: (r) => fmtQty(r.vendor_transit_qty) },
      { key: "wip", header: "WIP", align: "right", cell: (r) => fmtQty(r.wip_qty) },
      { key: "cd", header: "Coverage (days)", align: "right", cell: (r) => fmtQty(r.coverage_days) },
      { key: "c", header: "Coverage colour", cell: (r) => <span title={r.reason ?? ""}><HeatBadge colour={r.colour} /></span> },
      { key: "at", header: "Updated", cell: (r) => r.submitted_at ? <span>{fmtDateTime(r.submitted_at)}{r.is_late && <> <Badge tone="yellow">late</Badge></>}</span> : <Badge tone="grey">not reported</Badge> },
    ]} />
  );
}

export type L2MonRow = {
  mapping_id: string; vendor_code: string; fg_number: string; l2_number: string; l2_name: string; sub_vendor_code: string; source_type: string;
  required_qty: unknown; available_stock_qty: unknown; transit_qty: unknown; shortage_qty: unknown; expected_replenishment_date: Date | null;
  submitted_at: Date | null; colour: string | null; reason: string | null;
};

export async function l2Monitoring(vendorIds: string[], date: string) {
  if (!vendorIds.length) return [];
  return prisma.$queryRaw<L2MonRow[]>`
    SELECT mp.mapping_id, v.vendor_code, fm.material_number AS fg_number, lm.material_number AS l2_number, lm.material_name AS l2_name,
           sv.sub_vendor_code, mp.source_type, l.required_qty, l.available_stock_qty, l.transit_qty, l.shortage_qty,
           l.expected_replenishment_date, l.submitted_at, rk.heatmap_colour AS colour, rk.reason
    FROM core.fg_l2_mapping mp
    JOIN core.vendor v ON v.vendor_id = mp.vendor_id
    JOIN core.vendor_material_allocation a ON a.allocation_id = mp.fg_allocation_id
    JOIN core.material fm ON fm.material_id = a.material_id
    JOIN core.material lm ON lm.material_id = mp.l2_material_id
    JOIN core.sub_vendor sv ON sv.sub_vendor_id = mp.sub_vendor_id
    LEFT JOIN reporting.fact_l2_stock l ON l.mapping_id = mp.mapping_id AND l.reporting_date = ${date}::date AND l.is_latest_of_day
    LEFT JOIN reporting.fact_risk rk ON rk.mapping_id = mp.mapping_id AND rk.risk_category = 'L2' AND rk.reporting_date = ${date}::date AND rk.is_latest_of_day
    WHERE mp.vendor_id = ANY(${ids(vendorIds)}::uuid[]) AND mp.status = 'ACTIVE'
      AND ${date}::date BETWEEN mp.effective_from AND COALESCE(mp.effective_to, 'infinity'::date)
    ORDER BY rk.risk_severity DESC NULLS FIRST, v.vendor_code, fm.material_number, lm.material_number`;
}

export function L2MonitoringTable({ rows }: { rows: L2MonRow[] }) {
  return (
    <DataTable rows={rows} rowKey={(r) => r.mapping_id} empty="No FG-to-L2 mappings." columns={[
      { key: "v", header: "Vendor", cell: (r) => r.vendor_code },
      { key: "fg", header: "FG", cell: (r) => <span className="font-mono text-xs">{r.fg_number}</span> },
      { key: "l2", header: "L2 sub-part", cell: (r) => <span><span className="font-mono text-xs">{r.l2_number}</span> {r.l2_name}</span> },
      { key: "sv", header: "Sub-vendor", cell: (r) => `${r.sub_vendor_code} (${r.source_type.toLowerCase()})` },
      { key: "req", header: "Required", align: "right", cell: (r) => fmtQty(r.required_qty) },
      { key: "av", header: "Available", align: "right", cell: (r) => fmtQty(r.available_stock_qty) },
      { key: "tr", header: "Transit", align: "right", cell: (r) => fmtQty(r.transit_qty) },
      { key: "sh", header: "Shortage", align: "right", cell: (r) => Number(r.shortage_qty) > 0 ? <span className="font-semibold text-red-700">{fmtQty(r.shortage_qty)}</span> : fmtQty(r.shortage_qty) },
      { key: "rep", header: "Replenishment", cell: (r) => fmtDate(r.expected_replenishment_date) },
      { key: "c", header: "Colour", cell: (r) => <span title={r.reason ?? ""}><HeatBadge colour={r.colour} /></span> },
      { key: "at", header: "Updated", cell: (r) => r.submitted_at ? fmtDateTime(r.submitted_at) : <Badge tone="grey">not reported</Badge> },
    ]} />
  );
}

export type KdMonRow = {
  allocation_id: string; vendor_code: string; material_number: string; material_name: string; plant_code: string;
  available_kd_stock_qty: unknown; transit_qty: unknown; required_qty: unknown; coverage_days: unknown; kd_date: Date | null;
  colour: string | null; reason: string | null;
};

/** KD is a weekly (Monday) update, so the latest report in the 7 days up to the date is shown. */
export async function kdMonitoring(vendorIds: string[], date: string) {
  if (!vendorIds.length) return [];
  return prisma.$queryRaw<KdMonRow[]>`
    SELECT a.allocation_id, v.vendor_code, m.material_number, m.material_name, ds.plant_code,
           k.available_kd_stock_qty, k.transit_qty, k.required_qty, k.vendor_reported_coverage_days AS coverage_days, k.reporting_date AS kd_date,
           rk.heatmap_colour AS colour, rk.reason
    FROM core.vendor_material_allocation a
    JOIN core.vendor v ON v.vendor_id = a.vendor_id
    JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'KD'
    JOIN reporting.dim_shop ds ON ds.shop_id = a.shop_id
    LEFT JOIN LATERAL (
      SELECT * FROM reporting.fact_kd_stock k WHERE k.allocation_id = a.allocation_id AND k.is_latest_of_day
         AND k.reporting_date BETWEEN ${date}::date - 6 AND ${date}::date ORDER BY k.reporting_date DESC LIMIT 1) k ON TRUE
    LEFT JOIN reporting.fact_risk rk ON rk.allocation_id = a.allocation_id AND rk.risk_category = 'KD' AND rk.reporting_date = ${date}::date AND rk.is_latest_of_day
    WHERE a.vendor_id = ANY(${ids(vendorIds)}::uuid[]) AND a.status = 'ACTIVE'
      AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
    ORDER BY rk.risk_severity DESC NULLS FIRST, v.vendor_code, m.material_number`;
}

export function KdMonitoringTable({ rows }: { rows: KdMonRow[] }) {
  return (
    <DataTable rows={rows} rowKey={(r) => r.allocation_id} empty="No KD parts for these vendors." columns={[
      { key: "v", header: "Vendor", cell: (r) => r.vendor_code },
      { key: "p", header: "Plant", cell: (r) => r.plant_code },
      { key: "m", header: "KD part", cell: (r) => <span><span className="font-mono text-xs">{r.material_number}</span> {r.material_name}</span> },
      { key: "av", header: "Available", align: "right", cell: (r) => fmtQty(r.available_kd_stock_qty) },
      { key: "tr", header: "Transit", align: "right", cell: (r) => fmtQty(r.transit_qty) },
      { key: "req", header: "Required", align: "right", cell: (r) => fmtQty(r.required_qty) },
      { key: "cd", header: "Coverage (days)", align: "right", cell: (r) => fmtQty(r.coverage_days) },
      { key: "c", header: "Colour (45 / 35)", cell: (r) => <span title={r.reason ?? ""}><HeatBadge colour={r.colour} /></span> },
      { key: "d", header: "Reported on", cell: (r) => r.kd_date ? fmtDate(r.kd_date) : <Badge tone="grey">not reported</Badge> },
    ]} />
  );
}

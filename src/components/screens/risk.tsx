import Link from "next/link";
import { prisma } from "@/lib/db";
import { DataTable, HeatBadge, Dot, HEAT_MEANING } from "@/components/ui";
import { fmtDateTime, fmtQty } from "@/lib/format";
import { ChecklistStatusBadge } from "@/components/screens/checklist";

// Heatmap built from reporting.fact_risk (latest assessment of the day).
// Colours: GREEN, YELLOW, ORANGE, RED; GREY = data missing or pending. No escalation here:
// only the daily checklist escalates. The heatmap is for monitoring.

export const RISK_CATEGORIES = ["FG_COVERAGE", "CRITICAL_HOURS", "STOCKOUT", "FG_STOCK", "ROLLING_PLAN", "L2", "KD"] as const;
/** The categories on the vendor heatmap grid, in the order the Chief MRP reads them. Overall comes from these. */
export const HEAT_COLUMNS = ["FG_COVERAGE", "CRITICAL_HOURS", "L2", "KD"] as const;
export const RISK_LABEL: Record<string, string> = {
  FG_COVERAGE: "FG coverage",
  CRITICAL_HOURS: "Critical hours",
  STOCKOUT: "Stock-out",
  FG_STOCK: "FG stock",
  ROLLING_PLAN: "Rolling plan",
  L2: "L2 sub-parts",
  KD: "KD parts",
};
const SEV_COLOUR = ["GREY", "GREEN", "YELLOW", "ORANGE", "RED"];
export const colourOf = (sev: number | null) => SEV_COLOUR[sev ?? 0] ?? "GREY";

type Cell = { sev: number | null; grey: number; n: number; reason: string | null; val?: number | null; atRisk?: number };

/** Hours or days as the D+N the planners use: under a day stays in hours. */
export function dPlus(days: number) {
  return days < 1 ? `${Math.round(days * 24)}h` : `D+${Math.floor(days)}`;
}

/**
 * The figure behind a risk, read from the assessment reason (or the lowest value for a vendor):
 * FG coverage, critical hours and KD as D+N, L2 as % of requirement, rolling plan as delayed slots.
 */
export function riskValue(category: string, reason: string | null | undefined, val?: number | null): string | null {
  const num = (re: RegExp) => { const m = reason?.match(re); return m ? Number(m[1]) : null; };
  if (category === "FG_COVERAGE") { const d = val ?? num(/overage ([0-9.]+) days/); return d === null ? null : dPlus(d); }
  if (category === "CRITICAL_HOURS") { const h = val ?? num(/overage ([0-9.]+) hours/); return h === null ? null : dPlus(h / 24); }
  if (category === "KD") { const d = val ?? num(/overage ([0-9.]+) days/); return d === null ? null : dPlus(d); }
  if (category === "L2") { const m = reason?.match(/available ([0-9.]+) vs required ([0-9.]+)/); return m && Number(m[2]) ? `${Math.round((100 * Number(m[1])) / Number(m[2]))}%` : null; }
  if (category === "ROLLING_PLAN") { const n = num(/([0-9]+) delayed/); return n ? `${n} late` : null; }
  return null;
}

export type VendorHeatRow = {
  vendor_id: string; vendor_code: string; vendor_name: string; mrp_code: string | null; checklist_status: string | null;
  cells: Record<string, Cell>; worst: number | null;
};

export async function vendorHeatmap(vendorIds: string[] | null, date: string, mrpId?: string | null) {
  if (vendorIds && vendorIds.length === 0) return [];
  const rows = await prisma.$queryRaw<{ vendor_id: string; vendor_code: string; vendor_name: string; mrp_code: string | null; checklist_status: string | null; risk_category: string | null; sev: number | null; grey: number; n: number; reason: string | null; val: number | null; at_risk: number }[]>`
    SELECT v.vendor_id, v.vendor_code, v.vendor_name, dv.current_mrp_code AS mrp_code, d.checklist_status,
           r.risk_category, max(r.risk_severity)::int AS sev,
           (count(*) FILTER (WHERE r.heatmap_colour = 'GREY'))::int AS grey, count(r.risk_assessment_id)::int AS n,
           (array_agg(r.reason ORDER BY r.risk_severity DESC NULLS LAST))[1] AS reason,
           min(NULLIF(substring(r.reason from 'overage ([0-9.]+) (?:days|hours)'), '')::numeric)::float8 AS val,
           (count(DISTINCT coalesce(r.allocation_id::text, r.risk_assessment_id::text)) FILTER (WHERE r.risk_severity >= 3))::int AS at_risk
    FROM core.vendor v
    JOIN reporting.dim_vendor dv ON dv.vendor_id = v.vendor_id
    LEFT JOIN compliance.vendor_daily_compliance d ON d.vendor_id = v.vendor_id AND d.reporting_date = ${date}::date
    LEFT JOIN reporting.fact_risk r ON r.vendor_id = v.vendor_id AND r.reporting_date = ${date}::date AND r.is_latest_of_day
    WHERE v.account_status = 'ACTIVE'
      AND (${vendorIds === null} OR v.vendor_id = ANY(${vendorIds ?? []}::uuid[]))
      AND (${!mrpId} OR dv.current_mrp_id = ${mrpId ?? null}::uuid)
    GROUP BY v.vendor_id, v.vendor_code, v.vendor_name, dv.current_mrp_code, d.checklist_status, r.risk_category
    ORDER BY v.vendor_code`;
  const out = new Map<string, VendorHeatRow>();
  for (const r of rows) {
    if (!out.has(r.vendor_id)) out.set(r.vendor_id, { vendor_id: r.vendor_id, vendor_code: r.vendor_code, vendor_name: r.vendor_name, mrp_code: r.mrp_code, checklist_status: r.checklist_status, cells: {}, worst: null });
    const v = out.get(r.vendor_id)!;
    if (r.risk_category) {
      v.cells[r.risk_category] = { sev: r.sev, grey: r.grey, n: r.n, reason: r.reason, val: r.val, atRisk: r.at_risk };
      if (r.sev != null && (v.worst == null || r.sev > v.worst)) v.worst = r.sev;
    }
  }
  return [...out.values()];
}

export function heatCounts(rows: VendorHeatRow[]) {
  const c: Record<string, number> = { GREEN: 0, YELLOW: 0, ORANGE: 0, RED: 0, GREY: 0 };
  for (const r of rows) c[colourOf(r.worst)]++;
  return c;
}

export function HeatLegend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
      {["GREEN", "YELLOW", "ORANGE", "RED", "GREY"].map((c) => (
        <span key={c} className="flex items-center gap-1"><Dot colour={c} />{HEAT_MEANING[c]}</span>
      ))}
      <span className="flex items-center gap-1 text-slate-400">KD: <Dot colour="GREEN" /> 45+ days <Dot colour="YELLOW" /> 35 to under 45 <Dot colour="RED" /> under 35</span>
    </div>
  );
}

/** Overall colour of a vendor from the categories shown on the grid. */
export function overallOf(r: VendorHeatRow): number | null {
  let w: number | null = null;
  for (const c of HEAT_COLUMNS) { const s = r.cells[c]?.sev; if (s != null && (w == null || s > w)) w = s; }
  return w;
}

/**
 * Vendor grid: FG coverage, critical hours, L2 sub-parts and KD parts, then the checklist and the overall colour.
 * Each cell shows the number of parts at risk and, in brackets, the lowest cover (D+N; L2 as % of requirement).
 */
export function VendorHeatmapGrid({ rows, hrefFor }: { rows: VendorHeatRow[]; hrefFor?: (r: VendorHeatRow) => string }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.vendor_id}
      empty="No vendors."
      columns={[
        { key: "v", header: "Vendor", cell: (r) => hrefFor ? <Link className="font-medium text-brand-600 hover:underline" href={hrefFor(r)}>{r.vendor_code} · {r.vendor_name}</Link> : `${r.vendor_code} · ${r.vendor_name}` },
        { key: "m", header: "MRP", cell: (r) => r.mrp_code },
        ...HEAT_COLUMNS.map((c) => ({
          key: c,
          header: RISK_LABEL[c],
          cell: (r: VendorHeatRow) => {
            const cell = r.cells[c];
            if (!cell) return <span className="text-xs text-slate-300">n/a</span>;
            const v = riskValue(c, cell.reason, cell.val);
            return <span title={cell.reason ?? ""}><HeatBadge colour={colourOf(cell.sev)}>{`${cell.atRisk ?? 0}${v ? ` (${v})` : ""}`}</HeatBadge></span>;
          },
        })),
        { key: "ck", header: "Checklist", cell: (r) => <ChecklistStatusBadge status={r.checklist_status} /> },
        { key: "w", header: "Overall", cell: (r) => <HeatBadge colour={colourOf(overallOf(r))} /> },
      ]}
    />
  );
}

export type PartRiskRow = {
  allocation_id: string; material_number: string; material_name: string; plant_code: string; shop_name: string;
  cells: Record<string, Cell>;
};

/** One vendor's parts, one cell per risk category (L2 rolls up the worst sub-part). */
export async function partHeatmap(vendorId: string, date: string) {
  const rows = await prisma.$queryRaw<{ allocation_id: string; material_number: string; material_name: string; plant_code: string; shop_name: string; risk_category: string; sev: number | null; grey: number; n: number; reason: string | null }[]>`
    SELECT r.allocation_id, m.material_number, m.material_name, ds.plant_code, ds.shop_name, r.risk_category,
           max(r.risk_severity)::int AS sev, (count(*) FILTER (WHERE r.heatmap_colour = 'GREY'))::int AS grey, count(*)::int AS n,
           (array_agg(r.reason ORDER BY r.risk_severity DESC NULLS LAST))[1] AS reason
    FROM reporting.fact_risk r
    JOIN reporting.dim_material m ON m.material_id = r.material_id
    JOIN reporting.dim_shop ds ON ds.shop_id = r.shop_id
    WHERE r.vendor_id = ${vendorId}::uuid AND r.reporting_date = ${date}::date AND r.is_latest_of_day AND r.allocation_id IS NOT NULL
    GROUP BY r.allocation_id, m.material_number, m.material_name, ds.plant_code, ds.shop_name, r.risk_category
    ORDER BY ds.plant_code, m.material_number`;
  const out = new Map<string, PartRiskRow>();
  for (const r of rows) {
    if (!out.has(r.allocation_id)) out.set(r.allocation_id, { allocation_id: r.allocation_id, material_number: r.material_number, material_name: r.material_name, plant_code: r.plant_code, shop_name: r.shop_name, cells: {} });
    out.get(r.allocation_id)!.cells[r.risk_category] = { sev: r.sev, grey: r.grey, n: r.n, reason: r.reason };
  }
  return [...out.values()];
}

export function PartHeatmapGrid({ rows }: { rows: PartRiskRow[] }) {
  const cats = RISK_CATEGORIES.filter((c) => rows.some((r) => r.cells[c]));
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.allocation_id}
      empty="No risk assessment for this day yet."
      columns={[
        { key: "p", header: "Plant / shop", cell: (r) => `${r.plant_code} ${r.shop_name}` },
        { key: "m", header: "Material", cell: (r) => <span><span className="font-mono text-xs">{r.material_number}</span> {r.material_name}</span> },
        ...cats.map((c) => ({
          key: c,
          header: RISK_LABEL[c],
          cell: (r: PartRiskRow) => {
            const cell = r.cells[c];
            if (!cell) return <span className="text-xs text-slate-300">n/a</span>;
            return (
              <div className="flex flex-col gap-0.5">
                <HeatBadge colour={colourOf(cell.sev)}>{riskValue(c, cell.reason)}</HeatBadge>
                <span className="max-w-56 truncate text-[11px] text-slate-500" title={cell.reason ?? ""}>{cell.reason}</span>
              </div>
            );
          },
        })),
      ]}
    />
  );
}

export type CoverageRow = {
  vendor_id: string; vendor_code: string; vendor_name: string; supplier_code: string | null; mrp_code: string | null;
  part_count: number; reported_material_count: number; missing_material_count: number;
  lowest_fg_coverage_days: unknown; kd_coverage_days: unknown; last_updated_at: Date | null; coverage_status: string;
};

/** Vendor stock coverage status (reporting.vw_vendor_lowest_fg_coverage). */
export async function coverageStatus(vendorIds: string[] | null, date: string) {
  if (vendorIds && vendorIds.length === 0) return [];
  return prisma.$queryRaw<CoverageRow[]>`
    SELECT c.vendor_id, c.vendor_code, c.vendor_name, c.supplier_code, dm.mrp_code,
           c.part_count::int, c.reported_material_count::int, c.missing_material_count::int,
           c.lowest_fg_coverage_days, c.kd_coverage_days, c.last_updated_at, c.coverage_status
    FROM reporting.vw_vendor_lowest_fg_coverage c
    LEFT JOIN reporting.dim_mrp dm ON dm.mrp_id = c.mrp_id
    WHERE c.reporting_date = ${date}::date AND (${vendorIds === null} OR c.vendor_id = ANY(${vendorIds ?? []}::uuid[]))
    ORDER BY c.lowest_fg_coverage_days NULLS FIRST, c.vendor_code`;
}

export function CoverageTable({ rows, hrefFor }: { rows: CoverageRow[]; hrefFor?: (r: CoverageRow) => string }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.vendor_id}
      empty="No coverage data for this day."
      columns={[
        { key: "s", header: "Supplier code", cell: (r) => r.supplier_code },
        { key: "v", header: "Vendor", cell: (r) => hrefFor ? <Link className="font-medium text-brand-600 hover:underline" href={hrefFor(r)}>{r.vendor_code} · {r.vendor_name}</Link> : `${r.vendor_code} · ${r.vendor_name}` },
        { key: "m", header: "MRP", cell: (r) => r.mrp_code },
        { key: "p", header: "Parts", align: "right", cell: (r) => r.part_count },
        { key: "rep", header: "Reported", align: "right", cell: (r) => r.reported_material_count },
        { key: "mis", header: "Missing", align: "right", cell: (r) => r.missing_material_count ? <span className="font-semibold text-red-700">{r.missing_material_count}</span> : 0 },
        { key: "low", header: "Lowest FG coverage (days)", align: "right", cell: (r) => fmtQty(r.lowest_fg_coverage_days) },
        { key: "kd", header: "KD coverage (days)", align: "right", cell: (r) => fmtQty(r.kd_coverage_days) },
        { key: "st", header: "Status", cell: (r) => <HeatBadge colour={r.coverage_status === "REPORTED" ? "GREEN" : r.coverage_status === "PARTIAL" ? "YELLOW" : "GREY"}>{r.coverage_status.toLowerCase()}</HeatBadge> },
        { key: "u", header: "Last updated", cell: (r) => fmtDateTime(r.last_updated_at) },
      ]}
    />
  );
}

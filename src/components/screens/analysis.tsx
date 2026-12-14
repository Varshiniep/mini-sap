import Link from "next/link";
import { prisma } from "@/lib/db";
import { DataTable, Badge } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export type PerfRow = {
  vendor_id: string; vendor_code: string; vendor_name: string; mrp_code: string | null; days: number;
  on_time: number; in_grace: number; after_grace: number; missed: number; stage1: number; stage2: number;
  avg_submit: string | null; red_points: number; red_heat_days: number; late_modules: number;
};

/** Vendor performance over a date range: checklist punctuality, alerts, red points, red heatmap days. */
export async function vendorPerformance(vendorIds: string[] | null, from: string, to: string) {
  if (vendorIds && vendorIds.length === 0) return [];
  return prisma.$queryRaw<PerfRow[]>`
    WITH d AS (
      SELECT d.* FROM compliance.vendor_daily_compliance d
      WHERE d.reporting_date BETWEEN ${from}::date AND ${to}::date
        AND (${vendorIds === null} OR d.vendor_id = ANY(${vendorIds ?? []}::uuid[]))
    ), esc AS (
      SELECT e.vendor_daily_compliance_id, bool_or(e.stage = 1 AND e.status = 'SENT') s1, bool_or(e.stage = 2 AND e.status = 'SENT') s2
      FROM compliance.escalation_event e JOIN d USING (vendor_daily_compliance_id) GROUP BY 1
    ), red AS (
      SELECT f.vendor_id, count(*) n FROM reporting.fact_checklist_response f
      WHERE f.reporting_date BETWEEN ${from}::date AND ${to}::date AND f.is_latest_of_day AND f.norm_indicator = 'RED'
        AND (${vendorIds === null} OR f.vendor_id = ANY(${vendorIds ?? []}::uuid[]))
      GROUP BY 1
    ), heat AS (
      SELECT vendor_id, count(DISTINCT reporting_date) n FROM reporting.fact_risk
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day AND heatmap_colour = 'RED'
        AND (${vendorIds === null} OR vendor_id = ANY(${vendorIds ?? []}::uuid[]))
      GROUP BY 1
    ), late AS (
      SELECT vendor_id, count(*) n FROM vendor_ops.vendor_submission
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND is_late AND module_code <> 'CHECKLIST'
        AND (${vendorIds === null} OR vendor_id = ANY(${vendorIds ?? []}::uuid[]))
      GROUP BY 1
    )
    SELECT v.vendor_id, v.vendor_code, v.vendor_name, dv.current_mrp_code AS mrp_code,
           count(d.*)::int AS days,
           (count(*) FILTER (WHERE d.checklist_status = 'COMPLETED_ON_TIME'))::int AS on_time,
           (count(*) FILTER (WHERE d.checklist_status = 'COMPLETED_IN_GRACE'))::int AS in_grace,
           (count(*) FILTER (WHERE d.checklist_status IN ('COMPLETED_AFTER_GRACE','COMPLETED_LATE')))::int AS after_grace,
           (count(*) FILTER (WHERE d.checklist_status = 'MISSED'))::int AS missed,
           (count(*) FILTER (WHERE esc.s1))::int AS stage1,
           (count(*) FILTER (WHERE esc.s2))::int AS stage2,
           to_char(avg((d.checklist_completed_at AT TIME ZONE 'Asia/Kolkata')::time), 'HH24:MI') AS avg_submit,
           COALESCE(max(red.n), 0)::int AS red_points, COALESCE(max(heat.n), 0)::int AS red_heat_days, COALESCE(max(late.n), 0)::int AS late_modules
    FROM core.vendor v
    JOIN reporting.dim_vendor dv ON dv.vendor_id = v.vendor_id
    LEFT JOIN d ON d.vendor_id = v.vendor_id
    LEFT JOIN esc ON esc.vendor_daily_compliance_id = d.vendor_daily_compliance_id
    LEFT JOIN red ON red.vendor_id = v.vendor_id
    LEFT JOIN heat ON heat.vendor_id = v.vendor_id
    LEFT JOIN late ON late.vendor_id = v.vendor_id
    WHERE v.account_status = 'ACTIVE' AND (${vendorIds === null} OR v.vendor_id = ANY(${vendorIds ?? []}::uuid[]))
    GROUP BY v.vendor_id, v.vendor_code, v.vendor_name, dv.current_mrp_code
    ORDER BY (count(*) FILTER (WHERE d.checklist_status = 'MISSED')) DESC,
             (count(*) FILTER (WHERE esc.s1)) DESC, v.vendor_code`;
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");

export function PerformanceTable({ rows, hrefFor }: { rows: PerfRow[]; hrefFor?: (r: PerfRow) => string }) {
  return (
    <DataTable rows={rows} rowKey={(r) => r.vendor_id} empty="No vendors." columns={[
      { key: "v", header: "Vendor", cell: (r) => hrefFor ? <Link className="font-medium text-brand-600 hover:underline" href={hrefFor(r)}>{r.vendor_code} · {r.vendor_name}</Link> : `${r.vendor_code} · ${r.vendor_name}` },
      { key: "m", header: "MRP", cell: (r) => r.mrp_code },
      { key: "d", header: "Days", align: "right", cell: (r) => r.days },
      { key: "ot", header: "Checklist on time", align: "right", cell: (r) => <span>{r.on_time} <span className="text-xs text-slate-400">{pct(r.on_time, r.days)}</span></span> },
      { key: "g", header: "In grace", align: "right", cell: (r) => r.in_grace || "" },
      { key: "a", header: "After grace time", align: "right", cell: (r) => r.after_grace || "" },
      { key: "x", header: "Not submitted", align: "right", cell: (r) => r.missed ? <Badge tone="red">{r.missed}</Badge> : "" },
      { key: "s1", header: "10:01 alerts", align: "right", cell: (r) => r.stage1 || "" },
      { key: "s2", header: "10:31 escalations", align: "right", cell: (r) => r.stage2 ? <span className="font-semibold text-red-700">{r.stage2}</span> : "" },
      { key: "t", header: "Avg checklist time", cell: (r) => r.avg_submit },
      { key: "rp", header: "Points outside norm", align: "right", cell: (r) => r.red_points || "" },
      { key: "rh", header: "Critical heatmap days", align: "right", cell: (r) => r.red_heat_days || "" },
      { key: "lm", header: "Late other updates", align: "right", cell: (r) => r.late_modules || "" },
    ]} />
  );
}

export type DayRow = { reporting_date: Date; vendors: number; on_time: number; in_grace: number; after_grace: number; missed: number; stage1: number; stage2: number; red_vendors: number; orange_vendors: number };

/** One row per day across a range (Chief MRP management view), optionally for one MRP. */
export async function dayWise(from: string, to: string, mrpId?: string | null) {
  return prisma.$queryRaw<DayRow[]>`
    WITH d AS (
      SELECT * FROM compliance.vendor_daily_compliance
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND (${!mrpId} OR responsible_mrp_id = ${mrpId ?? null}::uuid)
    ), esc AS (
      SELECT e.vendor_daily_compliance_id, bool_or(e.stage = 1 AND e.status = 'SENT') s1, bool_or(e.stage = 2 AND e.status = 'SENT') s2
      FROM compliance.escalation_event e JOIN d USING (vendor_daily_compliance_id) GROUP BY 1
    ), heat AS (
      SELECT reporting_date, vendor_id, max(risk_severity) w FROM reporting.fact_risk
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day AND (${!mrpId} OR mrp_id = ${mrpId ?? null}::uuid)
      GROUP BY 1, 2
    )
    SELECT d.reporting_date, count(*)::int AS vendors,
           (count(*) FILTER (WHERE d.checklist_status = 'COMPLETED_ON_TIME'))::int AS on_time,
           (count(*) FILTER (WHERE d.checklist_status = 'COMPLETED_IN_GRACE'))::int AS in_grace,
           (count(*) FILTER (WHERE d.checklist_status IN ('COMPLETED_AFTER_GRACE','COMPLETED_LATE')))::int AS after_grace,
           (count(*) FILTER (WHERE d.checklist_status = 'MISSED'))::int AS missed,
           (count(*) FILTER (WHERE esc.s1))::int AS stage1, (count(*) FILTER (WHERE esc.s2))::int AS stage2,
           (SELECT count(*) FROM heat h WHERE h.reporting_date = d.reporting_date AND h.w = 4)::int AS red_vendors,
           (SELECT count(*) FROM heat h WHERE h.reporting_date = d.reporting_date AND h.w = 3)::int AS orange_vendors
    FROM d LEFT JOIN esc USING (vendor_daily_compliance_id)
    GROUP BY d.reporting_date ORDER BY d.reporting_date DESC`;
}

export function DayWiseTable({ rows, hrefFor }: { rows: DayRow[]; hrefFor?: (r: DayRow) => string }) {
  return (
    <DataTable rows={rows} rowKey={(r) => r.reporting_date.toISOString()} empty="No days in range." columns={[
      { key: "d", header: "Date", cell: (r) => hrefFor ? <Link className="font-medium text-brand-600 hover:underline" href={hrefFor(r)}>{fmtDate(r.reporting_date)}</Link> : fmtDate(r.reporting_date) },
      { key: "v", header: "Vendors", align: "right", cell: (r) => r.vendors },
      { key: "ot", header: "Checklist on time", align: "right", cell: (r) => `${r.on_time} (${pct(r.on_time, r.vendors)})` },
      { key: "g", header: "In grace", align: "right", cell: (r) => r.in_grace },
      { key: "a", header: "After grace time", align: "right", cell: (r) => r.after_grace },
      { key: "x", header: "Not submitted", align: "right", cell: (r) => r.missed ? <Badge tone="red">{r.missed}</Badge> : 0 },
      { key: "s1", header: "10:01 alerts", align: "right", cell: (r) => r.stage1 },
      { key: "s2", header: "10:31 escalations", align: "right", cell: (r) => r.stage2 },
      { key: "rv", header: "Critical vendors", align: "right", cell: (r) => r.red_vendors },
      { key: "ov", header: "Potential shortage vendors", align: "right", cell: (r) => r.orange_vendors },
    ]} />
  );
}

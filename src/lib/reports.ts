import "server-only";
import { prisma } from "@/lib/db";

/** Day summary for one MRP (or all MRPs when mrpId is null): the figures that go into the daily report. */
export type DaySummary = {
  vendors: number;
  checklist: { on_time: number; in_grace: number; after_grace: number; missed: number; pending: number };
  alerts: { stage1: number; stage2: number; open: number };
  red_points: number;
  heatmap: Record<string, number>;
  followups_open: number;
  lowest_coverage: { vendor_code: string; days: number | null }[];
};

export async function daySummary(mrpId: string | null, date: string): Promise<DaySummary> {
  const [ck] = await prisma.$queryRaw<{ vendors: number; on_time: number; in_grace: number; after_grace: number; missed: number; pending: number; stage1: number; stage2: number; open: number; red_points: number }[]>`
    SELECT count(*)::int AS vendors,
           (count(*) FILTER (WHERE checklist_status = 'COMPLETED_ON_TIME'))::int AS on_time,
           (count(*) FILTER (WHERE checklist_status = 'COMPLETED_IN_GRACE'))::int AS in_grace,
           (count(*) FILTER (WHERE checklist_status IN ('COMPLETED_AFTER_GRACE','COMPLETED_LATE')))::int AS after_grace,
           (count(*) FILTER (WHERE checklist_status = 'MISSED'))::int AS missed,
           (count(*) FILTER (WHERE checklist_status IS NULL OR checklist_status = 'PENDING'))::int AS pending,
           (count(*) FILTER (WHERE stage1_sent))::int AS stage1,
           (count(*) FILTER (WHERE stage2_sent))::int AS stage2,
           (count(*) FILTER (WHERE stage1_sent AND alert_resolved_at IS NULL))::int AS open,
           COALESCE(sum(red_points), 0)::int AS red_points
    FROM reporting.fn_checklist_compliance_history(${date}::date)
    WHERE reporting_date = ${date}::date AND (${mrpId === null} OR mrp_id = ${mrpId}::uuid)`;
  const heat = await prisma.$queryRaw<{ colour: string; n: number }[]>`
    SELECT CASE w WHEN 4 THEN 'RED' WHEN 3 THEN 'ORANGE' WHEN 2 THEN 'YELLOW' WHEN 1 THEN 'GREEN' ELSE 'GREY' END AS colour, count(*)::int AS n
    FROM (SELECT r.vendor_id, max(r.risk_severity) AS w FROM reporting.fact_risk r
          WHERE r.reporting_date = ${date}::date AND r.is_latest_of_day AND (${mrpId === null} OR r.mrp_id = ${mrpId}::uuid)
          GROUP BY r.vendor_id) x GROUP BY 1`;
  const [fu] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM vendor_ops.vendor_followup WHERE status IN ('OPEN','IN_PROGRESS') AND (${mrpId === null} OR mrp_id = ${mrpId}::uuid)`;
  const low = await prisma.$queryRaw<{ vendor_code: string; days: unknown }[]>`
    SELECT vendor_code, lowest_fg_coverage_days AS days FROM reporting.vw_vendor_lowest_fg_coverage
    WHERE reporting_date = ${date}::date AND (${mrpId === null} OR mrp_id = ${mrpId}::uuid)
    ORDER BY lowest_fg_coverage_days NULLS FIRST LIMIT 5`;
  const heatmap: Record<string, number> = { RED: 0, ORANGE: 0, YELLOW: 0, GREEN: 0, GREY: 0 };
  for (const h of heat) heatmap[h.colour] = h.n;
  return {
    vendors: ck?.vendors ?? 0,
    checklist: { on_time: ck?.on_time ?? 0, in_grace: ck?.in_grace ?? 0, after_grace: ck?.after_grace ?? 0, missed: ck?.missed ?? 0, pending: ck?.pending ?? 0 },
    alerts: { stage1: ck?.stage1 ?? 0, stage2: ck?.stage2 ?? 0, open: ck?.open ?? 0 },
    red_points: ck?.red_points ?? 0,
    heatmap,
    followups_open: fu?.n ?? 0,
    lowest_coverage: low.map((l) => ({ vendor_code: l.vendor_code, days: l.days == null ? null : Number(l.days) })),
  };
}

/** Reads a report_data JSON written by this app, or the older mock shape {vendors, missed, late}. */
export function readSummary(data: unknown): Partial<DaySummary> & { legacy?: { vendors?: number; missed?: number; late?: number } } {
  if (!data || typeof data !== "object") return {};
  const d = data as Record<string, unknown>;
  if ("checklist" in d) return d as Partial<DaySummary>;
  return { legacy: d as { vendors?: number; missed?: number; late?: number } };
}

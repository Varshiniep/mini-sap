import "server-only";
import { prisma } from "@/lib/db";

export type TrendDay = {
  d: string; vendors: number; on_time: number; in_grace: number; after_grace: number; missed: number;
  stage1: number; stage2: number; red_vendors: number; orange_vendors: number;
};

/** One row per day for a set of vendors: checklist timing, 10:01 / 10:31 alerts, red / orange heatmap vendors. */
export async function trendDays(vendorIds: string[], from: string, to: string) {
  if (!vendorIds.length) return [];
  return prisma.$queryRaw<TrendDay[]>`
    WITH days AS (SELECT g::date AS d FROM generate_series(${from}::date, ${to}::date, interval '1 day') g),
    c AS (
      SELECT * FROM compliance.vendor_daily_compliance
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND vendor_id = ANY(${vendorIds}::uuid[])
    ), esc AS (
      SELECT e.vendor_daily_compliance_id, bool_or(e.stage = 1 AND e.status = 'SENT') s1, bool_or(e.stage = 2 AND e.status = 'SENT') s2
      FROM compliance.escalation_event e JOIN c USING (vendor_daily_compliance_id) GROUP BY 1
    ), heat AS (
      SELECT reporting_date, vendor_id, max(risk_severity) w FROM reporting.fact_risk
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day AND vendor_id = ANY(${vendorIds}::uuid[])
      GROUP BY 1, 2
    )
    SELECT to_char(days.d, 'YYYY-MM-DD') AS d, count(c.*)::int AS vendors,
           (count(*) FILTER (WHERE c.checklist_status = 'COMPLETED_ON_TIME'))::int AS on_time,
           (count(*) FILTER (WHERE c.checklist_status = 'COMPLETED_IN_GRACE'))::int AS in_grace,
           (count(*) FILTER (WHERE c.checklist_status IN ('COMPLETED_AFTER_GRACE','COMPLETED_LATE')))::int AS after_grace,
           (count(*) FILTER (WHERE c.checklist_status = 'MISSED'))::int AS missed,
           (count(*) FILTER (WHERE esc.s1))::int AS stage1, (count(*) FILTER (WHERE esc.s2))::int AS stage2,
           (SELECT count(*) FROM heat h WHERE h.reporting_date = days.d AND h.w = 4)::int AS red_vendors,
           (SELECT count(*) FROM heat h WHERE h.reporting_date = days.d AND h.w = 3)::int AS orange_vendors
    FROM days LEFT JOIN c ON c.reporting_date = days.d LEFT JOIN esc USING (vendor_daily_compliance_id)
    GROUP BY days.d ORDER BY days.d`;
}

export type ParamRow = { sequence_no: number; parameter_name: string | null; red: number; yellow: number; vendors: number; repeat_vendors: number };

/** Checklist parameters over a period: red / yellow answers, vendors affected, vendors red on 3+ days. */
export async function parameterTrend(vendorIds: string[], from: string, to: string) {
  if (!vendorIds.length) return [];
  return prisma.$queryRaw<ParamRow[]>`
    WITH f AS (
      SELECT * FROM reporting.fact_checklist_response
      WHERE is_latest_of_day AND reporting_date BETWEEN ${from}::date AND ${to}::date AND vendor_id = ANY(${vendorIds}::uuid[])
    ), rv AS (
      SELECT sequence_no, vendor_id, count(*) n FROM f WHERE norm_indicator = 'RED' GROUP BY 1, 2
    )
    SELECT f.sequence_no, max(f.parameter_name) AS parameter_name,
           (count(*) FILTER (WHERE f.norm_indicator = 'RED'))::int AS red,
           (count(*) FILTER (WHERE f.norm_indicator = 'YELLOW'))::int AS yellow,
           (count(DISTINCT f.vendor_id) FILTER (WHERE f.norm_indicator IN ('RED','YELLOW')))::int AS vendors,
           (SELECT count(*) FROM rv WHERE rv.sequence_no = f.sequence_no AND rv.n >= 3)::int AS repeat_vendors
    FROM f GROUP BY f.sequence_no ORDER BY f.sequence_no`;
}

/** Delay reasons given with late checklists in a period, most frequent first. */
export async function delayReasons(vendorIds: string[], from: string, to: string) {
  if (!vendorIds.length) return [];
  return prisma.$queryRaw<{ reason: string; n: number }[]>`
    SELECT trim(delay_reason) AS reason, count(*)::int AS n FROM vendor_ops.vendor_submission
    WHERE module_code = 'CHECKLIST' AND reporting_date BETWEEN ${from}::date AND ${to}::date AND vendor_id = ANY(${vendorIds}::uuid[]) AND coalesce(trim(delay_reason), '') <> ''
    GROUP BY 1 ORDER BY 2 DESC LIMIT 10`;
}

/**
 * Vendor-days in a period split two ways: checklist late / missed or not, and red FG risk that day or not.
 * Shows only what was observed together; it does not claim one caused the other.
 */
export async function lateVsRed(vendorIds: string[], from: string, to: string) {
  if (!vendorIds.length) return { lateRed: 0, lateNotRed: 0, okRed: 0, okNotRed: 0 };
  const [r] = await prisma.$queryRaw<{ late_red: number; late_not_red: number; ok_red: number; ok_not_red: number }[]>`
    WITH c AS (
      SELECT vendor_id, reporting_date, checklist_status <> 'COMPLETED_ON_TIME' AS late
      FROM compliance.vendor_daily_compliance
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND vendor_id = ANY(${vendorIds}::uuid[]) AND checklist_status IS NOT NULL AND checklist_status <> 'NOT_APPLICABLE'
    ), h AS (
      SELECT vendor_id, reporting_date, bool_or(heatmap_colour = 'RED') AS red FROM reporting.fact_risk
      WHERE reporting_date BETWEEN ${from}::date AND ${to}::date AND is_latest_of_day AND vendor_id = ANY(${vendorIds}::uuid[])
        AND risk_category IN ('FG_COVERAGE', 'STOCKOUT', 'CRITICAL_HOURS')
      GROUP BY 1, 2
    )
    SELECT (count(*) FILTER (WHERE c.late AND h.red))::int AS late_red, (count(*) FILTER (WHERE c.late AND NOT coalesce(h.red, false)))::int AS late_not_red,
           (count(*) FILTER (WHERE NOT c.late AND h.red))::int AS ok_red, (count(*) FILTER (WHERE NOT c.late AND NOT coalesce(h.red, false)))::int AS ok_not_red
    FROM c LEFT JOIN h USING (vendor_id, reporting_date)`;
  return { lateRed: r?.late_red ?? 0, lateNotRed: r?.late_not_red ?? 0, okRed: r?.ok_red ?? 0, okNotRed: r?.ok_not_red ?? 0 };
}

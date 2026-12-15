import "server-only";
import { prisma } from "@/lib/db";

/** The 9 criteria of the Vendor Reliability Score and their weights (points out of 100). */
export const CRITERIA = [
  { key: "checklist", label: "Checklist on time", max: 15, how: "Daily checklist status for the last 30 days: on time = full, in grace (10:00-10:30) = 60 %, after grace = 30 %, missed = 0." },
  { key: "stock", label: "Stock accuracy", max: 15, how: "Day-to-day consistency of the FG warehouse stock the vendor reports for each part: a rise of more than 50 % over the previous report with no remark is a sudden, unexplained jump. Share of reports without such a jump." },
  { key: "risk", label: "Shortage risk", max: 15, how: "Daily shortage risk of the vendor's parts (FG coverage, L2, KD) for the last 30 days: green = full, yellow = 80 %, orange = 40 %, red = 0." },
  { key: "updates", label: "Daily updates complete", max: 10, how: "Share of the daily updates the vendor owes (FG stock, FG coverage, 4-hour plan, L2 and checklist, as they apply) that were actually submitted each day for the last 30 days." },
  { key: "supply", label: "Supply fulfilment", max: 10, how: "Quantity supplied against the planned requirement of the vendor's parts for the last 30 days: 100 % supplied = full points, 75 % or less = 0. Demo data: the portal does not record deliveries yet." },
  { key: "quality", label: "Quality (rejection rate)", max: 10, how: "Share of supplied quantity rejected at incoming inspection for the last 30 days: 0 % rejected = full points, 10 % or more = 0. Demo data: the portal does not record inspections yet." },
  { key: "alert", label: "Response to 10:01 alert", max: 10, how: "Days the vendor got the 10:01 e-mail: submitted within the grace period = full, after 10:30 = 40 %, not at all = 0. No alerts = full." },
  { key: "remark", label: "Remark completeness", max: 5, how: "Checklists with a point answered No: share where the vendor explained it with a remark. None answered No = full." },
  { key: "streak", label: "On-time streak", max: 10, how: "Days in a row, up to today, with the checklist on time. 14 days or more = full points; a miss or late day starts the count again." },
] as const;

export type CriterionKey = (typeof CRITERIA)[number]["key"];
export type Grade = "A" | "B" | "C";

export type Reliability = {
  vendorId: string; vendorCode: string; vendorName: string; mrpCode: string | null;
  score: number; grade: Grade;
  points: Record<CriterionKey, number>;
  detail: Record<CriterionKey, string>;
  weakest: CriterionKey;
};

export const WINDOW_DAYS = 30;
export const gradeOf = (score: number): Grade => (score >= 85 ? "A" : score >= 70 ? "B" : "C");
export const GRADE_TONE: Record<Grade, string> = { A: "green", B: "yellow", C: "red" };

type Row = {
  vendor_id: string; vendor_code: string; vendor_name: string; mrp_code: string | null;
  ck_n: number; ck_s: number | null; ck_ot: number; ck_missed: number;
  sv_n: number; sv_s: number | null; sv_jumps: number;
  rk_n: number; rk_s: number | null; rk_red: number;
  al_n: number; al_s: number | null; al_grace: number;
  rm_n: number; rm_s: number | null; rm_ok: number;
  up_n: number; up_s: number | null; up_full: number;
  st_days: number;
  sq_n: number; sq_planned: number | null; sq_supplied: number | null; sq_inspected: number | null; sq_rejected: number | null;
};

export const STREAK_FULL = 14;
/** Supply fulfilment at or below this share scores 0. */
export const SUPPLY_ZERO = 0.75;
/** Rejection rate at or above this share scores 0. */
export const REJECT_ZERO = 0.1;

/**
 * Reliability of the given vendors (all active vendors when vendorIds is null) over the 30 days ending on `date`.
 * Every criterion comes from data the portal already records; no data for a criterion counts as full marks,
 * except the checklist, where no record means nothing was submitted.
 */
export async function vendorReliability(vendorIds: string[] | null, date: string): Promise<Reliability[]> {
  const all = vendorIds === null;
  const ids = vendorIds ?? [];
  if (!all && ids.length === 0) return [];
  const rows = await prisma.$queryRaw<Row[]>`
    WITH p AS (SELECT ${date}::date AS d1, (${date}::date - ${WINDOW_DAYS - 1}::int) AS d0),
    v AS (
      SELECT v.vendor_id, v.vendor_code, v.vendor_name, m.mrp_code
      FROM core.vendor v
      LEFT JOIN core.mrp m ON m.mrp_id = core.fn_responsible_mrp(v.vendor_id, ${date}::date)
      WHERE v.account_status = 'ACTIVE' AND (${all} OR v.vendor_id = ANY(${ids}::uuid[]))),
    ck AS (
      SELECT d.vendor_id, count(*)::int AS ck_n,
             avg(CASE d.checklist_status WHEN 'COMPLETED_ON_TIME' THEN 1 WHEN 'COMPLETED_IN_GRACE' THEN 0.6
                      WHEN 'COMPLETED_AFTER_GRACE' THEN 0.3 WHEN 'COMPLETED_LATE' THEN 0.3 ELSE 0 END)::float AS ck_s,
             count(*) FILTER (WHERE d.checklist_status = 'COMPLETED_ON_TIME')::int AS ck_ot,
             count(*) FILTER (WHERE d.checklist_status = 'MISSED')::int AS ck_missed
      FROM compliance.vendor_daily_compliance d, p
      WHERE d.reporting_date BETWEEN p.d0 AND p.d1 AND d.checklist_status IN
            ('COMPLETED_ON_TIME','COMPLETED_IN_GRACE','COMPLETED_AFTER_GRACE','COMPLETED_LATE','MISSED')
        AND d.vendor_id IN (SELECT vendor_id FROM v)
      GROUP BY 1),
    al AS (
      SELECT d.vendor_id, count(*)::int AS al_n,
             avg(CASE d.checklist_status WHEN 'COMPLETED_IN_GRACE' THEN 1 WHEN 'COMPLETED_ON_TIME' THEN 1
                      WHEN 'COMPLETED_AFTER_GRACE' THEN 0.4 WHEN 'COMPLETED_LATE' THEN 0.4 ELSE 0 END)::float AS al_s,
             count(*) FILTER (WHERE d.checklist_status IN ('COMPLETED_IN_GRACE','COMPLETED_ON_TIME'))::int AS al_grace
      FROM compliance.vendor_daily_compliance d, p
      WHERE d.reporting_date BETWEEN p.d0 AND p.d1 AND d.checklist_status <> 'PENDING'
        AND d.vendor_id IN (SELECT vendor_id FROM v)
        AND EXISTS (SELECT 1 FROM compliance.escalation_event e WHERE e.vendor_daily_compliance_id = d.vendor_daily_compliance_id AND e.stage = 1)
      GROUP BY 1),
    fs AS (
      SELECT f.vendor_id, s.reporting_date, coalesce(trim(f.remarks), '') AS rmk,
             coalesce(f.vendor_warehouse_stock_qty, 0) AS cur,
             lag(coalesce(f.vendor_warehouse_stock_qty, 0)) OVER (PARTITION BY f.allocation_id ORDER BY s.reporting_date, s.version_no) AS prev
      FROM vendor_ops.fg_stock_position f
      JOIN vendor_ops.vendor_submission s ON s.submission_id = f.submission_id
      CROSS JOIN p
      WHERE s.status IN ('SUBMITTED','VALIDATED') AND s.reporting_date BETWEEN p.d0 - 1 AND p.d1
        AND f.vendor_id IN (SELECT vendor_id FROM v)),
    sv AS (
      SELECT fs.vendor_id, count(*)::int AS sv_n,
             avg(CASE WHEN fs.prev > 0 AND fs.cur > 1.5 * fs.prev AND fs.rmk = '' THEN 0 ELSE 1 END)::float AS sv_s,
             count(*) FILTER (WHERE fs.prev > 0 AND fs.cur > 1.5 * fs.prev AND fs.rmk = '')::int AS sv_jumps
      FROM fs, p
      WHERE fs.prev IS NOT NULL AND fs.reporting_date BETWEEN p.d0 AND p.d1
      GROUP BY 1),
    rk AS (
      SELECT r.vendor_id, count(*)::int AS rk_n,
             avg(CASE r.risk_level WHEN 'GREEN' THEN 1 WHEN 'YELLOW' THEN 0.8 WHEN 'ORANGE' THEN 0.4 ELSE 0 END)::float AS rk_s,
             count(*) FILTER (WHERE r.risk_level = 'RED')::int AS rk_red
      FROM analytics.risk_assessment r, p
      WHERE r.reporting_date BETWEEN p.d0 AND p.d1 AND r.vendor_id IN (SELECT vendor_id FROM v)
      GROUP BY 1),
    rm AS (
      SELECT s.vendor_id, count(*)::int AS rm_n,
             avg(CASE WHEN coalesce(trim(s.remarks), '') <> '' OR NOT EXISTS (
                   SELECT 1 FROM compliance.checklist_response r2 WHERE r2.submission_id = s.submission_id
                     AND r2.response_bool = false AND coalesce(trim(r2.remarks), '') = '') THEN 1 ELSE 0 END)::float AS rm_s,
             sum(CASE WHEN coalesce(trim(s.remarks), '') <> '' OR NOT EXISTS (
                   SELECT 1 FROM compliance.checklist_response r2 WHERE r2.submission_id = s.submission_id
                     AND r2.response_bool = false AND coalesce(trim(r2.remarks), '') = '') THEN 1 ELSE 0 END)::int AS rm_ok
      FROM vendor_ops.vendor_submission s, p
      WHERE s.module_code = 'CHECKLIST' AND s.status IN ('SUBMITTED','VALIDATED')
        AND s.reporting_date BETWEEN p.d0 AND p.d1 AND s.vendor_id IN (SELECT vendor_id FROM v)
        AND EXISTS (SELECT 1 FROM compliance.checklist_response r WHERE r.submission_id = s.submission_id AND r.response_bool = false)
      GROUP BY 1)
    ,
    up AS (
      SELECT d.vendor_id, count(*)::int AS up_n,
             avg(least(1, d.completed_module_count::float / d.applicable_module_count))::float AS up_s,
             count(*) FILTER (WHERE d.completed_module_count >= d.applicable_module_count)::int AS up_full
      FROM compliance.vendor_daily_compliance d, p
      WHERE d.reporting_date BETWEEN p.d0 AND p.d1 AND d.applicable_module_count > 0 AND d.status <> 'PENDING'
        AND d.vendor_id IN (SELECT vendor_id FROM v)
      GROUP BY 1),
    st AS (
      SELECT d.vendor_id,
             (p.d1 - coalesce(max(d.reporting_date) FILTER (WHERE d.checklist_status <> 'COMPLETED_ON_TIME'), p.d0 - 1))::int AS st_days
      FROM compliance.vendor_daily_compliance d, p
      WHERE d.reporting_date BETWEEN p.d0 AND p.d1 AND d.checklist_status IN
            ('COMPLETED_ON_TIME','COMPLETED_IN_GRACE','COMPLETED_AFTER_GRACE','COMPLETED_LATE','MISSED')
        AND d.vendor_id IN (SELECT vendor_id FROM v)
      GROUP BY d.vendor_id, p.d0, p.d1),
    sq AS (
      SELECT q.vendor_id, count(*)::int AS sq_n,
             sum(q.planned_qty)::float AS sq_planned, sum(q.supplied_qty)::float AS sq_supplied,
             sum(q.inspected_qty)::float AS sq_inspected, sum(q.rejected_qty)::float AS sq_rejected
      FROM analytics.vendor_supply_quality q, p
      WHERE q.week_start BETWEEN p.d0 AND p.d1 AND q.vendor_id IN (SELECT vendor_id FROM v)
      GROUP BY 1)
    SELECT v.vendor_id, v.vendor_code, v.vendor_name, v.mrp_code,
           coalesce(ck.ck_n, 0) AS ck_n, ck.ck_s, coalesce(ck.ck_ot, 0) AS ck_ot, coalesce(ck.ck_missed, 0) AS ck_missed,
           coalesce(sv.sv_n, 0) AS sv_n, sv.sv_s, coalesce(sv.sv_jumps, 0) AS sv_jumps,
           coalesce(rk.rk_n, 0) AS rk_n, rk.rk_s, coalesce(rk.rk_red, 0) AS rk_red,
           coalesce(al.al_n, 0) AS al_n, al.al_s, coalesce(al.al_grace, 0) AS al_grace,
           coalesce(rm.rm_n, 0) AS rm_n, rm.rm_s, coalesce(rm.rm_ok, 0) AS rm_ok,
           coalesce(up.up_n, 0) AS up_n, up.up_s, coalesce(up.up_full, 0) AS up_full,
           coalesce(st.st_days, 0) AS st_days,
           coalesce(sq.sq_n, 0) AS sq_n, sq.sq_planned, sq.sq_supplied, sq.sq_inspected, sq.sq_rejected
    FROM v
    LEFT JOIN ck USING (vendor_id) LEFT JOIN al USING (vendor_id) LEFT JOIN sv USING (vendor_id)
    LEFT JOIN rk USING (vendor_id) LEFT JOIN rm USING (vendor_id) LEFT JOIN up USING (vendor_id) LEFT JOIN st USING (vendor_id)
    LEFT JOIN sq USING (vendor_id)`;

  const out = rows.map((r): Reliability => {
    const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
    const supplyRatio = r.sq_planned ? (r.sq_supplied ?? 0) / r.sq_planned : null;
    const rejectRate = r.sq_inspected ? (r.sq_rejected ?? 0) / r.sq_inspected : null;
    // share of each criterion earned (0-1); no data = full marks except checklist and updates
    const share: Record<CriterionKey, number> = {
      checklist: r.ck_s ?? 0,
      stock: r.sv_s ?? 1,
      risk: r.rk_s ?? 1,
      updates: r.up_s ?? 0,
      supply: supplyRatio === null ? 1 : clamp01((supplyRatio - SUPPLY_ZERO) / (1 - SUPPLY_ZERO)),
      quality: rejectRate === null ? 1 : clamp01(1 - rejectRate / REJECT_ZERO),
      alert: r.al_s ?? 1,
      remark: r.rm_s ?? 1,
      streak: Math.min(r.st_days, STREAK_FULL) / STREAK_FULL,
    };
    const points = {} as Record<CriterionKey, number>;
    for (const c of CRITERIA) points[c.key] = Math.round(c.max * share[c.key] * 10) / 10;
    const score = Math.round(Object.values(points).reduce((a, b) => a + b, 0));
    const detail: Record<CriterionKey, string> = {
      checklist: r.ck_n ? `${r.ck_ot} of ${r.ck_n} days on time, ${r.ck_missed} missed` : "No checklist record",
      stock: r.sv_n ? `${r.sv_jumps} unexplained jump${r.sv_jumps === 1 ? "" : "s"} in ${r.sv_n} stock reports` : "No day-to-day stock reports yet",
      risk: r.rk_n ? `${r.rk_red} red of ${r.rk_n} part-day risk checks` : "No risk record",
      alert: r.al_n ? `${r.al_grace} of ${r.al_n} alerted days submitted by 10:30` : "No 10:01 alert in 30 days",
      remark: r.rm_n ? `${r.rm_ok} of ${r.rm_n} checklists with a No answer explained` : "No point answered No",
      updates: r.up_n ? `All updates in on ${r.up_full} of ${r.up_n} days` : "No daily update record",
      supply: supplyRatio === null ? "No supply record" : `${(supplyRatio * 100).toFixed(1)} % of planned qty supplied (demo)`,
      quality: rejectRate === null ? "No inspection record" : `${(rejectRate * 100).toFixed(2)} % rejected at inspection (demo)`,
      streak: `${r.st_days} day${r.st_days === 1 ? "" : "s"} in a row on time`,
    };
    // weakest = the criterion that lost the largest share of its points
    const weakest = CRITERIA.map((c) => ({ k: c.key, lost: 1 - points[c.key] / c.max })).sort((a, b) => b.lost - a.lost)[0].k;
    return { vendorId: r.vendor_id, vendorCode: r.vendor_code, vendorName: r.vendor_name, mrpCode: r.mrp_code, score, grade: gradeOf(score), points, detail, weakest };
  });
  return out.sort((a, b) => b.score - a.score || a.vendorCode.localeCompare(b.vendorCode));
}

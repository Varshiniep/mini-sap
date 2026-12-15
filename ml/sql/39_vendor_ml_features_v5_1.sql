-- Vendor Performance Analysis: features for the LightGBM FG-coverage risk model.
-- One row per active vendor, using only data reported on or before p_date (no look-ahead).
-- The same function feeds training (called for every past date) and the live page (called for today),
-- so training and prediction can never compute a feature differently.
CREATE OR REPLACE FUNCTION analytics.fn_vendor_ml_features(p_date date)
RETURNS TABLE (
  vendor_id uuid, vendor_code text,
  low_share_last float8, avg_days_last float8, min_days_last float8, parts_last float8,
  low_share_7 float8, low_share_28 float8, avg_days_7 float8, avg_days_28 float8, trend_7 float8,
  reported_7 float8, reported_28 float8, ck_ontime_28 float8, ck_late_14 float8, stage1_28 float8,
  category_code float8, dow float8
) LANGUAGE sql STABLE AS $$
  WITH l AS (
    SELECT DISTINCT ON (s.vendor_id, s.reporting_date, x.allocation_id)
           s.vendor_id, s.reporting_date AS d, x.coverage_days::float8 AS days
    FROM vendor_ops.fg_coverage_report_line x
    JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
    WHERE s.status IN ('SUBMITTED','VALIDATED') AND x.coverage_days IS NOT NULL
      AND s.reporting_date BETWEEN p_date - 27 AND p_date
    ORDER BY s.vendor_id, s.reporting_date, x.allocation_id, s.version_no DESC),
  dd AS (
    SELECT l.vendor_id, l.d, count(*)::float8 AS parts, avg(l.days) AS avg_days, min(l.days) AS min_days,
           avg((l.days <= 2)::int)::float8 AS low_share
    FROM l GROUP BY 1, 2),
  cv AS (
    SELECT dd.vendor_id,
           avg(low_share) FILTER (WHERE d > p_date - 7) AS low_share_7,
           avg(low_share) AS low_share_28,
           avg(avg_days) FILTER (WHERE d > p_date - 7) AS avg_days_7,
           avg(avg_days) AS avg_days_28,
           avg(avg_days) FILTER (WHERE d > p_date - 7) - avg(avg_days) FILTER (WHERE d BETWEEN p_date - 13 AND p_date - 7) AS trend_7,
           count(*) FILTER (WHERE d > p_date - 7)::float8 AS reported_7,
           count(*)::float8 AS reported_28
    FROM dd GROUP BY 1),
  lt AS (
    SELECT DISTINCT ON (dd.vendor_id) dd.vendor_id, dd.low_share, dd.avg_days, dd.min_days, dd.parts
    FROM dd ORDER BY dd.vendor_id, dd.d DESC),
  ck AS (
    SELECT c.vendor_id,
           avg((c.checklist_status = 'COMPLETED_ON_TIME')::int)::float8 AS ck_ontime_28,
           count(*) FILTER (WHERE c.reporting_date > p_date - 14 AND c.checklist_status IN ('COMPLETED_IN_GRACE','COMPLETED_AFTER_GRACE','COMPLETED_LATE','MISSED'))::float8 AS ck_late_14,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM compliance.escalation_event e
                                          WHERE e.vendor_daily_compliance_id = c.vendor_daily_compliance_id AND e.stage = 1))::float8 AS stage1_28
    FROM compliance.vendor_daily_compliance c
    WHERE c.reporting_date BETWEEN p_date - 27 AND p_date
      AND c.checklist_status IN ('COMPLETED_ON_TIME','COMPLETED_IN_GRACE','COMPLETED_AFTER_GRACE','COMPLETED_LATE','MISSED')
    GROUP BY 1)
  SELECT v.vendor_id, v.vendor_code::text,
         lt.low_share, lt.avg_days, lt.min_days, lt.parts,
         cv.low_share_7, cv.low_share_28, cv.avg_days_7, cv.avg_days_28, cv.trend_7,
         coalesce(cv.reported_7, 0), coalesce(cv.reported_28, 0),
         ck.ck_ontime_28, coalesce(ck.ck_late_14, 0), coalesce(ck.stage1_28, 0),
         CASE v.vendor_category WHEN 'LOCAL' THEN 0 WHEN 'DOMESTIC' THEN 1 WHEN 'IMPORT_KD' THEN 2 END::float8,
         extract(isodow FROM p_date)::float8
  FROM core.vendor v
  LEFT JOIN lt ON lt.vendor_id = v.vendor_id
  LEFT JOIN cv ON cv.vendor_id = v.vendor_id
  LEFT JOIN ck ON ck.vendor_id = v.vendor_id
  WHERE v.account_status = 'ACTIVE'
$$;

-- Target for training only: share of parts at or below D+2, averaged over the vendor's reports in the next 7 days.
CREATE OR REPLACE FUNCTION analytics.fn_vendor_ml_target(p_date date)
RETURNS TABLE (vendor_id uuid, future_low_share float8, future_reports int) LANGUAGE sql STABLE AS $$
  WITH l AS (
    SELECT DISTINCT ON (s.vendor_id, s.reporting_date, x.allocation_id)
           s.vendor_id, s.reporting_date AS d, x.coverage_days::float8 AS days
    FROM vendor_ops.fg_coverage_report_line x
    JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
    WHERE s.status IN ('SUBMITTED','VALIDATED') AND x.coverage_days IS NOT NULL
      AND s.reporting_date BETWEEN p_date + 1 AND p_date + 7
    ORDER BY s.vendor_id, s.reporting_date, x.allocation_id, s.version_no DESC),
  dd AS (SELECT l.vendor_id, l.d, avg((l.days <= 2)::int)::float8 AS low_share FROM l GROUP BY 1, 2)
  SELECT dd.vendor_id, avg(dd.low_share), count(*)::int FROM dd GROUP BY 1
$$;

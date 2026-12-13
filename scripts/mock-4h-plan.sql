-- Mock 4-hour plan (planning.slot_demand) for every ACTIVE plan version that has none yet.
-- For each plan line (vendor allocation + required date) the day quantity is spread over the six
-- 4-hour slots from 12 AM, following a two-shift car-plant pattern (A shift 06:00-14:30,
-- B shift 14:30-23:00, thin night): 00-04 8 %, 04-08 12 %, 08-12 22 %, 12-16 22 %, 16-20 22 %, 20-24 14 %,
-- with up to +/-15 % deterministic variation per part and slot. Slots always add up to the day qty
-- (whole numbers stay whole; decimals keep 3 places). Re-running is safe: versions that already
-- have slot quantities (for example from an uploaded plan file) are skipped.
WITH tgt AS (
    SELECT pv.plan_version_id
    FROM planning.production_plan_version pv
    WHERE pv.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM planning.slot_demand sd WHERE sd.plan_version_id = pv.plan_version_id)
), w AS (
    SELECT pl.plan_version_id, pl.allocation_id, pl.requirement_date AS d, k,
           pl.requirement_qty * CASE WHEN pl.requirement_qty = trunc(pl.requirement_qty) THEN 1 ELSE 1000 END AS q,
           CASE WHEN pl.requirement_qty = trunc(pl.requirement_qty) THEN 1 ELSE 1000 END AS scale,
           (ARRAY[8, 12, 22, 22, 22, 14])[k]
             * (0.85 + 0.30 * (('x' || substr(md5(pl.allocation_id::text || pl.requirement_date::text || k), 1, 8))::bit(32)::bigint::numeric / 4294967296.0)) AS wt
    FROM planning.production_plan_line pl
    JOIN tgt ON tgt.plan_version_id = pl.plan_version_id
    CROSS JOIN generate_series(1, 6) k
), r AS (
    SELECT *, q * wt / NULLIF(sum(wt) OVER (PARTITION BY plan_version_id, allocation_id, d), 0) AS raw FROM w
), f AS (
    SELECT *, floor(raw) AS fl,
           q - sum(floor(raw)) OVER (PARTITION BY plan_version_id, allocation_id, d) AS rem,
           row_number() OVER (PARTITION BY plan_version_id, allocation_id, d ORDER BY raw - floor(raw) DESC, k) AS rn
    FROM r
)
INSERT INTO planning.slot_demand (plan_version_id, allocation_id, demand_date, slot_definition_id, demand_qty)
SELECT f.plan_version_id, f.allocation_id, f.d, sd.slot_definition_id,
       (f.fl + CASE WHEN f.rn <= f.rem THEN 1 ELSE 0 END) / f.scale
FROM f
JOIN LATERAL (
    SELECT s.slot_definition_id FROM planning.slot_definition s
    WHERE s.plant_id IS NULL AND s.slot_seq = f.k AND s.approval_status <> 'RETIRED'
      AND s.effective_from <= f.d AND (s.effective_to IS NULL OR s.effective_to >= f.d)
    ORDER BY s.effective_from DESC LIMIT 1) sd ON TRUE
ON CONFLICT ON CONSTRAINT uq_slot_demand DO NOTHING;

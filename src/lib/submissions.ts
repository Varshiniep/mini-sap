import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import type { SessionPayload } from "@/lib/session";
import { checklistAsOf } from "@/lib/checklist-clock";

export type ModuleCode = "FG_STOCK" | "FG_COVERAGE" | "ROLLING_PLAN" | "L2_STOCK" | "KD_STOCK" | "CHECKLIST" | "MAT_REQ_PLAN";

export type SubmitState =
  | { ok: true; message: string; at: number }
  | { ok: false; error: string; needsDelayReason?: boolean; fieldErrors?: Record<string, string>; at: number }
  | undefined;

export type Tx = Prisma.TransactionClient;

/**
 * Lateness as the database will judge it (vendor_ops.fn_set_late_flag): the
 * FIRST accepted submission of a module for the day is late if it arrives after
 * the policy due time. A late first submission needs a delay reason
 * (ck_late_needs_reason). Later versions inherit nothing and are never "late".
 */
export async function lateness(vendorId: string, module: ModuleCode, date: string) {
  // The checklist follows the demo clock (when demo mode is on), so the remark is asked for after 10:00 in the demo too.
  const asOf = module === "CHECKLIST" ? await checklistAsOf(date) : new Date();
  const [row] = await prisma.$queryRaw<{ past_due: boolean; has_prior: boolean; due_at: Date | null }[]>`
    SELECT ${asOf}::timestamptz > compliance.fn_business_ts(${date}::date, p.due_time, p.business_timezone) AS past_due,
           compliance.fn_business_ts(${date}::date, p.due_time, p.business_timezone) AS due_at,
           EXISTS (SELECT 1 FROM vendor_ops.vendor_submission s
                    WHERE s.vendor_id = ${vendorId}::uuid AND s.module_code = ${module}
                      AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')) AS has_prior
    FROM compliance.fn_policy_for(${date}::date) p`;
  if (!row) return { late: false, dueAt: null };
  return { late: row.past_due && !row.has_prior, dueAt: row.due_at };
}

/** Friendly text for the database's own validation errors. */
export function explainDbError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/fk_\w+_alloc|fk_l2_map/.test(msg)) return "One of these materials is not allocated to your vendor account, so the submission was rejected.";
  if (/fk_\w+_line/.test(msg)) return "The production-plan line does not match this material, plant and shop.";
  if (/ck_late_needs_reason/.test(msg)) return "This update is late. Enter a delay reason to submit it.";
  if (/idempotency_key/.test(msg)) return "This form was already submitted. Refresh the page to submit a new version.";
  if (/four-hour T01-T12 slot|48-hour window/.test(msg)) return "A rolling-plan slot is outside the allowed T01–T12 window.";
  if (/Checklist submission .* is incomplete|is incomplete/.test(msg)) return "All 15 checklist points must be answered before the checklist can be submitted.";
  if (/Response does not match type/.test(msg)) return "A checklist answer does not match the parameter's response type.";
  if (/_check"?/.test(msg) && /violates check constraint/.test(msg)) return "Quantities cannot be negative.";
  console.error(e);
  return "The submission could not be saved. Please check the values and try again.";
}

/**
 * Creates a new submission version for vendor/module/day and lets `insertRows`
 * write the detail rows in the same transaction. Nothing is overwritten: every
 * save is a new version that points at the one it supersedes.
 * Afterwards the day's compliance status is re-evaluated by the database
 * (compliance.fn_evaluate_vendor_day), so completing in the grace period
 * suppresses Stage 2 straight away.
 */
type SubmissionOpts = {
  session: SessionPayload;
  module: ModuleCode;
  date: string;
  delayReason?: string | null;
  remarks?: string | null;
  idempotencyKey?: string | null;
  checklistTemplateId?: string | null;
  insertRows: (tx: Tx, submissionId: string) => Promise<number>;
};

/** One submission version inside an open transaction (see createSubmission). */
async function insertSubmission(tx: Tx, opts: SubmissionOpts) {
  const { session, module, date } = opts;
  if (!session.vendorId) throw new Error("Not a vendor session");
  const vendorId = session.vendorId;
  // Serialise versions for this vendor/module/day.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${vendorId + module + date}))`;
  const [prev] = await tx.$queryRaw<{ submission_id: string; version_no: number }[]>`
    SELECT submission_id, version_no FROM vendor_ops.vendor_submission
    WHERE vendor_id = ${vendorId}::uuid AND module_code = ${module} AND reporting_date = ${date}::date
    ORDER BY version_no DESC LIMIT 1`;
  const [plan] = await tx.$queryRaw<{ plan_version_id: string }[]>`
    SELECT pv.plan_version_id FROM planning.production_plan_version pv
    JOIN planning.production_plan pp ON pp.production_plan_id = pv.production_plan_id
    WHERE pv.status = 'ACTIVE' AND ${date}::date BETWEEN pp.horizon_start_date AND pp.horizon_end_date
    LIMIT 1`;
  const usesPlan = module === "FG_STOCK" || module === "FG_COVERAGE" || module === "ROLLING_PLAN" || module === "L2_STOCK";
  const [sub] = await tx.$queryRaw<{ submission_id: string; version_no: number; is_late: boolean; submitted_at: Date }[]>`
    INSERT INTO vendor_ops.vendor_submission
      (vendor_id, module_code, reporting_date, version_no, supersedes_submission_id, plan_version_id,
       checklist_template_id, submitted_by, status, delay_reason, remarks, idempotency_key)
    VALUES (${vendorId}::uuid, ${module}, ${date}::date, ${(prev?.version_no ?? 0) + 1},
            ${prev?.submission_id ?? null}::uuid, ${usesPlan ? plan?.plan_version_id ?? null : null}::uuid,
            ${opts.checklistTemplateId ?? null}::uuid, ${session.userId}::uuid, 'SUBMITTED',
            ${opts.delayReason || null}, ${opts.remarks || null}, ${opts.idempotencyKey || null})
    RETURNING submission_id, version_no, is_late, submitted_at`;
  const rows = await opts.insertRows(tx, sub.submission_id);
  if (rows === 0) throw new Error("NO_ROWS");
  return { ...sub, rows, module };
}

async function auditSubmission(session: SessionPayload, date: string, r: { submission_id: string; version_no: number; rows: number; is_late: boolean; module: ModuleCode }) {
  await writeAudit({
    userId: session.userId, role: session.role, portal: "VENDOR", module: r.module, action: "SUBMIT",
    entitySchema: "vendor_ops", entityTable: "vendor_submission", entityId: r.submission_id,
    after: { reporting_date: date, version_no: r.version_no, rows: r.rows, is_late: r.is_late },
  });
}

/**
 * Creates a new submission version for vendor/module/day and lets `insertRows`
 * write the detail rows in the same transaction. Nothing is overwritten: every
 * save is a new version that points at the one it supersedes.
 * Afterwards the day's compliance status is re-evaluated by the database
 * (compliance.fn_evaluate_vendor_day), so completing in the grace period
 * suppresses Stage 2 straight away.
 */
export async function createSubmission(opts: SubmissionOpts) {
  const [r] = await createSubmissionGroup([opts]);
  return r;
}

/**
 * Several module submissions saved together, all or nothing (the combined
 * FG Stock Details screen writes FG_STOCK, FG_COVERAGE and ROLLING_PLAN at once).
 * Each submission's idempotency key is suffixed with its module.
 */
export async function createSubmissionGroup(list: SubmissionOpts[]) {
  if (list.length === 0) return [];
  const { session, date } = list[0];
  const results = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const opts of list) {
      const key = opts.idempotencyKey && list.length > 1 ? `${opts.idempotencyKey}:${opts.module}`.slice(0, 100) : opts.idempotencyKey;
      out.push(await insertSubmission(tx, { ...opts, idempotencyKey: key }));
    }
    await tx.$queryRaw`SELECT compliance.fn_evaluate_vendor_day(${session.vendorId}::uuid, ${date}::date, now())`;
    return out;
  }, { timeout: 60_000 });
  for (const r of results) await auditSubmission(session, date, r);
  return results;
}

// ---- form parsing helpers -------------------------------------------------

export function num(v: FormDataEntryValue | null): number | null | "invalid" {
  if (v === null) return null;
  const s = String(v).trim().replaceAll(",", "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : "invalid";
}

export function text(v: FormDataEntryValue | null, max = 1000) {
  const s = v === null ? "" : String(v).trim();
  return s ? s.slice(0, max) : null;
}

export function submitMessage(r: { version_no: number; is_late: boolean; rows: number }, what: string) {
  return `${what} submitted: ${r.rows} row(s), version ${r.version_no}${r.is_late ? " (recorded as late)" : ""}.`;
}

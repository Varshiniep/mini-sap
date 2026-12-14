"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { stockCoverageDays, wholeDays } from "@/lib/coverage-calc";
import { coverageReportRows, REPORT_FIELDS, type CoverageReportRow } from "@/lib/coverage-report";
import { createSubmission, explainDbError, lateness, num, submitMessage, text, type SubmitState } from "@/lib/submissions";

function fail(error: string, extra: Partial<Extract<SubmitState, { ok: false }>> = {}): SubmitState {
  return { ok: false, error, at: Date.now(), ...extra };
}

function postedIds(fd: FormData) {
  const ids = new Set<string>();
  for (const k of fd.keys()) {
    const m = /^[a-z0-9]+\.([0-9a-f-]{36})$/.exec(k);
    if (m) ids.add(m[1]);
  }
  return ids;
}

/**
 * Saves the vendor's FG Stock Coverage Report as a new FG_COVERAGE version with
 * one fg_coverage_report_line per material (total, sub-part and T1 vendor stock, coverage days).
 */
export async function submitCoverageReport(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const vendorId = session.vendorId!;
  const date = businessToday();
  const delayReason = text(fd.get("delayReason"), 500);
  const rows = await coverageReportRows(vendorId, date);
  const allowed = new Set(rows.map((r) => r.allocationId));
  if ([...postedIds(fd)].some((id) => !allowed.has(id))) return fail("One of these materials is not allocated to your vendor account, so the submission was rejected.");

  const entries: { row: CoverageReportRow; v: (number | null)[]; days: number | null }[] = [];
  for (const r of rows) {
    const v = REPORT_FIELDS.map((f) => num(fd.get(`${f.key}.${r.allocationId}`)));
    if (v.includes("invalid")) return fail(`${r.materialNumber}: values must be numbers of 0 or more.`);
    if (v.every((x) => x === null)) continue;
    // Coverage days (D+N) are worked out from the total stock against the production plan, not typed.
    const days = wholeDays(stockCoverageDays(v[0] as number | null, r.planAll));
    entries.push({ row: r, v: v as (number | null)[], days });
  }
  if (entries.length === 0) return fail("Enter values for at least one material.");
  const late = await lateness(vendorId, "FG_COVERAGE", date);
  if (late.late && !delayReason) return fail("This is your first FG coverage update after the due time. Enter a delay reason.", { needsDelayReason: true });

  try {
    const r = await createSubmission({
      session, module: "FG_COVERAGE", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      remarks: "FG Stock Coverage Report",
      insertRows: async (tx, sid) => {
        for (const e of entries) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.fg_coverage_report_line
              (submission_id, vendor_id, allocation_id, total_stock_qty, subpart_t1_stock_qty, t1_vendor_stock_qty, coverage_days)
            VALUES (${sid}::uuid, ${vendorId}::uuid, ${e.row.allocationId}::uuid, ${e.v[0]}, ${e.v[1]}, ${e.v[2]}, ${e.days})`;
        }
        return entries.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, "FG stock coverage report"), at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

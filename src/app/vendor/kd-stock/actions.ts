"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { fgRows } from "@/lib/vendor-data";
import { createSubmission, explainDbError, lateness, num, submitMessage, text, type SubmitState } from "@/lib/submissions";

const fail = (error: string, needsDelayReason = false): SubmitState => ({ ok: false, error, needsDelayReason, at: Date.now() });

export async function submitKdStock(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const date = businessToday();
  const rows = await fgRows(session.vendorId!, date, "KD");
  const allowed = new Set(rows.map((r) => r.allocation_id));
  for (const k of fd.keys()) {
    const id = /^[a-z]+\.([0-9a-f-]{36})$/.exec(k)?.[1];
    if (id && !allowed.has(id)) return fail("One of these KD materials is not allocated to you, so the submission was rejected.");
  }
  const values: { id: string; q: (number | null)[]; remarks: string | null }[] = [];
  for (const r of rows) {
    const q = ["avail", "transit", "req", "days"].map((f) => num(fd.get(`${f}.${r.allocation_id}`)));
    const remarks = text(fd.get(`remarks.${r.allocation_id}`));
    if (q.includes("invalid")) return fail(`${r.material_number}: values must be numbers of 0 or more.`);
    if (q.every((v) => v === null) && !remarks) continue;
    values.push({ id: r.allocation_id, q: q as (number | null)[], remarks });
  }
  if (values.length === 0) return fail("Enter stock for at least one KD material.");
  const delayReason = text(fd.get("delayReason"), 500);
  if ((await lateness(session.vendorId!, "KD_STOCK", date)).late && !delayReason) return fail("This is your first KD update after the due time. Enter a delay reason.", true);

  try {
    const r = await createSubmission({
      session, module: "KD_STOCK", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      insertRows: async (tx, sid) => {
        for (const v of values) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.kd_stock_position
              (submission_id, vendor_id, allocation_id, available_kd_stock_qty, transit_qty, required_qty, vendor_reported_coverage_days, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${v.id}::uuid, ${v.q[0]}, ${v.q[1]}, ${v.q[2]}, ${v.q[3]}, ${v.remarks})`;
        }
        return values.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, "KD stock"), at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { l2Mappings } from "@/lib/vendor-data";
import { createSubmission, explainDbError, lateness, num, submitMessage, text, type SubmitState } from "@/lib/submissions";

const fail = (error: string, needsDelayReason = false): SubmitState => ({ ok: false, error, needsDelayReason, at: Date.now() });

export async function submitL2Stock(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const date = businessToday();
  const maps = await l2Mappings(session.vendorId!, date);
  const allowed = new Set(maps.map((m) => m.mapping_id));
  for (const k of fd.keys()) {
    const id = /^[a-z]+\.([0-9a-f-]{36})$/.exec(k)?.[1];
    if (id && !allowed.has(id)) return fail("One of these L2 parts is not mapped to your materials, so the submission was rejected.");
  }
  const values: { id: string; planLine: string | null; q: (number | null)[]; expDate: string | null; remarks: string | null }[] = [];
  for (const m of maps) {
    const id = m.mapping_id;
    const q = ["req", "avail", "transit", "expqty", "days"].map((f) => num(fd.get(`${f}.${id}`)));
    const expDate = text(fd.get(`expdate.${id}`), 10);
    const remarks = text(fd.get(`remarks.${id}`));
    if (q.includes("invalid")) return fail(`${m.l2_number}: quantities must be numbers of 0 or more.`);
    if (expDate && !/^\d{4}-\d{2}-\d{2}$/.test(expDate)) return fail(`${m.l2_number}: invalid replenishment date.`);
    if (q.every((v) => v === null) && !expDate && !remarks) continue;
    values.push({ id, planLine: m.plan_line_id, q: q as (number | null)[], expDate, remarks });
  }
  if (values.length === 0) return fail("Enter availability for at least one L2 part.");
  const delayReason = text(fd.get("delayReason"), 500);
  if ((await lateness(session.vendorId!, "L2_STOCK", date)).late && !delayReason) return fail("This is your first L2 update after the due time. Enter a delay reason.", true);

  try {
    const r = await createSubmission({
      session, module: "L2_STOCK", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      insertRows: async (tx, sid) => {
        for (const v of values) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.l2_stock_position
              (submission_id, vendor_id, mapping_id, plan_line_id, required_qty, available_stock_qty, transit_qty,
               expected_replenishment_qty, vendor_reported_coverage_days, expected_replenishment_date, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${v.id}::uuid, ${v.planLine}::uuid,
                    ${v.q[0]}, ${v.q[1]}, ${v.q[2]}, ${v.q[3]}, ${v.q[4]}, ${v.expDate}::date, ${v.remarks})`;
        }
        return values.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, "L2 availability"), at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

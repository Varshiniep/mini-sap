"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { matReqRows, REQ_DAYS } from "@/lib/mat-req-plan";
import { createSubmission, explainDbError, num, submitMessage, text, type SubmitState } from "@/lib/submissions";

const fail = (error: string): SubmitState => ({ ok: false, error, at: Date.now() });

/** Saves the Daily Material Requirement Plan as a new MAT_REQ_PLAN version, one line per material that has values. */
export async function submitMatReqPlan(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const vendorId = session.vendorId!;
  const date = businessToday();
  const rows = await matReqRows(vendorId, date);
  const allowed = new Set(rows.map((r) => r.allocationId));
  for (const k of fd.keys()) {
    const id = /^[a-z0-9]+\.([0-9a-f-]{36})$/.exec(k)?.[1];
    if (id && !allowed.has(id)) return fail("One of these materials is not allocated to your vendor account, so the submission was rejected.");
  }
  const entries: { id: string; closing: number | null; wip: number | null; req: (number | null)[] }[] = [];
  for (const r of rows) {
    const closing = num(fd.get(`closing.${r.allocationId}`));
    const wip = num(fd.get(`wip.${r.allocationId}`));
    const req = Array.from({ length: REQ_DAYS }, (_, k) => num(fd.get(`d${k}.${r.allocationId}`)));
    if (closing === "invalid" || wip === "invalid" || req.includes("invalid")) return fail(`${r.materialNumber}: quantities must be numbers of 0 or more.`);
    if (closing === null && wip === null && req.every((x) => x === null)) continue;
    entries.push({ id: r.allocationId, closing: closing as number | null, wip: wip as number | null, req: req as (number | null)[] });
  }
  if (entries.length === 0) return fail("Enter values for at least one material.");

  try {
    const r = await createSubmission({
      session, module: "MAT_REQ_PLAN", date, delayReason: null, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      remarks: "Daily Material Requirement Plan",
      insertRows: async (tx, sid) => {
        for (const e of entries) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.material_requirement_plan_line
              (submission_id, vendor_id, allocation_id, closing_stock_qty, wip_qty, required_qty)
            VALUES (${sid}::uuid, ${vendorId}::uuid, ${e.id}::uuid, ${e.closing}, ${e.wip}, ${e.req}::numeric[])`;
        }
        return entries.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, "Daily material requirement plan"), at: Date.now() };
  } catch (e) {
    return { ok: false, error: explainDbError(e), at: Date.now() };
  }
}

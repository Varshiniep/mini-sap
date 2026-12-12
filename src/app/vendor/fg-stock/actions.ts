"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { fgRows } from "@/lib/vendor-data";
import { createSubmission, explainDbError, lateness, num, submitMessage, text, type ModuleCode, type SubmitState } from "@/lib/submissions";

const STOCK_FIELDS = ["hmi", "wh", "t1", "transit", "t1transit", "wip"] as const;
const SLOT_STATUS = ["PENDING", "SUPPLIED", "PARTIAL", "DELAYED"];

function fail(error: string, extra: Partial<Extract<SubmitState, { ok: false }>> = {}): SubmitState {
  return { ok: false, error, at: Date.now(), ...extra };
}

/** Allocation ids posted in the form (fields are named `<field>.<allocationId>`). */
function postedIds(fd: FormData) {
  const ids = new Set<string>();
  for (const k of fd.keys()) {
    const m = /^[a-z0-9]+\.([0-9a-f-]{36})$/.exec(k);
    if (m) ids.add(m[1]);
  }
  return ids;
}

async function common(fd: FormData, module: ModuleCode) {
  const session = await requireRole("VENDOR");
  const date = businessToday();
  const delayReason = text(fd.get("delayReason"), 500);
  const late = await lateness(session.vendorId!, module, date);
  return { session, date, delayReason, late: late.late };
}

export async function submitFgStock(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const { session, date, delayReason, late } = await common(fd, "FG_STOCK");
  const rows = await fgRows(session.vendorId!, date);
  const allowed = new Map(rows.map((r) => [r.allocation_id, r]));
  // Blueprint scenario 16: a material that is not allocated to this vendor is rejected.
  if ([...postedIds(fd)].some((id) => !allowed.has(id))) return fail("One of these materials is not allocated to your vendor account, so the submission was rejected.");

  const values: { id: string; planLine: string | null; q: (number | null)[]; remarks: string | null }[] = [];
  for (const r of rows) {
    const q = STOCK_FIELDS.map((f) => num(fd.get(`${f}.${r.allocation_id}`)));
    const remarks = text(fd.get(`remarks.${r.allocation_id}`));
    if (q.includes("invalid")) return fail(`${r.material_number}: quantities must be numbers of 0 or more.`);
    if (q.every((v) => v === null) && !remarks) continue;
    values.push({ id: r.allocation_id, planLine: r.plan_line_id, q: q as (number | null)[], remarks });
  }
  if (values.length === 0) return fail("Enter stock for at least one material.");
  if (late && !delayReason) return fail("This is your first FG stock update after the due time. Enter a delay reason.", { needsDelayReason: true });

  try {
    const r = await createSubmission({
      session, module: "FG_STOCK", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      insertRows: async (tx, sid) => {
        for (const v of values) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.fg_stock_position
              (submission_id, vendor_id, allocation_id, plan_line_id, hmi_stock_qty, vendor_warehouse_stock_qty,
               t1_vendor_stock_qty, vendor_transit_qty, t1_vendor_transit_qty, wip_qty, as_of_at, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${v.id}::uuid, ${v.planLine}::uuid,
                    ${v.q[0]}, ${v.q[1]}, ${v.q[2]}, ${v.q[3]}, ${v.q[4]}, ${v.q[5]}, now(), ${v.remarks})`;
        }
        return values.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, "FG stock"), at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

export async function submitFgCoverage(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const { session, date, delayReason, late } = await common(fd, "FG_COVERAGE");
  const rows = await fgRows(session.vendorId!, date);
  const allowed = new Map(rows.map((r) => [r.allocation_id, r]));
  if ([...postedIds(fd)].some((id) => !allowed.has(id))) return fail("One of these materials is not allocated to your vendor account, so the submission was rejected.");

  const values: { id: string; planLine: string | null; d2: number | null; d3: number | null; days: number | null; hours: number | null; remarks: string | null }[] = [];
  for (const r of rows) {
    const d2 = num(fd.get(`d2.${r.allocation_id}`)), d3 = num(fd.get(`d3.${r.allocation_id}`));
    const days = num(fd.get(`days.${r.allocation_id}`)), hours = num(fd.get(`hours.${r.allocation_id}`));
    const remarks = text(fd.get(`remarks.${r.allocation_id}`));
    if ([d2, d3, days, hours].includes("invalid")) return fail(`${r.material_number}: values must be numbers of 0 or more.`);
    if ([d2, d3, days, hours].every((v) => v === null) && !remarks) continue;
    values.push({ id: r.allocation_id, planLine: r.plan_line_id, d2: d2 as number | null, d3: d3 as number | null, days: days as number | null, hours: hours as number | null, remarks });
  }
  if (values.length === 0) return fail("Enter coverage for at least one material.");
  if (late && !delayReason) return fail("This is your first FG coverage update after the due time. Enter a delay reason.", { needsDelayReason: true });

  try {
    const r = await createSubmission({
      session, module: "FG_COVERAGE", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      insertRows: async (tx, sid) => {
        for (const v of values) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.fg_coverage_detail
              (submission_id, vendor_id, allocation_id, plan_line_id, d_plus_2_coverage_qty, d_plus_3_coverage_qty,
               vendor_reported_coverage_days, vendor_reported_coverage_hours, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${v.id}::uuid, ${v.planLine}::uuid, ${v.d2}, ${v.d3}, ${v.days}, ${v.hours}, ${v.remarks})`;
        }
        return values.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, "FG coverage"), at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

export async function submitRollingPlan(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const { session, date, delayReason, late } = await common(fd, "ROLLING_PLAN");
  const allocationId = String(fd.get("allocationId") ?? "");
  const rows = await fgRows(session.vendorId!, date);
  const row = rows.find((r) => r.allocation_id === allocationId);
  if (!row) return fail("This material is not allocated to your vendor account, so the submission was rejected.");

  const slots = await prisma.slot_definition.findMany({ where: { approval_status: { not: "RETIRED" }, plant_id: null }, orderBy: { slot_seq: "asc" } });
  const values: { slotId: string; slotDate: string; planned: number | null; actual: number | null; expected: number | null; status: string; remarks: string | null }[] = [];
  for (const s of slots) {
    const planned = num(fd.get(`planned.${s.slot_code}`)), actual = num(fd.get(`actual.${s.slot_code}`)), expected = num(fd.get(`expected.${s.slot_code}`));
    const status = String(fd.get(`status.${s.slot_code}`) ?? "PENDING");
    const remarks = text(fd.get(`remarks.${s.slot_code}`), 500);
    if ([planned, actual, expected].includes("invalid")) return fail(`${s.slot_code}: quantities must be numbers of 0 or more.`);
    if (!SLOT_STATUS.includes(status)) return fail(`${s.slot_code}: invalid supply status.`);
    if ([planned, actual, expected].every((v) => v === null) && !remarks && status === "PENDING") continue;
    // T01–T12 cover 48 hours from the reporting date: day offset from the slot's start offset.
    const d = new Date(date + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + Math.floor(s.start_offset_minutes / 1440));
    values.push({ slotId: s.slot_definition_id, slotDate: d.toISOString().slice(0, 10), planned: planned as number | null, actual: actual as number | null, expected: expected as number | null, status, remarks });
  }
  if (values.length === 0) return fail("Enter at least one slot.");
  if (late && !delayReason) return fail("This is your first rolling-plan update after the due time. Enter a delay reason.", { needsDelayReason: true });

  try {
    const r = await createSubmission({
      session, module: "ROLLING_PLAN", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      remarks: `${row.material_number} ${row.plant_code} ${row.shop_name}`,
      insertRows: async (tx, sid) => {
        for (const v of values) {
          // balance_qty stays empty: the balance formula is not approved yet (blueprint 8.4 C).
          await tx.$executeRaw`
            INSERT INTO vendor_ops.rolling_plan_slot
              (submission_id, vendor_id, allocation_id, plan_line_id, slot_date, slot_definition_id,
               planned_supply_qty, actual_supply_qty, expected_supply_qty, supply_status, remarks)
            VALUES (${sid}::uuid, ${session.vendorId}::uuid, ${allocationId}::uuid, ${row.plan_line_id}::uuid, ${v.slotDate}::date,
                    ${v.slotId}::uuid, ${v.planned}, ${v.actual}, ${v.expected}, ${v.status}, ${v.remarks})`;
        }
        return values.length;
      },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: submitMessage(r, `Rolling plan for ${row.material_number}`), at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { fgDetailRows, coverageDays, FG_DAYS, STOCK_FIELDS, type FgDetailRow } from "@/lib/fg-details";
import { createSubmissionGroup, explainDbError, lateness, num, text, type SubmitState, type Tx } from "@/lib/submissions";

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

function addDays(date: string, k: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + k);
  return d.toISOString().slice(0, 10);
}

type Entry = { row: FgDetailRow; stock: (number | null)[]; cover: (number | null)[]; remarks: (string | null)[]; days: number | null };

/**
 * The combined FG Stock Details save. One submit writes, all or nothing:
 *  - FG_STOCK      fg_stock_position (HMI, vendor WH, T1 vendor, transit, T1 transit)
 *  - FG_COVERAGE   fg_coverage_detail (D+2/D+3 and coverage days, for reports and the heatmap)
 *                  plus fg_coverage_day (D+0..D+10 with the plan snapshot and the remark for short days)
 *  - ROLLING_PLAN  rolling_plan_slot T01..T06 of the reporting day from the 4-hour plan
 */
export async function submitFgStockDetails(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const vendorId = session.vendorId!;
  const date = businessToday();
  const delayReason = text(fd.get("delayReason"), 500);
  const rows = await fgDetailRows(vendorId, date);
  const allowed = new Map(rows.map((r) => [r.allocationId, r]));
  // Blueprint scenario 16: a material that is not allocated to this vendor is rejected.
  if ([...postedIds(fd)].some((id) => !allowed.has(id))) return fail("One of these materials is not allocated to your vendor account, so the submission was rejected.");

  const entries: Entry[] = [];
  for (const r of rows) {
    const id = r.allocationId;
    const stock = STOCK_FIELDS.map((f) => num(fd.get(`${f}.${id}`)));
    // Days without production (plan "–") have no box and are not saved.
    const cover = Array.from({ length: FG_DAYS }, (_, k) => (r.plan[k] === null ? null : num(fd.get(`d${k}.${id}`))));
    if ([...stock, ...cover].includes("invalid")) return fail(`${r.materialNumber}: quantities must be numbers of 0 or more.`);
    const s = stock as (number | null)[], c = cover as (number | null)[];
    const remarks = Array.from({ length: FG_DAYS }, (_, k) => text(fd.get(`remark${k}.${id}`), 500));
    const days = num(fd.get(`days.${id}`));
    if (days === "invalid" || (days !== null && !Number.isInteger(days))) return fail(`${r.materialNumber}: stock coverage days must be a whole number of days, like 5.`);
    if (s.every((v) => v === null) && c.every((v) => v === null) && days === null) continue;
    for (let k = 0; k < FG_DAYS; k++) {
      const req = r.plan[k], q = c[k];
      if (req !== null && q !== null && q < req && !remarks[k]) {
        return fail(`${r.materialNumber} D+${k}: ${q} is below the plan requirement of ${req}. Enter a remark for that day.`);
      }
      // A remark is kept only for a day that is short.
      if (!(req !== null && q !== null && q < req)) remarks[k] = null;
    }
    entries.push({ row: r, stock: s, cover: c, remarks, days });
  }
  if (entries.length === 0) return fail("Enter stock or coverage for at least one material.");

  const stockRows = entries.filter((e) => e.stock.some((v) => v !== null));
  const coverRows = entries.filter((e) => e.days !== null || e.cover.some((v) => v !== null));
  const rollRows = entries.filter((e) => e.row.fourHour !== null);

  const modules = [
    ...(stockRows.length ? ["FG_STOCK" as const] : []),
    ...(coverRows.length ? ["FG_COVERAGE" as const] : []),
    ...(rollRows.length ? ["ROLLING_PLAN" as const] : []),
  ];
  const late = (await Promise.all(modules.map((m) => lateness(vendorId, m, date)))).some((l) => l.late);
  if (late && !delayReason) return fail("This is your first FG stock update after the due time. Enter a delay reason.", { needsDelayReason: true });

  const slots = rollRows.length
    ? await prisma.slot_definition.findMany({
        where: { approval_status: { not: "RETIRED" }, plant_id: null, start_offset_minutes: { lt: 1440 } },
        orderBy: { slot_seq: "asc" },
      })
    : [];
  const idempotencyKey = text(fd.get("idempotencyKey"), 90);
  const base = { session, date, delayReason, idempotencyKey };

  try {
    const results = await createSubmissionGroup([
      ...(stockRows.length ? [{
        ...base, module: "FG_STOCK" as const,
        insertRows: async (tx: Tx, sid: string) => {
          for (const e of stockRows) {
            await tx.$executeRaw`
              INSERT INTO vendor_ops.fg_stock_position
                (submission_id, vendor_id, allocation_id, plan_line_id, hmi_stock_qty, vendor_warehouse_stock_qty,
                 t1_vendor_stock_qty, vendor_transit_qty, t1_vendor_transit_qty, wip_qty, as_of_at, remarks)
              VALUES (${sid}::uuid, ${vendorId}::uuid, ${e.row.allocationId}::uuid, ${e.row.planLineId}::uuid,
                      ${e.stock[0]}, ${e.stock[1]}, ${e.stock[2]}, ${e.stock[3]}, ${e.stock[4]}, NULL, now(), NULL)`;
          }
          return stockRows.length;
        },
      }] : []),
      ...(coverRows.length ? [{
        ...base, module: "FG_COVERAGE" as const,
        insertRows: async (tx: Tx, sid: string) => {
          let n = 0;
          for (const e of coverRows) {
            await tx.$executeRaw`
              INSERT INTO vendor_ops.fg_coverage_detail
                (submission_id, vendor_id, allocation_id, plan_line_id, d_plus_2_coverage_qty, d_plus_3_coverage_qty,
                 vendor_reported_coverage_days, vendor_reported_coverage_hours, remarks)
              VALUES (${sid}::uuid, ${vendorId}::uuid, ${e.row.allocationId}::uuid, ${e.row.planLineId}::uuid,
                      ${e.cover[2]}, ${e.cover[3]}, ${e.days ?? (coverageDays(e.row.plan, e.cover) === null ? null : Math.floor(coverageDays(e.row.plan, e.cover)!))}, NULL, NULL)`;
            for (let k = 0; k < FG_DAYS; k++) {
              if (e.cover[k] === null) continue;
              await tx.$executeRaw`
                INSERT INTO vendor_ops.fg_coverage_day
                  (submission_id, vendor_id, allocation_id, day_offset, coverage_date, plan_qty, coverage_qty, remarks)
                VALUES (${sid}::uuid, ${vendorId}::uuid, ${e.row.allocationId}::uuid, ${k}, ${addDays(date, k)}::date,
                        ${e.row.plan[k]}, ${e.cover[k]}, ${e.remarks[k]})`;
            }
            n++;
          }
          return n;
        },
      }] : []),
      ...(rollRows.length && slots.length ? [{
        ...base, module: "ROLLING_PLAN" as const,
        insertRows: async (tx: Tx, sid: string) => {
          for (const e of rollRows) {
            for (const sl of slots) {
              await tx.$executeRaw`
                INSERT INTO vendor_ops.rolling_plan_slot
                  (submission_id, vendor_id, allocation_id, plan_line_id, slot_date, slot_definition_id, planned_supply_qty, supply_status)
                VALUES (${sid}::uuid, ${vendorId}::uuid, ${e.row.allocationId}::uuid, ${e.row.planLineId}::uuid, ${date}::date,
                        ${sl.slot_definition_id}::uuid, ${e.row.fourHour}, 'PENDING')`;
            }
          }
          return rollRows.length;
        },
      }] : []),
    ]);
    revalidatePath("/vendor", "layout");
    const lateNote = results.some((r) => r.is_late) ? " (recorded as late)" : "";
    const v = results.map((r) => `${r.module.replace("_", " ").toLowerCase()} v${r.version_no}`).join(", ");
    return { ok: true, message: `FG stock details submitted for ${entries.length} material(s): ${v}${lateNote}.`, at: Date.now() };
  } catch (e) {
    return fail(explainDbError(e));
  }
}

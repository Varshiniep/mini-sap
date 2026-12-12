"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { businessToday } from "@/lib/scope";
import { kdLines, kdWeekMonday } from "@/lib/kd-subparts";
import { createSubmission, explainDbError, lateness, num, submitMessage, text, type SubmitState } from "@/lib/submissions";

const fail = (error: string, needsDelayReason = false): SubmitState => ({ ok: false, error, needsDelayReason, at: Date.now() });

/** "08/12/2026, 19/12/2026" -> ["2026-12-08", "2026-12-19"], or null when any part is not a real date. */
function parseEta(s: string | null): string[] | null {
  if (!s) return [];
  const out: string[] = [];
  for (const p of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(p);
    if (!m) return null;
    const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    if (d.getUTCDate() !== +m[1] || d.getUTCMonth() !== +m[2] - 1) return null;
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export async function submitKdStock(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const vendorId = session.vendorId!;
  // Weekly update: the submission belongs to this week's Monday.
  const date = kdWeekMonday(businessToday());
  const lines = await kdLines(vendorId, date);
  const allowed = new Set(lines.map((l) => l.id));
  for (const k of fd.keys()) {
    const id = /^[a-z]+\.([0-9a-f-]{36})$/.exec(k)?.[1];
    if (id && !allowed.has(id)) return fail("One of these sub-parts is not in your list, so the submission was rejected.");
  }
  const values: { id: string; stock: number | null; days: number | null; transit: number | null; eta: string[]; remarks: string | null }[] = [];
  for (const l of lines) {
    const stock = num(fd.get(`stock.${l.id}`)), days = num(fd.get(`days.${l.id}`)), transit = num(fd.get(`transit.${l.id}`));
    const etaText = text(fd.get(`eta.${l.id}`), 200);
    const remarks = text(fd.get(`remarks.${l.id}`), 500);
    if ([stock, days, transit].includes("invalid")) return fail(`${l.subName}: quantities must be numbers of 0 or more.`);
    if (days !== null && !Number.isInteger(days)) return fail(`${l.subName}: coverage days must be a whole number of days, like 46.`);
    const eta = parseEta(etaText);
    if (eta === null) return fail(`${l.subName}: ETA dates must be dd/mm/yyyy, separated by commas.`);
    if (stock === null && days === null && transit === null && eta.length === 0 && !remarks) continue;
    if (typeof transit === "number" && transit > 0 && eta.length === 0) return fail(`${l.subName}: ${transit} is in transit. Enter the ETA date to Chennai.`);
    values.push({ id: l.id, stock: stock as number | null, days: days as number | null, transit: transit as number | null, eta, remarks });
  }
  if (values.length === 0) return fail("Enter stock for at least one sub-part.");
  const delayReason = text(fd.get("delayReason"), 500);
  if ((await lateness(vendorId, "KD_STOCK", date)).late && !delayReason) return fail("Monday 10:00 has passed and this week's KD update was not sent. Enter a delay reason.", true);

  try {
    const r = await createSubmission({
      session, module: "KD_STOCK", date, delayReason, idempotencyKey: text(fd.get("idempotencyKey"), 100),
      remarks: "Vendor sub parts source details",
      insertRows: async (tx, sid) => {
        for (const v of values) {
          await tx.$executeRaw`
            INSERT INTO vendor_ops.kd_subpart_stock
              (submission_id, vendor_id, kd_subpart_id, stock_qty, coverage_days, in_transit_qty, eta_dates, remarks)
            VALUES (${sid}::uuid, ${vendorId}::uuid, ${v.id}::uuid, ${v.stock}, ${v.days}, ${v.transit}, ${v.eta}::date[], ${v.remarks})`;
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

/** The vendor types a new sub-part source line for one of its HMI end items. */
export async function addKdSubpart(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const vendorId = session.vendorId!;
  const endId = String(fd.get("end") ?? "");
  const [end] = await prisma.$queryRaw<{ material_number: string }[]>`
    SELECT m.material_number FROM core.vendor_material_allocation a JOIN core.material m ON m.material_id = a.material_id
    WHERE a.allocation_id = ${endId}::uuid AND a.vendor_id = ${vendorId}::uuid AND a.status = 'ACTIVE' AND m.material_type = 'KD'`.catch(() => []);
  if (!end) return fail("Select one of your KD parts.");
  const model = text(fd.get("model"), 60) ?? "Common";
  const subno = text(fd.get("subno"), 60);
  const subname = text(fd.get("subname"), 200);
  const source = String(fd.get("source") ?? "KD");
  const origin = text(fd.get("origin"), 60);
  const route = text(fd.get("route"), 200);
  const tdays = num(fd.get("transitdays"));
  if (!subname) return fail("Enter the sub-part name.");
  if (!origin) return fail("Enter the origin country.");
  if (tdays === null || tdays === "invalid" || !Number.isInteger(tdays)) return fail("Transit time must be a whole number of days.");
  if (source !== "KD" && source !== "LP") return fail("Source must be KD or LP.");
  try {
    const [row] = await prisma.$queryRaw<{ kd_subpart_id: string }[]>`
      INSERT INTO core.vendor_kd_subpart
        (vendor_id, end_allocation_id, model_code, sub_part_number, sub_part_name, sub_part_source, origin_country, transit_days, route, created_by)
      VALUES (${vendorId}::uuid, ${endId}::uuid, ${model}, ${subno}, ${subname}, ${source}, ${origin}, ${tdays}, ${route}, ${session.userId}::uuid)
      RETURNING kd_subpart_id`;
    await writeAudit({
      userId: session.userId, role: session.role, portal: "VENDOR", module: "KD_STOCK", action: "ADD_KD_SUBPART",
      entitySchema: "core", entityTable: "vendor_kd_subpart", entityId: row.kd_subpart_id,
      after: { end_item: end.material_number, model, sub_part: subname, source, origin, transit_days: tdays, route },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: `${subname} added for ${end.material_number}.`, at: Date.now() };
  } catch (e) {
    const msg = String((e as Error)?.message ?? "");
    if (msg.includes("uq_kdsub_line")) return fail(`${subname} from ${origin} is already listed for ${end.material_number}.`);
    return fail(explainDbError(e));
  }
}

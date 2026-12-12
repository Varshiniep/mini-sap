"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { businessToday } from "@/lib/scope";
import { fgRows, l2Mappings } from "@/lib/vendor-data";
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
  const values: { id: string; planLine: string | null; q: (number | null)[]; expDate: string | null }[] = [];
  for (const m of maps) {
    const id = m.mapping_id;
    const q = ["req", "avail", "transit", "expqty", "days"].map((f) => num(fd.get(`${f}.${id}`)));
    const expDate = text(fd.get(`expdate.${id}`), 10);
    if (q.includes("invalid")) return fail(`${m.l2_number}: quantities must be numbers of 0 or more.`);
    if (expDate && !/^\d{4}-\d{2}-\d{2}$/.test(expDate)) return fail(`${m.l2_number}: invalid replenishment date.`);
    const [req, avail, , expQty, days] = q as (number | null)[];
    if (days !== null && !Number.isInteger(days)) return fail(`${m.l2_number}: coverage days must be a whole number of days, like 5.`);
    if (q.every((v) => v === null) && !expDate) continue;
    if (req !== null && avail !== null && avail < req && (!expDate || expQty === null)) {
      return fail(`${m.l2_number}: available stock ${avail} is below the requirement ${req}. Enter the expected replenishment date and quantity.`);
    }
    values.push({ id, planLine: m.plan_line_id, q: q as (number | null)[], expDate });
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
                    ${v.q[0]}, ${v.q[1]}, ${v.q[2]}, ${v.q[3]}, ${v.q[4]}, ${v.expDate}::date, NULL)`;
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

/**
 * The vendor types a new FG-to-L2 sub-part line. The L2 part and the sub-vendor
 * are reused when they already exist (by part number / sub-vendor name), otherwise
 * created. Every addition is audited.
 */
export async function addL2Mapping(_: SubmitState, fd: FormData): Promise<SubmitState> {
  const session = await requireRole("VENDOR");
  const vendorId = session.vendorId!;
  const date = businessToday();
  const fgId = String(fd.get("fg") ?? "");
  const fg = (await fgRows(vendorId, date)).find((r) => r.allocation_id === fgId);
  if (!fg) return fail("Select one of your FG materials.");
  const l2no = text(fd.get("l2no"), 40)?.toUpperCase().replace(/\s+/g, "") ?? null;
  const l2name = text(fd.get("l2name"), 200);
  const svname = text(fd.get("svname"), 200);
  const svloc = text(fd.get("svloc"), 200);
  const vfg = text(fd.get("vfg"), 60);
  const source = String(fd.get("source") ?? "LP");
  const usage = num(fd.get("usage"));
  if (!l2no || !/^[A-Z0-9-]{3,40}$/.test(l2no)) return fail("Enter the L2 part number (letters, digits or dashes).");
  if (!l2name) return fail("Enter the L2 description.");
  if (!svname) return fail("Enter the sub-vendor name.");
  if (usage === null || usage === "invalid" || usage <= 0) return fail("Usage per FG must be more than 0.");
  if (source !== "LP" && source !== "KD") return fail("Source must be LP or KD.");

  try {
    const code = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fg_l2_mapping_add'))`;
      const [mat] = await tx.$queryRaw<{ material_id: string; material_type: string }[]>`
        SELECT material_id, material_type FROM core.material WHERE material_number = ${l2no}`;
      if (mat && mat.material_type !== "L2") throw new Error(`USER:${l2no} is already a ${mat.material_type} part number, not an L2 sub-part.`);
      const materialId = mat?.material_id ?? (await tx.$queryRaw<{ material_id: string }[]>`
        INSERT INTO core.material (material_number, material_name, material_type, part_level)
        VALUES (${l2no}, ${l2name}, 'L2', 'SUB_PART') RETURNING material_id`)[0].material_id;

      const [sv] = await tx.$queryRaw<{ sub_vendor_id: string }[]>`
        SELECT sub_vendor_id FROM core.sub_vendor WHERE lower(sub_vendor_name) = lower(${svname}) LIMIT 1`;
      const subVendorId = sv?.sub_vendor_id ?? (await tx.$queryRaw<{ sub_vendor_id: string }[]>`
        INSERT INTO core.sub_vendor (sub_vendor_code, sub_vendor_name, location)
        SELECT 'SV' || lpad((COALESCE(max(substring(sub_vendor_code FROM '^SV(\\d+)$')::int), 0) + 1)::text, 3, '0'), ${svname}, ${svloc}
        FROM core.sub_vendor RETURNING sub_vendor_id`)[0].sub_vendor_id;

      const [dup] = await tx.$queryRaw<{ mapping_code: string }[]>`
        SELECT mapping_code FROM core.fg_l2_mapping
        WHERE fg_allocation_id = ${fgId}::uuid AND l2_material_id = ${materialId}::uuid AND sub_vendor_id = ${subVendorId}::uuid
          AND status = 'ACTIVE' AND ${date}::date BETWEEN effective_from AND COALESCE(effective_to, 'infinity'::date)`;
      if (dup) throw new Error(`USER:${l2no} from ${svname} is already listed for ${fg.material_number} (${dup.mapping_code}).`);

      const [m] = await tx.$queryRaw<{ mapping_id: string; mapping_code: string }[]>`
        INSERT INTO core.fg_l2_mapping
          (mapping_code, fg_allocation_id, vendor_id, l2_material_id, sub_vendor_id, vendor_fg_part_number, usage_qty_per_fg,
           source_type, location, effective_from, status, remarks)
        SELECT 'MAP' || lpad((COALESCE(max(substring(mapping_code FROM '^MAP(\\d+)$')::int), 0) + 1)::text, 4, '0'),
               ${fgId}::uuid, ${vendorId}::uuid, ${materialId}::uuid, ${subVendorId}::uuid, ${vfg}, ${usage},
               ${source}, ${svloc}, ${date}::date, 'ACTIVE', 'Added by vendor'
        FROM core.fg_l2_mapping RETURNING mapping_id, mapping_code`;
      return m;
    });
    await writeAudit({
      userId: session.userId, role: session.role, portal: "VENDOR", module: "L2_STOCK", action: "ADD_L2_MAPPING",
      entitySchema: "core", entityTable: "fg_l2_mapping", entityId: code.mapping_id,
      after: { fg: fg.material_number, l2: l2no, l2_name: l2name, sub_vendor: svname, usage, source },
    });
    revalidatePath("/vendor", "layout");
    return { ok: true, message: `${l2no} added for ${fg.material_number} (${code.mapping_code}).`, at: Date.now() };
  } catch (e) {
    const msg = e instanceof Error && e.message.startsWith("USER:") ? e.message.slice(5) : explainDbError(e);
    return fail(msg);
  }
}

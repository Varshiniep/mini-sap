import "server-only";
import { createHash } from "node:crypto";
import { readSheet } from "read-excel-file/node";
import { prisma } from "@/lib/db";

/**
 * Production plan upload from Excel (Planning portal only).
 *
 * The sheet holds whole-material demand per date / plant / shop / material.
 * Every row is checked and staged in integration.import_batch / import_row.
 * Only when every row is VALID is a plan version published:
 *   - month with no plan yet  -> new plan PLAN-YYYY-MM, version 1
 *   - month with a plan       -> next version, the old ACTIVE one is SUPERSEDED (kept)
 * Plan lines are per vendor allocation: the row quantity is split by supply share.
 */

export const MAX_ROWS = 50_000;

const HEADERS = {
  sno: ["s.no", "s no", "sno", "s.no.", "serial no", "serial number", "sl no", "sl.no"],
  date: ["required date", "requirement date", "req date", "date"],
  plant: ["plant", "plant code"],
  shop: ["shop", "shop name", "shop code"],
  material: ["material", "material number", "material no", "material code", "part number", "part no"],
  description: ["part description", "part name", "material description", "description", "material name"],
  qty: ["requirement qty", "required qty", "requirement quantity", "qty", "quantity", "day qty"],
} as const;
type Field = keyof typeof HEADERS;
const REQUIRED: Field[] = ["sno", "date", "plant", "shop", "material", "description", "qty"];
const LABEL: Record<Field, string> = {
  sno: "S.No", date: "Required Date", plant: "Plant", shop: "Shop", material: "Material", description: "Part Description", qty: "Requirement Qty",
};
// Optional 4-hour plan: six slot columns for the required date, from 12 AM
// ("00-04", "00:00-04:00", "00:00 - 04:00", or T01..T06 / Slot 1..Slot 6).
const SLOT_HEADERS = Array.from({ length: 6 }, (_, i) => {
  const a = String(i * 4).padStart(2, "0"), b = String(i * 4 + 4).padStart(2, "0");
  return [`${a}-${b}`, `${a}:00-${b}:00`, `${a}:00 - ${b}:00`, `${a} - ${b}`, `${a}–${b}`, `${a}:00–${b}:00`, `t${String(i + 1).padStart(2, "0")}`, `slot ${i + 1}`, `slot${i + 1}`];
});

type Status = "VALID" | "REJECTED" | "DUPLICATE";
type Staged = {
  rowNumber: number;
  raw: Record<string, unknown>;
  material: string | null;
  plant: string | null;
  shop: string | null;
  date: string | null;
  qty: number | null;
  status: Status;
  error: string | null;
  slots: number[] | null;
  sno: number | null;
  allocations?: { allocation_id: string; share: number }[];
};

export type ImportResult = {
  ok: boolean;
  message: string;
  fileName?: string;
  planCode?: string;
  versionNo?: number;
  total: number;
  valid: number;
  rejected: number;
  duplicate: number;
  lines?: number;
  errors: { row: number; message: string }[];
};

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function toIsoDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // Excel dates have no time zone; read-excel-file returns them as UTC midnight.
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = String(v ?? "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s); // dd-mm-yyyy (Indian format)
  if (m) return valid(+m[3], +m[2], +m[1]);
  return null;
  function valid(y: number, mo: number, d: number) {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
  }
}

function toQty(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").trim().replaceAll(",", "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

/** Read the first sheet and map its header row to our fields. */
async function readRows(buf: Buffer) {
  const data = await readSheet(buf, { worker: false });
  if (data.length < 2) throw new Error("The first sheet has no data rows. Put the headings in row 1 and the plan from row 2.");
  const head = data[0].map(norm);
  const col: Partial<Record<Field, number>> = {};
  for (const f of Object.keys(HEADERS) as Field[]) {
    const i = head.findIndex((h) => (HEADERS[f] as readonly string[]).includes(h));
    if (i >= 0) col[f] = i;
  }
  const missing = REQUIRED.filter((f) => col[f] === undefined);
  if (missing.length) {
    throw new Error(`Missing column${missing.length > 1 ? "s" : ""}: ${missing.map((m) => LABEL[m]).join(", ")}. Use the template headings in row 1.`);
  }
  const slotCols = SLOT_HEADERS.map((names) => head.findIndex((h) => names.includes(h)));
  const slotsPresent = slotCols.filter((i) => i >= 0).length;
  if (slotsPresent > 0 && slotsPresent < 6) throw new Error("Missing column: the 4-hour plan needs all six slot columns 00-04, 04-08, 08-12, 12-16, 16-20 and 20-24 (or leave all six out).");
  const rows = data.slice(1)
    .map((r, i) => ({ r, n: i + 2 }))
    .filter(({ r }) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== ""));
  return { rows, col: col as Record<Field, number>, slotCols: slotsPresent ? slotCols : null, head: data[0].map((h) => String(h ?? "")) };
}

export async function importProductionPlan(opts: {
  file: File;
  revisionReason: string | null;
  userId: string;
  today: string;
}): Promise<ImportResult> {
  const empty = { total: 0, valid: 0, rejected: 0, duplicate: 0, errors: [] };
  const buf = Buffer.from(await opts.file.arrayBuffer());
  const fileName = opts.file.name.slice(0, 255);
  const fileHash = createHash("sha256").update(buf).digest("hex");

  let parsed: Awaited<ReturnType<typeof readRows>>;
  try {
    parsed = await readRows(buf);
  } catch (e) {
    const msg = e instanceof Error && /Missing column|no data rows/.test(e.message) ? e.message : "This file could not be read as an Excel (.xlsx) workbook.";
    return { ok: false, message: msg, fileName, ...empty };
  }
  if (parsed.rows.length > MAX_ROWS) return { ok: false, message: `The file has ${parsed.rows.length} rows; the limit is ${MAX_ROWS}.`, fileName, ...empty };

  // Master data, loaded once.
  const [shops, materials, allocations] = await Promise.all([
    prisma.$queryRaw<{ shop_id: string; plant_code: string; shop_code: string; shop_name: string }[]>`
      SELECT s.shop_id, p.plant_code, s.shop_code, s.shop_name FROM core.shop s JOIN core.plant p ON p.plant_id = s.plant_id`,
    prisma.$queryRaw<{ material_id: string; material_number: string; is_active: boolean }[]>`
      SELECT material_id, material_number, is_active FROM core.material`,
    prisma.$queryRaw<{ allocation_id: string; material_id: string; shop_id: string; effective_from: Date; effective_to: Date | null; share: string }[]>`
      SELECT allocation_id, material_id, shop_id, effective_from, effective_to, supply_share_pct::text AS share
      FROM core.vendor_material_allocation WHERE status = 'ACTIVE'`,
  ]);
  const shopKey = new Map<string, string>();
  for (const s of shops) {
    shopKey.set(`${norm(s.plant_code)}|${norm(s.shop_code)}`, s.shop_id);
    shopKey.set(`${norm(s.plant_code)}|${norm(s.shop_name)}`, s.shop_id);
  }
  const shopCode = new Map(shops.map((s) => [s.shop_id, s]));
  const matByNo = new Map(materials.map((m) => [norm(m.material_number), m]));
  const allocBy = new Map<string, typeof allocations>();
  for (const a of allocations) {
    const k = `${a.material_id}|${a.shop_id}`;
    allocBy.set(k, [...(allocBy.get(k) ?? []), a]);
  }

  // Row checks.
  const staged: Staged[] = [];
  const seen = new Map<string, number>();
  const seenSno = new Map<string, number>();
  const months = new Map<string, number>();
  const { col } = parsed;
  for (const { r, n } of parsed.rows) {
    const raw: Record<string, unknown> = {};
    parsed.head.forEach((h, i) => { if (h) raw[h] = r[i] instanceof Date ? (r[i] as Date).toISOString().slice(0, 10) : r[i]; });
    const errs: string[] = [];
    const date = toIsoDate(r[col.date]);
    const plant = String(r[col.plant] ?? "").trim().toUpperCase() || null;
    const shopIn = String(r[col.shop] ?? "").trim() || null;
    const matNo = String(r[col.material] ?? "").trim().toUpperCase() || null;
    const qty = toQty(r[col.qty]);
    const snoRaw = toQty(r[col.sno]);
    const desc = String(r[col.description] ?? "").trim();
    if (snoRaw === null) errs.push("S.No is missing or not a number");
    else if (!Number.isInteger(snoRaw) || snoRaw < 1) errs.push("S.No must be a whole number from 1");
    else if (seenSno.has(String(snoRaw))) errs.push(`S.No ${snoRaw} is repeated (also row ${seenSno.get(String(snoRaw))})`);
    else seenSno.set(String(snoRaw), n);
    if (!desc) errs.push("Part Description is missing");
    let slots: number[] | null = null;
    if (parsed.slotCols) {
      const vals = parsed.slotCols.map((i) => r[i]);
      if (vals.some((v) => v !== null && v !== undefined && String(v).trim() !== "")) {
        const nums = vals.map(toQty);
        if (nums.some((q) => q === null || q < 0)) errs.push("The six 4-hour slots must all be numbers, 0 or more (or all blank)");
        else {
          slots = nums as number[];
          const sum = slots.reduce((a, b) => a + b, 0);
          if (qty !== null && Math.abs(sum - qty) > 0.001) errs.push(`The 4-hour slots add up to ${sum}, not the Requirement Qty ${qty}`);
        }
      }
    }
    if (!date) errs.push("Required Date is missing or not a date");
    if (!plant) errs.push("Plant is missing");
    if (!shopIn) errs.push("Shop is missing");
    if (!matNo) errs.push("Material Number is missing");
    if (qty === null) errs.push("Requirement Qty is missing or not a number");
    else if (qty < 0) errs.push("Requirement Qty cannot be negative");
    else if (qty > 1e12) errs.push("Requirement Qty is too large");

    const shopId = plant && shopIn ? shopKey.get(`${norm(plant)}|${norm(shopIn)}`) : undefined;
    if (plant && shopIn && !shopId) errs.push(`Shop "${shopIn}" is not a shop of plant ${plant}`);
    const mat = matNo ? matByNo.get(norm(matNo)) : undefined;
    if (matNo && !mat) errs.push(`Material ${matNo} is not in the material master`);
    else if (mat && !mat.is_active) errs.push(`Material ${matNo} is inactive`);

    let allocs: Staged["allocations"];
    if (date && shopId && mat?.is_active) {
      const d = new Date(date + "T00:00:00Z");
      const live = (allocBy.get(`${mat.material_id}|${shopId}`) ?? []).filter((a) => a.effective_from <= d && (!a.effective_to || a.effective_to >= d));
      if (live.length === 0) errs.push(`No active vendor allocation for ${matNo} at ${plant} ${shopCode.get(shopId)?.shop_name} on ${date}`);
      else allocs = live.map((a) => ({ allocation_id: a.allocation_id, share: Number(a.share) }));
    }

    let status: Status = errs.length ? "REJECTED" : "VALID";
    if (status === "VALID") {
      const key = `${date}|${shopId}|${mat!.material_id}`;
      const first = seen.get(key);
      if (first) { status = "DUPLICATE"; errs.push(`Same date, plant, shop and material as row ${first}`); }
      else seen.set(key, n);
      months.set(date!.slice(0, 7), (months.get(date!.slice(0, 7)) ?? 0) + 1);
    }
    staged.push({
      rowNumber: n, raw, material: matNo?.slice(0, 40) ?? null, plant: plant?.slice(0, 10) ?? null,
      shop: shopId ? shopCode.get(shopId)!.shop_code : shopIn?.slice(0, 20) ?? null,
      date, qty: qty !== null && qty >= 0 && qty <= 1e12 ? qty : null, status, error: errs.join("; ").slice(0, 1000) || null, allocations: allocs, slots, sno: snoRaw,
    });
  }

  // One plan month per file: the month most rows fall in.
  const month = [...months.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (month) {
    for (const s of staged) {
      if (s.status === "VALID" && s.date!.slice(0, 7) !== month) {
        s.status = "REJECTED";
        s.error = `Date ${s.date} is outside the plan month ${month}; upload one month per file`;
      }
    }
  }

  const count = (st: Status) => staged.filter((s) => s.status === st).length;
  const totals = { total: staged.length, valid: count("VALID"), rejected: count("REJECTED"), duplicate: count("DUPLICATE") };
  const errors = staged.filter((s) => s.status !== "VALID").slice(0, 100).map((s) => ({ row: s.rowNumber, message: s.error ?? s.status }));
  const allValid = totals.valid > 0 && totals.valid === totals.total;

  const planCode = month ? `PLAN-${month}` : undefined;
  const existingPlan = planCode ? await prisma.production_plan.findUnique({ where: { plan_code: planCode } }) : null;
  const existing = existingPlan && {
    ...existingPlan,
    versions: await prisma.production_plan_version.findMany({ where: { production_plan_id: existingPlan.production_plan_id }, orderBy: { version_no: "desc" } }),
  };
  const activeVersion = existing?.versions.find((v) => v.status === "ACTIVE") ?? null;

  let refusal: string | null = null;
  if (totals.total === 0) refusal = "The file has no plan rows.";
  else if (!allValid) refusal = `Nothing was published: ${totals.rejected + totals.duplicate} of ${totals.total} rows need fixing. Correct them in Excel and upload again.`;
  else if (existing && !opts.revisionReason) refusal = `${planCode} already exists (active v${activeVersion?.version_no ?? "?"}). Enter a revision reason to publish this file as a new version.`;
  else if (activeVersion?.import_batch_id) {
    const prev = await prisma.import_batch.findUnique({ where: { import_batch_id: activeVersion.import_batch_id }, select: { file_hash: true } });
    if (prev?.file_hash === fileHash) refusal = `This exact file is already the active version (v${activeVersion.version_no}) of ${planCode}. Nothing changed.`;
  }

  // Stage the batch and every row (also for refused files, as an import record).
  const result = await prisma.$transaction(async (tx) => {
    const [batch] = await tx.$queryRaw<{ import_batch_id: string }[]>`
      INSERT INTO integration.import_batch (import_type, source_system, file_name, file_hash, import_version, uploaded_by, status,
             total_rows, valid_rows, rejected_rows, duplicate_rows, metadata)
      VALUES ('PRODUCTION_PLAN', 'EXCEL_UPLOAD', ${fileName}, ${fileHash}, ${planCode ?? null}, ${opts.userId}::uuid,
              ${refusal ? "REJECTED" : "COMPLETED"}, ${totals.total}, ${totals.valid}, ${totals.rejected}, ${totals.duplicate},
              ${JSON.stringify({ month: month ?? null, refused: refusal })}::jsonb)
      RETURNING import_batch_id`;
    const id = batch.import_batch_id;
    for (let i = 0; i < staged.length; i += 5000) {
      const part = staged.slice(i, i + 5000);
      await tx.$executeRaw`
        INSERT INTO integration.import_row (import_batch_id, row_number, raw_data, material_number, plant_code, shop_code,
               requirement_date, requirement_qty, validation_status, error_details)
        SELECT ${id}::uuid, r.n, r.raw::jsonb, r.mat, r.plant, r.shop, r.d::date, r.q::numeric, r.st, r.err
        FROM unnest(${part.map((s) => s.rowNumber)}::int[], ${part.map((s) => JSON.stringify(s.raw))}::text[],
                    ${part.map((s) => s.material)}::text[], ${part.map((s) => s.plant)}::text[], ${part.map((s) => s.shop)}::text[],
                    ${part.map((s) => s.date)}::text[], ${part.map((s) => (s.qty === null ? null : String(s.qty)))}::text[],
                    ${part.map((s) => s.status)}::text[], ${part.map((s) => s.error)}::text[])
             AS r(n, raw, mat, plant, shop, d, q, st, err)`;
    }
    if (refusal) return { batchId: id, versionNo: undefined, lines: 0, slots: 0 };

    // Publish.
    const [y, m] = month!.split("-").map(Number);
    const horizonEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    let planId: string;
    if (existing) planId = existing.production_plan_id;
    else {
      const [p] = await tx.$queryRaw<{ production_plan_id: string }[]>`
        INSERT INTO planning.production_plan (plan_code, plan_name, horizon_start_date, horizon_end_date)
        VALUES (${planCode}, ${"Monthly production plan " + new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })},
                ${month + "-01"}::date, ${horizonEnd}::date)
        RETURNING production_plan_id`;
      planId = p.production_plan_id;
    }
    const versionNo = (existing?.versions[0]?.version_no ?? 0) + 1;
    const supersedes = existing ? (activeVersion ?? existing.versions[0]).plan_version_id : null;
    if (activeVersion) {
      await tx.$executeRaw`UPDATE planning.production_plan_version SET status = 'SUPERSEDED' WHERE plan_version_id = ${activeVersion.plan_version_id}::uuid`;
    }
    const [v] = await tx.$queryRaw<{ plan_version_id: string }[]>`
      INSERT INTO planning.production_plan_version (production_plan_id, version_no, planning_date, status, supersedes_version_id,
             revision_date, revision_reason, published_by, published_at, import_batch_id)
      VALUES (${planId}::uuid, ${versionNo}, ${opts.today}::date, 'ACTIVE', ${supersedes}::uuid,
              ${existing ? opts.today : null}::date, ${existing ? opts.revisionReason : null}, ${opts.userId}::uuid, now(), ${id}::uuid)
      RETURNING plan_version_id`;

    // Split each row by supply share; whole units, the last vendor takes the rounding remainder.
    const lines: { alloc: string; d: string; q: string; key: string }[] = [];
    for (const s of staged) {
      const al = s.allocations!;
      const whole = Number.isInteger(s.qty!);
      let left = s.qty!;
      al.forEach((a, i) => {
        let q = i === al.length - 1 ? left : whole ? Math.round((s.qty! * a.share) / 100) : Math.round(s.qty! * a.share * 10) / 1000;
        if (i === al.length - 1) q = Math.round(q * 1000) / 1000;
        left -= q;
        lines.push({ alloc: a.allocation_id, d: s.date!, q: String(q), key: `SNO-${s.sno}` });
      });
    }
    for (let i = 0; i < lines.length; i += 5000) {
      const part = lines.slice(i, i + 5000);
      await tx.$executeRaw`
        INSERT INTO planning.production_plan_line (plan_version_id, allocation_id, requirement_date, requirement_qty, source_row_key)
        SELECT ${v.plan_version_id}::uuid, r.a::uuid, r.d::date, r.q::numeric, r.k
        FROM unnest(${part.map((l) => l.alloc)}::text[], ${part.map((l) => l.d)}::text[], ${part.map((l) => l.q)}::text[], ${part.map((l) => l.key)}::text[])
             AS r(a, d, q, k)`;
    }
    // 4-hour plan: slot quantities given in the file (six slots of the required date, from 12 AM), split by supply share like the day qty.
    const slotRows: { alloc: string; d: string; seq: number; q: string }[] = [];
    for (const s of staged) {
      if (!s.slots) continue;
      const al = s.allocations!;
      s.slots.forEach((sq, k) => {
        let left = sq;
        al.forEach((a, i) => {
          let q = i === al.length - 1 ? left : Number.isInteger(sq) ? Math.round((sq * a.share) / 100) : Math.round(sq * a.share * 10) / 1000;
          q = Math.round(q * 1000) / 1000;
          left -= q;
          slotRows.push({ alloc: a.allocation_id, d: s.date!, seq: k + 1, q: String(q) });
        });
      });
    }
    for (let i = 0; i < slotRows.length; i += 5000) {
      const part = slotRows.slice(i, i + 5000);
      await tx.$executeRaw`
        INSERT INTO planning.slot_demand (plan_version_id, allocation_id, demand_date, slot_definition_id, demand_qty)
        SELECT ${v.plan_version_id}::uuid, r.a::uuid, r.d::date, sd.slot_definition_id, r.q::numeric
        FROM unnest(${part.map((x) => x.alloc)}::text[], ${part.map((x) => x.d)}::text[], ${part.map((x) => x.seq)}::int[], ${part.map((x) => x.q)}::text[])
             AS r(a, d, seq, q)
        JOIN LATERAL (
          SELECT d.slot_definition_id FROM planning.slot_definition d
          WHERE d.plant_id IS NULL AND d.slot_seq = r.seq AND d.approval_status <> 'RETIRED'
            AND d.effective_from <= r.d::date AND (d.effective_to IS NULL OR d.effective_to >= r.d::date)
          ORDER BY d.effective_from DESC LIMIT 1) sd ON TRUE`;
    }
    await tx.$executeRaw`UPDATE integration.import_batch SET status = 'COMPLETED' WHERE import_batch_id = ${id}::uuid`;
    return { batchId: id, versionNo, lines: lines.length, slots: slotRows.length };
  }, { timeout: 120_000, maxWait: 10_000 });

  if (refusal) return { ok: false, message: refusal, fileName, planCode, ...totals, errors };
  return {
    ok: true,
    message: `${planCode} v${result.versionNo} is published and active. ${totals.valid} rows became ${result.lines} plan lines${result.slots ? ` and ${result.slots} 4-hour slot quantities` : ""}.`,
    fileName, planCode, versionNo: result.versionNo, lines: result.lines, ...totals, errors,
  };
}

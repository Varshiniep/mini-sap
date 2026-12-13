"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { writeAudit } from "@/lib/audit";
import { checkFeasibility, resolveScenario, RESULT_LABEL, type PartFeasibility } from "@/lib/plan-feasibility";
import { importProductionPlan, type ImportResult } from "@/lib/plan-import";

export type SendState = { ok: boolean; message: string; at: number } | undefined;

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);

/**
 * MRP sends the feasibility result of a plan change to the Chief MRP: one assessment per changed part
 * of the MRP's vendors, with the figures and reasons. A result the Chief already reviewed or asked
 * about is kept; the new check is saved as the next version.
 */
export async function sendFeasibility(_: SendState, fd: FormData): Promise<SendState> {
  const s = await requireRole("MRP");
  if (!s.mrpId) return { ok: false, message: "No MRP record is linked to your account.", at: Date.now() };
  const sc = await resolveScenario(`change:${String(fd.get("change") ?? "")}`);
  if (sc.kind !== "change") return { ok: false, message: "Choose a plan change first.", at: Date.now() };
  const remarks = String(fd.get("remarks") ?? "").trim().slice(0, 1000);
  const date = businessToday();
  const vendorIds = await assignedVendorIds(s.mrpId, date);
  const lines = await prisma.plan_change_line.findMany({ where: { change_request_id: sc.changeId, vendor_material_allocation: { vendor_id: { in: vendorIds } } }, select: { allocation_id: true, original_qty: true, revised_qty: true } });
  if (!lines.length) return { ok: false, message: `${sc.changeCode} has no changed lines for your vendors.`, at: Date.now() };
  const totals = new Map<string, { o: number; r: number }>();
  for (const l of lines) {
    const t = totals.get(l.allocation_id) ?? { o: 0, r: 0 };
    t.o += Number(l.original_qty ?? 0); t.r += Number(l.revised_qty ?? 0);
    totals.set(l.allocation_id, t);
  }
  const parts = (await checkFeasibility(vendorIds, date, sc)).filter((p) => totals.has(p.allocationId));
  const existing = await prisma.feasibility_assessment.findMany({ where: { change_request_id: sc.changeId, allocation_id: { in: parts.map((p) => p.allocationId) } }, orderBy: { version_no: "desc" } });
  const latest = new Map<string, (typeof existing)[number]>();
  for (const e of existing) if (!latest.has(e.allocation_id)) latest.set(e.allocation_id, e);

  const now = new Date();
  const data = (p: PartFeasibility) => {
    const t = totals.get(p.allocationId)!;
    const vendorDays = p.days.filter((d) => d.supplySource === "VENDOR").length;
    return {
      original_requirement_qty: t.o, revised_requirement_qty: t.r,
      available_fg_stock_qty: p.fgAvailable, fg_coverage_days: Math.max(0, p.coveredTo),
      l2_availability_note: p.l2Short.length ? cut(p.l2Short.map((x) => `${x.l2}: ${x.have ?? "-"} of ${x.need ?? "-"}${x.exp ? `, replenishment ${x.exp}` : ""}`).join("; "), 1000) : "No L2 sub-part short of requirement",
      kd_availability_note: p.kdLow.length ? cut(p.kdLow.map((x) => `${x.sub}: ${x.days} days`).join("; "), 1000) : "No KD sub-part below 35 days",
      supply_commitment_note: cut(`Supply D+0 to D+5: ${Math.round(p.supplyTotal)} of ${Math.round(p.reqTotal)}; declared FG coverage ${p.vendorCoverDays === null ? "not entered" : `D+${p.vendorCoverDays}`}${vendorDays ? `, ${vendorDays} days from day-wise entries` : ""}`, 1000),
      expected_replenishment_note: cut(`T1 stock ${p.t1 ?? 0}, T1 transit ${p.t1transit ?? 0}, FG transit ${p.transit ?? 0}`, 1000),
      rolling_plan_position_note: cut(`${p.firstShort ? `First short day ${p.firstShort}, short ${Math.round(p.shortTotal)} within D+2` : "No shortage within the D+2 norm"}${p.produceTotal > 0 ? `; ${Math.round(p.produceTotal)} to produce for D+3 to D+5` : ""}`, 1000),
      bottleneck: p.l2Short.length ? cut(`L2 ${p.l2Short[0].l2}`, 1000) : p.shortTotal > 0 ? "FG supply below revised plan" : null,
      mrp_remarks: cut([remarks ? `MRP remarks: ${remarks.replace(/[.\s]+$/, "")}.` : "", ...p.reasons].filter(Boolean).join(" "), 2000),
      feasibility_result: p.result, investigated_at: now, mrp_id: s.mrpId!,
    };
  };

  let created = 0, updated = 0;
  await prisma.$transaction(async (tx) => {
    for (const p of parts) {
      const prev = latest.get(p.allocationId);
      let id: string;
      if (prev && prev.review_status === "PENDING") {
        await tx.feasibility_assessment.update({ where: { assessment_id: prev.assessment_id }, data: data(p) });
        id = prev.assessment_id; updated++;
      } else {
        const row = await tx.feasibility_assessment.create({ data: { change_request_id: sc.changeId, allocation_id: p.allocationId, version_no: (prev?.version_no ?? 0) + 1, review_status: "PENDING", ...data(p) } });
        id = row.assessment_id; created++;
      }
      await tx.feasibility_input_snapshot.create({ data: { assessment_id: id, source_type: "CALCULATION", snapshot_data: JSON.parse(JSON.stringify(p)) } });
    }
    // The change counts as investigated once every changed part has a result.
    const open = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(DISTINCT l.allocation_id)::int AS n FROM planning.plan_change_line l
      WHERE l.change_request_id = ${sc.changeId}::uuid
        AND NOT EXISTS (SELECT 1 FROM planning.feasibility_assessment f WHERE f.change_request_id = l.change_request_id AND f.allocation_id = l.allocation_id AND f.feasibility_result IS NOT NULL)`;
    if (open[0].n === 0) await tx.plan_change_request.updateMany({ where: { change_request_id: sc.changeId, status: { in: ["OPEN", "UNDER_INVESTIGATION"] } }, data: { status: "INVESTIGATED" } });
  }, { timeout: 60_000 });

  const by = (r: string) => parts.filter((p) => p.result === r).length;
  await writeAudit({ userId: s.userId, role: s.role, portal: "MRP", module: "PLAN_FEASIBILITY", action: "SUBMIT", entitySchema: "planning", entityTable: "feasibility_assessment", entityId: sc.changeCode,
    after: { parts: parts.length, created, updated, notFeasible: by("NOT_FEASIBLE") } });
  revalidatePath("/mrp/plan-feasibility");
  revalidatePath("/chief", "layout");
  const summary = (["FEASIBLE", "FEASIBLE_WITH_MONITORING", "FEASIBLE_AFTER_REPLENISHMENT", "NOT_FEASIBLE"] as const).map((r) => `${by(r)} ${RESULT_LABEL[r].toLowerCase()}`).join(", ");
  return { ok: true, message: `Sent to the Chief MRP: ${parts.length} parts of ${sc.changeCode} (${summary}).`, at: Date.now() };
}

export type CheckState = (ImportResult & { at: number }) | undefined;

/**
 * MRP uploads a plan change file (only the changed days) to check its feasibility.
 * The file is validated and compared with the active plan like a Planning plan change,
 * but nothing is published; the page then shows the check for that file.
 */
export async function checkPlanFile(_: CheckState, fd: FormData): Promise<CheckState> {
  const s = await requireRole("MRP");
  const file = fd.get("file");
  const empty = { total: 0, valid: 0, rejected: 0, duplicate: 0, errors: [], at: Date.now() };
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose the plan change Excel file (.xlsx).", ...empty };
  if (file.size > 10 * 1024 * 1024) return { ok: false, message: "The file is larger than 10 MB.", ...empty };
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500) || null;
  let res: ImportResult;
  try {
    res = await importProductionPlan({ file, revisionReason: reason, userId: s.userId, today: businessToday(), mode: "CHECK" });
  } catch (e) {
    console.error("[plan-check]", e);
    return { ok: false, message: "The file could not be checked. Try again.", ...empty };
  }
  await writeAudit({ userId: s.userId, role: s.role, portal: "MRP", module: "PLAN_FEASIBILITY", action: res.ok ? "PLAN_CHANGE_CHECK" : "PLAN_CHANGE_CHECK_REFUSED",
    entitySchema: "integration", entityTable: "import_batch", entityId: res.checkId,
    after: { file: res.fileName, plan: res.planCode, version: res.versionNo, changedLines: res.changedLines, total: res.total, rejected: res.rejected, duplicate: res.duplicate } });
  if (res.ok && res.checkId) redirect(`/mrp/plan-feasibility?plan=check:${res.checkId}`);
  return { ...res, at: Date.now() };
}

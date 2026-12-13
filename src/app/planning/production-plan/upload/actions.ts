"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { writeAudit } from "@/lib/audit";
import { importProductionPlan, type ImportResult } from "@/lib/plan-import";

export type UploadState = (ImportResult & { at: number }) | undefined;

const MAX_BYTES = 10 * 1024 * 1024;
const blank = { total: 0, valid: 0, rejected: 0, duplicate: 0, errors: [] };

// Planning portal only. Vendors, MRPs and Chief MRP view the plan read-only:
// requireRole() runs before anything is read from the request.
export async function uploadProductionPlan(_: UploadState, fd: FormData): Promise<UploadState> {
  const s = await requireRole("PLANNING");
  const file = fd.get("file");
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 500) || null;
  const mode = fd.get("mode") === "CHANGE" ? "CHANGE" : "FULL";
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose the Excel file to upload.", ...blank, at: Date.now() };
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, message: "Upload an Excel workbook (.xlsx). Older .xls files must be saved as .xlsx first.", ...blank, at: Date.now() };
  if (file.size > MAX_BYTES) return { ok: false, message: "The file is larger than 10 MB.", ...blank, at: Date.now() };

  let res: ImportResult;
  try {
    res = await importProductionPlan({ file, revisionReason: reason, userId: s.userId, today: businessToday(), mode });
  } catch (e) {
    console.error("[plan-upload]", e);
    return { ok: false, message: "The upload could not be saved. If someone else uploaded the same month just now, refresh and try again.", ...blank, at: Date.now() };
  }
  await writeAudit({
    userId: s.userId, role: s.role, portal: "PLANNING", module: "PRODUCTION_PLAN", action: res.ok ? (mode === "CHANGE" ? "PLAN_CHANGE_UPLOAD" : "PLAN_UPLOAD") : (mode === "CHANGE" ? "PLAN_CHANGE_REFUSED" : "PLAN_UPLOAD_REFUSED"),
    entitySchema: "planning", entityTable: "production_plan_version", entityId: res.planCode,
    after: { mode, file: res.fileName, plan: res.planCode, version: res.versionNo, change: res.changeCode, changedLines: res.changedLines, total: res.total, valid: res.valid, rejected: res.rejected, duplicate: res.duplicate },
    reason: reason ?? undefined,
  });
  if (res.ok) {
    for (const p of ["/planning/production-plan", "/planning/plan-change", "/vendor/production-plan", "/mrp/production-plan", "/mrp/plan-feasibility", "/chief/plan-changes"]) revalidatePath(p);
  }
  return { ...res, at: Date.now() };
}

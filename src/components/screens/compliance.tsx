import { prisma } from "@/lib/db";
import { Badge } from "@/components/ui";
import { businessToday } from "@/lib/scope";
import { checklistAsOf } from "@/lib/checklist-clock";

export const MODULES = ["FG_STOCK", "FG_COVERAGE", "ROLLING_PLAN", "L2_STOCK", "KD_STOCK", "CHECKLIST"] as const;
export const MODULE_LABEL: Record<string, string> = {
  MAT_REQ_PLAN: "Material Requirement Plan",
  FG_STOCK: "FG Stock",
  FG_COVERAGE: "FG Coverage",
  ROLLING_PLAN: "Rolling Plan",
  L2_STOCK: "L2 Availability",
  KD_STOCK: "KD Availability",
  CHECKLIST: "Checklist",
};

export function complianceTone(status: string | undefined) {
  if (!status) return "grey";
  if (status === "COMPLETED_ON_TIME") return "green";
  if (status.startsWith("COMPLETED")) return "yellow";
  if (status === "MISSED") return "red";
  return "grey";
}

export function ComplianceBadge({ status }: { status?: string }) {
  return <Badge tone={complianceTone(status)}>{status ? status.replaceAll("_", " ").toLowerCase() : "pending"}</Badge>;
}

/** Latest accepted submission per module for vendors on a reporting date. */
export async function moduleSubmissions(vendorIds: string[], date: string) {
  if (vendorIds.length === 0) return new Map<string, Map<string, Date>>();
  // Today follows the demo clock: an update entered after it (e.g. 10:39 while the demo clock says 10:31) does not count yet.
  const asOf = date === businessToday() ? await checklistAsOf(date) : null;
  const rows = await prisma.vendor_submission.groupBy({
    by: ["vendor_id", "module_code"],
    where: { vendor_id: { in: vendorIds }, reporting_date: new Date(date), status: { in: ["SUBMITTED", "VALIDATED"] }, ...(asOf ? { submitted_at: { lte: asOf } } : {}) },
    _max: { submitted_at: true },
  });
  const out = new Map<string, Map<string, Date>>();
  for (const r of rows) {
    if (!out.has(r.vendor_id)) out.set(r.vendor_id, new Map());
    out.get(r.vendor_id)!.set(r.module_code, r._max.submitted_at!);
  }
  return out;
}

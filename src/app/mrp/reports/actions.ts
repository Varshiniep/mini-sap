"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { daySummary } from "@/lib/reports";
import { vendorCoverageStatus } from "@/lib/mrp-fg-coverage";
import { writeAudit } from "@/lib/audit";

export type RepState = { ok: boolean; message: string; at: number } | undefined;

/** Builds today's MRP daily report from live data and submits it to the Chief MRP as a new version. */
export async function submitDailyReport(_: RepState, fd: FormData): Promise<RepState> {
  const s = await requireRole("MRP");
  if (!s.mrpId) return { ok: false, message: "No MRP record is linked to your account.", at: Date.now() };
  const date = businessToday();
  const sdh = String(fd.get("sdh") ?? "").trim().slice(0, 500) || null;
  const mrp = await prisma.mrp.findUnique({ where: { mrp_id: s.mrpId } });
  // The report keeps the day's figures and the vendor coverage status table exactly as the MRP sent it.
  const [summary, coverage] = await Promise.all([daySummary(s.mrpId, date), assignedVendorIds(s.mrpId, date).then((ids) => vendorCoverageStatus(ids, date))]);
  const data = JSON.parse(JSON.stringify({ ...summary, coverage }));
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"report" + s.mrpId + date}))`;
    const prev = await tx.report_snapshot.findFirst({ where: { report_type: "MRP_DAILY", mrp_id: s.mrpId, report_date: new Date(date) }, orderBy: { version_no: "desc" } });
    const version = (prev?.version_no ?? 0) + 1;
    const code = `MRP-${mrp!.mrp_code}-${date.replaceAll("-", "")}${version > 1 ? `-V${version}` : ""}`;
    return tx.report_snapshot.create({
      data: {
        report_code: code, report_type: "MRP_DAILY", report_date: new Date(date), mrp_id: s.mrpId, version_no: version,
        supersedes_report_id: prev?.report_id ?? null, status: prev ? "CORRECTED" : "SUBMITTED", prepared_by: s.userId,
        sdh_details: sdh, submitted_at: new Date(), report_data: data,
      },
    });
  });
  await writeAudit({ userId: s.userId, role: s.role, portal: "MRP", module: "REPORTS", action: "SUBMIT", entitySchema: "analytics", entityTable: "report_snapshot", entityId: row.report_id, after: { code: row.report_code, version: row.version_no } });
  revalidatePath("/mrp/reports");
  return { ok: true, message: `Report ${row.report_code} submitted to the Chief MRP.`, at: Date.now() };
}

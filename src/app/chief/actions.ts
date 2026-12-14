"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { businessToday } from "@/lib/scope";
import { managementReport } from "@/lib/chief-management";
import { pickDate } from "@/lib/format";

const reviewSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(["REVIEWED", "CLARIFICATION_REQUESTED"]),
  comment: z.string().trim().max(4000),
});

const feasibilitySchema = reviewSchema.extend({ decision: z.enum(["REVIEWED", "CLARIFICATION_REQUESTED", "FURTHER_INVESTIGATION"]) });

/** Chief MRP reviews an MRP daily report: accept it, or ask for clarification (with a comment). */
export async function reviewReport(fd: FormData) {
  const s = await requireRole("CHIEF_MRP");
  const p = reviewSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return;
  if (p.data.decision === "CLARIFICATION_REQUESTED" && !p.data.comment) return;
  const r = await prisma.report_snapshot.findUnique({ where: { report_id: p.data.id } });
  if (!r) return;
  await prisma.$transaction([
    prisma.report_snapshot.update({ where: { report_id: r.report_id }, data: { status: p.data.decision, reviewed_by: s.userId, reviewed_at: new Date() } }),
    ...(p.data.comment ? [prisma.report_comment.create({ data: { report_id: r.report_id, comment_type: p.data.decision === "REVIEWED" ? "COMMENT" : "CLARIFICATION_REQUEST", comment_text: p.data.comment, commented_by: s.userId } })] : []),
  ]);
  await writeAudit({ userId: s.userId, role: s.role, portal: "CHIEF_MRP", module: "REPORTS", action: "REVIEW", entitySchema: "analytics", entityTable: "report_snapshot", entityId: r.report_id, before: { status: r.status }, after: { status: p.data.decision } });
  revalidatePath("/chief", "layout");
}

/** Chief MRP reviews an MRP's feasibility check on a revised plan. */
export async function reviewFeasibility(fd: FormData) {
  const s = await requireRole("CHIEF_MRP");
  const p = feasibilitySchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return;
  if (p.data.decision !== "REVIEWED" && !p.data.comment) return;
  // "Further investigation" is a clarification request whose comment says so; the MRP re-investigates.
  const decision = p.data.decision === "FURTHER_INVESTIGATION" ? "CLARIFICATION_REQUESTED" : p.data.decision;
  const comment = p.data.decision === "FURTHER_INVESTIGATION" ? `Further investigation requested: ${p.data.comment}` : p.data.comment;
  const f = await prisma.feasibility_assessment.findUnique({ where: { assessment_id: p.data.id } });
  if (!f) return;
  await prisma.feasibility_assessment.update({
    where: { assessment_id: f.assessment_id },
    data: { review_status: decision, reviewed_by: s.userId, reviewed_at: new Date(), chief_mrp_comments: comment || f.chief_mrp_comments },
  });
  await writeAudit({ userId: s.userId, role: s.role, portal: "CHIEF_MRP", module: "PLAN_CHANGE", action: "REVIEW", entitySchema: "planning", entityTable: "feasibility_assessment", entityId: f.assessment_id, before: { review_status: f.review_status }, after: { review_status: decision, comment } });
  revalidatePath("/chief", "layout");
}

/** Chief MRP stores the day-wise management report (sections A to L) as a new archived version. */
export async function generateManagementReport(fd: FormData) {
  const s = await requireRole("CHIEF_MRP");
  const today = businessToday();
  const date = pickDate(String(fd.get("date") ?? ""), today);
  if (date > today) return;
  const remarks = String(fd.get("remarks") ?? "").trim().slice(0, 2000);
  const user = await prisma.app_user.findUnique({ where: { user_id: s.userId }, select: { full_name: true, login_id: true } });
  const data = JSON.parse(JSON.stringify(await managementReport(date, user ? `${user.full_name} (${user.login_id})` : "Chief MRP", remarks)));
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"mgmt" + date}))`;
    const prev = await tx.report_snapshot.findFirst({ where: { report_type: "MANAGEMENT_DAILY", mrp_id: null, report_date: new Date(date) }, orderBy: { version_no: "desc" } });
    const version = (prev?.version_no ?? 0) + 1;
    return tx.report_snapshot.create({
      data: {
        report_code: `MGMT-${date.replaceAll("-", "")}${version > 1 ? `-V${version}` : ""}`, report_type: "MANAGEMENT_DAILY", report_date: new Date(date), version_no: version,
        supersedes_report_id: prev?.report_id ?? null, status: "SUBMITTED", prepared_by: s.userId, submitted_at: new Date(), report_data: data,
      },
    });
  });
  await writeAudit({ userId: s.userId, role: s.role, portal: "CHIEF_MRP", module: "REPORTS", action: "GENERATE", entitySchema: "analytics", entityTable: "report_snapshot", entityId: row.report_id, after: { code: row.report_code, version: row.version_no } });
  revalidatePath("/chief", "layout");
}

/** Chief MRP decides a plan change: feasible (tick) or not, with a remark. The MRPs see it on their Plan Feasibility page. */
export async function decidePlanChange(fd: FormData) {
  const s = await requireRole("CHIEF_MRP");
  const code = String(fd.get("change") ?? "");
  const feasible = fd.get("feasible") === "on";
  const remark = String(fd.get("remark") ?? "").trim().slice(0, 1000) || null;
  const c = await prisma.plan_change_request.findUnique({ where: { change_code: code } });
  if (!c) return;
  await prisma.plan_change_request.update({ where: { change_request_id: c.change_request_id }, data: { status: "REVIEWED" } });
  await writeAudit({ userId: s.userId, role: s.role, portal: "CHIEF_MRP", module: "PLAN_CHANGE", action: "PLAN_CHANGE_DECISION", entitySchema: "planning", entityTable: "plan_change_request", entityId: c.change_request_id, before: { status: c.status }, after: { changeCode: code, feasible, remark } });
  revalidatePath("/chief", "layout");
  revalidatePath("/mrp", "layout");
}

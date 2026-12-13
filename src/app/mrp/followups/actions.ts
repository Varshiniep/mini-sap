"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { canSeeVendor, businessToday } from "@/lib/scope";
import { writeAudit } from "@/lib/audit";
import { sendMail } from "@/lib/mailer";

export type FuState = { ok: boolean; message: string; at: number } | undefined;

const CATEGORIES = ["FG_SHORTAGE", "COVERAGE", "L2", "KD", "ROLLING_PLAN", "CHECKLIST", "DATA_PENDING", "PLAN_CHANGE", "OTHER"] as const;
const STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;
const opt = (max: number) => z.string().trim().max(max).transform((v) => v || null);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).transform((v) => v || null);

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a vendor");

const createSchema = z.object({
  vendor: uuid,
  category: z.enum(CATEGORIES),
  subject: z.string().trim().min(3, "Enter a subject").max(200),
  description: z.string().trim().min(3, "Write the points to mention").max(2000),
  expected: date,
});

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Vendor e-mail address: the vendor master's, else the vendor login's. */
async function vendorEmail(vendorId: string) {
  const v = await prisma.vendor.findUnique({ where: { vendor_id: vendorId }, select: { vendor_code: true, vendor_name: true, contact_person: true, email: true } });
  if (!v) return null;
  const u = v.email ? null : await prisma.app_user.findFirst({ where: { vendor_id: vendorId, email: { not: null } }, select: { email: true } });
  return { ...v, to: v.email ?? u?.email ?? null };
}

/** Follow-up by e-mail: saves the follow-up and sends the e-mail to the vendor straight away. */
export async function sendFollowupEmail(_: FuState, fd: FormData): Promise<FuState> {
  const s = await requireRole("MRP");
  const p = createSchema.safeParse(Object.fromEntries(fd));
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Check the form", at: Date.now() };
  if (!s.mrpId || !(await canSeeVendor(s, p.data.vendor))) return { ok: false, message: "This vendor is not assigned to you.", at: Date.now() };
  const v = await vendorEmail(p.data.vendor);
  if (!v) return { ok: false, message: "Vendor not found.", at: Date.now() };
  if (!v.to) return { ok: false, message: `${v.vendor_code} has no e-mail address in the vendor master. Ask the admin to add one.`, at: Date.now() };
  const mrp = await prisma.mrp.findUnique({ where: { mrp_id: s.mrpId }, select: { mrp_name: true } });

  const today = businessToday();
  const code = `FU-${today.replaceAll("-", "")}-${v.vendor_code}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const hello = `Dear ${v.contact_person || v.vendor_name},`;
  const due = p.data.expected ? `Please resolve this by ${new Date(p.data.expected).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })}.` : null;
  const sign = `Regards,\n${mrp?.mrp_name ?? s.fullName}\nMRP, HMIL`;
  const paras = [hello, p.data.description, ...(due ? [due] : []), `Reference: ${code}`, sign];
  const mail = {
    to: v.to, toName: v.contact_person, subject: p.data.subject,
    text: paras.join("\n\n"),
    html: paras.map((x) => `<p>${esc(x).replaceAll("\n", "<br>")}</p>`).join(""),
  };
  const sent = await sendMail(mail);
  const stamp = new Date().toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

  const row = await prisma.vendor_followup.create({
    data: {
      followup_code: code, vendor_id: p.data.vendor, mrp_id: s.mrpId, issue_category: p.data.category,
      issue_description: `${p.data.subject}\n\n${p.data.description}`.slice(0, 2000),
      followup_type: "EMAIL", mrp_action: `E-mail to ${v.to}`, followup_date: new Date(today),
      expected_resolution_date: p.data.expected ? new Date(p.data.expected) : null, status: "OPEN",
      remarks: sent.ok ? `E-mail sent ${stamp} IST` : `E-mail not sent: ${sent.error}`.slice(0, 1000),
    },
  });
  await writeAudit({ userId: s.userId, role: s.role, portal: "MRP", module: "FOLLOWUP", action: "CREATE", entitySchema: "vendor_ops", entityTable: "vendor_followup", entityId: row.followup_id, after: { code, category: p.data.category, emailed: sent.ok } });
  revalidatePath("/mrp/followups");
  return sent.ok
    ? { ok: true, message: `E-mail sent to ${v.vendor_code} (${v.to}). Follow-up ${code} saved.`, at: Date.now() }
    : { ok: false, message: `Follow-up ${code} saved, but the e-mail was not sent: ${sent.error}`, at: Date.now() };
}

const updateSchema = z.object({
  id: uuid,
  status: z.enum(STATUSES),
  response: opt(1000),
});

export async function updateFollowup(fd: FormData) {
  const s = await requireRole("MRP");
  const p = updateSchema.safeParse(Object.fromEntries(fd));
  if (!p.success || !s.mrpId) return;
  // Only the MRP's own follow-ups for vendors still in scope.
  const fu = await prisma.vendor_followup.findFirst({ where: { followup_id: p.data.id, mrp_id: s.mrpId } });
  if (!fu || !(await canSeeVendor(s, fu.vendor_id))) return;
  const closed = p.data.status === "RESOLVED" || p.data.status === "CLOSED";
  await prisma.vendor_followup.update({
    where: { followup_id: fu.followup_id },
    data: {
      status: p.data.status,
      vendor_response: p.data.response ?? fu.vendor_response,
      closure_date: closed ? (fu.closure_date ?? new Date(businessToday())) : null,
    },
  });
  await writeAudit({ userId: s.userId, role: s.role, portal: "MRP", module: "FOLLOWUP", action: "UPDATE", entitySchema: "vendor_ops", entityTable: "vendor_followup", entityId: fu.followup_id, before: { status: fu.status }, after: { status: p.data.status } });
  revalidatePath("/mrp/followups");
}

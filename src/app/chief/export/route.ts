import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { departmentDay } from "@/lib/chief";
import { materialRisks } from "@/lib/chief-risks";
import { managementReport, managementRows, type ManagementReport } from "@/lib/chief-management";
import { prisma } from "@/lib/db";
import { pickDate, fmtDateTime } from "@/lib/format";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? fmtDateTime(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const csv = (head: string[], rows: unknown[][]) => "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");

/** Excel (CSV) downloads for the Chief MRP reports: kind = vendors | risks | mrps | management (report=<id> for a stored version). */
export async function GET(req: Request) {
  await requireRole("CHIEF_MRP");
  const url = new URL(req.url);
  const date = pickDate(url.searchParams.get("date") ?? undefined, businessToday());
  const mrp = url.searchParams.get("mrp") || undefined;
  const plant = url.searchParams.get("plant") || undefined;
  const vendor = url.searchParams.get("vendor") || undefined;
  const kind = url.searchParams.get("kind") ?? "vendors";
  if (kind === "management") {
    const id = url.searchParams.get("report");
    const stored = id && /^[0-9a-f-]{36}$/i.test(id) ? await prisma.report_snapshot.findFirst({ where: { report_id: id, report_type: "MANAGEMENT_DAILY" } }) : null;
    const r = (stored?.report_data as ManagementReport | null) ?? (await managementReport(date, "Chief MRP (live, not stored)"));
    const name = `${stored?.report_code ?? `management-${date}`}.csv`;
    return new Response(csv(["Section", "Item", "Value"], managementRows(r)), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
  }
  const dept = await departmentDay(date);
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp) && (!plant || v.plants.includes(plant)) && (!vendor || v.vendorCode === vendor));
  let body: string;
  if (kind === "mrps") {
    body = csv(["MRP", "MRP Name", "Vendors", "FG Updated", "FG Pending", "Red", "Orange", "Green", "Not Reported", "KD Red", "Checklist On Time", "In Grace", "After grace time", "Not Submitted", "10:01 Alerts", "10:31 Escalations", "Open Follow-ups", "Daily Report", "Report Status"],
      dept.byMrp.filter((m) => !mrp || m.mrpCode === mrp).map((m) => [m.mrpCode, m.mrpName, m.vendors, m.fgUpdated, m.fgPending, m.red, m.orange, m.green, m.notReported, m.kdRed, m.ck.ON_TIME, m.ck.GRACE, m.ck.AFTER, m.ck.NOT, m.stage1, m.stage2, m.followupsOpen, m.report?.code ?? "", m.report?.status ?? "NOT SUBMITTED"]));
  } else if (kind === "risks") {
    const risks = await materialRisks(vendors, date);
    body = csv(["Vendor", "Vendor Name", "MRP", "Material No", "Material Name", "Plant", "Shop", "Available Stock", "3-day Requirement", "Shortage", "Coverage (D+N)", "Risk Status"],
      risks.map((r) => [r.vendorCode, r.vendorName, r.mrpCode, r.materialNumber, r.materialName, r.plantCode, r.shopName, r.stock, r.requirement, r.shortage, r.days === null ? "Not reported" : `D+${r.days}`, r.colour ?? "NOT REPORTED"]));
  } else {
    body = csv(["S.No", "Vendor Code", "Supplier Code", "Vendor Name", "MRP", "Plants", "Part Count", "KD Parts", "Updated", "Last Updated", "Lowest FG Coverage", "FG Status", "KD Coverage (days)", "KD Status", "Checklist", "Checklist Time", "10:01 Alert", "10:31 Escalation", "Delay Reason", "Remarks"],
      vendors.map((v, i) => [i + 1, v.vendorCode, v.supplierCode, v.vendorName, v.mrpCode, v.plants.join("/"), v.partCount, v.kdCount, v.updated ? "Yes" : "No", v.lastUpdated, v.fgDays === null ? "Not reported" : `D+${v.fgDays}`, v.fgColour ?? "", !v.hasKd ? "NA" : v.kdDays ?? "Not reported", v.kdColour ?? "", v.checklist.replace("_", " "), v.checklistAt, v.stage1At, v.stage2At, v.delayReason, v.remarks]));
  }
  const name = `${kind}-${mrp ?? "department"}-${date}.csv`;
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
}

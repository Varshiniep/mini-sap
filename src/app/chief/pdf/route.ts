import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { departmentDay } from "@/lib/chief";
import { materialRisks, partRisks, lastAssessedDay } from "@/lib/chief-risks";
import { trendDays } from "@/lib/chief-analytics";
import { vendorHeatmap, overallOf, riskValue, colourOf, HEAT_COLUMNS, RISK_LABEL } from "@/components/screens/risk";
import { managementReport, type ManagementReport } from "@/lib/chief-management";
import { fmtDate, fmtDateTime, fmtQty, pickDate } from "@/lib/format";
import { PdfDoc, pdfResponse, PDF_COLOURS as C, type Cell, type RGB } from "@/lib/pdf";
import { dailyReportPdf } from "@/lib/report-pdfs";
import { vendorAnalysis, dayColour } from "@/lib/vendor-coverage-trend";
import { mrpAnalytics, consolidatedCoverage, BUCKETS } from "@/lib/mrp-analytics";
import { consolidatedFeasibility, mrpCheckFeasibility } from "@/lib/chief-feasibility";
import { RESULT_LABEL } from "@/lib/plan-feasibility";
import { KD_MIN_DAYS, KD_NORM_TOP } from "@/lib/mrp-fg-coverage";
import { pickDays } from "@/components/ui";

const COLOUR_FILL: Record<string, RGB> = { RED: C.LIGHT_RED, ORANGE: [1, 0.93, 0.85], GREEN: C.LIGHT_GREEN };
const RESULT_FILL: Record<string, RGB> = { NOT_FEASIBLE: C.LIGHT_RED, FEASIBLE_AFTER_REPLENISHMENT: [1, 0.93, 0.85], FEASIBLE_WITH_MONITORING: C.LIGHT_AMBER, FEASIBLE: C.LIGHT_GREEN };
const lower = (s: string | null | undefined) => (s ?? "").replaceAll("_", " ").toLowerCase();
const time = (d: Date | null) => (d ? fmtDateTime(d).split(", ")[1] ?? "" : "");

/**
 * PDF downloads for the Chief MRP: kind = management (report=<id> or live for date) | consolidated | mrp-daily (mrp=<code>) | plan-change (change=<code>) | vendor-analysis (days, mrp, vendor) | mrp-analytics (mrp, date, days, vendor) | fg-coverage (date, mrp, vendor) | dashboard | mrp-list | checklist (date, plant, mrp) | heatmap (date, plant, mrp, vendor, category) | analytics (date, plant, mrp, vendor).
 */
export async function GET(req: Request) {
  const s = await requireRole("CHIEF_MRP");
  const url = new URL(req.url);
  const q = (k: string) => url.searchParams.get(k) || undefined;
  const date = pickDate(q("date"), businessToday());
  const footer = `HMIL Mini-SAP · generated ${fmtDateTime(new Date())} by ${s.fullName}`;
  const kind = q("kind") ?? "consolidated";

  if (kind === "mrp-daily") {
    const m = await prisma.mrp.findFirst({ where: { mrp_code: q("mrp") ?? "" } });
    if (!m) return new Response("Unknown MRP", { status: 404 });
    const ids = await assignedVendorIds(m.mrp_id, date);
    return pdfResponse(await dailyReportPdf({ vendorIds: ids, mrpLabel: `${m.mrp_code} ${m.mrp_name}`, date, userName: s.fullName }), `mrp-daily-report-${m.mrp_code}-${date}.pdf`);
  }

  if (kind === "management") {
    const id = q("report");
    const stored = id && /^[0-9a-f-]{36}$/i.test(id) ? await prisma.report_snapshot.findFirst({ where: { report_id: id, report_type: "MANAGEMENT_DAILY" } }) : null;
    const r = (stored?.report_data as ManagementReport | null) ?? (await managementReport(date, `${s.fullName} (live, not stored)`));
    return pdfResponse(managementPdf(r, stored ? `${stored.report_code} · version ${stored.version_no} · ${lower(stored.status)}` : "Live preview (not stored)", footer), `${stored?.report_code ?? `management-${r.A.date}`}.pdf`);
  }

  if (kind === "plan-change") {
    const buf = await planChangePdf(q("change"), footer);
    return buf ? pdfResponse(buf.pdf, `plan-change-${buf.code}.pdf`) : new Response("No plan change", { status: 404 });
  }

  if (kind === "fg-coverage") {
    return pdfResponse(await fgCoveragePdf(date, q("mrp"), q("vendor")?.toUpperCase(), footer), `fg-coverage-${q("mrp") ?? "all"}-${date}.pdf`);
  }

  if (kind === "mrp-analytics") {
    const m = await prisma.mrp.findFirst({ where: { mrp_code: q("mrp") ?? "" } });
    if (!m) return new Response("Unknown MRP", { status: 404 });
    const days = pickDays(q("days"), 14);
    return pdfResponse(await mrpAnalyticsPdf(m, days, date, q("vendor")?.toUpperCase(), footer), `mrp-analytics-${m.mrp_code}-${date}.pdf`);
  }

  if (kind === "vendor-analysis") {
    const days = pickDays(q("days"), 30);
    return pdfResponse(await vendorAnalysisPdf(days, q("mrp"), q("vendor"), footer), `vendor-performance-${q("mrp") ?? "all"}-${days}d-${businessToday()}.pdf`);
  }

  if (kind === "mrp-list") return pdfResponse(await mrpListPdf(date, footer), `individual-mrp-reports-${date}.pdf`);
  if (kind === "dashboard" || kind === "checklist" || kind === "heatmap" || kind === "analytics") {
    const dept = await departmentDay(date);
    const mrp = q("mrp"), plant = q("plant"), vendor = q("vendor")?.toUpperCase();
    const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp) && (!plant || v.plants.includes(plant)) && (!vendor || v.vendorCode === vendor));
    const filters = [mrp, plant, vendor && `vendor ${vendor}`].filter(Boolean).join(" · ");
    const sub = `${fmtDate(date)}${filters ? ` · ${filters}` : ""}`;
    if (kind === "dashboard") return pdfResponse(dashboardPdf(dept, sub, footer), `chief-dashboard-${date}.pdf`);
    if (kind === "checklist") return pdfResponse(checklistPdf(vendors, sub, footer), `checklist-alerts-${date}.pdf`);
    if (kind === "heatmap") return pdfResponse(await heatmapPdf(vendors, date, sub, q("category"), footer), `risk-heatmap-${date}.pdf`);
    return pdfResponse(await analyticsPdf(dept, vendors, date, sub, footer), `analytics-report-${date}.pdf`);
  }

  // Consolidated MRP report.
  const dept = await departmentDay(date);
  const mrp = q("mrp"), plant = q("plant"), vendor = q("vendor")?.toUpperCase();
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp) && (!plant || v.plants.includes(plant)) && (!vendor || v.vendorCode === vendor));
  const risks = await materialRisks(vendors, date);
  const filters = [mrp, plant, vendor && `vendor ${vendor}`].filter(Boolean).join(" · ");
  const doc = new PdfDoc({ title: "Consolidated MRP & FG Coverage Report", subtitle: `All MRPs combined · ${fmtDate(date)}${filters ? ` · ${filters}` : ""}`, footer });
  const t = dept.total;
  doc.kv([["Vendors", t.vendors], ["FG updated", `${t.fgUpdated} of ${t.vendors}`], ["Below D+2", t.red], ["At D+2", t.orange], ["Not reported", t.notReported], ["KD below 35 days", t.kdRed],
    ["Checklist on time", t.ck.ON_TIME], ["Not submitted", t.ck.NOT], ["10:31 escalations", t.stage2], ["Open follow-ups", t.followupsOpen], ["MRP reports in", t.reportsIn], ["Reviewed", t.reportsReviewed]], 6,
  [undefined, undefined, t.red ? C.LIGHT_RED : undefined, t.orange ? C.LIGHT_AMBER : undefined, undefined, t.kdRed ? C.LIGHT_RED : undefined]);
  doc.heading("FG coverage");
  fgCoverageSections(doc, await consolidatedCoverage(date, mrp, vendor));
  doc.heading("MRP-wise comparison");
  doc.table(
    [{ label: "MRP", width: 1.6 }, ...["Vendors", "FG updated", "Pending", "< D+2", "= D+2", "> D+2", "Not rep.", "KD < 35", "On time", "Grace", "After grace time", "Not subm.", "10:01", "10:31", "Follow-ups"].map((l) => ({ label: l, width: 0.7, align: "right" as const })), { label: "Daily report", width: 1.6 }],
    dept.byMrp.filter((m) => !mrp || m.mrpCode === mrp).map((m) => [`${m.mrpCode} ${m.mrpName}`, m.vendors, m.fgUpdated, m.fgPending, { text: m.red, fill: m.red ? C.LIGHT_RED : undefined }, { text: m.orange, fill: m.orange ? C.LIGHT_AMBER : undefined }, m.green, m.notReported, m.kdRed,
      m.ck.ON_TIME, m.ck.GRACE, m.ck.AFTER, m.ck.NOT, m.stage1, m.stage2, m.followupsOpen, m.report ? `${m.report.code} (${lower(m.report.status)})` : "Not submitted"]),
    { size: 7.5 },
  );
  doc.heading(`Vendors (${vendors.length})`);
  doc.table(
    [{ label: "S.No", width: 0.45, align: "right" }, { label: "Vendor", width: 2.4 }, { label: "MRP", width: 0.7 }, { label: "Plants", width: 0.9 }, { label: "Parts", width: 0.5, align: "right" }, { label: "Updated", width: 0.65, align: "center" },
      { label: "Lowest FG cover", width: 1 }, { label: "KD cover", width: 0.8 }, { label: "Checklist", width: 1 }, { label: "10:01 / 10:31", width: 1 }, { label: "Delay reason / remarks", width: 2.4 }],
    vendors.map((v, i): Cell[] => [i + 1, `${v.vendorCode} ${v.vendorName}`, v.mrpCode, v.plants.join(", "), v.partCount,
      { text: v.updated ? "Yes" : "No", color: v.updated ? undefined : C.RED, bold: !v.updated },
      { text: v.fgDays === null ? "Not reported" : `D+${v.fgDays}`, fill: v.fgColour ? COLOUR_FILL[v.fgColour] : undefined, bold: true },
      { text: !v.hasKd ? "NA" : v.kdDays === null ? "Not reported" : `${v.kdDays} days`, fill: v.kdColour ? COLOUR_FILL[v.kdColour] : undefined },
      `${lower(v.checklist)}${v.checklistAt ? ` ${time(v.checklistAt)}` : ""}`, [time(v.stage1At), time(v.stage2At)].filter(Boolean).join(" / ") || "-",
      [v.delayReason, v.remarks].filter(Boolean).join(" · ")]),
    { size: 7 },
  );
  doc.heading(`Material risk summary (${risks.length} parts at or below D+2)`);
  if (!risks.length) doc.text("No part is at or below the D+2 norm.");
  else doc.table(
    [{ label: "Vendor", width: 2 }, { label: "MRP", width: 0.7 }, { label: "Material", width: 2.4 }, { label: "Plant / shop", width: 1.5 }, { label: "Stock", width: 0.8, align: "right" }, { label: "3-day req.", width: 0.8, align: "right" }, { label: "Shortage", width: 0.8, align: "right" }, { label: "Coverage", width: 0.9 }],
    risks.map((r): Cell[] => [`${r.vendorCode} ${r.vendorName}`, r.mrpCode, `${r.materialNumber} ${r.materialName}`, `${r.plantCode} ${r.shopName}`, r.stock === null ? "-" : fmtQty(r.stock), fmtQty(r.requirement),
      { text: fmtQty(r.shortage), color: r.shortage > 0 ? C.RED : undefined, bold: r.shortage > 0 }, { text: r.days === null ? "Not reported" : `D+${r.days}`, fill: r.colour ? COLOUR_FILL[r.colour] : undefined, bold: true }]),
    { size: 7 },
  );
  return pdfResponse(doc.toBuffer(), `consolidated-${mrp ?? "department"}-${date}.pdf`);
}

function managementPdf(r: ManagementReport, version: string, footer: string) {
  const doc = new PdfDoc({ title: "Day-wise Management Report", subtitle: `${fmtDate(r.A.date)} · ${version} · plants ${r.A.plants.join(", ")} · MRPs ${r.A.mrps.join(", ")} · prepared by ${r.A.preparedBy}`, footer });
  const B = r.B;
  doc.heading("B. Department summary");
  doc.kv([["Vendors", B.vendors], ["Parts", B.parts], ["FG updated", B.fgUpdated], ["FG pending", B.fgPending], ["Below D+2", B.red], ["At D+2", B.orange],
    ["Above D+2", B.green], ["Not reported", B.notReported], ["KD below 35 days", B.kdRed], ["Checklist on time", B.onTime], ["In grace", B.grace], ["After grace time", B.after],
    ["Not submitted", B.notSubmitted], ["10:01 alerts", B.stage1], ["10:31 escalations", B.stage2], ["Open follow-ups", B.followupsOpen], ["MRP reports in", B.reportsIn], ["Reviewed", B.reportsReviewed]], 6,
  [undefined, undefined, undefined, B.fgPending ? C.LIGHT_AMBER : undefined, B.red ? C.LIGHT_RED : undefined, B.orange ? C.LIGHT_AMBER : undefined, C.LIGHT_GREEN, undefined, B.kdRed ? C.LIGHT_RED : undefined]);
  doc.heading("C. Individual MRP summary");
  doc.table([{ label: "MRP", width: 2 }, ...["Vendors", "FG updated", "< D+2", "= D+2", "KD < 35", "On time", "Not submitted", "10:31"].map((l) => ({ label: l, width: 0.8, align: "right" as const })), { label: "Daily report", width: 2 }],
    r.C.map((m) => [`${m.mrp} ${m.name}`, m.vendors, m.fgUpdated, { text: m.red, fill: m.red ? C.LIGHT_RED : undefined }, { text: m.orange, fill: m.orange ? C.LIGHT_AMBER : undefined }, m.kdRed, m.onTime, m.notSubmitted, m.stage2, m.report]), { size: 8 });
  doc.heading(`D. Material risk (${r.D.red} parts below D+2, ${r.D.orange} at D+2)`);
  if (r.D.top.length) doc.table([{ label: "Vendor", width: 1.6 }, { label: "MRP", width: 0.7 }, { label: "Material", width: 2.4 }, { label: "Plant / shop", width: 1.5 }, { label: "Stock", width: 0.8, align: "right" }, { label: "3-day req.", width: 0.8, align: "right" }, { label: "Coverage", width: 0.8 }],
    r.D.top.map((t) => [t.vendor, t.mrp, t.material, `${t.plant} ${t.shop}`, t.stock === null ? "-" : fmtQty(t.stock), fmtQty(t.requirement), { text: t.coverage, bold: true }]), { size: 7.5 });
  doc.heading("E. Checklist");
  doc.text(`Not submitted (${r.E.notSubmitted.length}): ${r.E.notSubmitted.map((v) => `${v.vendor} (${v.mrp})`).join(", ") || "none"}.`);
  if (r.E.late.length) doc.table([{ label: "Late vendor", width: 2 }, { label: "MRP", width: 0.7 }, { label: "Submitted", width: 1 }, { label: "Reason", width: 4 }], r.E.late.map((v) => [v.vendor, v.mrp, v.at, v.reason ?? "-"]), { size: 7.5 });
  doc.heading("F. Escalations");
  doc.text(`10:01 alerts (${r.F.stage1.length}): ${r.F.stage1.map((v) => `${v.vendor} (${v.mrp}) ${v.at}`).join(", ") || "none"}.`);
  doc.text(`10:31 escalations (${r.F.stage2.length}): ${r.F.stage2.map((v) => `${v.vendor} (${v.mrp}) ${v.at}`).join(", ") || "none"}.`);
  doc.heading(`G. Last ${r.G.days} days`);
  doc.text(`Checklist on time: ${r.G.onTimeShare}. 10:01 alerts: ${r.G.stage1}. 10:31 escalations: ${r.G.stage2}.`);
  if (r.G.repeatMissed.length) doc.text(`Missed 2 or more days: ${r.G.repeatMissed.map((m) => `${m.vendor} (${m.days} days)`).join(", ")}.`);
  if (r.G.repeatParams.length) doc.text(`Parameters red 3 or more days: ${r.G.repeatParams.map((p) => `${p.parameter} (${p.vendors} vendors)`).join(", ")}.`);
  doc.heading("H. Plan changes");
  if (!r.H.length) doc.text("No plan changes.");
  else doc.table([{ label: "Change", width: 1.2 }, { label: "Plan", width: 1.2 }, { label: "Revised", width: 1 }, { label: "Status", width: 1.2 }, { label: "Lines", width: 0.6, align: "right" }, { label: "Vendors", width: 0.7, align: "right" }, { label: "Materials", width: 0.7, align: "right" }, { label: "Net change", width: 0.9, align: "right" }],
    r.H.map((h) => [h.code, h.plan, h.revised, lower(h.status), h.lines, h.vendors, h.materials, fmtQty(h.net)]), { size: 8 });
  const I = r.I;
  doc.heading("I. Feasibility results");
  doc.kv([["Feasible", I.feasible], ["With monitoring", I.monitoring], ["After replenishment", I.afterReplenishment], ["Not feasible", I.notFeasible], ["Not investigated", I.notInvestigated], ["Reviewed / pending", `${I.reviewed} / ${I.pending}`]], 6,
    [C.LIGHT_GREEN, C.LIGHT_AMBER, [1, 0.93, 0.85], I.notFeasible ? C.LIGHT_RED : undefined, undefined, undefined]);
  doc.heading("J. Management observations");
  if (!r.J.length) doc.text("No observations.");
  r.J.forEach((o, i) => doc.text(`${i + 1}. ${o}`));
  doc.heading("K. Previous-day comparison");
  doc.table([{ label: "Figure", width: 3 }, { label: "Today", width: 1, align: "right" }, { label: "Previous day", width: 1, align: "right" }, { label: "Change", width: 1, align: "right" }],
    r.K.map((k) => [k.label, k.today, k.previous, `${k.today - k.previous > 0 ? "+" : ""}${k.today - k.previous}`]), { size: 8 });
  doc.heading("L. Conclusion");
  doc.text(r.L.conclusion, { size: 9.5, bold: true });
  if (r.L.remarks) doc.text(`Chief MRP remarks: ${r.L.remarks}`);
  doc.signoff(["Prepared (Chief MRP)", "Reviewed", "Approved (DH)"], ["Sign", "Date"]);
  return doc.toBuffer();
}

async function planChangePdf(code: string | undefined, footer: string) {
  const pick = code ? await prisma.plan_change_request.findUnique({ where: { change_code: code } }) : await prisma.plan_change_request.findFirst({ orderBy: [{ revision_date: "desc" }, { change_code: "desc" }] });
  if (!pick) return null;
  const c = await prisma.plan_change_request.findUnique({
    where: { change_request_id: pick.change_request_id },
    include: {
      production_plan: true,
      production_plan_version_plan_change_request_original_version_idToproduction_plan_version: true,
      production_plan_version_plan_change_request_revised_version_idToproduction_plan_version: true,
      plan_change_line: { include: { mrp: true, vendor_material_allocation: { include: { vendor: true, material: true, shop: { include: { plant: true } } } } }, orderBy: [{ requirement_date: "asc" }] },
      feasibility_assessment: { include: { vendor_material_allocation: { include: { vendor: true, material: true, shop: { include: { plant: true } } } }, mrp: true } },
    },
  });
  if (!c) return null;
  const lines = c.plan_change_line;
  const prev = lines.reduce((a, l) => a + Number(l.original_qty ?? 0), 0), rev = lines.reduce((a, l) => a + Number(l.revised_qty ?? 0), 0);
  const fa = Object.values(c.feasibility_assessment.reduce<Record<string, (typeof c.feasibility_assessment)[number]>>((m, f) => {
    if (!m[f.allocation_id] || m[f.allocation_id].version_no < f.version_no) m[f.allocation_id] = f;
    return m;
  }, {})).sort((a, b) => Object.keys(RESULT_FILL).indexOf(a.feasibility_result ?? "") - Object.keys(RESULT_FILL).indexOf(b.feasibility_result ?? "") || a.vendor_material_allocation.vendor.vendor_code.localeCompare(b.vendor_material_allocation.vendor.vendor_code));
  const parts = new Set(lines.map((l) => l.allocation_id));
  const by = (r: string) => fa.filter((f) => f.feasibility_result === r).length;
  const vendors = new Map<string, { v: string; mrp: string; lines: number; net: number }>();
  for (const l of lines) {
    const v = l.vendor_material_allocation.vendor;
    const e = vendors.get(v.vendor_id) ?? { v: `${v.vendor_code} ${v.vendor_name}`, mrp: l.mrp?.mrp_code ?? "", lines: 0, net: 0 };
    e.lines++; e.net += Number(l.difference_qty ?? 0); vendors.set(v.vendor_id, e);
  }
  const ov = c.production_plan_version_plan_change_request_original_version_idToproduction_plan_version, rv = c.production_plan_version_plan_change_request_revised_version_idToproduction_plan_version;
  const doc = new PdfDoc({ title: `Production Plan Feasibility - ${c.change_code}`, subtitle: `${c.production_plan.plan_code} v${ov.version_no} -> v${rv.version_no} · revised ${fmtDate(c.revision_date)} · status ${lower(c.status)} · reason: ${c.revision_reason ?? "-"}`, footer });
  doc.kv([["Changed lines", lines.length], ["Parts", parts.size], ["Vendors", vendors.size], ["Requirement", `${fmtQty(prev)} -> ${fmtQty(rev)}`], ["Net change", `${rev - prev > 0 ? "+" : ""}${fmtQty(rev - prev)}`], ["Parts checked", `${fa.length} of ${parts.size}`],
    ["Feasible", by("FEASIBLE")], ["With monitoring", by("FEASIBLE_WITH_MONITORING")], ["After replenishment", by("FEASIBLE_AFTER_REPLENISHMENT")], ["Not feasible", by("NOT_FEASIBLE")], ["Reviewed", fa.filter((f) => f.review_status === "REVIEWED").length], ["Pending review", fa.filter((f) => f.review_status === "PENDING").length]], 6,
  [undefined, undefined, undefined, undefined, undefined, undefined, C.LIGHT_GREEN, C.LIGHT_AMBER, [1, 0.93, 0.85], by("NOT_FEASIBLE") ? C.LIGHT_RED : undefined]);
  const mc = await mrpCheckFeasibility();
  {
    const dl = (d: string | null) => (d ? `${fmtDate(d)} (D+${Math.round((Date.parse(d) - Date.parse(mc.date)) / 86400000)})` : "-");
    const resFill: Record<string, RGB> = { FEASIBLE: C.LIGHT_GREEN, FEASIBLE_WITH_MONITORING: C.LIGHT_AMBER, FEASIBLE_AFTER_REPLENISHMENT: [1, 0.93, 0.85], NOT_FEASIBLE: C.LIGHT_RED };
    doc.heading(`Plan change files checked by the MRPs (consolidated)${mc.overall ? `: ${RESULT_LABEL[mc.overall]}` : ""}`);
    doc.table([{ label: "MRP", width: 1.6 }, { label: "File", width: 2.4 }, ...["Parts", "Feasible", "Monitoring", "After repl.", "Not feasible", "Shortage"].map((l) => ({ label: l, width: 0.7, align: "right" as const })), { label: "First shortage", width: 1.2 }, { label: "Result", width: 1.5 }],
      mc.rows.map((r): Cell[] => { const f = mc.files.find((x) => x.code === r.code); return [`${r.code} ${r.name}`, f?.fileName ? `${f.fileName} (${f.uploadedAt ? fmtDateTime(f.uploadedAt) : ""}, ${f.changedLines} lines)${f.reason ? ` - ${f.reason}` : ""}` : "no file uploaded",
        r.parts, r.feasible, r.monitoring || "", r.replenish || "", { text: r.notFeasible || "", color: r.notFeasible ? C.RED : undefined, bold: r.notFeasible > 0 }, r.short ? fmtQty(r.short) : "", dl(r.firstShort), r.result ? { text: RESULT_LABEL[r.result], fill: resFill[r.result] } : "-"]; }), { size: 7 });
    if (mc.action.length) doc.table([{ label: "Result", width: 1.3 }, { label: "MRP", width: 0.6 }, { label: "Vendor", width: 1.6 }, { label: "Part", width: 2 }, { label: "Plant / shop", width: 1.2 }, { label: "FG stock", width: 0.7, align: "right" }, { label: "Short from", width: 1.1 }, { label: "Shortage", width: 0.7, align: "right" }, { label: "Remarks (why, and what to change)", width: 3.6 }],
      mc.action.slice(0, 80).map((x): Cell[] => [{ text: RESULT_LABEL[x.result], fill: resFill[x.result] }, x.mrpCode, `${x.vendorCode} ${x.vendorName}`, `${x.materialNumber} ${x.materialName}`, `${x.plantCode} ${x.shopName}`, x.noData ? "not reported" : fmtQty(x.fgAvailable), dl(x.firstShort), x.shortTotal ? fmtQty(x.shortTotal) : "", x.reasons.join(" ")]), { size: 6.5 });
  }
  const cf = await consolidatedFeasibility(c.change_code);
  if (cf) {
    const dl = (d: string | null) => (d ? `${fmtDate(d)} (D+${Math.round((Date.parse(d) - Date.parse(cf.date)) / 86400000)})` : "-");
    const resFill: Record<string, RGB> = { FEASIBLE: C.LIGHT_GREEN, FEASIBLE_WITH_MONITORING: C.LIGHT_AMBER, FEASIBLE_AFTER_REPLENISHMENT: [1, 0.93, 0.85], NOT_FEASIBLE: C.LIGHT_RED };
    doc.heading(`Consolidated feasibility, all MRPs (D+0 to D+5 from ${fmtDate(cf.date)})${cf.overall ? `: ${RESULT_LABEL[cf.overall]}` : ""}`);
    doc.table([{ label: "MRP", width: 2 }, ...["Changed parts", "Feasible", "Monitoring", "After repl.", "Not feasible", "Shortage", "To produce"].map((l) => ({ label: l, width: 0.75, align: "right" as const })), { label: "First shortage", width: 1.2 }, { label: "Result", width: 1.6 }, { label: "MRP check sent", width: 1.2 }],
      cf.rows.map((r): Cell[] => [`${r.code} ${r.name}`, r.parts, r.feasible, r.monitoring || "", r.replenish || "", { text: r.notFeasible || "", color: r.notFeasible ? C.RED : undefined, bold: r.notFeasible > 0 }, r.short ? fmtQty(r.short) : "", r.produce ? fmtQty(r.produce) : "",
        dl(r.firstShort), r.result ? { text: RESULT_LABEL[r.result], fill: resFill[r.result] } : "no changed parts", r.sentAt ? fmtDateTime(r.sentAt) : "not yet"]), { size: 7.5 });
    doc.heading(`Where and when the shortage comes (${cf.affected.length})`);
    if (!cf.affected.length) doc.text("No shortage in D+0 to D+5.");
    else doc.table([{ label: "Date", width: 1.3 }, { label: "Plant / shop", width: 1.8 }, { label: "Parts", width: 0.6, align: "right" }, { label: "Shortage", width: 0.9, align: "right" }, { label: "Vendors", width: 3 }],
      cf.affected.map((x): Cell[] => [dl(x.date), `${x.plant} ${x.shop}`, x.parts, { text: fmtQty(x.short), color: C.RED, bold: true }, x.vendors.join(", ")]), { size: 7.5 });
    doc.heading(`What has to change, and by when (${cf.action.length} parts)`);
    if (!cf.action.length) doc.text("Every changed part can be met.");
    else doc.table([{ label: "Result", width: 1.4 }, { label: "MRP", width: 0.6 }, { label: "Vendor", width: 0.6 }, { label: "Material", width: 2.2 }, { label: "Plant / shop", width: 1.3 }, { label: "Short from", width: 1.1 }, { label: "Shortage", width: 0.7, align: "right" }, { label: "Reasons", width: 3.6 }],
      cf.action.slice(0, 60).map((x): Cell[] => [{ text: RESULT_LABEL[x.result], fill: resFill[x.result] }, x.mrpCode, x.vendorCode, `${x.materialNumber} ${x.materialName}`, `${x.plantCode} ${x.shopName}`, dl(x.firstShort), x.shortTotal ? fmtQty(x.shortTotal) : "", x.reasons.slice(0, 3).join(" ")]), { size: 6.5 });
  }
  doc.heading(`Affected vendors (${vendors.size})`);
  doc.table([{ label: "Vendor", width: 3 }, { label: "MRP", width: 0.8 }, { label: "Changed lines", width: 1, align: "right" }, { label: "Net change", width: 1, align: "right" }],
    [...vendors.values()].sort((a, b) => a.v.localeCompare(b.v)).map((v) => [v.v, v.mrp, v.lines, `${v.net > 0 ? "+" : ""}${fmtQty(v.net)}`]), { size: 8 });
  doc.heading(`MRP feasibility results (${fa.length})`);
  if (!fa.length) doc.text("No MRP has sent a feasibility result yet.");
  else doc.table(
    [{ label: "MRP", width: 0.7 }, { label: "Vendor", width: 1.6 }, { label: "Material", width: 1.8 }, { label: "Plant / shop", width: 1.2 }, { label: "Requirement", width: 1.1, align: "right" }, { label: "FG stock / cover", width: 0.9, align: "right" },
      { label: "Result", width: 1.2 }, { label: "Review", width: 1 }, { label: "MRP remarks and reasons", width: 4.2 }, { label: "Chief comment", width: 1.6 }],
    fa.map((f): Cell[] => {
      const a = f.vendor_material_allocation;
      return [f.mrp.mrp_code, `${a.vendor.vendor_code} ${a.vendor.vendor_name}`, `${a.material.material_number} ${a.material.material_name}`, `${a.shop.plant.plant_code} ${a.shop.shop_name}`,
        `${fmtQty(Number(f.original_requirement_qty ?? 0))} -> ${fmtQty(Number(f.revised_requirement_qty ?? 0))}`,
        `${f.available_fg_stock_qty === null ? "-" : fmtQty(Number(f.available_fg_stock_qty))} / D+${Number(f.fg_coverage_days ?? 0)}`,
        { text: lower(f.feasibility_result) || "-", fill: RESULT_FILL[f.feasibility_result ?? ""], bold: true }, `${lower(f.review_status)}${f.version_no > 1 ? ` (re-check v${f.version_no})` : ""}`,
        f.mrp_remarks ?? "-", f.chief_mrp_comments ?? "-"];
    }),
    { size: 6.8 },
  );
  doc.heading(`Changed plan lines (${lines.length})`);
  doc.table([{ label: "Date", width: 0.9 }, { label: "Vendor", width: 1.8 }, { label: "Material", width: 2.2 }, { label: "Plant / shop", width: 1.4 }, { label: "MRP", width: 0.6 }, { label: "Old qty", width: 0.8, align: "right" }, { label: "New qty", width: 0.8, align: "right" }, { label: "Difference", width: 0.8, align: "right" }],
    lines.map((l): Cell[] => {
      const a = l.vendor_material_allocation, d = Number(l.difference_qty ?? 0);
      return [fmtDate(l.requirement_date), `${a.vendor.vendor_code} ${a.vendor.vendor_name}`, `${a.material.material_number} ${a.material.material_name}`, `${a.shop.plant.plant_code} ${a.shop.shop_name}`, l.mrp?.mrp_code ?? "-",
        fmtQty(Number(l.original_qty ?? 0)), fmtQty(Number(l.revised_qty ?? 0)), { text: `${d > 0 ? "+" : ""}${fmtQty(d)}`, color: d > 0 ? C.RED : d < 0 ? [0.02, 0.5, 0.35] : undefined, bold: true }];
    }),
    { size: 7 },
  );
  return { pdf: doc.toBuffer(), code: c.change_code };
}

const STRIP_FILL: Record<string, RGB | undefined> = { green: C.LIGHT_GREEN, amber: C.LIGHT_AMBER, red: C.LIGHT_RED, none: undefined };

async function vendorAnalysisPdf(days: number, mrpCode: string | undefined, vendor: string | undefined, footer: string) {
  const a = await vendorAnalysis({ days, mrp: mrpCode, vendor, to: businessToday() });
  const t = a.totals;
  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
  const doc = new PdfDoc({ title: "Vendor Performance Analysis", subtitle: `${fmtDate(a.from)} to ${fmtDate(a.to)} · ${a.mrp ? `${a.mrp.mrp_code} ${a.mrp.mrp_name}` : "all MRPs"}${a.vendorCode ? ` · vendor ${a.vendorCode}` : ""} · ${t.vendors} vendors in vendor-code order (no score, no rank)`, footer, landscape: true });
  doc.kv([["Vendors", t.vendors], ["Checklist on time", `${pct(t.onTime, t.vendorDays)} (${t.onTime}/${t.vendorDays})`], ["Late / not submitted", `${t.late} / ${t.missed}`], ["10:01 / 10:31", `${t.stage1} / ${t.stage2}`],
    ["Latest FG coverage", t.latestAvg === null ? "-" : `D+${t.latestAvg}`], ["Parts at or below D+2", `${t.latestLow} of ${t.latestParts}`], ["Improving", t.improving], ["Worsening", t.worsening]], 4,
  [undefined, undefined, undefined, undefined, undefined, t.latestLow ? C.LIGHT_RED : undefined, undefined, t.worsening ? C.LIGHT_AMBER : undefined]);
  const last = a.dates.slice(-14);
  doc.heading(`FG coverage trend (cell: average D+ that day; colour: share of parts at or below D+2 - under 10%, 10-30%, 30% or more)`);
  doc.table(
    [{ label: "Vendor", width: 2.2 }, { label: "MRP", width: 0.6 }, { label: "Days rep.", width: 0.55, align: "right" }, { label: "Avg", width: 0.5, align: "right" }, { label: "Latest", width: 0.5, align: "right" }, { label: "<=D+2", width: 0.55, align: "right" }, { label: "Trend", width: 0.85 },
      ...last.map((d) => ({ label: d.slice(8, 10) + "/" + d.slice(5, 7), width: 0.42, align: "center" as const }))],
    a.rows.map((r): Cell[] => {
      const tr = a.trend.get(r.vendor_id);
      const byDate = new Map(tr?.days.map((d) => [d.date, d]));
      return [`${r.vendor_code} ${r.vendor_name}`, r.mrp_code, tr?.reported ?? 0, tr?.avgDays == null ? "-" : tr.avgDays, tr?.latest ? tr.latest.avgDays : "-",
        { text: tr?.latest ? `${tr.latest.low}/${tr.latest.parts}` : "-", color: tr?.latest?.low ? C.RED : undefined, bold: !!tr?.latest?.low },
        { text: `${tr?.direction ?? "No data"}${tr?.change != null ? ` ${tr.change > 0 ? "+" : ""}${tr.change}` : ""}`, color: tr?.direction === "Worsening" ? C.RED : undefined },
        ...last.map((d): Cell => { const x = byDate.get(d); return { text: x ? x.avgDays : "-", fill: STRIP_FILL[dayColour(x)] }; })];
    }),
    { size: 6.5 },
  );
  doc.heading("Checklist and alert figures");
  doc.table(
    [{ label: "Vendor", width: 2.2 }, { label: "MRP", width: 0.6 }, ...["Days", "On time", "In grace", "After grace time", "Not subm.", "10:01", "10:31"].map((l) => ({ label: l, width: 0.6, align: "right" as const })), { label: "Avg time", width: 0.6 }, ...["Outside norm", "Critical heat days", "Late updates"].map((l) => ({ label: l, width: 0.65, align: "right" as const }))],
    a.rows.map((r): Cell[] => [`${r.vendor_code} ${r.vendor_name}`, r.mrp_code, r.days, `${r.on_time} (${pct(r.on_time, r.days)})`, r.in_grace || "", r.after_grace || "",
      { text: r.missed || "", fill: r.missed ? C.LIGHT_RED : undefined }, r.stage1 || "", { text: r.stage2 || "", color: r.stage2 ? C.RED : undefined, bold: !!r.stage2 }, r.avg_submit ?? "-", r.red_points || "", r.red_heat_days || "", r.late_modules || ""]),
    { size: 7 },
  );
  return doc.toBuffer();
}

async function mrpAnalyticsPdf(m: { mrp_id: string; mrp_code: string; mrp_name: string }, days: number, date: string, vendorCode: string | undefined, footer: string) {
  const a = await mrpAnalytics(m.mrp_id, days, date, vendorCode);
  const sv = a.snapshot.vendors.filter((v) => v.parts > 0);
  const kdOnly = a.snapshot.vendors.length - sv.length;
  const upd = sv.filter((v) => v.updated).length, parts = sv.reduce((x, v) => x + v.parts, 0), partsUpd = sv.reduce((x, v) => x + v.partsUpdated, 0);
  const pct = (n: number | null) => (n === null ? "-" : `${n}%`);
  const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const bfill = (i: number): RGB => { const h = BUCKETS[i].colour; const c = [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255); return c.map((x) => 1 - (1 - x) * 0.25) as RGB; };
  const doc = new PdfDoc({ title: `MRP Analytics · ${m.mrp_code} ${m.mrp_name}`, subtitle: `Stock coverage report ${fmtDate(date)} · trends ${fmtDate(a.from)} to ${fmtDate(a.to)}${vendorCode ? ` · vendor ${vendorCode}` : ""}`, footer, landscape: true });
  doc.kv([["Vendor count", `${sv.length}${kdOnly ? ` (+${kdOnly} KD only)` : ""}`], ["Vendor updated", upd], ["Vendor not updated", sv.length - upd], ["No. of parts", parts], ["Parts updated", partsUpd], ["Parts not updated", parts - partsUpd]], 6,
    [undefined, undefined, sv.length - upd ? C.LIGHT_RED : undefined, undefined, undefined, parts - partsUpd ? C.LIGHT_RED : undefined]);
  doc.heading("Vendor status and coverage (no. of parts per coverage bucket)");
  doc.table(
    [{ label: "Vendor", width: 2.6 }, { label: "Coverage", width: 0.9 }, { label: "Status", width: 0.8 }, ...BUCKETS.map((b) => ({ label: b.label, width: 0.62, align: "right" as const })), { label: "Total", width: 0.55, align: "right" }],
    [...sv.map((v): Cell[] => [`${v.vendorCode} ${v.vendorName}`, v.lowest === null ? "-" : { text: BUCKETS[v.lowest].label, fill: bfill(v.lowest), bold: true },
      { text: v.updated ? "Updated" : "Not updated", color: v.updated ? undefined : C.RED, bold: !v.updated },
      ...v.counts.map((c, i): Cell => ({ text: c || "", fill: c ? bfill(i) : undefined })), { text: `${v.partsUpdated}${v.parts > v.partsUpdated ? ` (+${v.parts - v.partsUpdated} n/u)` : ""}`, bold: true }]),
    [{ text: "Total", bold: true }, "", "", ...a.snapshot.totals.map((c): Cell => ({ text: c, bold: true })), { text: partsUpd, bold: true }]],
    { size: 7 },
  );
  doc.heading("Coverage (vendors, by lowest part)");
  doc.table(BUCKETS.map((b) => ({ label: b.label, width: 1, align: "center" as const })), [BUCKETS.map((_, i): Cell => ({ text: sv.filter((v) => v.lowest === i).length, fill: bfill(i) }))], { size: 8 });

  const k = a.kpi;
  doc.heading(`Trends over the last ${days} days`);
  doc.kv([["Updates on time", pct(k.updatesOnTimePct)], ["Checklist on time", pct(k.checklistOnTimePct)], ["Parameters outside norm today", k.redAnswersToday], ["FG parts <= D+2", `${k.fgLow} / ${k.fgParts}`], ["L2 short lines", `${k.l2Short} / ${k.l2Lines}`], [`KD below ${KD_MIN_DAYS} days`, `${k.kdBelow} / ${k.kdParts}`]], 6);
  doc.heading("1. Vendor updates (vendor-days)");
  doc.table([{ label: "Update", width: 2 }, ...["On time", "In grace", "Late", "Missed", "On time %"].map((l) => ({ label: l, width: 0.8, align: "right" as const }))],
    a.modules.map((x): Cell[] => [x.name, x.onTime, x.grace || "", x.late || "", { text: x.missed || "", fill: x.missed ? C.LIGHT_RED : undefined }, x.applicable ? `${Math.round((100 * x.onTime) / x.applicable)}%` : "-"]), { size: 8 });
  const dayCols = (label: string) => [{ label, width: 1.6 }, ...a.dates.map((d) => ({ label: short(d), width: 0.5, align: "right" as const }))];
  doc.heading("Per day");
  doc.table(dayCols("Measure"), [
    ["All updates on time", ...a.updDay.map((d) => d.onTime)], ["All updates late / grace", ...a.updDay.map((d) => d.late + d.grace)], [{ text: "Not updated", color: C.RED }, ...a.updDay.map((d): Cell => ({ text: d.missed || "", color: C.RED }))],
    ["Checklist on time", ...a.ckDay.map((d) => d.onTime)], [{ text: "Checklist not submitted", color: C.RED }, ...a.ckDay.map((d): Cell => ({ text: d.missed || "", color: C.RED }))],
    [{ text: "FG parts below D+2", fill: C.LIGHT_RED }, ...a.fgDay.map((d) => d.below)], [{ text: "FG parts at D+2", fill: C.LIGHT_AMBER }, ...a.fgDay.map((d) => d.at2)], ["FG parts D+3 to D+4", ...a.fgDay.map((d) => d.d34)], [{ text: "FG parts D+5 and above", fill: C.LIGHT_GREEN }, ...a.fgDay.map((d) => d.d5)],
    ["L2 lines", ...a.l2Day.map((d) => d.lines)], [{ text: "L2 short lines", fill: C.LIGHT_RED }, ...a.l2Day.map((d) => d.short)],
  ], { size: 6.5 });
  doc.heading("2. FG coverage trend per vendor");
  doc.table([{ label: "Vendor", width: 2.4 }, { label: "Avg", width: 0.5, align: "right" }, { label: "Latest", width: 0.5, align: "right" }, { label: "<=D+2", width: 0.55, align: "right" }, { label: "Trend", width: 0.8 }, ...a.dates.map((d) => ({ label: short(d), width: 0.42, align: "center" as const }))],
    a.vendors.map((v): Cell[] => {
      const t = a.trend.get(v.vendor_id); const by = new Map(t?.days.map((d) => [d.date, d]));
      return [`${v.vendor_code} ${v.vendor_name}`, t?.avgDays ?? "-", t?.latest?.avgDays ?? "-", t?.latest ? `${t.latest.low}/${t.latest.parts}` : "-", { text: t?.direction ?? "No data", color: t?.direction === "Worsening" ? C.RED : undefined },
        ...a.dates.map((d): Cell => { const x = by.get(d); return { text: x ? x.avgDays : "-", fill: x ? ({ green: C.LIGHT_GREEN, amber: C.LIGHT_AMBER, red: C.LIGHT_RED } as Record<string, RGB>)[dayColour(x)] : undefined }; })];
    }), { size: 6.5 });
  doc.heading("3. Daily parameters: answers outside norm in the period");
  doc.table([{ label: "Parameter", width: 4 }, { label: "Outside norm", width: 1, align: "right" }, { label: "Vendors", width: 1, align: "right" }], a.ckRed.map((r): Cell[] => [`${r.parameter_code} ${r.parameter_name}`, r.n, r.vendors]), { size: 8 });
  doc.heading(`Answers outside norm on ${fmtDate(a.to)} (${a.ckRedLatest.length})`);
  if (!a.ckRedLatest.length) doc.text("No answer outside norm.");
  else doc.table([{ label: "Vendor", width: 2.4 }, { label: "Parameter", width: 3.4 }, { label: "Answer", width: 1 }, { label: "Remarks", width: 2.4 }], a.ckRedLatest.map((r): Cell[] => [`${r.vendor_code} ${r.vendor_name}`, `${r.parameter_code} ${r.parameter_name}`, r.answer, r.remarks]), { size: 7 });
  doc.heading(`4. L2 sub-parts: largest shortages on the latest day (${a.l2Short.length})`);
  if (!a.l2Short.length) doc.text("No L2 shortages.");
  else doc.table([{ label: "Vendor", width: 0.7 }, { label: "FG part", width: 1.3 }, { label: "L2 sub-part", width: 2.8 }, ...["Required", "Stock", "Transit", "Shortage"].map((l) => ({ label: l, width: 0.8, align: "right" as const })), { label: "Cover", width: 0.6, align: "right" }, { label: "ETA", width: 0.9 }],
    a.l2Short.map((r): Cell[] => [r.vendorCode, r.fg, r.l2, fmtQty(r.required), fmtQty(r.available), fmtQty(r.transit), { text: fmtQty(r.shortage), color: C.RED, bold: true }, r.days === null ? "-" : `${r.days} d`, r.eta ? fmtDate(r.eta) : "-"]), { size: 7 });
  doc.heading(`5. KD parts (norm ${KD_MIN_DAYS} to ${KD_NORM_TOP} days)`);
  doc.kv([[`Below ${KD_MIN_DAYS} days`, a.kdBands.below], [`${KD_MIN_DAYS} to ${KD_NORM_TOP} days`, a.kdBands.norm], [`Above ${KD_NORM_TOP} days`, a.kdBands.above], ["Not reported", a.kdBands.none]], 4, [a.kdBands.below ? C.LIGHT_RED : undefined, C.LIGHT_AMBER, C.LIGHT_GREEN, undefined]);
  const kdLow = a.kd.filter((x) => x.days === null || x.days < KD_MIN_DAYS);
  if (kdLow.length) doc.table([{ label: "Vendor", width: 0.7 }, { label: "KD part", width: 3.2 }, { label: "Reported", width: 1 }, { label: "Stock", width: 0.9, align: "right" }, { label: "Transit", width: 0.9, align: "right" }, { label: "Cover", width: 0.9, align: "right" }],
    kdLow.map((r): Cell[] => [r.vendorCode, r.material, fmtDate(r.date), fmtQty(r.available), fmtQty(r.transit), { text: r.days === null ? "Not reported" : `${r.days} days`, color: C.RED, bold: true }]), { size: 7 });
  return doc.toBuffer();
}

const bucketFill = (i: number): RGB => { const h = BUCKETS[i].colour; return [1, 3, 5].map((k) => 1 - (1 - parseInt(h.slice(k, k + 2), 16) / 255) * 0.25) as RGB; };

async function fgCoveragePdf(date: string, mrpCode: string | undefined, vendorCode: string | undefined, footer: string) {
  const c = await consolidatedCoverage(date, mrpCode, vendorCode);
  const doc = new PdfDoc({ title: "Consolidated FG Coverage Report", subtitle: `All MRPs combined · ${fmtDate(date)}${c.mrp ? ` · ${c.mrp.mrp_code}` : ""}${vendorCode ? ` · vendor ${vendorCode}` : ""}`, footer, landscape: true });
  fgCoverageSections(doc, c);
  return doc.toBuffer();
}

/** FG coverage sections, shared by the FG coverage PDF and the consolidated PDF. */
function fgCoverageSections(doc: PdfDoc, c: Awaited<ReturnType<typeof consolidatedCoverage>>) {
  const t = c.totals;
  doc.kv([["Vendor count", `${t.vendors}${t.kdOnly ? ` (+${t.kdOnly} KD only)` : ""}`], ["Vendor updated", t.updated], ["Vendor not updated", t.vendors - t.updated], ["No. of parts", t.parts], ["Parts updated", t.partsUpdated], ["Parts not updated", t.parts - t.partsUpdated]], 6,
    [undefined, undefined, t.vendors - t.updated ? C.LIGHT_RED : undefined, undefined, undefined, t.parts - t.partsUpdated ? C.LIGHT_RED : undefined]);
  doc.heading("Vendor updated status (MRP-wise)");
  doc.table([{ label: "MRP", width: 2.5 }, { label: "Vendor count", width: 1, align: "right" }, { label: "Updated", width: 1, align: "right" }, { label: "Not updated", width: 1, align: "right" }],
    [...c.byMrp.map((m): Cell[] => [`${m.code} ${m.name}`, m.vendors, m.updated, { text: m.vendors - m.updated, color: m.vendors - m.updated ? C.RED : undefined, bold: m.vendors - m.updated > 0 }]),
      [{ text: "Total", bold: true }, { text: t.vendors, bold: true }, { text: t.updated, bold: true }, { text: t.vendors - t.updated, bold: true }]], { size: 8 });
  doc.heading("MRP-wise coverage data (vendors by lowest part)");
  doc.table([{ label: "Hrs / days", width: 1.4 }, ...c.byMrp.map((m) => ({ label: m.code, width: 0.8, align: "right" as const })), { label: "Total", width: 0.8, align: "right" }],
    [...BUCKETS.map((b, i): Cell[] => [{ text: b.label, fill: bucketFill(i) }, ...c.byMrp.map((m) => m.lowest[i] || ""), { text: t.lowest[i] || "", bold: true }]),
      [{ text: "Total", bold: true }, ...c.byMrp.map((m): Cell => ({ text: m.lowest.reduce((a, n) => a + n, 0), bold: true })), { text: t.lowest.reduce((a, n) => a + n, 0), bold: true }]], { size: 8 });
  doc.heading("No. of parts by coverage");
  doc.table(BUCKETS.map((b) => ({ label: b.label, width: 1, align: "center" as const })), [BUCKETS.map((_, i): Cell => ({ text: t.partBuckets[i], fill: bucketFill(i) }))], { size: 8 });
  const nu = c.vendors.filter((v) => !v.updated);
  doc.heading(`Not updated vendor list (${nu.length})`);
  if (!nu.length) doc.text("Every vendor has updated.");
  else doc.table([{ label: "MRP", width: 0.8 }, { label: "Vendor", width: 3 }, { label: "Parts", width: 0.7, align: "right" }, { label: "Last updated", width: 1.2 }],
    nu.map((v): Cell[] => [v.mrpCode, `${v.vendorCode} ${v.vendorName}`, v.parts, { text: v.lastDate ? fmtDate(v.lastDate) : "Never", color: C.RED }]), { size: 7.5 });
  doc.heading("Vendor coverage (no. of parts per bucket)");
  doc.table([{ label: "MRP", width: 0.6 }, { label: "Vendor", width: 2.6 }, { label: "Lowest", width: 0.9 }, ...BUCKETS.map((b) => ({ label: b.label, width: 0.62, align: "right" as const })), { label: "Total", width: 0.55, align: "right" }],
    c.vendors.map((v): Cell[] => [v.mrpCode, `${v.vendorCode} ${v.vendorName}`, v.lowest === null ? { text: "Not updated", color: C.RED } : { text: BUCKETS[v.lowest].label, fill: bucketFill(v.lowest), bold: true },
      ...v.counts.map((n, i): Cell => ({ text: n || "", fill: n ? bucketFill(i) : undefined })), { text: v.partsUpdated, bold: true }]), { size: 6.5 });
}

type Dept = Awaited<ReturnType<typeof departmentDay>>;
type DeptVendor = Dept["vendors"][number];
const CK_TEXT: Record<string, string> = { ON_TIME: "On time", GRACE: "In grace", AFTER: "After grace time", NOT: "Not submitted" };
const CK_FILL: Record<string, RGB | undefined> = { ON_TIME: C.LIGHT_GREEN, GRACE: C.LIGHT_AMBER, AFTER: [1, 0.93, 0.85], NOT: C.LIGHT_RED };
const SEV_FILL = (sev: number | null): RGB | undefined => ({ RED: C.LIGHT_RED, ORANGE: [1, 0.93, 0.85], YELLOW: C.LIGHT_AMBER, GREEN: C.LIGHT_GREEN } as Record<string, RGB>)[colourOf(sev)];

function mrpTable(doc: PdfDoc, dept: Dept) {
  doc.table(
    [{ label: "MRP", width: 2 }, ...["Vendors", "FG updated", "Pending", "< D+2", "= D+2", "KD < 35", "Not submitted", "10:01", "10:31", "Follow-ups"].map((l) => ({ label: l, width: 0.75, align: "right" as const })), { label: "Daily report", width: 1.8 }],
    dept.byMrp.map((m): Cell[] => [`${m.mrpCode} ${m.mrpName}`, m.vendors, m.fgUpdated, m.fgPending, { text: m.red, fill: m.red ? C.LIGHT_RED : undefined }, { text: m.orange, fill: m.orange ? C.LIGHT_AMBER : undefined }, m.kdRed, m.ck.NOT, m.stage1, m.stage2, m.followupsOpen,
      m.report ? `${m.report.code} (${lower(m.report.status)})` : { text: "Not submitted", color: C.RED }]),
    { size: 7.5 },
  );
}

/** Chief MRP dashboard: department KPIs, every MRP, and the vendors escalated at 10:31. */
function dashboardPdf(dept: Dept, sub: string, footer: string) {
  const doc = new PdfDoc({ title: "Chief MRP Dashboard", subtitle: sub, footer });
  const t = dept.total;
  doc.kv([["MRPs", t.mrps], ["Vendors", t.vendors], ["FG updated", `${t.fgUpdated} of ${t.vendors}`], ["Below D+2", t.red], ["At D+2", t.orange], ["KD below 35 days", t.kdRed],
    ["Checklist on time", t.ck.ON_TIME], ["Not submitted", t.ck.NOT], ["10:31 escalations", t.stage2], ["Open follow-ups", t.followupsOpen], ["MRP reports in", t.reportsIn], ["Reviewed", t.reportsReviewed]], 6,
    [undefined, undefined, undefined, t.red ? C.LIGHT_RED : undefined, t.orange ? C.LIGHT_AMBER : undefined, t.kdRed ? C.LIGHT_RED : undefined]);
  doc.heading("MRP status");
  mrpTable(doc, dept);
  const esc = dept.vendors.filter((v) => v.stage2At);
  doc.heading(`10:31 checklist escalations (${esc.length})`);
  if (!esc.length) doc.text("No vendor was escalated at 10:31 on this day.");
  else doc.table([{ label: "Vendor", width: 3 }, { label: "MRP", width: 0.8 }, { label: "Checklist", width: 1.4 }, { label: "Escalated", width: 0.9 }, { label: "Delay reason", width: 3 }],
    esc.map((v): Cell[] => [`${v.vendorCode} ${v.vendorName}`, v.mrpCode, { text: CK_TEXT[v.checklist] ?? lower(v.checklist), fill: CK_FILL[v.checklist] }, time(v.stage2At), v.delayReason ?? ""]), { size: 7.5 });
  return doc.toBuffer();
}

/** Individual MRP Reports first page: every MRP with vendor and part update counts. */
async function mrpListPdf(date: string, footer: string) {
  const [c, reports] = await Promise.all([
    consolidatedCoverage(date),
    prisma.report_snapshot.findMany({ where: { report_type: "MRP_DAILY", report_date: new Date(date) }, select: { mrp_id: true, status: true, report_code: true }, orderBy: [{ version_no: "desc" }] }),
  ]);
  const idOf = new Map(c.mrps.map((m) => [m.mrp_code, m.mrp_id]));
  const doc = new PdfDoc({ title: "Individual MRP Reports", subtitle: `Every MRP · FG coverage updates on ${fmtDate(date)}`, footer });
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "-");
  doc.table(
    [{ label: "MRP", width: 2.4 }, ...["Vendors handled", "KD parts only", "Vendors updated", "Vendors not updated", "Parts updated", "Parts not updated", "Parts updated %"].map((l) => ({ label: l, width: 0.95, align: "right" as const })), { label: "Daily report", width: 1.8 }],
    c.byMrp.map((m): Cell[] => {
      const r = reports.find((x) => x.mrp_id === idOf.get(m.code));
      return [`${m.code} ${m.name}`, m.assigned, m.kdOnly, m.updated, { text: m.vendors - m.updated, color: m.vendors - m.updated ? C.RED : undefined, bold: m.vendors - m.updated > 0 }, m.partsUpdated,
        { text: m.parts - m.partsUpdated, color: m.parts - m.partsUpdated ? C.RED : undefined, bold: m.parts - m.partsUpdated > 0 }, pct(m.partsUpdated, m.parts), r ? `${r.report_code} (${lower(r.status)})` : { text: "Not submitted", color: C.RED }];
    }),
    { size: 8 },
  );
  return doc.toBuffer();
}

/** 15-parameter checklist status of every vendor on the day, with the alerts and escalations. */
function checklistPdf(vendors: DeptVendor[], sub: string, footer: string) {
  const doc = new PdfDoc({ title: "15-Parameter Checklist Alerts", subtitle: sub, footer });
  const n = (k: string) => vendors.filter((v) => v.checklist === k).length;
  doc.kv([["Vendors", vendors.length], ["On time", n("ON_TIME")], ["In grace", n("GRACE")], ["After grace time", n("AFTER")], ["Not submitted", n("NOT")],
    ["10:01 alerts", vendors.filter((v) => v.stage1At).length], ["10:31 escalations", vendors.filter((v) => v.stage2At).length]], 7,
    [undefined, C.LIGHT_GREEN, C.LIGHT_AMBER, [1, 0.93, 0.85], n("NOT") ? C.LIGHT_RED : undefined]);
  const esc = vendors.filter((v) => v.stage2At);
  doc.heading(`10:31 escalations (${esc.length})`);
  if (!esc.length) doc.text("No vendor was escalated at 10:31.");
  doc.heading(`Vendor checklist status (${vendors.length})`);
  doc.table(
    [{ label: "S.No", width: 0.45, align: "right" }, { label: "Vendor", width: 2.8 }, { label: "MRP", width: 0.7 }, { label: "Plants", width: 0.9 }, { label: "Status", width: 1.3 }, { label: "Submitted", width: 0.8 },
      { label: "10:01 alert", width: 0.8 }, { label: "10:31 escalation", width: 0.9 }, { label: "Delay reason / remarks", width: 3 }],
    vendors.map((v, i): Cell[] => [i + 1, `${v.vendorCode} ${v.vendorName}`, v.mrpCode, v.plants.join(", "), { text: CK_TEXT[v.checklist] ?? lower(v.checklist), fill: CK_FILL[v.checklist] },
      time(v.checklistAt) || "-", time(v.stage1At) || "-", { text: time(v.stage2At) || "-", color: v.stage2At ? C.RED : undefined, bold: !!v.stage2At }, [v.delayReason, v.remarks].filter(Boolean).join(" · ")]),
    { size: 7 },
  );
  return doc.toBuffer();
}

/** Consolidated risk heatmap: vendor summary (parts at risk, lowest cover) and the part-level risks. */
async function heatmapPdf(vendors: DeptVendor[], date: string, sub: string, category: string | undefined, footer: string) {
  const aDate = (await lastAssessedDay(date)) ?? date;
  const ids = vendors.map((v) => v.vendorId);
  const cat = HEAT_COLUMNS.find((c) => c === category);
  const [heat, parts] = await Promise.all([ids.length ? vendorHeatmap(ids, aDate) : Promise.resolve([]), partRisks(ids, aDate, { category: cat, minSev: 3 })]);
  const mrpOf = new Map(vendors.map((v) => [v.vendorId, v.mrpCode]));
  const rows = heat.map((r) => ({ ...r, overall: overallOf(r) })).filter((r) => !cat || r.cells[cat]);
  const doc = new PdfDoc({ title: "Consolidated Risk Heatmap", subtitle: `${sub}${aDate !== date ? ` · latest assessment ${fmtDate(aDate)}` : ""}`, footer });
  const n = (c: string) => rows.filter((r) => colourOf(r.overall) === c).length;
  doc.kv([["Critical", n("RED")], ["Potential shortage", n("ORANGE")], ["Watch", n("YELLOW")], ["OK", n("GREEN")], ["Data missing / pending", n("GREY")]], 5,
    [C.LIGHT_RED, [1, 0.93, 0.85], C.LIGHT_AMBER, C.LIGHT_GREEN, undefined]);
  doc.heading(`Vendor risk summary (${rows.length} vendors): parts at risk, lowest cover in brackets`);
  doc.table(
    [{ label: "Vendor", width: 2.8 }, { label: "MRP", width: 0.7 }, ...HEAT_COLUMNS.map((c) => ({ label: RISK_LABEL[c], width: 1.05, align: "center" as const })), { label: "Checklist", width: 1.2 }, { label: "Overall", width: 0.7, align: "center" }],
    rows.map((r): Cell[] => [`${r.vendor_code} ${r.vendor_name}`, mrpOf.get(r.vendor_id) ?? r.mrp_code ?? "",
      ...HEAT_COLUMNS.map((c): Cell => { const x = r.cells[c]; if (!x) return { text: "n/a", color: [0.6, 0.6, 0.6] }; const v = riskValue(c, x.reason, x.val); return { text: `${x.atRisk ?? 0}${v ? ` (${v})` : ""}`, fill: SEV_FILL(x.sev) }; }),
      lower(r.checklist_status) || "-", { text: "", fill: SEV_FILL(r.overall) }]),
    { size: 7 },
  );
  doc.heading(`Part-level risks (${parts.length}${parts.length === 500 ? "+" : ""}, at risk only)`);
  if (!parts.length) doc.text("No part risks for these filters.");
  else doc.table(
    [{ label: "Vendor", width: 0.7 }, { label: "MRP", width: 0.7 }, { label: "Material", width: 2.6 }, { label: "Plant / shop", width: 1.6 }, { label: "Category", width: 1 }, { label: "Risk", width: 0.7, align: "center" }, { label: "Reason", width: 3.4 }],
    parts.map((p): Cell[] => [p.vendorCode, mrpOf.get(p.vendorId) ?? "", `${p.materialNumber} ${p.materialName}`, `${p.plantCode} ${p.shopName}`, RISK_LABEL[p.category] ?? p.category,
      { text: riskValue(p.category, p.reason) ?? "", fill: SEV_FILL(p.sev), bold: true }, p.reason ?? ""]),
    { size: 6.5 },
  );
  return doc.toBuffer();
}

/** Analytics report: department figures, MRP-wise counts and the 14-day day-wise trend. */
async function analyticsPdf(dept: Dept, vendors: DeptVendor[], date: string, sub: string, footer: string) {
  const from = new Date(new Date(date).getTime() - 13 * 86400000).toISOString().slice(0, 10);
  const trend = await trendDays(vendors.map((v) => v.vendorId), from, date);
  const doc = new PdfDoc({ title: "Analytics Report", subtitle: `${fmtDate(from)} to ${sub}`, footer });
  const t = dept.total;
  doc.kv([["Vendors", vendors.length], ["FG updated", vendors.filter((v) => v.updated).length], ["Parts", vendors.reduce((a, v) => a + v.partCount, 0)], ["Below D+2 (vendors)", vendors.filter((v) => v.fgColour === "RED").length],
    ["KD below 35 days", vendors.filter((v) => v.kdColour === "RED").length], ["MRP reports in", `${t.reportsIn} of ${t.mrps}`]], 6);
  doc.heading("MRP-wise analysis");
  mrpTable(doc, dept);
  doc.heading("Day-wise trend (last 14 days)");
  doc.table(
    [{ label: "Day", width: 1 }, ...["Vendors", "On time", "In grace", "After grace time", "Not submitted", "10:01 alerts", "10:31 escalations", "Critical vendors", "Potential shortage vendors"].map((l) => ({ label: l, width: 0.95, align: "right" as const }))],
    trend.map((d): Cell[] => [fmtDate(d.d), d.vendors, d.on_time, d.in_grace, d.after_grace, { text: d.missed, color: d.missed ? C.RED : undefined }, d.stage1, d.stage2,
      { text: d.red_vendors, fill: d.red_vendors ? C.LIGHT_RED : undefined }, { text: d.orange_vendors, fill: d.orange_vendors ? [1, 0.93, 0.85] : undefined }]),
    { size: 7.5 },
  );
  return doc.toBuffer();
}

import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { departmentDay } from "@/lib/chief";
import { materialRisks } from "@/lib/chief-risks";
import { managementReport, type ManagementReport } from "@/lib/chief-management";
import { fmtDate, fmtDateTime, fmtQty, pickDate } from "@/lib/format";
import { PdfDoc, pdfResponse, PDF_COLOURS as C, type Cell, type RGB } from "@/lib/pdf";
import { dailyReportPdf } from "@/lib/report-pdfs";
import { vendorAnalysis, dayColour } from "@/lib/vendor-coverage-trend";
import { pickDays } from "@/components/ui";

const COLOUR_FILL: Record<string, RGB> = { RED: C.LIGHT_RED, ORANGE: [1, 0.93, 0.85], GREEN: C.LIGHT_GREEN };
const RESULT_FILL: Record<string, RGB> = { NOT_FEASIBLE: C.LIGHT_RED, FEASIBLE_AFTER_REPLENISHMENT: [1, 0.93, 0.85], FEASIBLE_WITH_MONITORING: C.LIGHT_AMBER, FEASIBLE: C.LIGHT_GREEN };
const lower = (s: string | null | undefined) => (s ?? "").replaceAll("_", " ").toLowerCase();
const time = (d: Date | null) => (d ? fmtDateTime(d).split(", ")[1] ?? "" : "");

/**
 * PDF downloads for the Chief MRP: kind = management (report=<id> or live for date) | consolidated | mrp-daily (mrp=<code>) | plan-change (change=<code>) | vendor-analysis (days, mrp, vendor).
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

  if (kind === "vendor-analysis") {
    const days = pickDays(q("days"), 30);
    return pdfResponse(await vendorAnalysisPdf(days, q("mrp"), q("vendor"), footer), `vendor-performance-${q("mrp") ?? "all"}-${days}d-${businessToday()}.pdf`);
  }

  // Consolidated MRP report.
  const dept = await departmentDay(date);
  const mrp = q("mrp"), plant = q("plant"), vendor = q("vendor")?.toUpperCase();
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp) && (!plant || v.plants.includes(plant)) && (!vendor || v.vendorCode === vendor));
  const risks = await materialRisks(vendors, date);
  const filters = [mrp, plant, vendor && `vendor ${vendor}`].filter(Boolean).join(" · ");
  const doc = new PdfDoc({ title: "Consolidated MRP Report", subtitle: `All MRPs combined · ${fmtDate(date)}${filters ? ` · ${filters}` : ""}`, footer });
  const t = dept.total;
  doc.kv([["Vendors", t.vendors], ["FG updated", `${t.fgUpdated} of ${t.vendors}`], ["Below D+2", t.red], ["At D+2", t.orange], ["Not reported", t.notReported], ["KD below 35 days", t.kdRed],
    ["Checklist on time", t.ck.ON_TIME], ["Not submitted", t.ck.NOT], ["10:31 escalations", t.stage2], ["Open follow-ups", t.followupsOpen], ["MRP reports in", t.reportsIn], ["Reviewed", t.reportsReviewed]], 6,
  [undefined, undefined, t.red ? C.LIGHT_RED : undefined, t.orange ? C.LIGHT_AMBER : undefined, undefined, t.kdRed ? C.LIGHT_RED : undefined]);
  doc.heading("MRP-wise comparison");
  doc.table(
    [{ label: "MRP", width: 1.6 }, ...["Vendors", "FG updated", "Pending", "Red", "Orange", "Green", "Not rep.", "KD red", "On time", "Grace", "After 10:31", "Not subm.", "10:01", "10:31", "Follow-ups"].map((l) => ({ label: l, width: 0.7, align: "right" as const })), { label: "Daily report", width: 1.6 }],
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
    ["Above D+2", B.green], ["Not reported", B.notReported], ["KD below 35 days", B.kdRed], ["Checklist on time", B.onTime], ["In grace", B.grace], ["After 10:31", B.after],
    ["Not submitted", B.notSubmitted], ["10:01 alerts", B.stage1], ["10:31 escalations", B.stage2], ["Open follow-ups", B.followupsOpen], ["MRP reports in", B.reportsIn], ["Reviewed", B.reportsReviewed]], 6,
  [undefined, undefined, undefined, B.fgPending ? C.LIGHT_AMBER : undefined, B.red ? C.LIGHT_RED : undefined, B.orange ? C.LIGHT_AMBER : undefined, C.LIGHT_GREEN, undefined, B.kdRed ? C.LIGHT_RED : undefined]);
  doc.heading("C. Individual MRP summary");
  doc.table([{ label: "MRP", width: 2 }, ...["Vendors", "FG updated", "Red", "Orange", "KD red", "On time", "Not submitted", "10:31"].map((l) => ({ label: l, width: 0.8, align: "right" as const })), { label: "Daily report", width: 2 }],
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
  const doc = new PdfDoc({ title: `Production Plan Change Report - ${c.change_code}`, subtitle: `${c.production_plan.plan_code} v${ov.version_no} -> v${rv.version_no} · revised ${fmtDate(c.revision_date)} · status ${lower(c.status)} · reason: ${c.revision_reason ?? "-"}`, footer });
  doc.kv([["Changed lines", lines.length], ["Parts", parts.size], ["Vendors", vendors.size], ["Requirement", `${fmtQty(prev)} -> ${fmtQty(rev)}`], ["Net change", `${rev - prev > 0 ? "+" : ""}${fmtQty(rev - prev)}`], ["Parts checked", `${fa.length} of ${parts.size}`],
    ["Feasible", by("FEASIBLE")], ["With monitoring", by("FEASIBLE_WITH_MONITORING")], ["After replenishment", by("FEASIBLE_AFTER_REPLENISHMENT")], ["Not feasible", by("NOT_FEASIBLE")], ["Reviewed", fa.filter((f) => f.review_status === "REVIEWED").length], ["Pending review", fa.filter((f) => f.review_status === "PENDING").length]], 6,
  [undefined, undefined, undefined, undefined, undefined, undefined, C.LIGHT_GREEN, C.LIGHT_AMBER, [1, 0.93, 0.85], by("NOT_FEASIBLE") ? C.LIGHT_RED : undefined]);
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
  doc.heading(`FG coverage trend (cells: average D+ that day; share of parts at or below D+2: green under 10%, amber 10-30%, red 30% or more)`);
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
    [{ label: "Vendor", width: 2.2 }, { label: "MRP", width: 0.6 }, ...["Days", "On time", "In grace", "After 10:31", "Not subm.", "10:01", "10:31"].map((l) => ({ label: l, width: 0.6, align: "right" as const })), { label: "Avg time", width: 0.6 }, ...["Red points", "Red heat days", "Late updates"].map((l) => ({ label: l, width: 0.65, align: "right" as const }))],
    a.rows.map((r): Cell[] => [`${r.vendor_code} ${r.vendor_name}`, r.mrp_code, r.days, `${r.on_time} (${pct(r.on_time, r.days)})`, r.in_grace || "", r.after_grace || "",
      { text: r.missed || "", fill: r.missed ? C.LIGHT_RED : undefined }, r.stage1 || "", { text: r.stage2 || "", color: r.stage2 ? C.RED : undefined, bold: !!r.stage2 }, r.avg_submit ?? "-", r.red_points || "", r.red_heat_days || "", r.late_modules || ""]),
    { size: 7 },
  );
  return doc.toBuffer();
}

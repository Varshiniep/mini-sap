import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, scopedVendors } from "@/lib/scope";
import { vendorCoverageStatus, lastWorkingDay, lpColour, kdColour, LP_MIN_DAYS, KD_MIN_DAYS, KD_NORM_TOP } from "@/lib/mrp-fg-coverage";
import { fmtDate, fmtDateTime, pickDate } from "@/lib/format";
import { PdfDoc, pdfResponse, PDF_COLOURS as C, type Cell } from "@/lib/pdf";

/** PDF download of the MRP Daily Report (vendor stock coverage status, SOP and sign-off). */
export async function GET(req: Request) {
  const s = await requireRole("MRP");
  const url = new URL(req.url);
  const today = businessToday();
  const date = pickDate(url.searchParams.get("date") ?? undefined, await lastWorkingDay(today));
  const { ids } = await scopedVendors(s);
  const [mrp, rows] = await Promise.all([
    s.mrpId ? prisma.mrp.findUnique({ where: { mrp_id: s.mrpId } }) : null,
    vendorCoverageStatus(ids, date),
  ]);
  const updated = rows.filter((r) => r.updated).length;
  const totalParts = rows.reduce((a, r) => a + r.partCount, 0);
  const red = rows.filter((r) => r.fgDays !== null && lpColour(r.fgDays) === "RED").length;
  const orange = rows.filter((r) => r.fgDays !== null && lpColour(r.fgDays) === "ORANGE").length;

  const doc = new PdfDoc({
    title: "MRP Daily Report - Vendor Stock Coverage Status",
    subtitle: `${fmtDate(date)} · MRP ${mrp ? `${mrp.mrp_code} ${mrp.mrp_name}` : s.fullName} · ${rows.length} vendors`,
    footer: `HMIL Mini-SAP · generated ${fmtDateTime(new Date())} by ${s.fullName}`,
  });
  doc.kv([["Vendors", rows.length], ["Updated", `${updated} of ${rows.length}`], ["Not updated", rows.length - updated], ["FG below D+2 (red)", red], ["FG at D+2 (orange)", orange], ["Total parts", totalParts]], 6,
    [undefined, C.LIGHT_GREEN, rows.length - updated ? C.LIGHT_RED : undefined, red ? C.LIGHT_RED : undefined, orange ? C.LIGHT_AMBER : undefined, undefined]);
  doc.text(`Criteria - LP / FG parts (minimum D+${LP_MIN_DAYS}): red below D+${LP_MIN_DAYS}, orange exactly D+${LP_MIN_DAYS} (critical tomorrow), green above. KD parts (${KD_MIN_DAYS} to ${KD_NORM_TOP} days): red below ${KD_MIN_DAYS} days, orange ${KD_MIN_DAYS} to ${KD_NORM_TOP} days, green above ${KD_NORM_TOP} days. FG coverage is the lowest coverage the vendor entered across their parts (D+N).`, { size: 8, color: C.MUTED });

  const fill = (c: string | null) => (c ? C[c] : undefined);
  doc.heading(`Vendor stock coverage status on ${fmtDate(date)}`);
  doc.table(
    [{ label: "S.No", width: 0.5, align: "right" }, { label: "Supplier Code", width: 1 }, { label: "Vendor Name", width: 2.6 }, { label: "Updated", width: 0.8, align: "center" },
      { label: "Last Updated", width: 1.5 }, { label: "FG Cov Days (D+N)", width: 1.6 }, { label: "KD Parts Cov Days", width: 1.2 }, { label: "Remarks", width: 1.8 }, { label: "Part Count", width: 0.8, align: "right" }],
    [
      ...rows.map((r, i): Cell[] => {
        const fg = r.fgDays === null ? null : lpColour(r.fgDays);
        const kd = r.kdDays === null ? null : kdColour(r.kdDays);
        return [
          i + 1, r.supplierCode ?? r.vendorCode, r.vendorName,
          { text: r.updated ? "Yes" : "No", color: r.updated ? [0.02, 0.5, 0.35] : C.RED, bold: true },
          r.lastUpdated ? fmtDateTime(r.lastUpdated) : "-",
          { text: r.fgDays === null ? "Not reported" : `D+${r.fgDays}${r.fgCritical > 0 ? ` (${r.fgCritical} part${r.fgCritical > 1 ? "s" : ""} at D+1)` : ""}`, fill: fill(fg), color: fg && fg !== "YELLOW" ? C.WHITE : undefined, bold: true },
          { text: !r.hasKd ? "NA" : r.kdDays === null ? "Not reported" : `${r.kdDays} days`, fill: r.hasKd ? fill(kd) : undefined, color: r.hasKd && kd && kd !== "YELLOW" ? C.WHITE : undefined, bold: r.hasKd },
          r.remarks, r.partCount,
        ];
      }),
      [{ text: "" }, { text: "Total part count", bold: true }, "", "", "", "", "", "", { text: totalParts, bold: true }],
    ],
    { size: 8 },
  );

  doc.heading("Stock coverage requirement (SOP)");
  doc.table(
    [{ label: "Vendor Stock Type", width: 1 }, { label: "Vendor Updation Methodology", width: 1.3 }, { label: "Frequency", width: 1 }, { label: "HMI Checking System", width: 1 }, { label: "Stock Coverage Req. (Minimum)", width: 1.3 }, { label: "Remarks", width: 1.8 }],
    [["FG stocks", "HMI portal", "Daily", "SAP", `D+${LP_MIN_DAYS} days`, "Updated by 10:00 every day"],
      ["KD stocks", "HMI portal", "Weekly (Monday)", "HMI portal", `${KD_MIN_DAYS}-${KD_NORM_TOP} days`, "Only for vendors supplying KD parts"]],
    { size: 8 },
  );
  doc.signoff(["Prepared", "Checked", "SDH / DH"], ["Sign", "Date"]);
  return pdfResponse(doc.toBuffer(), `mrp-daily-report-${mrp?.mrp_code ?? "mrp"}-${date}.pdf`);
}

import "server-only";
import { vendorCoverageStatus, lpColour, kdColour, LP_MIN_DAYS, KD_MIN_DAYS, KD_NORM_TOP } from "@/lib/mrp-fg-coverage";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { PdfDoc, PDF_COLOURS as C, type Cell } from "@/lib/pdf";

/** The MRP Daily Report (vendor stock coverage status, SOP and sign-off) as a PDF. Used by the MRP and the Chief MRP. */
export async function dailyReportPdf(opts: { vendorIds: string[]; mrpLabel: string; date: string; userName: string }) {
  const { date } = opts;
  const rows = await vendorCoverageStatus(opts.vendorIds, date);
  const updated = rows.filter((r) => r.updated).length;
  const totalParts = rows.reduce((a, r) => a + r.partCount, 0);
  const red = rows.filter((r) => r.fgDays !== null && lpColour(r.fgDays) === "RED").length;
  const orange = rows.filter((r) => r.fgDays !== null && lpColour(r.fgDays) === "ORANGE").length;
  const fgAll = rows.filter((r) => r.fgDays !== null).map((r) => r.fgDays!);
  const lowest = fgAll.length ? Math.min(...fgAll) : null;

  const doc = new PdfDoc({
    title: "MRP Daily Report - Vendor Stock Coverage Status",
    subtitle: `${fmtDate(date)} · MRP ${opts.mrpLabel} · ${rows.length} vendors`,
    footer: `HMIL Mini-SAP · generated ${fmtDateTime(new Date())} by ${opts.userName}`,
  });
  doc.kv([["Vendors", rows.length], ["Updated", `${updated} of ${rows.length}`], ["Not updated", rows.length - updated], ["FG below D+2", red], ["FG at D+2", orange], ["Lowest FG (D+N)", lowest === null ? "-" : `D+${lowest}`], ["Total parts", totalParts]], 7,
    [undefined, C.LIGHT_GREEN, rows.length - updated ? C.LIGHT_RED : undefined, red ? C.LIGHT_RED : undefined, orange ? C.LIGHT_AMBER : undefined, lowest !== null && lpColour(lowest) === "RED" ? C.LIGHT_RED : lowest !== null && lpColour(lowest) === "ORANGE" ? C.LIGHT_AMBER : undefined, undefined]);
  doc.text(`Criteria - LP / FG parts (minimum D+${LP_MIN_DAYS}): cell colours mark below D+${LP_MIN_DAYS} (critical), exactly D+${LP_MIN_DAYS} (critical tomorrow) and above. KD parts (${KD_MIN_DAYS} to ${KD_NORM_TOP} days): below ${KD_MIN_DAYS} days, ${KD_MIN_DAYS} to ${KD_NORM_TOP} days, above ${KD_NORM_TOP} days. FG coverage (D+N) is worked out from the vendor's stock and supply against the production plan; each vendor shows the lowest across all its parts, and the overall figure is the lowest across all vendors.`, { size: 8, color: C.MUTED });

  const fill = (c: string | null) => (c ? C[c] : undefined);
  doc.heading(`Vendor stock coverage status on ${fmtDate(date)}`);
  doc.table(
    [{ label: "S.No", width: 0.5, align: "right" }, { label: "Supplier Code", width: 1 }, { label: "Vendor Name", width: 2.2 }, { label: "Plant", width: 0.8 }, { label: "Updated", width: 0.8, align: "center" },
      { label: "Last Updated", width: 1.5 }, { label: "FG Cov Days (D+N)", width: 1.6 }, { label: "KD Parts Cov Days", width: 1.2 }, { label: "Remarks", width: 1.4 }, { label: "Part Count", width: 0.8, align: "right" }],
    [
      ...rows.map((r, i): Cell[] => {
        const fg = r.fgDays === null ? null : lpColour(r.fgDays);
        const kd = r.kdDays === null ? null : kdColour(r.kdDays);
        return [
          i + 1, r.supplierCode ?? r.vendorCode, r.vendorName, r.plantCodes,
          { text: r.updated ? "Yes" : "No", color: r.updated ? [0.02, 0.5, 0.35] : C.RED, bold: true },
          r.lastUpdated ? fmtDateTime(r.lastUpdated) : "-",
          { text: r.fgDays === null ? "Not reported" : `D+${r.fgDays}${r.fgCritical > 0 ? ` (${r.fgCritical} part${r.fgCritical > 1 ? "s" : ""} at D+1)` : ""}`, fill: fill(fg), color: fg && fg !== "YELLOW" ? C.WHITE : undefined, bold: true },
          { text: !r.hasKd ? "NA" : r.kdDays === null ? "Not reported" : `${r.kdDays} days`, fill: r.hasKd ? fill(kd) : undefined, color: r.hasKd && kd && kd !== "YELLOW" ? C.WHITE : undefined, bold: r.hasKd },
          r.remarks, r.partCount,
        ];
      }),
      ["", { text: "Total part count", bold: true }, "", "", "", "", "", "", "", { text: totalParts, bold: true }],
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
  return doc.toBuffer();
}

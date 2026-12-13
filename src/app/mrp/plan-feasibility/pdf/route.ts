import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { affectedPlan, checkFeasibility, resolveScenario, RESULT_LABEL, WINDOW, type Result } from "@/lib/plan-feasibility";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { PdfDoc, pdfResponse, PDF_COLOURS as C, type Cell, type RGB } from "@/lib/pdf";

const RESULTS: Result[] = ["NOT_FEASIBLE", "FEASIBLE_AFTER_REPLENISHMENT", "FEASIBLE_WITH_MONITORING", "FEASIBLE"];
const RESULT_FILL: Record<Result, RGB> = { NOT_FEASIBLE: C.LIGHT_RED, FEASIBLE_AFTER_REPLENISHMENT: [1, 0.93, 0.85], FEASIBLE_WITH_MONITORING: C.LIGHT_AMBER, FEASIBLE: C.LIGHT_GREEN };

/** PDF download of the Plan Feasibility report (feasible / not feasible per part, with reasons) for the MRP's vendors. */
export async function GET(req: Request) {
  const s = await requireRole("MRP");
  const url = new URL(req.url);
  const date = businessToday();
  const sc = await resolveScenario(url.searchParams.get("plan") ?? undefined);
  const plant = url.searchParams.get("plant") || undefined;
  const vendor = url.searchParams.get("vendor")?.toUpperCase() || undefined;
  const result = RESULTS.find((r) => r === url.searchParams.get("result"));
  const onlyChanged = sc.kind !== "current" && url.searchParams.get("all") !== "1";
  const [ids, mrp] = await Promise.all([
    s.mrpId ? assignedVendorIds(s.mrpId, date) : Promise.resolve([] as string[]),
    s.mrpId ? prisma.mrp.findUnique({ where: { mrp_id: s.mrpId } }) : null,
  ]);
  const scoped = (await checkFeasibility(ids, date, sc)).filter((p) => (!plant || p.plantCode === plant) && (!vendor || p.vendorCode === vendor) && (!onlyChanged || p.changedInWindow || p.changedLater > 0));
  const parts = scoped.filter((p) => !result || p.result === result)
    .sort((a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result) || a.vendorCode.localeCompare(b.vendorCode) || a.materialNumber.localeCompare(b.materialNumber));
  const count = (r: Result) => scoped.filter((p) => p.result === r).length;
  const overall: Result = RESULTS.find((r) => count(r) > 0) ?? "FEASIBLE";
  const short = scoped.reduce((a, p) => a + p.shortTotal, 0), produce = scoped.reduce((a, p) => a + p.produceTotal, 0);
  const noData = scoped.filter((p) => p.noData && p.reqTotal > 0).length;
  const filters = [plant && `plant ${plant}`, vendor && `vendor ${vendor}`, result && RESULT_LABEL[result].toLowerCase(), onlyChanged && "only parts the plan changes"].filter(Boolean).join(", ");

  const doc = new PdfDoc({
    title: "Plan Feasibility Report",
    subtitle: `${sc.label} · D+0 to D+${WINDOW - 1} from ${fmtDate(date)} · MRP ${mrp ? `${mrp.mrp_code} ${mrp.mrp_name}` : s.fullName} · ${ids.length} vendors${filters ? ` · ${filters}` : ""}`,
    footer: `HMIL Mini-SAP · generated ${fmtDateTime(new Date())} by ${s.fullName}`,
  });
  doc.text(`${overall === "FEASIBLE" ? "The plan is feasible." : overall === "NOT_FEASIBLE" ? "The plan is NOT feasible." : `The plan is ${RESULT_LABEL[overall].toLowerCase()}.`} ${scoped.length} part${scoped.length === 1 ? "" : "s"} checked: ${count("FEASIBLE")} feasible, ${count("FEASIBLE_WITH_MONITORING")} with monitoring, ${count("FEASIBLE_AFTER_REPLENISHMENT")} after replenishment, ${count("NOT_FEASIBLE")} not feasible${noData ? ` (${noData} with no vendor data)` : ""}.`, { size: 10, bold: true, color: overall === "NOT_FEASIBLE" ? C.RED : C.TEXT });
  if (sc.kind === "check") doc.text(`Uploaded file ${sc.fileName} (${fmtDateTime(sc.uploadedAt)}): ${sc.changed.length} changed plan lines${sc.reason ? `. ${sc.reason}` : ""}. Checked only; the plan is not changed.`);
  if (sc.kind === "change") doc.text(`Plan change ${sc.changeCode}.`);
  doc.kv([["Parts checked", scoped.length], ["Feasible", count("FEASIBLE")], ["With monitoring", count("FEASIBLE_WITH_MONITORING")], ["After replenishment", count("FEASIBLE_AFTER_REPLENISHMENT")],
    ["Not feasible", count("NOT_FEASIBLE")], ["Short by D+2", fmtQty(short)], ["To produce D+3 to D+5", fmtQty(produce)]], 7,
    [undefined, C.LIGHT_GREEN, C.LIGHT_AMBER, [1, 0.93, 0.85], C.LIGHT_RED, undefined, undefined]);

  const affected = affectedPlan(scoped);
  doc.heading(`Where the plan is affected (${affected.length})`);
  if (!affected.length) doc.text("No date, plant or shop is short within the D+2 norm.");
  else doc.table(
    [{ label: "Date", width: 1.1 }, { label: "Plant", width: 0.7 }, { label: "Shop", width: 1.3 }, { label: "Parts short", width: 0.8, align: "right" }, { label: "Requirement", width: 1, align: "right" },
      { label: "Short qty", width: 0.9, align: "right" }, { label: "Vendors", width: 2.2 }, { label: "Materials", width: 4.5 }],
    affected.map((a) => [fmtDate(a.date), a.plant, a.shop, a.parts, fmtQty(a.req), { text: fmtQty(a.short), bold: true, color: C.RED }, a.vendors.join(", "), a.materials.join(", ")]),
  );

  doc.heading(`Part-wise feasibility (${parts.length})`);
  const dayCols = Array.from({ length: WINDOW }, (_, k) => ({ label: `D+${k}\nplan / supply`, width: 1, align: "center" as const }));
  doc.table(
    [{ label: "Vendor", width: 1.4 }, { label: "Material", width: 1.8 }, { label: "Plant / shop", width: 1.2 }, { label: "FG stock\n(T1)", width: 0.9, align: "right" }, { label: "Cover", width: 0.75, align: "center" },
      ...dayCols, { label: "Covered to", width: 0.7, align: "center" }, { label: "Short", width: 0.7, align: "right" }, { label: "To produce", width: 0.8, align: "right" },
      { label: "Result", width: 1.2 }, { label: "Reasons", width: 4.6 }],
    parts.map((p): Cell[] => [
      `${p.vendorCode}\n${p.vendorName}`, `${p.materialNumber}\n${p.materialName}`, `${p.plantCode}\n${p.shopName}`,
      `${fmtQty(p.fgAvailable)}\n(${fmtQty(p.reserve)})`, p.vendorCoverDays === null ? "-" : `D+${p.vendorCoverDays}`,
      ...p.days.map((c): Cell => ({
        text: `${c.req === null ? "-" : fmtQty(c.req)}${c.prev !== null && c.prev !== c.req ? ` (was ${fmtQty(c.prev)})` : ""}\n${c.supply === null ? "no data" : fmtQty(c.supply)}${c.short > 0 ? `\nshort ${fmtQty(c.short)}` : c.produce > 0 ? `\nmake ${fmtQty(c.produce)}` : ""}`,
        fill: c.short > 0 ? C.LIGHT_RED : c.produce > 0 ? C.LIGHT_AMBER : (c.req ?? 0) > 0 ? C.LIGHT_GREEN : undefined,
        bold: c.changed,
      })),
      p.coveredTo < 0 ? "not D+0" : `D+${p.coveredTo}`,
      { text: fmtQty(p.shortTotal), color: p.shortTotal > 0 ? C.RED : undefined, bold: p.shortTotal > 0 },
      fmtQty(p.produceTotal),
      { text: RESULT_LABEL[p.result], fill: RESULT_FILL[p.result], bold: true },
      p.reasons.join(" "),
    ]),
    { size: 6.5 },
  );
  doc.text("How the result is decided (LP norm D+2): Feasible = the vendor's coverage and free FG stock cover every day to D+5, with no L2 or KD constraint. With monitoring = covered to at least D+2, but D+3 to D+5 still has to be produced, or an L2 / KD constraint applies. After replenishment = short before D+2, but T1 stock and T1 transit can close the gap and L2 is not late. Not feasible = short before D+2 and nothing in stock or transit closes it, or no vendor data in the last 7 days. Bold day cells are days the checked plan changes.", { size: 7.5, color: C.MUTED });

  const name = sc.kind === "change" ? sc.changeCode : sc.kind === "check" ? `check-${sc.fileName.replace(/\.xlsx$/i, "")}` : "current-plan";
  return pdfResponse(doc.toBuffer(), `plan-feasibility-${name}-${date}.pdf`);
}

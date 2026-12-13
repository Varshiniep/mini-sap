import { requireRole } from "@/lib/dal";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { checkFeasibility, resolveScenario, RESULT_LABEL } from "@/lib/plan-feasibility";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** Excel (CSV) download of the Plan Feasibility check for the MRP's vendors. */
export async function GET(req: Request) {
  const s = await requireRole("MRP");
  const url = new URL(req.url);
  const date = businessToday();
  const sc = await resolveScenario(url.searchParams.get("plan") ?? undefined);
  const plant = url.searchParams.get("plant") || undefined;
  const vendor = url.searchParams.get("vendor")?.toUpperCase() || undefined;
  const onlyChanged = sc.kind !== "current" && url.searchParams.get("all") !== "1";
  const ids = s.mrpId ? await assignedVendorIds(s.mrpId, date) : [];
  const parts = (await checkFeasibility(ids, date, sc)).filter((p) => (!plant || p.plantCode === plant) && (!vendor || p.vendorCode === vendor) && (!onlyChanged || p.changedInWindow || p.changedLater > 0));
  const head = ["Vendor", "Vendor Name", "Material", "Material Name", "Plant", "Shop", "HMI Stock", "WH Stock", "FG Transit", "T1 Stock", "T1 Transit", "Vendor Coverage Days",
    ...Array.from({ length: 6 }, (_, k) => [`D+${k} Date`, `D+${k} Plan`, `D+${k} Previous Plan`, `D+${k} Supply`, `D+${k} Short`, `D+${k} To Produce`]).flat(),
    "Covered To", "Total Short", "Total To Produce", "Result", "Reasons"];
  const rows = parts.map((p) => [p.vendorCode, p.vendorName, p.materialNumber, p.materialName, p.plantCode, p.shopName, p.hmi, p.wh, p.transit, p.t1, p.t1transit, p.vendorCoverDays,
    ...p.days.flatMap((c) => [c.date, c.req, c.prev, c.supply, c.short, c.produce]),
    p.coveredTo < 0 ? "Not D+0" : `D+${p.coveredTo}`, p.shortTotal, p.produceTotal, RESULT_LABEL[p.result], p.reasons.join(" ")]);
  const body = "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const name = `plan-feasibility-${sc.kind === "change" ? sc.changeCode : sc.kind}-${date}.csv`;
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
}

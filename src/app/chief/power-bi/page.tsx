import type { ReactNode } from "react";
import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Kpi, FilterBar, FilterField, DataTable, Note, inputCls } from "@/components/ui";
import { PlantSelect } from "@/components/plant-select";
import { ExportButtons } from "@/components/export-buttons";
import { StackedBarChart, HBarChart } from "@/components/bar-chart";
import { PieChart } from "@/components/pie-chart";
import { departmentDay } from "@/lib/chief";
import { materialRisks, lastAssessedDay } from "@/lib/chief-risks";
import { trendDays, parameterTrend, delayReasons, lateVsRed, type TrendDay } from "@/lib/chief-analytics";
import { l2MonitorRows, kdMonitorRows, kdBand } from "@/lib/mrp-monitoring";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { vendorHeatmap, colourOf, RISK_CATEGORIES, RISK_LABEL } from "@/components/screens/risk";
import { addDays, fmtDate, pickDate, qs } from "@/lib/format";

const C = { green: "#16a34a", yellow: "#eab308", orange: "#f97316", red: "#dc2626", grey: "#94a3b8", blue: "#2563eb" };
const PAGES = [
  "Department Overview", "MRP-wise Analysis", "Vendor Analysis", "FG Coverage", "L2 & KD", "Risk Heatmap",
  "Checklist Analysis", "Plan Change", "Cause & Effect", "Day-wise Trends",
] as const;
const short = (d: string) => fmtDate(d).slice(0, 6);

/** Analytics in the portal, laid out like a Power BI report: ten pages, shared filters. Counts only; no rankings or scores. */
export default async function Page({ searchParams }: PageProps<"/chief/power-bi">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const from = addDays(date, -13);
  const pageNo = Math.min(PAGES.length, Math.max(1, Number(sp.page) || 1));
  const [dept, plants] = await Promise.all([departmentDay(date), plantCodes()]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const mrp = dept.mrps.find((m) => m.mrp_code === sp.mrp);
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const material = sp.material?.trim() || undefined;
  const shop = sp.shop?.trim() || undefined;
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp.mrp_code) && (!plant || v.plants.includes(plant)) && (!vendorCode || v.vendorCode === vendorCode));
  const ids = vendors.map((v) => v.vendorId);
  const base = { date, plant, mrp: mrp?.mrp_code, vendor: vendorCode, material, shop };
  const count = <T,>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;
  const byMrp = dept.byMrp.filter((m) => !mrp || m.mrpId === mrp.mrp_id).map((m) => {
    const v = vendors.filter((x) => x.mrpCode === m.mrpCode);
    return { code: m.mrpCode, name: m.mrpName, v, report: m.report };
  });

  // The selected day's checklist figures come from the live status (the compliance job may not have run for every vendor yet).
  const live = (t: TrendDay[]) => t.map((r) => (r.d !== date ? r : {
    ...r, vendors: vendors.length, on_time: count(vendors, (v) => v.checklist === "ON_TIME"), in_grace: count(vendors, (v) => v.checklist === "GRACE"),
    after_grace: count(vendors, (v) => v.checklist === "AFTER"), missed: count(vendors, (v) => v.checklist === "NOT"),
    stage1: count(vendors, (v) => !!v.stage1At), stage2: count(vendors, (v) => !!v.stage2At),
  }));
  let body: ReactNode = null;

  if (pageNo === 1) {
    const trend = live(await trendDays(ids, from, date));
    body = (
      <>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Kpi label="Vendors" value={vendors.length} />
          <Kpi label="FG updated" value={count(vendors, (v) => v.updated)} hint={`${count(vendors, (v) => !v.updated)} pending`} />
          <Kpi label="Vendors below / at D+2" value={`${count(vendors, (v) => v.fgColour === "RED")} / ${count(vendors, (v) => v.fgColour === "ORANGE")}`} />
          <Kpi label="KD below 35 days" value={count(vendors, (v) => v.kdColour === "RED")} />
          <Kpi label="Checklist on time" value={count(vendors, (v) => v.checklist === "ON_TIME")} />
          <Kpi label="10:31 escalations" value={count(vendors, (v) => !!v.stage2At)} />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="FG coverage today"><PieChart title="FG coverage" slices={[{ label: "Below D+2", value: count(vendors, (v) => v.fgColour === "RED"), color: C.red }, { label: "At D+2", value: count(vendors, (v) => v.fgColour === "ORANGE"), color: C.orange }, { label: "Above D+2", value: count(vendors, (v) => v.fgColour === "GREEN"), color: C.green }, { label: "Not reported / KD only", value: count(vendors, (v) => !v.fgColour), color: C.grey }]} /></Card>
          <Card title="Checklist today"><PieChart title="Checklist" slices={[{ label: "On time", value: count(vendors, (v) => v.checklist === "ON_TIME"), color: C.green }, { label: "In grace", value: count(vendors, (v) => v.checklist === "GRACE"), color: C.yellow }, { label: "After grace time", value: count(vendors, (v) => v.checklist === "AFTER"), color: C.orange }, { label: "Not submitted", value: count(vendors, (v) => v.checklist === "NOT"), color: C.red }]} /></Card>
          <Card title="MRP reports today"><PieChart title="MRP reports" unit="MRPs" slices={[{ label: "Reviewed", value: count(byMrp, (m) => m.report?.status === "REVIEWED"), color: C.green }, { label: "Submitted", value: count(byMrp, (m) => !!m.report && m.report.status !== "REVIEWED"), color: C.blue }, { label: "Not submitted", value: count(byMrp, (m) => !m.report), color: C.red }]} /></Card>
        </div>
        <Card title="Heatmap vendors at risk, last 14 days">
          <StackedBarChart title="Heatmap trend" categories={trend.map((t) => short(t.d))} series={[{ label: "Critical", color: C.red, values: trend.map((t) => t.red_vendors) }, { label: "Potential shortage", color: C.orange, values: trend.map((t) => t.orange_vendors) }]} />
        </Card>
      </>
    );
  }

  if (pageNo === 2) {
    const cats = byMrp.map((m) => m.code);
    body = (
      <>
        <div className="grid gap-4">
          <Card title="FG coverage by MRP"><StackedBarChart title="FG by MRP" categories={cats} series={[
            { label: "Below D+2", color: C.red, values: byMrp.map((m) => count(m.v, (v) => v.fgColour === "RED")) },
            { label: "At D+2", color: C.orange, values: byMrp.map((m) => count(m.v, (v) => v.fgColour === "ORANGE")) },
            { label: "Above D+2", color: C.green, values: byMrp.map((m) => count(m.v, (v) => v.fgColour === "GREEN")) },
            { label: "Not reported", color: C.grey, values: byMrp.map((m) => count(m.v, (v) => !v.fgColour)) },
          ]} /></Card>
          <Card title="Checklist by MRP"><StackedBarChart title="Checklist by MRP" categories={cats} series={[
            { label: "On time", color: C.green, values: byMrp.map((m) => count(m.v, (v) => v.checklist === "ON_TIME")) },
            { label: "In grace", color: C.yellow, values: byMrp.map((m) => count(m.v, (v) => v.checklist === "GRACE")) },
            { label: "After grace time", color: C.orange, values: byMrp.map((m) => count(m.v, (v) => v.checklist === "AFTER")) },
            { label: "Not submitted", color: C.red, values: byMrp.map((m) => count(m.v, (v) => v.checklist === "NOT")) },
          ]} /></Card>
        </div>
        <Card title="MRP-wise figures">
          <DataTable rows={byMrp} rowKey={(m) => m.code} columns={[
            { key: "m", header: "MRP", cell: (m) => `${m.code} · ${m.name}` },
            { key: "v", header: "Vendors", align: "right", cell: (m) => m.v.length },
            { key: "u", header: "FG updated", align: "right", cell: (m) => count(m.v, (v) => v.updated) },
            { key: "r", header: "Red", align: "right", cell: (m) => count(m.v, (v) => v.fgColour === "RED") },
            { key: "k", header: "KD below 35", align: "right", cell: (m) => count(m.v, (v) => v.kdColour === "RED") },
            { key: "c", header: "Checklist on time", align: "right", cell: (m) => count(m.v, (v) => v.checklist === "ON_TIME") },
            { key: "s1", header: "10:01", align: "right", cell: (m) => count(m.v, (v) => !!v.stage1At) },
            { key: "s2", header: "10:31", align: "right", cell: (m) => count(m.v, (v) => !!v.stage2At) },
            { key: "rep", header: "Daily report", cell: (m) => m.report ? m.report.status.toLowerCase() : "not submitted" },
          ]} />
        </Card>
      </>
    );
  }

  if (pageNo === 3) {
    const sorted = [...vendors].sort((a, b) => a.vendorCode.localeCompare(b.vendorCode));
    body = (
      <>
        <Note>Vendors are listed by vendor code. This page shows counts only; it does not score or rank vendors.</Note>
        <Card title="Parts per vendor by FG coverage today">
          <StackedBarChart title="Vendor parts" categories={sorted.map((v) => v.vendorCode)} series={[
            { label: "Parts at D+1 or below", color: C.red, values: sorted.map((v) => v.fgCritical) },
            { label: "Other reported parts", color: C.green, values: sorted.map((v) => Math.max(0, v.fgReported - v.fgCritical)) },
            { label: "Not reported", color: C.grey, values: sorted.map((v) => Math.max(0, v.partCount - v.kdCount - v.fgReported)) },
          ]} />
        </Card>
        <Card title="Vendor details">
          <DataTable rows={sorted} rowKey={(v) => v.vendorId} columns={[
            { key: "v", header: "Vendor", cell: (v) => <Link className="text-brand-600 hover:underline" href={`/chief/power-bi${qs(base, { page: 4, vendor: v.vendorCode })}`}>{v.vendorCode} · {v.vendorName}</Link> },
            { key: "m", header: "MRP", cell: (v) => v.mrpCode },
            { key: "p", header: "Plant", cell: (v) => v.plants.join(" / ") },
            { key: "pc", header: "Parts", align: "right", cell: (v) => v.partCount },
            { key: "fg", header: "Lowest FG", cell: (v) => (v.fgDays === null ? "not reported" : `D+${v.fgDays}`) },
            { key: "kd", header: "KD days", cell: (v) => (!v.hasKd ? "NA" : v.kdDays ?? "not reported") },
            { key: "ck", header: "Checklist", cell: (v) => v.checklist.replace("_", " ").toLowerCase() },
          ]} />
        </Card>
      </>
    );
  }

  if (pageNo === 4) {
    const risks = (await materialRisks(vendors, date, true)).filter((r) => (!plant || r.plantCode === plant) && (!shop || r.shopName === shop) && (!material || `${r.materialNumber} ${r.materialName}`.toLowerCase().includes(material.toLowerCase())));
    const bucket = (d: number | null) => (d === null ? "Not reported" : d <= 0 ? "D+0" : d === 1 ? "D+1" : d === 2 ? "D+2" : d <= 5 ? "D+3 to D+5" : "Above D+5");
    const order = ["D+0", "D+1", "D+2", "D+3 to D+5", "Above D+5", "Not reported"];
    const shops = [...new Set(risks.map((r) => `${r.plantCode} ${r.shopName}`))].sort();
    body = (
      <>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`Parts by coverage (${risks.length} parts)`}>
            <HBarChart title="Coverage buckets" color={C.blue} items={order.map((b) => ({ label: b, value: count(risks, (r) => bucket(r.days) === b) }))} />
          </Card>
          <Card title="Parts at or below D+2 by plant and shop">
            <StackedBarChart title="Shop risk" categories={shops} series={[
              { label: "Below D+2", color: C.red, values: shops.map((s) => count(risks, (r) => `${r.plantCode} ${r.shopName}` === s && r.colour === "RED")) },
              { label: "At D+2", color: C.orange, values: shops.map((s) => count(risks, (r) => `${r.plantCode} ${r.shopName}` === s && r.colour === "ORANGE")) },
            ]} />
          </Card>
        </div>
        <Card title="Parts at or below D+2">
          <DataTable rows={risks.filter((r) => r.colour === "RED" || r.colour === "ORANGE").slice(0, 200)} rowKey={(r) => `${r.vendorCode}|${r.materialNumber}|${r.plantCode}|${r.shopName}`} columns={[
            { key: "v", header: "Vendor", cell: (r) => r.vendorCode },
            { key: "m", header: "Material", cell: (r) => `${r.materialNumber} · ${r.materialName}` },
            { key: "p", header: "Plant / shop", cell: (r) => `${r.plantCode} ${r.shopName}` },
            { key: "s", header: "Stock", align: "right", cell: (r) => r.stock ?? "" },
            { key: "q", header: "3-day requirement", align: "right", cell: (r) => r.requirement },
            { key: "c", header: "Coverage", cell: (r) => (r.days === null ? "not reported" : `D+${r.days}`) },
          ]} />
        </Card>
      </>
    );
  }

  if (pageNo === 5) {
    const [l2, kd] = await Promise.all([l2MonitorRows(ids, date), kdMonitorRows(ids, date)]);
    const l2f = l2.filter((r) => !plant || r.plantCode === plant);
    const kdf = kd.filter((r) => (!plant || r.plantCode === plant) && r.days !== null);
    const l2Vendors = [...new Set(l2f.map((r) => r.vendorCode))].sort();
    body = (
      <>
        <div className="grid gap-4 sm:grid-cols-4">
          <Kpi label="L2 lines" value={l2f.length} /><Kpi label="L2 lines short" value={count(l2f, (r) => r.critical)} />
          <Kpi label="KD lines" value={kdf.length} /><Kpi label="KD below 35 days" value={count(kdf, (r) => kdBand(r.days!) === "RED")} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="L2 lines by vendor"><StackedBarChart title="L2" categories={l2Vendors} series={[
            { label: "Short of requirement", color: C.red, values: l2Vendors.map((v) => count(l2f, (r) => r.vendorCode === v && r.critical)) },
            { label: "Covered", color: C.green, values: l2Vendors.map((v) => count(l2f, (r) => r.vendorCode === v && !r.critical)) },
          ]} /></Card>
          <Card title="KD coverage bands"><PieChart title="KD bands" unit="lines" slices={[
            { label: "Below 35 days", value: count(kdf, (r) => kdBand(r.days!) === "RED"), color: C.red },
            { label: "35 to 40 days", value: count(kdf, (r) => kdBand(r.days!) === "ORANGE"), color: C.orange },
            { label: "41 to 45 days", value: count(kdf, (r) => kdBand(r.days!) === "YELLOW"), color: C.yellow },
            { label: "Above 45 days", value: count(kdf, (r) => kdBand(r.days!) === "GREEN"), color: C.green },
          ]} /></Card>
        </div>
      </>
    );
  }

  if (pageNo === 6) {
    const assessed = await lastAssessedDay(date);
    const heat = assessed && ids.length ? await vendorHeatmap(ids, assessed) : [];
    const cats = RISK_CATEGORIES.map((c) => RISK_LABEL[c]);
    const n = (cat: string, col: string) => count(heat, (h) => !!h.cells[cat] && colourOf(h.cells[cat].sev) === col);
    body = (
      <>
        {assessed && assessed !== date && <Note>Latest risk assessment: {fmtDate(assessed)}.</Note>}
        <Card title="Vendors by risk category and colour">
          <StackedBarChart title="Risk categories" categories={cats} series={[
            { label: "Critical", color: C.red, values: RISK_CATEGORIES.map((c) => n(c, "RED")) },
            { label: "Potential shortage", color: C.orange, values: RISK_CATEGORIES.map((c) => n(c, "ORANGE")) },
            { label: "Yellow", color: C.yellow, values: RISK_CATEGORIES.map((c) => n(c, "YELLOW")) },
            { label: "Green", color: C.green, values: RISK_CATEGORIES.map((c) => n(c, "GREEN")) },
            { label: "Grey", color: C.grey, values: RISK_CATEGORIES.map((c) => n(c, "GREY")) },
          ]} />
          <p className="mt-2 text-sm"><Link className="text-brand-600 hover:underline" href={`/chief/heatmap${qs({ date, plant, mrp: mrp?.mrp_code }, {})}`}>Open the full heatmap</Link></p>
        </Card>
      </>
    );
  }

  if (pageNo === 7) {
    const [trendRaw, params, reasons] = await Promise.all([trendDays(ids, from, date), parameterTrend(ids, from, date), delayReasons(ids, from, date)]);
    const trend = live(trendRaw);
    body = (
      <>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Checklist timing, last 14 days"><StackedBarChart title="Checklist trend" categories={trend.map((t) => short(t.d))} series={[
            { label: "On time", color: C.green, values: trend.map((t) => t.on_time) }, { label: "In grace", color: C.yellow, values: trend.map((t) => t.in_grace) },
            { label: "After grace time", color: C.orange, values: trend.map((t) => t.after_grace) }, { label: "Not submitted", color: C.red, values: trend.map((t) => t.missed) },
          ]} /></Card>
          <Card title="10:01 alerts and 10:31 escalations"><StackedBarChart title="Alerts trend" categories={trend.map((t) => short(t.d))} series={[
            { label: "10:01 alerts", color: C.yellow, values: trend.map((t) => t.stage1) }, { label: "10:31 escalations", color: C.red, values: trend.map((t) => t.stage2) },
          ]} /></Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Red answers per parameter (14 days)"><HBarChart title="Parameter red" color={C.red} items={params.map((p) => ({ label: `${p.sequence_no}. ${p.parameter_name ?? ""}`, value: p.red, hint: `${p.vendors} vendors, ${p.repeat_vendors} red on 3+ days` }))} /></Card>
          <Card title="Delay reasons (14 days)"><HBarChart title="Delay reasons" color={C.orange} items={reasons.map((r) => ({ label: r.reason, value: r.n }))} /></Card>
        </div>
        <Card title="Parameters repeatedly missed or red">
          <DataTable rows={params.filter((p) => p.repeat_vendors > 0)} rowKey={(p) => String(p.sequence_no)} empty="No parameter was red for the same vendor on 3 or more days." columns={[
            { key: "p", header: "Parameter", cell: (p) => `${p.sequence_no}. ${p.parameter_name ?? ""}` },
            { key: "r", header: "Red answers", align: "right", cell: (p) => p.red },
            { key: "v", header: "Vendors affected", align: "right", cell: (p) => p.vendors },
            { key: "x", header: "Vendors red on 3+ days", align: "right", cell: (p) => p.repeat_vendors },
          ]} />
          <p className="mt-2 text-sm"><Link className="text-brand-600 hover:underline" href={`/chief/checklist-alerts${qs({ date, plant, mrp: mrp?.mrp_code }, {})}`}>Open the 14-day matrix and vendor drill-down</Link></p>
        </Card>
      </>
    );
  }

  if (pageNo === 8) {
    const changes = await prisma.plan_change_request.findMany({ orderBy: { revision_date: "desc" }, take: 10, include: { plan_change_line: { select: { difference_qty: true } }, feasibility_assessment: { select: { feasibility_result: true, review_status: true } } } });
    const fa = changes.flatMap((c) => c.feasibility_assessment);
    body = (
      <>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Changed lines per plan change" className="lg:col-span-3"><StackedBarChart title="Plan change lines" categories={changes.map((c) => c.change_code)} series={[
            { label: "Increased", color: C.red, values: changes.map((c) => count(c.plan_change_line, (l) => Number(l.difference_qty) > 0)) },
            { label: "Reduced", color: C.green, values: changes.map((c) => count(c.plan_change_line, (l) => Number(l.difference_qty) < 0)) },
          ]} /></Card>
          <Card title="Feasibility results"><PieChart title="Feasibility" unit="checks" slices={[
            { label: "Feasible", value: count(fa, (f) => f.feasibility_result === "FEASIBLE"), color: C.green },
            { label: "With monitoring", value: count(fa, (f) => f.feasibility_result === "FEASIBLE_WITH_MONITORING"), color: C.yellow },
            { label: "After replenishment", value: count(fa, (f) => f.feasibility_result === "FEASIBLE_AFTER_REPLENISHMENT"), color: C.orange },
            { label: "Not feasible", value: count(fa, (f) => f.feasibility_result === "NOT_FEASIBLE"), color: C.red },
            { label: "Not investigated", value: count(fa, (f) => !f.feasibility_result), color: C.grey },
          ]} /></Card>
          <Card title="Your reviews"><PieChart title="Reviews" unit="checks" slices={[
            { label: "Reviewed", value: count(fa, (f) => f.review_status === "REVIEWED"), color: C.green },
            { label: "Pending", value: count(fa, (f) => f.review_status === "PENDING"), color: C.yellow },
            { label: "Clarification / investigation", value: count(fa, (f) => f.review_status === "CLARIFICATION_REQUESTED"), color: C.red },
          ]} /></Card>
        </div>
        <p className="text-sm"><Link className="text-brand-600 hover:underline" href="/chief/plan-changes">Open Production Plan Feasibility</Link></p>
      </>
    );
  }

  if (pageNo === 9) {
    const [lr, l2] = await Promise.all([lateVsRed(ids, from, date), l2MonitorRows(ids, date)]);
    const l2Short = new Set(l2.filter((r) => r.critical).map((r) => r.vendorCode));
    const withL2 = vendors.filter((v) => l2Short.has(v.vendorCode));
    const withoutL2 = vendors.filter((v) => !l2Short.has(v.vendorCode) && v.fgColour);
    const pctOf = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
    body = (
      <>
        <Note>This page only puts figures side by side that the data records for the same vendor and day. It does not claim that one caused the other.</Note>
        <div className="grid gap-4">
          <Card title="Checklist timing and red FG risk on the same day (14 days)">
            <table className="w-full border-collapse text-sm">
              <thead><tr><th className="border border-slate-300 bg-slate-100 px-2 py-1 text-left">Vendor-days</th><th className="border border-slate-300 bg-slate-100 px-2 py-1 text-right">Red FG risk</th><th className="border border-slate-300 bg-slate-100 px-2 py-1 text-right">No red FG risk</th><th className="border border-slate-300 bg-slate-100 px-2 py-1 text-right">Share red</th></tr></thead>
              <tbody>
                <tr><td className="border border-slate-200 px-2 py-1">Checklist late or missed</td><td className="border border-slate-200 px-2 py-1 text-right">{lr.lateRed}</td><td className="border border-slate-200 px-2 py-1 text-right">{lr.lateNotRed}</td><td className="border border-slate-200 px-2 py-1 text-right">{pctOf(lr.lateRed, lr.lateRed + lr.lateNotRed)}</td></tr>
                <tr><td className="border border-slate-200 px-2 py-1">Checklist on time</td><td className="border border-slate-200 px-2 py-1 text-right">{lr.okRed}</td><td className="border border-slate-200 px-2 py-1 text-right">{lr.okNotRed}</td><td className="border border-slate-200 px-2 py-1 text-right">{pctOf(lr.okRed, lr.okRed + lr.okNotRed)}</td></tr>
              </tbody>
            </table>
          </Card>
          <Card title={`L2 shortage and FG coverage today (${fmtDate(date)})`}>
            <StackedBarChart title="L2 vs FG" height={200} categories={["Vendors with an L2 line short", "Vendors with no L2 shortage"]} series={[
              { label: "FG below D+2", color: C.red, values: [count(withL2, (v) => v.fgColour === "RED"), count(withoutL2, (v) => v.fgColour === "RED")] },
              { label: "FG at D+2", color: C.orange, values: [count(withL2, (v) => v.fgColour === "ORANGE"), count(withoutL2, (v) => v.fgColour === "ORANGE")] },
              { label: "FG above D+2", color: C.green, values: [count(withL2, (v) => v.fgColour === "GREEN"), count(withoutL2, (v) => v.fgColour === "GREEN")] },
            ]} />
          </Card>
        </div>
      </>
    );
  }

  if (pageNo === 10) {
    const trend = live(await trendDays(ids, from, date));
    body = (
      <>
        <Card title="Day-wise figures, last 14 days">
          <StackedBarChart title="Day-wise checklist" categories={trend.map((t) => short(t.d))} series={[
            { label: "On time", color: C.green, values: trend.map((t) => t.on_time) }, { label: "In grace", color: C.yellow, values: trend.map((t) => t.in_grace) },
            { label: "After grace time", color: C.orange, values: trend.map((t) => t.after_grace) }, { label: "Not submitted", color: C.red, values: trend.map((t) => t.missed) },
          ]} />
        </Card>
        <Card title="Day-wise table">
          <DataTable rows={[...trend].reverse()} rowKey={(t) => t.d} columns={[
            { key: "d", header: "Date", cell: (t) => fmtDate(t.d) },
            { key: "v", header: "Vendors", align: "right", cell: (t) => t.vendors },
            { key: "o", header: "On time", align: "right", cell: (t) => t.on_time },
            { key: "g", header: "In grace", align: "right", cell: (t) => t.in_grace },
            { key: "a", header: "After grace time", align: "right", cell: (t) => t.after_grace },
            { key: "m", header: "Not submitted", align: "right", cell: (t) => t.missed },
            { key: "s1", header: "10:01 alerts", align: "right", cell: (t) => t.stage1 },
            { key: "s2", header: "10:31 escalations", align: "right", cell: (t) => t.stage2 },
            { key: "r", header: "Critical vendors", align: "right", cell: (t) => t.red_vendors },
            { key: "or", header: "Potential shortage vendors", align: "right", cell: (t) => t.orange_vendors },
          ]} />
        </Card>
      </>
    );
  }

  const grain = await prisma.$queryRaw<{ fact_name: string; grain: string; relate_on: string }[]>`SELECT fact_name, grain, relate_on FROM reporting.vw_fact_grain ORDER BY fact_name`;
  return (
    <div className="space-y-4">
      <PageHeader title="Analytics Report" subtitle={`${PAGES[pageNo - 1]} · ${fmtDate(from)} to ${fmtDate(date)}${plant ? ` · ${plant}` : ""}${mrp ? ` · ${mrp.mrp_code}` : ""}${vendorCode ? ` · ${vendorCode}` : ""}`}
        actions={<ExportButtons csvHref={`/chief/export${qs({ date, plant, mrp: mrp?.mrp_code, vendor: vendorCode }, { kind: "vendors" })}`} label="vendors" pdfHref={`/chief/pdf${qs({ date, plant, mrp: mrp?.mrp_code, vendor: vendorCode }, { kind: "analytics" })}`} pdfLabel="Download PDF" />} />
      <nav data-bi-pages className="flex flex-wrap gap-1 border-b border-slate-200">
        {PAGES.map((p, i) => (
          <Link key={p} href={`/chief/power-bi${qs(base, { page: i + 1 })}`} className={`rounded-t px-3 py-1.5 text-sm ${i + 1 === pageNo ? "bg-brand-600 font-medium text-white" : "text-slate-600 hover:bg-slate-100"}`}>{p}</Link>
        ))}
      </nav>
      <FilterBar>
        <input type="hidden" name="page" value={pageNo} />
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="Shop"><input name="shop" defaultValue={shop ?? ""} placeholder="e.g. Engine Shop" className={`${inputCls} w-32`} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{dept.mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V005" className={`${inputCls} w-24`} /></FilterField>
        <FilterField label="Material"><input name="material" defaultValue={material ?? ""} placeholder="number or name" className={`${inputCls} w-32`} /></FilterField>
      </FilterBar>
      <div data-bi-page={pageNo} className="space-y-4">{body}</div>
      <details className="rounded-lg border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-700">Connect Power BI Desktop to the same data</summary>
        <div className="mt-3 space-y-3">
          <Note>Power BI: Get data → PostgreSQL database → server and database from the app&apos;s DATABASE_URL → use a read-only database user → select the views in the <code>reporting</code> schema. Relate facts to dimensions on the keys below; use <code>is_latest_of_day</code> to count the latest version only.</Note>
          <DataTable rows={grain} rowKey={(r) => r.fact_name} columns={[
            { key: "f", header: "View", cell: (r) => <span className="font-mono text-xs">reporting.{r.fact_name}</span> },
            { key: "g", header: "One row per", cell: (r) => <span className="whitespace-normal">{r.grain}</span> },
            { key: "r", header: "Relate on", cell: (r) => <span className="whitespace-normal font-mono text-xs">{r.relate_on}</span> },
          ]} />
        </div>
      </details>
    </div>
  );
}

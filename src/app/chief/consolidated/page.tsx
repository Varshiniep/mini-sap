import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, Kpi, Badge, inputCls, HEAT_BG } from "@/components/ui";
import { PlantSelect } from "@/components/plant-select";
import { ExportButtons } from "@/components/export-buttons";
import { StackedBarChart } from "@/components/bar-chart";
import { departmentDay } from "@/lib/chief";
import { materialRisks } from "@/lib/chief-risks";
import { l2MonitorRows, kdMonitorRows, kdBand } from "@/lib/mrp-monitoring";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { checklistHistory14 } from "@/components/screens/checklist";
import { FgCoverageSections } from "@/components/screens/fg-coverage-report";
import { consolidatedCoverage } from "@/lib/mrp-analytics";
import { addDays, fmtDate, fmtDateTime, fmtQty, isoDate, pickDate, qs } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 whitespace-nowrap";
const CK_LABEL = { ON_TIME: "On time", GRACE: "In grace", AFTER: "After grace time", NOT: "Not submitted" } as const;
const CK_TONE = { ON_TIME: "green", GRACE: "yellow", AFTER: "orange", NOT: "red" } as const;

/** All MRPs' reports combined: department totals, MRP-wise comparison, each vendor once, material risks, L2/KD and checklist. */
export default async function Page({ searchParams }: PageProps<"/chief/consolidated">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const [dept, plants] = await Promise.all([departmentDay(date), plantCodes()]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const mrp = dept.mrps.find((m) => m.mrp_code === sp.mrp);
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp.mrp_code) && (!plant || v.plants.includes(plant)) && (!vendorCode || v.vendorCode === vendorCode));
  const ids = vendors.map((v) => v.vendorId);
  const from = addDays(date, -13);
  const [risksAll, l2, kd, hist, params, fgc] = await Promise.all([
    materialRisks(vendors, date),
    l2MonitorRows(ids, date),
    kdMonitorRows(ids, date),
    checklistHistory14(ids, date),
    prisma.$queryRaw<{ sequence_no: number; parameter_name: string | null; red: number; yellow: number; vendors: number }[]>`
      SELECT sequence_no, parameter_name, (count(*) FILTER (WHERE norm_indicator = 'RED'))::int AS red,
             (count(*) FILTER (WHERE norm_indicator = 'YELLOW'))::int AS yellow,
             (count(DISTINCT vendor_id) FILTER (WHERE norm_indicator IN ('RED','YELLOW')))::int AS vendors
      FROM reporting.fact_checklist_response
      WHERE is_latest_of_day AND reporting_date BETWEEN ${from}::date AND ${date}::date AND vendor_id = ANY(${ids}::uuid[])
      GROUP BY 1, 2 ORDER BY 1`,
    consolidatedCoverage(date, mrp?.mrp_code, vendorCode),
  ]);
  const risks = risksAll.filter((r) => !plant || r.plantCode === plant);
  const l2Rows = l2.filter((r) => !plant || r.plantCode === plant);
  const kdRows = kd.filter((r) => !plant || r.plantCode === plant);
  const l2Critical = l2Rows.filter((r) => r.critical);
  const kdRed = kdRows.filter((r) => r.days !== null && kdBand(r.days) === "RED");
  const kdOrange = kdRows.filter((r) => r.days !== null && kdBand(r.days) === "ORANGE");
  const byMrp = dept.byMrp.filter((m) => !mrp || m.mrpId === mrp.mrp_id);
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i));
  const trend = (pred: (s: string | null) => boolean) => days.map((d) => hist.filter((h) => isoDate(h.reporting_date) === d && pred(h.checklist_status)).length);
  const base = { date, plant, mrp: mrp?.mrp_code, vendor: vendorCode };

  return (
    <div className="space-y-4">
      <PageHeader title="Consolidated MRP & FG Coverage Report" subtitle={`All MRPs combined · ${fmtDate(date)}${plant ? ` · ${plant}` : ""}${mrp ? ` · ${mrp.mrp_code}` : ""}${vendorCode ? ` · vendor ${vendorCode}` : ""}`}
        actions={<ExportButtons csvHref={"/chief/export" + qs({ kind: "vendors" }, base)} label="vendors" pdfHref={"/chief/pdf" + qs({ kind: "consolidated" }, base)} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{dept.mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V005" className={`${inputCls} w-24`} /></FilterField>
      </FilterBar>

      <Card title="Department overview">
        <div data-dept-overview className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Kpi label="Total MRPs" value={byMrp.length} />
          <Kpi label="Total vendors" value={vendors.length} hint="Each vendor counted once" />
          <Kpi label="Total materials" value={vendors.reduce((a, v) => a + v.partCount, 0)} hint="Allocated parts" />
          <Kpi label="Updated vendors" value={vendors.filter((v) => v.updated).length} />
          <Kpi label="Pending vendors" value={vendors.filter((v) => !v.updated).length} />
          <Kpi label="Shortage count" value={risks.filter((r) => r.shortage > 0).length} hint="Parts short of the 3-day plan" />
          <Kpi label="Critical risks" value={vendors.filter((v) => v.fgColour === "RED" || v.kdColour === "RED").length} hint="Vendors below norm" />
          <Kpi label="L2 issues" value={l2Critical.length} hint="L2 lines short of requirement" />
          <Kpi label="KD issues" value={kdRed.length} hint={`below 35 days · ${kdOrange.length} at 35–40`} />
          <Kpi label="Checklist escalations" value={vendors.filter((v) => v.stage2At).length} hint={`10:31 · ${vendors.filter((v) => v.stage1At).length} alerts at 10:01`} />
        </div>
      </Card>

      <div id="fg-coverage" />
      <h2 className="pt-2 text-base font-semibold text-slate-800">FG coverage{plant ? <span className="ml-2 text-xs font-normal text-slate-500">(all plants; the plant filter applies to the sections below)</span> : null}</h2>
      <FgCoverageSections c={fgc} date={date} />

      <h2 className="pt-2 text-base font-semibold text-slate-800">MRP reports</h2>
      <Card title="MRP-wise comparison" actions={<ExportButtons csvHref={"/chief/export" + qs({ kind: "mrps" }, base)} label="MRPs" />}>
        <div className="overflow-x-auto">
          <table data-mrp-compare className="w-full border-collapse">
            <thead><tr>{["MRP", "Assigned Vendors", "Updated Vendors", "Pending Vendors", "Material Risks (red / orange)", "Shortages", "Checklist (on time / grace / late / not sent)", "10:01 Alerts", "10:31 Escalations", "Pending Follow-ups", "Daily Report"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {byMrp.map((m) => (
                <tr key={m.mrpId} data-mrp={m.mrpCode}>
                  <td className={td}><Link className="text-brand-600 hover:underline" href={`/chief/mrp-reports?mrp=${m.mrpCode}&date=${date}&view=report`}>{m.mrpCode} · {m.mrpName}</Link></td>
                  <td className={`${td} text-right`}>{m.vendors}</td>
                  <td className={`${td} text-right`}>{m.fgUpdated}</td>
                  <td className={`${td} text-right`}>{m.fgPending}</td>
                  <td className={`${td} text-right`}>{risks.filter((r) => r.mrpCode === m.mrpCode && r.colour === "RED").length} / {risks.filter((r) => r.mrpCode === m.mrpCode && r.colour === "ORANGE").length}</td>
                  <td className={`${td} text-right`}>{risks.filter((r) => r.mrpCode === m.mrpCode && r.shortage > 0).length}</td>
                  <td className={`${td} text-right`}>{m.ck.ON_TIME} / {m.ck.GRACE} / {m.ck.AFTER} / {m.ck.NOT}</td>
                  <td className={`${td} text-right`}>{m.stage1}</td>
                  <td className={`${td} text-right`}>{m.stage2}</td>
                  <td className={`${td} text-right`}>{m.followupsOpen}</td>
                  <td className={td}>{m.report ? <Badge tone={m.report.status === "REVIEWED" ? "green" : "blue"}>{m.report.status.replaceAll("_", " ").toLowerCase()}</Badge> : <Badge tone="red">not submitted</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={`Consolidated vendor coverage (${vendors.length} vendors, one row each)`}>
        <div className="max-h-[60vh] overflow-auto">
          <table data-consolidated-vendors className="w-full border-collapse">
            <thead className="sticky top-0"><tr>{["S.No", "Vendor", "Assigned MRP", "Plant", "Part Count", "Lowest FG Coverage", "KD Coverage", "Last Updated", "Checklist", "Status"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {vendors.map((v, i) => (
                <tr key={v.vendorId} id={v.vendorCode} data-vendor={v.vendorCode}>
                  <td className={`${td} text-right`}>{i + 1}</td>
                  <td className={td}><span className="font-medium">{v.vendorCode}</span> {v.vendorName}</td>
                  <td className={td}>{v.mrpCode}</td>
                  <td className={td}>{v.plants.join(" / ")}</td>
                  <td className={`${td} text-right`}>{v.partCount}{v.kdCount ? <span className="text-xs text-slate-500"> ({v.kdCount} KD)</span> : null}</td>
                  <td className={`${td} font-semibold ${v.fgColour ? HEAT_BG[v.fgColour] : "text-slate-500"}`}>{v.partCount - v.kdCount === 0 ? "NA" : v.fgDays === null ? "Not reported" : `D+${v.fgDays}`}</td>
                  <td className={`${td} ${v.kdColour ? HEAT_BG[v.kdColour] : "text-slate-500"}`}>{!v.hasKd ? "NA" : v.kdDays === null ? "Not reported" : `${v.kdDays} days`}</td>
                  <td className={td}>{v.lastUpdated ? fmtDateTime(v.lastUpdated) : "—"}</td>
                  <td className={td}><Badge tone={CK_TONE[v.checklist]}>{CK_LABEL[v.checklist]}</Badge></td>
                  <td className={td}>{v.updated ? <Badge tone="green">updated</Badge> : <Badge tone="red">pending</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div id="material-risks" />
      <Card title={`Material risk summary (${risks.length} parts at or below D+2)`} actions={<ExportButtons csvHref={"/chief/export" + qs({ kind: "risks" }, base)} label="material risks" />}>
        <div className="max-h-[60vh] overflow-auto">
          <table data-material-risks className="w-full border-collapse">
            <thead className="sticky top-0"><tr>{["Vendor", "MRP", "Material No", "Material Name", "Plant", "Shop", "Available Stock", "3-day Requirement", "Shortage", "Coverage", "Risk Status"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {risks.length === 0 && <tr><td className={td} colSpan={11}>No material is at or below the D+2 norm.</td></tr>}
              {risks.slice(0, 300).map((r, i) => (
                <tr key={`${r.vendorCode}-${r.materialNumber}-${r.plantCode}-${r.shopName}-${i}`}>
                  <td className={td}>{r.vendorCode}</td>
                  <td className={td}>{r.mrpCode}</td>
                  <td className={`${td} font-mono text-xs`}>{r.materialNumber}</td>
                  <td className={td}>{r.materialName}</td>
                  <td className={td}>{r.plantCode}</td>
                  <td className={td}>{r.shopName}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.stock)}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.requirement)}</td>
                  <td className={`${td} text-right ${r.shortage > 0 ? "font-semibold text-red-700" : ""}`}>{fmtQty(r.shortage)}</td>
                  <td className={`${td} font-semibold ${r.colour ? HEAT_BG[r.colour] : ""}`}>{r.days === null ? "—" : `D+${r.days}`}</td>
                  <td className={td}>{r.colour === "RED" ? "Below norm" : "Critical tomorrow"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {risks.length > 300 && <p className="mt-2 text-xs text-slate-500">Showing the first 300; the Excel download has all {risks.length}.</p>}
        </div>
      </Card>

      <div id="l2-kd" className="grid gap-4 lg:grid-cols-2">
        <Card title={`L2 summary (${l2Rows.length} L2 lines)`}>
          <p className="mb-2 text-sm text-slate-600">{l2Critical.length} L2 lines have less stock than required{l2Critical.length ? ":" : "."}</p>
          <ul className="max-h-64 divide-y divide-slate-100 overflow-auto text-sm">
            {l2Critical.slice(0, 40).map((r) => <li key={r.mappingId} className="py-1">{r.vendorCode} · FG {r.fgNumber} · L2 {r.l2Number} {r.l2Name} <span className="text-xs text-slate-500">({r.plantCode}) stock {fmtQty(r.avail)} / need {fmtQty(r.req)}{r.expDate ? ` · replenishment ${fmtDate(r.expDate)}` : ""}</span></li>)}
          </ul>
        </Card>
        <Card title={`KD summary (${kdRows.length} KD sub-part lines)`}>
          <p className="mb-2 text-sm text-slate-600">{kdRed.length} below 35 days, {kdOrange.length} at 35–40 days (norm 35–45 days).</p>
          <ul className="max-h-64 divide-y divide-slate-100 overflow-auto text-sm">
            {[...kdRed, ...kdOrange].slice(0, 40).map((r) => <li key={r.id} className="flex justify-between gap-2 py-1"><span>{r.vendorCode} · {r.endNumber} · {r.subName} <span className="text-xs text-slate-500">({r.plantCode})</span></span><span className={`rounded px-2 text-xs font-semibold ${HEAT_BG[kdBand(r.days!)]}`}>{r.days} days</span></li>)}
          </ul>
        </Card>
      </div>

      <Card title="Checklist summary">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(["ON_TIME", "GRACE", "AFTER", "NOT"] as const).map((k) => <Kpi key={k} label={CK_LABEL[k]} value={vendors.filter((v) => v.checklist === k).length} />)}
          <Kpi label="10:01 alerts" value={vendors.filter((v) => v.stage1At).length} />
          <Kpi label="10:31 escalations" value={vendors.filter((v) => v.stage2At).length} />
        </div>
        <div className="mt-4">
          <StackedBarChart title="14-day checklist trend" categories={days.map((d) => fmtDate(d).slice(0, 6))} series={[
            { label: "On time", color: "#16a34a", values: trend((s) => s === "COMPLETED_ON_TIME") },
            { label: "In grace", color: "#f59e0b", values: trend((s) => s === "COMPLETED_IN_GRACE") },
            { label: "After grace time", color: "#ea580c", values: trend((s) => s === "COMPLETED_AFTER_GRACE" || s === "COMPLETED_LATE") },
            { label: "Not submitted", color: "#dc2626", values: trend((s) => s === "MISSED") },
          ]} />
        </div>
      </Card>

      <Card title="Parameter-wise checklist comparison (last 14 days)">
        <div className="overflow-x-auto">
          <table data-parameter-compare className="w-full border-collapse">
            <thead><tr>{["#", "Parameter", "Red answers", "Yellow answers", "Vendors affected"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {params.map((p) => (
                <tr key={p.sequence_no}>
                  <td className={td}>{p.sequence_no}</td>
                  <td className={`${td} whitespace-normal`}>{p.parameter_name}</td>
                  <td className={`${td} text-right ${p.red ? "font-semibold text-red-700" : ""}`}>{p.red}</td>
                  <td className={`${td} text-right ${p.yellow ? "text-amber-700" : ""}`}>{p.yellow}</td>
                  <td className={`${td} text-right`}>{p.vendors}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">Vendor-level drill-down: open <Link className="text-brand-600 hover:underline" href="/chief/checklist-alerts">15-Parameter Checklist Alerts</Link> and enter a vendor code.</p>
      </Card>
    </div>
  );
}

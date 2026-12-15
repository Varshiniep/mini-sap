import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Kpi, Badge, FilterBar, FilterField, RangeSelect, pickDays, Note, inputCls } from "@/components/ui";
import { PerformanceTable, type PerfRow } from "@/components/screens/analysis";
import { ExportButtons } from "@/components/export-buttons";
import { vendorAnalysis, dayColour, type CoverageTrend } from "@/lib/vendor-coverage-trend";
import { fmtDate } from "@/lib/format";
import { vendorRiskPredictions, RISK_MODEL } from "@/lib/vendor-risk-ml";

/** A plain-language description of one vendor's period. Counts only: no score and no rank. */
function describe(r: PerfRow, t: CoverageTrend | undefined) {
  const parts = [`Checklist on time on ${r.on_time} of ${r.days} days`];
  if (r.in_grace || r.after_grace) parts.push(`late on ${r.in_grace + r.after_grace} (${r.in_grace} in grace, ${r.after_grace} after grace time)`);
  if (r.missed) parts.push(`not submitted on ${r.missed}`);
  const s = [parts.join(", ") + "."];
  if (r.stage1 || r.stage2) s.push(`${r.stage1} alerts at 10:01 and ${r.stage2} escalations at 10:31.`);
  if (r.avg_submit) s.push(`Usual checklist time ${r.avg_submit}.`);
  if (r.red_points) s.push(`${r.red_points} checklist answers outside norm.`);
  if (r.red_heat_days) s.push(`Critical on the risk heatmap on ${r.red_heat_days} days.`);
  if (r.late_modules) s.push(`${r.late_modules} other updates sent late.`);
  if (t?.latest) s.push(`FG coverage averaged D+${t.avgDays} over ${t.reported} reported days; latest D+${t.latest.avgDays} with ${t.latest.low} of ${t.latest.parts} parts at or below D+2 (${t.direction.toLowerCase()}).`);
  else s.push("No FG coverage report in the period.");
  return s.join(" ");
}

const STRIP: Record<string, string> = { green: "bg-emerald-500", amber: "bg-amber-400", red: "bg-red-500", none: "bg-slate-200" };
const DIR_TONE: Record<string, string> = { Improving: "green", Worsening: "red", Steady: "grey", "No data": "grey" };
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
const RISK_TONE: Record<string, string> = { High: "red", Medium: "yellow", Low: "green" };

/** Vendor performance analysis for the Chief MRP: descriptive, one row per vendor in vendor-code order. */
export default async function Page({ searchParams }: PageProps<"/chief/vendor-analysis">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const days = pickDays(sp.days, 30);
  const a = await vendorAnalysis({ days, mrp: sp.mrp, vendor: sp.vendor, to: businessToday() });
  const { rows, trend, totals: t, mrps, mrp, vendorCode } = a;
  const risk = await vendorRiskPredictions(rows.map((r) => r.vendor_id), a.to);
  const T = RISK_MODEL.test;
  const pdfQs = new URLSearchParams({ kind: "vendor-analysis", days: String(days), ...(mrp ? { mrp: mrp.mrp_code } : {}), ...(vendorCode ? { vendor: vendorCode } : {}) });
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Performance Analysis" subtitle={`${fmtDate(a.from)} to ${fmtDate(a.to)} · ${mrp ? mrp.mrp_code : "all MRPs"} · ${rows.length} vendors in vendor-code order`}
        actions={<ExportButtons pdfHref={`/chief/pdf?${pdfQs}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Period"><RangeSelect value={days} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V005" className={`${inputCls} w-24`} /></FilterField>
      </FilterBar>
      <div data-vendor-kpis className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Kpi label="Vendors" value={t.vendors} hint={`${t.vendorDays} vendor-days`} />
        <Kpi label="Checklist on time" value={pct(t.onTime, t.vendorDays)} hint={`${t.onTime} of ${t.vendorDays} vendor-days`} />
        <Kpi label="Late / not submitted" value={`${t.late} / ${t.missed}`} hint="vendor-days" />
        <Kpi label="10:01 alerts / 10:31 esc." value={`${t.stage1} / ${t.stage2}`} />
        <Kpi label="Latest FG coverage" value={t.latestAvg === null ? "-" : `D+${t.latestAvg}`} hint={`${t.latestLow} of ${t.latestParts} parts at or below D+2`} />
        <Kpi label="Coverage trend" value={`${t.improving} ↑ · ${t.worsening} ↓`} hint="vendors improving / worsening" />
      </div>
      <Note>The figures describe what each vendor did in the period. The &quot;Next-week red risk&quot; column is a LightGBM machine-learning prediction of the chance that the vendor&apos;s next 7 days are a red FG coverage week (30 % or more of its parts at or below D+2). It is a prototype trained on demo data; see &quot;What drives the prediction&quot; below.</Note>
      <Card title="FG coverage trend" actions={<span className="flex items-center gap-2 text-xs text-slate-500">
        <span className={`inline-block h-3 w-3 rounded-sm ${STRIP.green}`} /> under 10% of parts at or below D+2
        <span className={`inline-block h-3 w-3 rounded-sm ${STRIP.amber}`} /> 10% to 30%
        <span className={`inline-block h-3 w-3 rounded-sm ${STRIP.red}`} /> 30% or more
        <span className={`inline-block h-3 w-3 rounded-sm ${STRIP.none}`} /> no report</span>}>
        <div className="overflow-x-auto">
          <table data-coverage-trend className="min-w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-3">Vendor</th><th className="pr-3">MRP</th><th className="pr-3 text-right">Days reported</th><th className="pr-3 text-right">Avg cover</th>
              <th className="pr-3 text-right">Latest cover</th><th className="pr-3 text-right">Parts ≤ D+2</th><th className="pr-3">Trend</th><th className="pr-3 text-right">Next-week red risk</th><th className="pr-3">Confidence</th>
              <th className="pr-3">Daily ({fmtDate(a.dates[0])} → {fmtDate(a.dates.at(-1)!)})</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const tr = trend.get(r.vendor_id);
                const byDate = new Map(tr?.days.map((d) => [d.date, d]));
                return (
                  <tr key={r.vendor_id}>
                    <td className="py-1.5 pr-3"><Link className="font-medium text-brand-600 hover:underline" href={`/chief/consolidated?vendor=${r.vendor_code}`}>{r.vendor_code} · {r.vendor_name}</Link></td>
                    <td className="pr-3">{r.mrp_code}</td>
                    <td className="pr-3 text-right">{tr?.reported ?? 0} / {a.dates.length > 30 ? days : a.dates.length}</td>
                    <td className="pr-3 text-right">{tr?.avgDays == null ? "-" : `D+${tr.avgDays}`}</td>
                    <td className="pr-3 text-right font-medium">{tr?.latest ? `D+${tr.latest.avgDays}` : "-"}</td>
                    <td className="pr-3 text-right">{tr?.latest ? (tr.latest.low ? <span className="font-semibold text-red-700">{tr.latest.low}</span> : 0) : "-"}<span className="text-xs text-slate-400">{tr?.latest ? ` / ${tr.latest.parts}` : ""}</span></td>
                    <td className="pr-3"><Badge tone={DIR_TONE[tr?.direction ?? "No data"]}>{tr?.direction ?? "No data"}{tr?.change != null && tr.direction !== "No data" ? ` ${tr.change > 0 ? "+" : ""}${tr.change}` : ""}</Badge></td>
                    {(() => { const k = risk.get(r.vendor_id); return k ? (<>
                      <td className="pr-3 text-right" title={k.drivers}><Badge tone={RISK_TONE[k.band]}>{Math.round(k.risk * 100)}% · {k.band}</Badge></td>
                      <td className="pr-3 text-xs text-slate-600">{k.confidence}</td></>) : (<><td className="pr-3 text-right text-slate-400">-</td><td className="pr-3" /></>); })()}
                    <td className="pr-3"><div className="flex gap-px">{a.dates.map((d) => {
                      const x = byDate.get(d);
                      return <span key={d} className={`inline-block h-4 w-2 rounded-sm ${STRIP[dayColour(x)]}`} title={x ? `${fmtDate(d)}: avg D+${x.avgDays}, lowest D+${x.minDays}, ${x.low} of ${x.parts} parts at or below D+2` : `${fmtDate(d)}: no FG coverage report`} />;
                    })}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="What drives the prediction (LightGBM)" info={`${RISK_MODEL.trees} trees, LightGBM ${RISK_MODEL.lightgbm}`}>
        <div data-ml-panel className="grid gap-6 md:grid-cols-2">
          <div>
            <p className="mb-2 text-xs text-slate-500">Share of the model&apos;s total gain from each input. Higher means the trees rely on it more.</p>
            <ul className="space-y-1.5 text-sm">
              {RISK_MODEL.importance.slice(0, 8).map((f) => (
                <li key={f.feature}>
                  <div className="flex justify-between text-xs"><span>{f.label}</span><span className="tabular-nums text-slate-500">{f.pct.toFixed(1)}%</span></div>
                  <div className="mt-0.5 h-1.5 rounded bg-slate-200"><div className="h-1.5 rounded bg-brand-600" style={{ width: `${Math.min(100, f.pct * 2.5)}%` }} /></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="text-sm text-slate-700">
            <p><span className="font-semibold">Predicts:</span> {RISK_MODEL.target}.</p>
            <p className="mt-1"><span className="font-semibold">Trained on:</span> {RISK_MODEL.trainedOn}. Inputs come from the database function analytics.fn_vendor_ml_features, using only data reported up to today.</p>
            <p className="mt-1"><span className="font-semibold">Risk bands:</span> High 60 % or more, Medium 40 to 59 %, Low below 40 %. Confidence is High when the risk is at least 25 points from 50 %, Medium from 12 points, else Low.</p>
            <table className="mt-2 w-full text-xs">
              <thead><tr className="text-left text-slate-500"><th className="py-1">Prototype check on unseen weeks</th><th className="text-right">ROC-AUC</th><th className="text-right">Accuracy</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                <tr><td className="py-1">LightGBM, validation ({RISK_MODEL.validation.period})</td><td className="text-right">{RISK_MODEL.validation.lightgbm_best.auc.toFixed(2)}</td><td className="text-right">{Math.round(RISK_MODEL.validation.lightgbm_best.acc * 100)}%</td></tr>
                <tr><td className="py-1">LightGBM, final test ({T.period})</td><td className="text-right">{T.test_auc.toFixed(2)}</td><td className="text-right">{Math.round(T.test_acc * 100)}%</td></tr>
                <tr><td className="py-1">Simple rule &quot;same as last week&quot;, final test</td><td className="text-right">{T.persistence_auc.toFixed(2)}</td><td className="text-right">{Math.round(T.persistence_acc * 100)}%</td></tr>
              </tbody>
            </table>
            <p className="mt-2 text-xs text-slate-500">Demo data, so these are prototype results. On the final test weeks the model ranks vendors about as well as the simple rule; it needs real plant history to do better.</p>
          </div>
        </div>
      </Card>
      <Card title="Checklist and alert figures"><PerformanceTable rows={rows} hrefFor={(r) => `/chief/checklist-alerts?vendor=${r.vendor_code}`} /></Card>
      <Card title="Vendor observations">
        <ul data-vendor-observations className="divide-y divide-slate-100 text-sm">
          {rows.map((r) => (
            <li key={r.vendor_id} className="py-2">
              <Link className="font-medium text-brand-600 hover:underline" href={`/chief/checklist-alerts?vendor=${r.vendor_code}`}>{r.vendor_code} · {r.vendor_name}</Link>
              <span className="text-xs text-slate-500"> ({r.mrp_code})</span>
              <p className="text-slate-700">{describe(r, trend.get(r.vendor_id))}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

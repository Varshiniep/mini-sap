import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Kpi, Badge, DataTable, FilterBar, FilterField, RangeSelect, VendorSelect, pickDays, Note, inputCls } from "@/components/ui";
import { StackedBarChart, HBarChart } from "@/components/bar-chart";
import { PieChart } from "@/components/pie-chart";
import { ExportButtons } from "@/components/export-buttons";
import { mrpAnalytics, BUCKETS } from "@/lib/mrp-analytics";
import { dayColour } from "@/lib/vendor-coverage-trend";
import { KD_MIN_DAYS, KD_NORM_TOP } from "@/lib/mrp-fg-coverage";
import { fmtDate, fmtQty, pickDate } from "@/lib/format";

const G = "#10b981", Y = "#f59e0b", O = "#f97316", R = "#ef4444", S = "#94a3b8";
const STRIP: Record<string, string> = { green: "bg-emerald-500", amber: "bg-amber-400", red: "bg-red-500", none: "bg-slate-200" };
const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const pct = (n: number | null) => (n === null ? "-" : `${n}%`);

/** Analytics for one MRP: pick an MRP, see its vendors' updates, FG coverage, daily parameters, L2 sub-parts and KD parts. */
export default async function Page({ searchParams }: PageProps<"/chief/mrp-reports/analytics">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const days = pickDays(sp.days, 14);
  const today = businessToday();
  const to = pickDate(sp.date, today);
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const mrp = mrps.find((m) => m.mrp_code === sp.mrp) ?? mrps[0];
  if (!mrp) return <Note>No active MRP.</Note>;
  const a = await mrpAnalytics(mrp.mrp_id, days, to, vendorCode);
  const snap = a.snapshot;
  const sv = snap.vendors;
  const fgV = sv.filter((v) => v.parts > 0);
  const st = { vendors: fgV.length, kdOnly: sv.length - fgV.length, updated: fgV.filter((v) => v.updated).length, parts: sv.reduce((x, v) => x + v.parts, 0), partsUpdated: sv.reduce((x, v) => x + v.partsUpdated, 0) };
  const lowestCounts = BUCKETS.map((_, i) => sv.filter((v) => v.lowest === i).length);
  const cats = a.dates.map(short);
  const k = a.kpi;
  const href = (code: string) => `/chief/mrp-reports/analytics?mrp=${code}&days=${days}&date=${to}`;
  const pdfQs = new URLSearchParams({ kind: "mrp-analytics", mrp: mrp.mrp_code, days: String(days), date: to, ...(vendorCode ? { vendor: vendorCode } : {}) });

  return (
    <div className="space-y-4">
      <PageHeader title={`MRP Analytics · ${mrp.mrp_code} ${mrp.mrp_name}`} subtitle={`${fmtDate(a.from)} to ${fmtDate(a.to)} · ${vendorCode ? `vendor ${vendorCode}` : `${a.allVendors.length} vendors assigned`}`}
        actions={<ExportButtons pdfHref={`/chief/pdf?${pdfQs}`} pdfLabel="Download PDF" />} />

      <nav data-mrp-picker className="flex flex-wrap gap-2">
        {mrps.map((m) => (
          <Link key={m.mrp_id} href={href(m.mrp_code)}
            className={`rounded-lg border px-3 py-2 text-sm shadow-sm ${m.mrp_id === mrp.mrp_id ? "border-brand-600 bg-brand-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-brand-600/50"}`}>
            <span className="font-semibold">{m.mrp_code}</span> <span className={m.mrp_id === mrp.mrp_id ? "text-white/80" : "text-slate-500"}>{m.mrp_name}</span>
          </Link>
        ))}
      </nav>
      <FilterBar>
        <input type="hidden" name="mrp" value={mrp.mrp_code} />
        <FilterField label="Date"><input type="date" name="date" defaultValue={to} max={today} className={inputCls} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={a.allVendors} value={vendorCode} /></FilterField>
        <FilterField label="Trend period"><RangeSelect value={days} /></FilterField>
        <Link className="self-end pb-1 text-sm text-brand-600 hover:underline" href={`/chief/mrp-reports?mrp=${mrp.mrp_code}`}>Open today&apos;s report from {mrp.mrp_code} →</Link>
      </FilterBar>

      <Card title={`Stock coverage report · ${fmtDate(to)}`}>
        <div data-coverage-kpis className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Vendor count" value={st.vendors} hint={st.kdOnly ? `+${st.kdOnly} with KD parts only` : undefined} />
          <Kpi label="Vendor updated" value={st.updated} />
          <Kpi label="Vendor not updated" value={st.vendors - st.updated} />
          <Kpi label="No. of parts" value={st.parts} />
          <Kpi label="Parts updated" value={st.partsUpdated} />
          <Kpi label="Parts not updated" value={st.parts - st.partsUpdated} />
        </div>
        <div className="mt-4 grid gap-4 xl:grid-cols-[1.4fr_1fr_1fr]">
          <div className="max-h-96 overflow-y-auto">
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Vendor status</div>
            <table data-vendor-status className="min-w-full text-sm">
              <thead className="sticky top-0 bg-white"><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-1.5 pr-2">Vendor</th><th className="pr-2">Coverage</th><th>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {sv.map((v) => (
                  <tr key={v.vendorId}>
                    <td className="py-1 pr-2"><Link className="text-brand-600 hover:underline" href={`${href(mrp.mrp_code)}&vendor=${v.vendorCode}`}>{v.vendorCode} · {v.vendorName}</Link></td>
                    <td className="pr-2">{v.lowest === null ? "-" : <span className="rounded px-1.5 py-0.5 text-xs font-medium text-white" style={{ backgroundColor: BUCKETS[v.lowest].colour }}>{BUCKETS[v.lowest].label}</span>}</td>
                    <td>{!v.parts ? <Badge tone="grey">KD parts only</Badge> : v.updated ? <Badge tone="green">Updated</Badge> : <Badge tone="red">Not updated</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Vendor updated status</div>
            <PieChart title="Vendor updated status" slices={[{ label: "Updated", value: st.updated, color: G }, { label: "Not updated", value: st.vendors - st.updated, color: R }]} />
          </div>
          <div>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Coverage (vendors, by lowest part)</div>
            <HBarChart title="Vendors by lowest coverage" color="#64748b" items={BUCKETS.map((b, i) => ({ label: b.label, value: lowestCounts[i] }))} />
          </div>
        </div>
        <div className="mt-4">
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">No. of parts by coverage</div>
          <StackedBarChart title="No. of parts by coverage" categories={BUCKETS.map((b) => b.label)} height={200} series={BUCKETS.map((b, i) => ({ label: b.label, color: b.colour, values: BUCKETS.map((_, j) => (i === j ? snap.totals[j] : 0)) }))} />
        </div>
        <div className="mt-4 overflow-x-auto">
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Vendor coverage (no. of parts)</div>
          <table data-coverage-matrix className="min-w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-xs text-slate-500"><th className="py-1.5 pr-2 text-left">Vendor</th>{BUCKETS.map((b) => <th key={b.label} className="px-1 text-right">{b.label}</th>)}<th className="px-1 text-right">Total</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {fgV.map((v) => (
                <tr key={v.vendorId}>
                  <td className="py-1 pr-2">{v.vendorCode} · {v.vendorName}</td>
                  {v.counts.map((c, i) => <td key={i} className="px-1 text-right tabular-nums" style={c ? { backgroundColor: `${BUCKETS[i].colour}22` } : undefined}>{c || ""}</td>)}
                  <td className="px-1 text-right font-semibold tabular-nums">{v.partsUpdated}{v.parts > v.partsUpdated ? <span className="text-xs font-normal text-red-600"> +{v.parts - v.partsUpdated} n/u</span> : ""}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-slate-300 font-semibold"><td className="py-1 pr-2">Total</td>{snap.totals.map((c, i) => <td key={i} className="px-1 text-right tabular-nums">{c}</td>)}<td className="px-1 text-right tabular-nums">{st.partsUpdated}</td></tr>
            </tbody>
          </table>
        </div>
      </Card>

      <h2 className="pt-2 text-base font-semibold text-slate-800">Trends over the last {days} days</h2>
      <div data-mrp-kpis className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Kpi label="Vendors" value={k.vendors} />
        <Kpi label="Updates on time" value={pct(k.updatesOnTimePct)} hint="all daily updates, share of vendor-days" />
        <Kpi label="Checklist on time" value={pct(k.checklistOnTimePct)} hint="share of vendor-days" />
        <Kpi label="Parameters outside norm today" value={k.redAnswersToday} />
        <Kpi label="FG parts ≤ D+2" value={`${k.fgLow} / ${k.fgParts}`} hint="latest day" />
        <Kpi label="L2 short lines" value={`${k.l2Short} / ${k.l2Lines}`} hint="latest day" />
        <Kpi label={`KD below ${KD_MIN_DAYS} days`} value={`${k.kdBelow} / ${k.kdParts}`} hint="latest KD report" />
      </div>

      <Card title="1. Vendor updates">
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <StackedBarChart title="All daily updates, vendors per day" categories={cats} series={[
            { label: "On time", color: G, values: a.updDay.map((d) => d.onTime) }, { label: "In grace", color: Y, values: a.updDay.map((d) => d.grace) },
            { label: "Late", color: O, values: a.updDay.map((d) => d.late) }, { label: "Not updated", color: R, values: a.updDay.map((d) => d.missed) }]} />
          <DataTable rows={a.modules} rowKey={(m) => m.code} columns={[
            { key: "m", header: "Update", cell: (m) => m.name },
            { key: "o", header: "On time", align: "right", cell: (m) => <span>{m.onTime} <span className="text-xs text-slate-400">{m.applicable ? `${Math.round((100 * m.onTime) / m.applicable)}%` : ""}</span></span> },
            { key: "g", header: "Grace", align: "right", cell: (m) => m.grace || "" },
            { key: "l", header: "Late", align: "right", cell: (m) => m.late || "" },
            { key: "x", header: "Missed", align: "right", cell: (m) => m.missed ? <Badge tone="red">{m.missed}</Badge> : "" },
          ]} />
        </div>
      </Card>

      <Card title="2. FG coverage">
        <StackedBarChart title="FG parts by coverage, per day" categories={cats} series={[
          { label: "Below D+2", color: R, values: a.fgDay.map((d) => d.below) }, { label: "At D+2", color: O, values: a.fgDay.map((d) => d.at2) },
          { label: "D+3 to D+4", color: Y, values: a.fgDay.map((d) => d.d34) }, { label: "D+5 and above", color: G, values: a.fgDay.map((d) => d.d5) }]} />
        <div className="mt-4 overflow-x-auto">
          <table data-mrp-fg-trend className="min-w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-3">Vendor</th><th className="pr-3 text-right">Avg cover</th><th className="pr-3 text-right">Latest</th><th className="pr-3 text-right">Parts ≤ D+2</th><th className="pr-3">Trend</th><th>Daily (colour: share of parts at or below D+2, under 10% · 10–30% · 30%+)</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {a.vendors.map((v) => {
                const t = a.trend.get(v.vendor_id);
                const by = new Map(t?.days.map((d) => [d.date, d]));
                return (
                  <tr key={v.vendor_id}>
                    <td className="py-1.5 pr-3"><Link className="text-brand-600 hover:underline" href={`/chief/consolidated?vendor=${v.vendor_code}`}>{v.vendor_code} · {v.vendor_name}</Link></td>
                    <td className="pr-3 text-right">{t?.avgDays == null ? "-" : `D+${t.avgDays}`}</td>
                    <td className="pr-3 text-right font-medium">{t?.latest ? `D+${t.latest.avgDays}` : "-"}</td>
                    <td className="pr-3 text-right">{t?.latest ? <><span className={t.latest.low ? "font-semibold text-red-700" : ""}>{t.latest.low}</span><span className="text-xs text-slate-400"> / {t.latest.parts}</span></> : "-"}</td>
                    <td className="pr-3"><Badge tone={t?.direction === "Improving" ? "green" : t?.direction === "Worsening" ? "red" : "grey"}>{t?.direction ?? "No data"}</Badge></td>
                    <td><div className="flex gap-px">{a.dates.map((d) => { const x = by.get(d); return <span key={d} className={`inline-block h-4 w-2 rounded-sm ${STRIP[dayColour(x)]}`} title={x ? `${fmtDate(d)}: avg D+${x.avgDays}, ${x.low} of ${x.parts} parts at or below D+2` : `${fmtDate(d)}: no report`} />; })}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="3. Daily parameters (15-parameter checklist)">
        <div className="grid gap-4 lg:grid-cols-2">
          <StackedBarChart title="Checklist submission, vendors per day" categories={cats} height={200} series={[
            { label: "On time", color: G, values: a.ckDay.map((d) => d.onTime) }, { label: "In grace", color: Y, values: a.ckDay.map((d) => d.grace) },
            { label: "After grace time", color: O, values: a.ckDay.map((d) => d.late) }, { label: "Not submitted", color: R, values: a.ckDay.map((d) => d.missed) }]} />
          <div>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Answers outside norm in the period, by parameter</div>
            <HBarChart title="Answers outside norm by parameter" color={R} items={a.ckRed.map((r) => ({ label: `${r.parameter_code} ${r.parameter_name}`, value: r.n, hint: `${r.parameter_name}: ${r.n} answers outside norm from ${r.vendors} vendors` }))} />
          </div>
        </div>
        <div className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">Answers outside norm on {fmtDate(a.to)}</div>
        <DataTable rows={a.ckRedLatest} rowKey={(r) => r.vendor_code + r.parameter_code} empty="No answer outside norm today." columns={[
          { key: "v", header: "Vendor", cell: (r) => `${r.vendor_code} · ${r.vendor_name}` },
          { key: "p", header: "Parameter", cell: (r) => `${r.parameter_code} ${r.parameter_name}` },
          { key: "a", header: "Answer", cell: (r) => r.answer },
          { key: "r", header: "Remarks", cell: (r) => r.remarks },
        ]} />
      </Card>

      <Card title="4. L2 sub-parts">
        <StackedBarChart title="L2 sub-part lines per day" categories={cats} height={200} series={[
          { label: "Short (shortage > 0)", color: R, values: a.l2Day.map((d) => d.short) },
          { label: "Not short, under 2 days cover", color: Y, values: a.l2Day.map((d) => Math.max(0, d.low - d.short)) },
          { label: "Other lines", color: G, values: a.l2Day.map((d) => Math.max(0, d.lines - Math.max(d.low, d.short))) }]} />
        <div className="mt-4 text-xs font-medium uppercase tracking-wide text-slate-500">Largest L2 shortages on the latest day ({a.l2Short.length})</div>
        <DataTable rows={a.l2Short} rowKey={(r) => r.vendorCode + r.fg + r.l2} empty="No L2 shortages." columns={[
          { key: "v", header: "Vendor", cell: (r) => r.vendorCode },
          { key: "f", header: "FG part", cell: (r) => r.fg },
          { key: "l", header: "L2 sub-part", cell: (r) => r.l2 },
          { key: "q", header: "Required", align: "right", cell: (r) => fmtQty(r.required) },
          { key: "a", header: "Stock", align: "right", cell: (r) => fmtQty(r.available) },
          { key: "t", header: "Transit", align: "right", cell: (r) => fmtQty(r.transit) },
          { key: "s", header: "Shortage", align: "right", cell: (r) => <span className="font-semibold text-red-700">{fmtQty(r.shortage)}</span> },
          { key: "d", header: "Cover", align: "right", cell: (r) => r.days === null ? "-" : `${r.days} d` },
          { key: "e", header: "ETA", cell: (r) => r.eta ? fmtDate(r.eta) : "-" },
        ]} />
      </Card>

      <Card title={`5. KD parts (norm ${KD_MIN_DAYS} to ${KD_NORM_TOP} days)`}>
        <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
          <PieChart title="KD parts by coverage" unit="KD parts" slices={[
            { label: `Below ${KD_MIN_DAYS} days`, value: a.kdBands.below, color: R }, { label: `${KD_MIN_DAYS} to ${KD_NORM_TOP} days`, value: a.kdBands.norm, color: O },
            { label: `Above ${KD_NORM_TOP} days`, value: a.kdBands.above, color: G }, { label: "Not reported", value: a.kdBands.none, color: S }]} />
          <div>
            <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">KD parts below {KD_MIN_DAYS} days (latest KD report per vendor, last 14 days)</div>
            <DataTable rows={a.kd.filter((x) => x.days === null || x.days < KD_MIN_DAYS).slice(0, 30)} rowKey={(r) => r.vendorCode + r.material} empty={`No KD part below ${KD_MIN_DAYS} days.`} columns={[
              { key: "v", header: "Vendor", cell: (r) => r.vendorCode },
              { key: "m", header: "KD part", cell: (r) => r.material },
              { key: "d", header: "Reported", cell: (r) => fmtDate(r.date) },
              { key: "a", header: "Stock", align: "right", cell: (r) => fmtQty(r.available) },
              { key: "t", header: "Transit", align: "right", cell: (r) => fmtQty(r.transit) },
              { key: "c", header: "Cover", align: "right", cell: (r) => r.days === null ? "Not reported" : <span className="font-semibold text-red-700">{r.days} days</span> },
            ]} />
          </div>
        </div>
      </Card>
    </div>
  );
}

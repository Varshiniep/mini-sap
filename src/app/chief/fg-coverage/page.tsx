import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Kpi, Badge, FilterBar, FilterField, inputCls } from "@/components/ui";
import { StackedBarChart } from "@/components/bar-chart";
import { PieChart } from "@/components/pie-chart";
import { ExportButtons } from "@/components/export-buttons";
import { consolidatedCoverage, BUCKETS } from "@/lib/mrp-analytics";
import { fmtDate, pickDate } from "@/lib/format";

const th = "py-1.5 px-2 text-xs font-medium text-slate-500";
const td = "py-1 px-2 tabular-nums";
/** Index where the bucket list moves from hours to days. */
const DAY_FROM = 2;

/** Consolidated FG coverage report for the Chief MRP: every MRP's vendors on one day, by coverage bucket. */
export default async function Page({ searchParams }: PageProps<"/chief/fg-coverage">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const c = await consolidatedCoverage(date, sp.mrp || undefined, vendorCode);
  const t = c.totals;
  const notUpdated = c.vendors.filter((v) => !v.updated);
  const underDay = t.lowest.slice(0, DAY_FROM).reduce((a, n) => a + n, 0), days = t.lowest.slice(DAY_FROM).reduce((a, n) => a + n, 0);
  const qs = new URLSearchParams({ kind: "fg-coverage", date, ...(c.mrp ? { mrp: c.mrp.mrp_code } : {}), ...(vendorCode ? { vendor: vendorCode } : {}) });

  return (
    <div className="space-y-4">
      <PageHeader title="Consolidated FG Coverage Report" subtitle={`All MRPs combined · ${fmtDate(date)}${c.mrp ? ` · ${c.mrp.mrp_code}` : ""}${vendorCode ? ` · vendor ${vendorCode}` : ""}`}
        actions={<ExportButtons pdfHref={`/chief/pdf?${qs}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={c.mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{c.mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V005" className={`${inputCls} w-24`} /></FilterField>
      </FilterBar>

      <div data-fgc-kpis className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Vendor count" value={t.vendors} hint={t.kdOnly ? `+${t.kdOnly} with KD parts only` : undefined} />
        <Kpi label="Vendor updated" value={t.updated} />
        <Kpi label="Vendor not updated" value={t.vendors - t.updated} />
        <Kpi label="No. of parts" value={t.parts.toLocaleString("en-IN")} />
        <Kpi label="Parts updated" value={t.partsUpdated.toLocaleString("en-IN")} />
        <Kpi label="Parts not updated" value={(t.parts - t.partsUpdated).toLocaleString("en-IN")} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr_0.7fr]">
        <Card title="Vendor updated status (MRP-wise)">
          <table data-fgc-mrp className="min-w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left"><th className={th}>MRP</th><th className={`${th} text-right`}>Vendor count</th><th className={`${th} text-right`}>Updated</th><th className={`${th} text-right`}>Not updated</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {c.byMrp.map((m) => (
                <tr key={m.code}>
                  <td className={td}><Link className="text-brand-600 hover:underline" href={`/chief/mrp-reports/analytics?mrp=${m.code}&date=${date}`}>{m.code} · {m.name}</Link></td>
                  <td className={`${td} text-right`}>{m.vendors}</td><td className={`${td} text-right`}>{m.updated}</td>
                  <td className={`${td} text-right`}>{m.vendors - m.updated ? <span className="font-semibold text-red-700">{m.vendors - m.updated}</span> : 0}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-slate-300 font-semibold"><td className={td}>Total</td><td className={`${td} text-right`}>{t.vendors}</td><td className={`${td} text-right`}>{t.updated}</td><td className={`${td} text-right`}>{t.vendors - t.updated}</td></tr>
            </tbody>
          </table>
        </Card>
        <Card title="Vendor status">
          <PieChart title="Vendor status" slices={[{ label: "Updated", value: t.updated, color: "#10b981" }, { label: "Not updated", value: t.vendors - t.updated, color: "#ef4444" }]} />
        </Card>
        <Card title="Coverage (vendors)">
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between rounded bg-emerald-50 px-3 py-2"><span>Days (1 day or more)</span><span className="text-lg font-semibold">{days}</span></div>
            <div className="flex items-center justify-between rounded bg-red-50 px-3 py-2"><span>&lt; Day (under 24 hrs)</span><span className="text-lg font-semibold text-red-700">{underDay}</span></div>
            <p className="text-xs text-slate-400">By each vendor&apos;s lowest part.</p>
          </div>
        </Card>
      </div>

      <Card title="Vendor coverage (vendors by lowest part)">
        <StackedBarChart title="Vendors by lowest coverage" categories={BUCKETS.map((b) => b.label)} height={200}
          series={BUCKETS.map((b, i) => ({ label: b.label, color: b.colour, values: BUCKETS.map((_, j) => (i === j ? t.lowest[j] : 0)) }))} />
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={`Not updated vendor list (${notUpdated.length})`}>
          <div className="max-h-[28rem] overflow-y-auto">
            <table data-fgc-not-updated className="min-w-full text-sm">
              <thead className="sticky top-0 bg-white"><tr className="border-b border-slate-200 text-left"><th className={th}>MRP</th><th className={th}>Vendor</th><th className={th}>Last updated</th><th className={th}>Status</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {notUpdated.length === 0 && <tr><td colSpan={4} className="py-3 text-center text-slate-400">Every vendor has updated.</td></tr>}
                {notUpdated.map((v) => (
                  <tr key={v.vendorId}>
                    <td className={td}>{v.mrpCode}</td>
                    <td className={td}><Link className="text-brand-600 hover:underline" href={`/chief/consolidated?vendor=${v.vendorCode}&date=${date}`}>{v.vendorCode} · {v.vendorName}</Link></td>
                    <td className={td}>{v.lastDate ? fmtDate(v.lastDate) : "Never"}</td>
                    <td className={td}><Badge tone="red">Not updated</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="MRP-wise coverage data (vendors by lowest part)">
          <div className="overflow-x-auto">
            <table data-fgc-matrix className="min-w-full text-sm">
              <thead><tr className="border-b border-slate-200"><th className={`${th} text-left`}>Hrs / days</th>{c.byMrp.map((m) => <th key={m.code} className={`${th} text-right`} title={m.name}>{m.code}</th>)}<th className={`${th} text-right`}>Total</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {[["< Day", 0, DAY_FROM], ["Days", DAY_FROM, BUCKETS.length]].map(([label, a, b]) => {
                  const from = a as number, to = b as number;
                  const sum = (arr: number[]) => arr.slice(from, to).reduce((x, n) => x + n, 0);
                  return [
                    <tr key={label as string} className="bg-slate-50 font-semibold"><td className={td}>{label}</td>{c.byMrp.map((m) => <td key={m.code} className={`${td} text-right`}>{sum(m.lowest)}</td>)}<td className={`${td} text-right`}>{sum(t.lowest)}</td></tr>,
                    ...BUCKETS.slice(from, to).map((bk, k) => {
                      const i = from + k;
                      return (
                        <tr key={bk.label}>
                          <td className={`${td} pl-5`}><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: bk.colour }} />{bk.label}</td>
                          {c.byMrp.map((m) => <td key={m.code} className={`${td} text-right`}>{m.lowest[i] || ""}</td>)}
                          <td className={`${td} text-right font-medium`}>{t.lowest[i] || ""}</td>
                        </tr>
                      );
                    }),
                  ];
                })}
                <tr className="border-t-2 border-slate-300 font-semibold"><td className={td}>Total</td>{c.byMrp.map((m) => <td key={m.code} className={`${td} text-right`}>{m.lowest.reduce((a, n) => a + n, 0)}</td>)}<td className={`${td} text-right`}>{t.lowest.reduce((a, n) => a + n, 0)}</td></tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card title="No. of parts by coverage (all vendors shown)">
        <StackedBarChart title="Parts by coverage" categories={BUCKETS.map((b) => b.label)} height={200}
          series={BUCKETS.map((b, i) => ({ label: b.label, color: b.colour, values: BUCKETS.map((_, j) => (i === j ? t.partBuckets[j] : 0)) }))} />
      </Card>
    </div>
  );
}

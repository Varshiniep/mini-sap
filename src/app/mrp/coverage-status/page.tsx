import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, VendorSelect, Kpi, inputCls, HEAT_BG } from "@/components/ui";
import { HeatLegend, vendorHeatmap, VendorHeatmapGrid } from "@/components/screens/risk";
import { vendorCoverageStatus, lpColour, kdColour } from "@/lib/mrp-fg-coverage";
import { vendorCategory } from "@/lib/coverage-report";
import { fmtDate, fmtDateTime, pickDate, qs } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 whitespace-nowrap";

export default async function Page({ searchParams }: PageProps<"/mrp/coverage-status">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const { vendors, ids, code } = await scopedVendors(s, sp.vendor);
  const [rows, master, heat] = await Promise.all([
    vendorCoverageStatus(ids, date),
    prisma.vendor.findMany({ where: { vendor_id: { in: ids } } }),
    vendorHeatmap(ids, date),
  ]);
  const vm = new Map(master.map((v) => [v.vendor_id, v]));
  const fgC = (d: number | null) => (d === null ? null : lpColour(d));
  const kdC = (d: number | null) => (d === null ? null : kdColour(d));
  const count = (c: string) => rows.filter((r) => fgC(r.fgDays) === c).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Stock Coverage Status Report" subtitle={`All your assigned vendors · ${fmtDate(date)} · ${rows.length} vendors`} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={vendors} value={code} /></FilterField>
      </FilterBar>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Vendors" value={rows.length} />
        <Kpi label="Updated" value={rows.filter((r) => r.updated).length} />
        <Kpi label="Below norm (red)" value={count("RED")} />
        <Kpi label="Critical tomorrow (orange)" value={count("ORANGE")} />
        <Kpi label="OK (green)" value={count("GREEN")} />
      </div>
      <Card title={`Vendor details and coverage on ${fmtDate(date)}`}>
        <div className="overflow-x-auto">
          <table data-vendor-status className="w-full border-collapse">
            <thead>
              <tr>
                {["S.No", "Vendor Code", "Supplier Code", "Vendor Name", "Category", "Contact Person", "Phone", "E-mail", "Town", "District", "State",
                  "LP Parts", "KD Parts", "Parts Reported", "Updated", "Last Updated", "Lowest FG Coverage", "KD Coverage"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td className={td} colSpan={18}>No vendors.</td></tr>}
              {rows.map((r, i) => {
                const v = vm.get(r.vendorId);
                const f = fgC(r.fgDays), k = kdC(r.kdDays);
                return (
                  <tr key={r.vendorId} data-vendor={r.vendorCode}>
                    <td className={td}>{i + 1}</td>
                    <td className={td}><Link className="font-medium text-brand-600 hover:underline" href={"/mrp/fg-monitoring" + qs({ date }, { vendor: r.vendorCode })}>{r.vendorCode}</Link></td>
                    <td className={td}>{r.supplierCode ?? "—"}</td>
                    <td className={td}>{r.vendorName}</td>
                    <td className={td}>{v ? vendorCategory(v) : "—"}</td>
                    <td className={td}>{v?.contact_person ?? "—"}</td>
                    <td className={td}>{v?.phone ?? "—"}</td>
                    <td className={td}>{v?.email ?? "—"}</td>
                    <td className={td}>{v?.town ?? "—"}</td>
                    <td className={td}>{v?.district ?? "—"}</td>
                    <td className={td}>{v?.state ?? "—"}</td>
                    <td className={`${td} text-right`}>{r.partCount - r.kdCount}</td>
                    <td className={`${td} text-right`}>{r.kdCount}</td>
                    <td className={`${td} text-right`}>{r.fgReported} / {r.partCount - r.kdCount}</td>
                    <td className={`${td} text-center`}>{r.updated ? <span className="font-bold text-emerald-600">✓</span> : <span className="text-red-600">✗</span>}</td>
                    <td className={td}>{r.lastUpdated ? fmtDateTime(r.lastUpdated) : "—"}</td>
                    <td className={`${td} font-semibold ${f ? HEAT_BG[f] : "text-slate-400"}`}>{r.fgDays === null ? "Not reported" : `D+${r.fgDays}`}</td>
                    <td className={`${td} font-semibold ${r.hasKd && k ? HEAT_BG[k] : "text-slate-500"}`}>{!r.hasKd ? "NA" : r.kdDays === null ? "Not reported" : `${r.kdDays} days`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Risk heatmap (worst part per category)" actions={<HeatLegend />}>
        <VendorHeatmapGrid rows={heat} hrefFor={(r) => "/mrp/coverage-status" + qs({ date }, { vendor: r.vendor_code })} />
      </Card>
    </div>
  );
}

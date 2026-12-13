import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, RangeSelect, pickDays, Note, inputCls } from "@/components/ui";
import { PerformanceTable, vendorPerformance, type PerfRow } from "@/components/screens/analysis";
import { addDays, fmtDate } from "@/lib/format";

/** A plain-language description of one vendor's period. Counts only: no score and no rank. */
function describe(r: PerfRow) {
  const parts = [`Checklist on time on ${r.on_time} of ${r.days} days`];
  if (r.in_grace || r.after_grace) parts.push(`late on ${r.in_grace + r.after_grace} (${r.in_grace} in grace, ${r.after_grace} after 10:31)`);
  if (r.missed) parts.push(`not submitted on ${r.missed}`);
  const s = [parts.join(", ") + "."];
  if (r.stage1 || r.stage2) s.push(`${r.stage1} alerts at 10:01 and ${r.stage2} escalations at 10:31.`);
  if (r.avg_submit) s.push(`Usual checklist time ${r.avg_submit}.`);
  if (r.red_points) s.push(`${r.red_points} red checklist answers.`);
  if (r.red_heat_days) s.push(`Red on the risk heatmap on ${r.red_heat_days} days.`);
  if (r.late_modules) s.push(`${r.late_modules} other updates sent late.`);
  return s.join(" ");
}

/** Vendor performance analysis for the Chief MRP: descriptive, one row per vendor in vendor-code order. */
export default async function Page({ searchParams }: PageProps<"/chief/vendor-analysis">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const days = pickDays(sp.days, 30);
  const to = businessToday();
  const from = addDays(to, -(days - 1));
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const mrp = mrps.find((m) => m.mrp_code === sp.mrp);
  const ids = (await prisma.mrp_vendor_assignment.findMany({ where: { status: "ACTIVE", ...(mrp ? { mrp_id: mrp.mrp_id } : { mrp_id: { in: mrps.map((m) => m.mrp_id) } }) }, select: { vendor_id: true } })).map((a) => a.vendor_id);
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const rows = (await vendorPerformance([...new Set(ids)], from, to))
    .filter((r) => !vendorCode || r.vendor_code === vendorCode)
    .sort((a, b) => a.vendor_code.localeCompare(b.vendor_code));
  return (
    <div className="space-y-4">
      <PageHeader title="Vendor Performance Analysis" subtitle={`${fmtDate(from)} to ${fmtDate(to)} · ${mrp ? mrp.mrp_code : "all MRPs"} · ${rows.length} vendors in vendor-code order`} />
      <FilterBar>
        <FilterField label="Period"><RangeSelect value={days} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V005" className={`${inputCls} w-24`} /></FilterField>
      </FilterBar>
      <Note>This analysis describes what each vendor did in the period. It does not give vendors a score or a rank.</Note>
      <Card title="Vendor observations">
        <ul data-vendor-observations className="divide-y divide-slate-100 text-sm">
          {rows.map((r) => (
            <li key={r.vendor_id} className="py-2">
              <Link className="font-medium text-brand-600 hover:underline" href={`/chief/checklist-alerts?vendor=${r.vendor_code}`}>{r.vendor_code} · {r.vendor_name}</Link>
              <span className="text-xs text-slate-500"> ({r.mrp_code})</span>
              <p className="text-slate-700">{describe(r)}</p>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Figures"><PerformanceTable rows={rows} hrefFor={(r) => `/chief/checklist-alerts?vendor=${r.vendor_code}`} /></Card>
    </div>
  );
}

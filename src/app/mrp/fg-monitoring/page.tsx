import { requireRole } from "@/lib/dal";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, VendorSelect, inputCls, HEAT_BG } from "@/components/ui";
import { CoverageCriteria } from "@/components/screens/coverage-status-report";
import { vendorCoverageDetail, lpColour, LP_MIN_DAYS, lastWorkingDay, plantCodes } from "@/lib/mrp-fg-coverage";
import { PlantSelect } from "@/components/plant-select";
import { fmtDate, fmtDateTime, fmtQty, pickDate } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 whitespace-nowrap";
const STATUS: Record<string, string> = { RED: `Below D+${LP_MIN_DAYS}`, ORANGE: "Critical tomorrow", GREEN: "OK" };

export default async function Page({ searchParams }: PageProps<"/mrp/fg-monitoring">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, await lastWorkingDay(today));
  const { vendors, ids, code } = await scopedVendors(s, sp.vendor);
  const [all, plants] = await Promise.all([vendorCoverageDetail(ids, date), plantCodes()]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const rows = plant ? all.filter((r) => r.plantCode === plant) : all;
  const colourOf = (d: number | null) => (d === null ? null : lpColour(Math.floor(d)));
  const counts = { RED: 0, ORANGE: 0, GREEN: 0 } as Record<string, number>;
  for (const r of rows) { const c = colourOf(r.days); if (c) counts[c]++; }
  const reported = rows.filter((r) => r.days !== null).length;
  return (
    <div className="space-y-4">
      <PageHeader title="FG Stock Coverage Monitoring" subtitle={`FG Stock Coverage Report as entered by your vendors · ${fmtDate(date)} · ${reported} of ${rows.length} parts reported`} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={vendors} value={code} /></FilterField>
      </FilterBar>
      <CoverageCriteria note="Each part is coloured from the coverage days the vendor entered for the selected date, checked against the norm." />
      <div className="flex flex-wrap gap-2 text-xs" data-fg-counts>
        <span className={`rounded px-2 py-1 font-semibold ${HEAT_BG.RED}`}>Below norm: {counts.RED}</span>
        <span className={`rounded px-2 py-1 font-semibold ${HEAT_BG.ORANGE}`}>Critical tomorrow: {counts.ORANGE}</span>
        <span className={`rounded px-2 py-1 font-semibold ${HEAT_BG.GREEN}`}>OK: {counts.GREEN}</span>
        <span className="rounded bg-slate-100 px-2 py-1 font-semibold text-slate-600">Not reported: {rows.length - reported}</span>
      </div>
      <Card title="FG stock coverage report (view only)">
        <div className="overflow-x-auto">
          <table data-fg-monitor className="w-full border-collapse">
            <thead>
              <tr>
                {["S.No", "Vendor", "Vendor Name", "Material No", "Description", "Plant", "Buyer Department", "Vicinity", "Region", "Village", "Town", "District", "State", "Category",
                  "Total Stock", "Sub-Part Stock", "T1 Vendor Stock", "3-Day Plan", "D+1", "D+2", "D+3", "D+4", "Coverage Days", "Status", "Updated On"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td className={td} colSpan={25}>No FG parts for these vendors.</td></tr>}
              {rows.map((r, i) => {
                const c = colourOf(r.days);
                return (
                  <tr key={r.allocationId} data-vendor={r.vendorCode}>
                    <td className={td}>{i + 1}</td>
                    <td className={td}>{r.vendorCode}</td>
                    <td className={td}>{r.vendorName}</td>
                    <td className={td}>{r.materialNumber}</td>
                    <td className={td}>{r.materialName}</td>
                    <td className={td}>{r.plantCode}</td>
                    <td className={td}>{r.shopName}</td>
                    <td className={td}>{r.vicinity ?? "—"}</td>
                    <td className={td}>{r.region ?? "—"}</td>
                    <td className={td}>{r.village ?? "—"}</td>
                    <td className={td}>{r.town ?? "—"}</td>
                    <td className={td}>{r.district ?? "—"}</td>
                    <td className={td}>{r.state ?? "—"}</td>
                    <td className={td}>{r.category}</td>
                    <td className={`${td} text-right`}>{fmtQty(r.total)}</td>
                    <td className={`${td} text-right`}>{fmtQty(r.subpart)}</td>
                    <td className={`${td} text-right`}>{fmtQty(r.t1v)}</td>
                    <td className={`${td} text-right font-semibold`}>{fmtQty(r.threeDay)}</td>
                    {r.plan.map((p, k) => <td key={k} className={`${td} text-right`}>{p === null ? "–" : fmtQty(p)}</td>)}
                    <td className={`${td} text-right font-semibold ${c ? HEAT_BG[c] : "text-slate-400"}`} data-colour={c ?? "NONE"}>{r.days === null ? "—" : r.days}</td>
                    <td className={td}>{c ? STATUS[c] : <span className="text-slate-400">Not reported</span>}</td>
                    <td className={td}>{r.updatedAt ? fmtDateTime(r.updatedAt) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

import { requireRole } from "@/lib/dal";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, VendorSelect, Note, inputCls } from "@/components/ui";
import { l2MonitorRows } from "@/lib/mrp-monitoring";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { PlantSelect } from "@/components/plant-select";
import { fmtDate, fmtDateTime, fmtQty, pickDate } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800";

export default async function Page({ searchParams }: PageProps<"/mrp/l2-monitoring">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const { vendors, ids, code } = await scopedVendors(s, sp.vendor);
  const [all, plants] = await Promise.all([l2MonitorRows(ids, date), plantCodes()]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const rows = plant ? all.filter((r) => r.plantCode === plant) : all;
  const entered = rows.filter((r) => r.entryDate && r.entryDate.toISOString().slice(0, 10) === date).length;
  const critical = rows.filter((r) => r.critical).length;
  return (
    <div className="space-y-4">
      <PageHeader title="L2 Sub-Part Monitoring" subtitle={`L2 sub-part stock as entered by your vendors · ${fmtDate(date)} · ${entered} of ${rows.length} lines updated · ${critical} critical`} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={vendors} value={code} /></FilterField>
      </FilterBar>
      <Note>View only. Each line shows the vendor&apos;s latest entry on or before the selected date. A row is shown in red only when it is critical: the available stock is less than the required quantity.</Note>
      <Card title="L2 sub-part stock availability">
        <div className="overflow-x-auto">
          <table data-l2-monitor className="w-full border-collapse">
            <thead>
              <tr>
                {["S.No", "Vendor", "Plant", "Shop", "FG Material No", "Vendor FG Part", "L2 Part No", "L2 Description", "Usage / FG", "Sub-vendor", "Location", "Source",
                  "Required Qty", "Available Stock", "Transit", "Exp. Replen. Date", "Exp. Replen. Qty", "Coverage Days", "Remarks", "Entry Date", "Updated On"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td className={td} colSpan={21}>No L2 sub-parts for these vendors.</td></tr>}
              {rows.map((r, i) => (
                <tr key={r.mappingId} data-critical={r.critical ? "yes" : "no"} className={r.critical ? "bg-red-50 text-red-800" : ""}>
                  <td className={td}>{i + 1}</td>
                  <td className={td} title={r.vendorName}>{r.vendorCode}</td>
                  <td className={td}>{r.plantCode}</td>
                  <td className={td}>{r.shopName}</td>
                  <td className={td} title={r.fgName}>{r.fgNumber}</td>
                  <td className={td}>{r.vendorFgPart ?? "—"}</td>
                  <td className={td}>{r.l2Number}</td>
                  <td className={td}>{r.l2Name}</td>
                  <td className={`${td} text-right`}>{r.usage}</td>
                  <td className={td}>{r.subVendor}</td>
                  <td className={td}>{r.location ?? "—"}</td>
                  <td className={td}>{r.source}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.req)}</td>
                  <td className={`${td} text-right ${r.critical ? "font-bold text-red-700" : ""}`}>{fmtQty(r.avail)}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.transit)}</td>
                  <td className={td}>{r.expDate ? fmtDate(r.expDate) : "—"}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.expQty)}</td>
                  <td className={`${td} text-right`}>{r.days ?? "—"}</td>
                  <td className={td}>{r.remarks ?? "—"}</td>
                  <td className={`${td} whitespace-nowrap`}>{r.entryDate ? fmtDate(r.entryDate) : "—"}</td>
                  <td className={`${td} whitespace-nowrap`}>{r.updatedAt ? fmtDateTime(r.updatedAt) : <span className="text-slate-400">Not updated</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

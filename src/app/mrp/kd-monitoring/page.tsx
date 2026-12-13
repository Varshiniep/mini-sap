import { requireRole } from "@/lib/dal";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, Note, inputCls, HEAT_BG } from "@/components/ui";
import { kdMonitorRows, kdVendorIds, kdBand } from "@/lib/mrp-monitoring";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { PlantSelect } from "@/components/plant-select";
import { fmtDate, fmtDateTime, fmtQty, pickDate } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800";

export default async function Page({ searchParams }: PageProps<"/mrp/kd-monitoring">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const all = await scopedVendors(s);
  const kdIds = await kdVendorIds(all.vendors.map((v) => v.vendor_id));
  const kdVendors = all.vendors.filter((v) => kdIds.has(v.vendor_id));
  const picked = sp.vendor ? kdVendors.filter((v) => v.vendor_code === sp.vendor) : kdVendors;
  const code = sp.vendor && picked.length ? sp.vendor : undefined;
  const [allRows, plants] = await Promise.all([kdMonitorRows(picked.map((v) => v.vendor_id), date), plantCodes()]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const rows = plant ? allRows.filter((r) => r.plantCode === plant) : allRows;
  const counts = { RED: 0, ORANGE: 0, YELLOW: 0, GREEN: 0 } as Record<string, number>;
  for (const r of rows) if (r.days !== null) counts[kdBand(r.days)]++;
  return (
    <div className="space-y-4">
      <PageHeader title="KD Part Monitoring" subtitle={`KD sub-part stock as entered by your KD vendors (weekly, Monday) · as on ${fmtDate(date)} · ${kdVendors.length} KD vendors`} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="KD vendor">
          <select name="vendor" defaultValue={code ?? ""} className={inputCls} data-kd-vendors>
            <option value="">All KD vendors</option>
            {kdVendors.map((v) => <option key={v.vendor_code} value={v.vendor_code}>{v.vendor_code} · {v.vendor_name}</option>)}
          </select>
        </FilterField>
      </FilterBar>
      <div data-kd-legend className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
        <span className="font-semibold text-slate-900">KD norm 35–45 days · Coverage days:</span>
        <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.RED}`}>Red: below 35 ({counts.RED})</span>
        <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.ORANGE}`}>Orange: 35–40 ({counts.ORANGE})</span>
        <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.YELLOW}`}>Yellow: 41–45 ({counts.YELLOW})</span>
        <span className={`rounded px-2 py-0.5 font-semibold ${HEAT_BG.GREEN}`}>Green: above 45 ({counts.GREEN})</span>
      </div>
      <Note>View only. Each line shows the vendor&apos;s latest weekly KD update on or before the selected date.</Note>
      <Card title="KD part stock availability">
        <div className="overflow-x-auto">
          <table data-kd-monitor className="w-full border-collapse">
            <thead>
              <tr>
                {["S.No", "Vendor", "Plant", "Model Code", "End Item No", "End Item Name", "Sub Part No", "Sub Part Name", "Source", "Origin", "Transit Time (days)",
                  "Sub Part Stock", "Coverage Days", "In Transit Qty", "ETA to Chennai", "Route to Chennai", "Remarks", "Week", "Updated On"].map((h) => <th key={h} className={th}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td className={td} colSpan={19}>No KD sub-parts for these vendors.</td></tr>}
              {rows.map((r, i) => {
                const band = r.days === null ? null : kdBand(r.days);
                return (
                  <tr key={r.id}>
                    <td className={td}>{i + 1}</td>
                    <td className={td} title={r.vendorName}>{r.vendorCode}</td>
                    <td className={td}>{r.plantCode}</td>
                    <td className={td}>{r.modelCode}</td>
                    <td className={td}>{r.endNumber}</td>
                    <td className={td}>{r.endName}</td>
                    <td className={td}>{r.subNumber ?? "—"}</td>
                    <td className={td}>{r.subName}</td>
                    <td className={td}>{r.subSource}</td>
                    <td className={td}>{r.origin}</td>
                    <td className={`${td} text-right`}>{r.transitDays}</td>
                    <td className={`${td} text-right`}>{fmtQty(r.stock)}</td>
                    <td className={`${td} text-right font-semibold ${band ? HEAT_BG[band] : ""}`} data-band={band ?? "NONE"}>{r.days ?? "—"}</td>
                    <td className={`${td} text-right`}>{fmtQty(r.inTransit)}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.eta.length ? r.eta.map((d) => fmtDate(d)).join(", ") : "—"}</td>
                    <td className={td}>{r.route ?? "—"}</td>
                    <td className={td}>{r.remarks ?? "—"}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.week ? fmtDate(r.week) : "—"}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.updatedAt ? fmtDateTime(r.updatedAt) : <span className="text-slate-400">Not updated</span>}</td>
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

import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Kpi, FilterBar, FilterField, HeatBadge, Note, inputCls } from "@/components/ui";
import { PlantSelect } from "@/components/plant-select";
import { ExportButtons } from "@/components/export-buttons";
import { colourOf, HEAT_COLUMNS, heatCounts, HeatLegend, overallOf, partHeatmap, PartHeatmapGrid, RISK_LABEL, riskValue, vendorHeatmap, VendorHeatmapGrid } from "@/components/screens/risk";
import { departmentDay } from "@/lib/chief";
import { lastAssessedDay, partRisks } from "@/lib/chief-risks";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { fmtDate, pickDate, qs } from "@/lib/format";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800";

/** Where a risk category comes from, so a click opens the source report. */
const sourceAnchor = (cat: string) => (cat === "L2" || cat === "KD" ? "#l2-kd" : "#material-risks");

/** Consolidated risk heatmap for the Chief MRP: filters for date, plant, MRP, vendor, material and risk category. */
export default async function Page({ searchParams }: PageProps<"/chief/heatmap">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const [dept, plants, assessed] = await Promise.all([departmentDay(date), plantCodes(), lastAssessedDay(date)]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const mrp = dept.mrps.find((m) => m.mrp_code === sp.mrp);
  const category = HEAT_COLUMNS.find((c) => c === sp.category);
  const material = sp.material?.trim() || undefined;
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp.mrp_code) && (!plant || v.plants.includes(plant)) && (!vendorCode || v.vendorCode === vendorCode));
  const ids = vendors.map((v) => v.vendorId);
  const mrpOf = new Map(vendors.map((v) => [v.vendorId, v.mrpCode]));
  const aDate = assessed ?? date;
  const [heat, parts] = await Promise.all([
    ids.length ? vendorHeatmap(ids, aDate) : Promise.resolve([]),
    partRisks(ids, aDate, { plant, material, category, minSev: material ? 0 : 3 }),
  ]);
  let rows = heat.map((r) => ({ ...r, mrp_code: mrpOf.get(r.vendor_id) ?? r.mrp_code, worst: overallOf(r) }));
  if (category) rows = rows.filter((r) => r.cells[category]).map((r) => ({ ...r, worst: r.cells[category]!.sev })).sort((a, b) => (b.worst ?? 0) - (a.worst ?? 0));
  if (material) { const hit = new Set(parts.map((p) => p.vendorId)); rows = rows.filter((r) => hit.has(r.vendor_id)); }
  const picked = sp.open ? rows.find((r) => r.vendor_code === sp.open) : undefined;
  const pickedParts = picked ? (await partHeatmap(picked.vendor_id, aDate)).filter((p) => !plant || p.plant_code === plant) : null;
  const c = heatCounts(rows);
  const base = { date, plant, mrp: mrp?.mrp_code, vendor: vendorCode, material, category };
  const src = (vendor: string, cat: string) => `/chief/consolidated${qs({ date, mrp: mrp?.mrp_code }, { vendor })}${sourceAnchor(cat)}`;

  return (
    <div className="space-y-4">
      <PageHeader title="Consolidated Risk Heatmap" subtitle={`${mrp ? mrp.mrp_code : "All MRPs"}${plant ? ` · ${plant}` : ""} · ${fmtDate(date)}${category ? ` · ${RISK_LABEL[category]}` : ""}`}
        actions={<ExportButtons pdfHref={`/chief/pdf${qs(base, { kind: "heatmap" })}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{dept.mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V005" className={`${inputCls} w-24`} /></FilterField>
        <FilterField label="Material"><input name="material" defaultValue={material ?? ""} placeholder="number or name" className={`${inputCls} w-36`} /></FilterField>
        <FilterField label="Risk category"><select name="category" defaultValue={category ?? ""} className={inputCls}><option value="">All categories</option>{HEAT_COLUMNS.map((k) => <option key={k} value={k}>{RISK_LABEL[k]}</option>)}</select></FilterField>
      </FilterBar>
      {assessed && assessed !== date && <Note>The risk assessment for {fmtDate(date)} has not run yet, so the heatmap shows the latest assessment from {fmtDate(assessed)}. Live coverage for {fmtDate(date)} is on the Consolidated MRP &amp; FG Coverage Report page.</Note>}
      {!assessed && <Note>No risk assessment in the 7 days up to {fmtDate(date)}.</Note>}
      <div data-heat-kpis className="grid gap-4 sm:grid-cols-5">
        <Kpi label="Critical" value={<span className="text-red-600">{c.RED}</span>} hint="vendors" /><Kpi label="Potential shortage" value={<span className="text-orange-500">{c.ORANGE}</span>} hint="vendors" /><Kpi label="Watch" value={<span className="text-amber-500">{c.YELLOW}</span>} hint="vendors" /><Kpi label="OK" value={<span className="text-emerald-600">{c.GREEN}</span>} hint="vendors" /><Kpi label="Data missing / pending" value={<span className="text-slate-400">{c.GREY}</span>} hint="vendors" />
      </div>
      <Card title={`Vendor risk summary (${rows.length} vendors): parts at risk, lowest cover in brackets`} actions={<HeatLegend />}>
        <div data-heat-vendors><VendorHeatmapGrid rows={rows} hrefFor={(r) => "/chief/heatmap" + qs(base, { open: r.vendor_code })} /></div>
      </Card>
      {picked && pickedParts && (
        <Card title={`${picked.vendor_code} · ${picked.vendor_name}: by part`} actions={<Link className="text-sm font-medium text-brand-600 hover:underline" href={src(picked.vendor_code, "FG_COVERAGE")}>Open source report</Link>}>
          <PartHeatmapGrid rows={pickedParts} />
        </Card>
      )}
      <Card title={`Part-level risks (${parts.length}${parts.length === 500 ? "+" : ""}${material ? "" : ", at risk only"})`}>
        {parts.length === 0 ? <p className="text-sm text-slate-500">No part risks for these filters.</p> : (
          <div className="max-h-[60vh] overflow-auto">
            <table data-heat-parts className="w-full border-collapse">
              <thead className="sticky top-0"><tr>{["Vendor", "MRP", "Material", "Plant", "Shop", "Category", "Risk", "Reason", "Source"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {parts.map((p) => (
                  <tr key={`${p.vendorId}|${p.materialNumber}|${p.plantCode}|${p.shopName}|${p.category}`}>
                    <td className={td}><Link className="font-medium text-brand-600 hover:underline" href={"/chief/heatmap" + qs(base, { open: p.vendorCode })}>{p.vendorCode}</Link></td>
                    <td className={td}>{mrpOf.get(p.vendorId)}</td>
                    <td className={td}><span className="font-mono text-xs">{p.materialNumber}</span> {p.materialName}</td>
                    <td className={td}>{p.plantCode}</td>
                    <td className={td}>{p.shopName}</td>
                    <td className={td}>{RISK_LABEL[p.category] ?? p.category}</td>
                    <td className={td}><HeatBadge colour={colourOf(p.sev)}>{riskValue(p.category, p.reason)}</HeatBadge></td>
                    <td className={`${td} max-w-80 truncate`} title={p.reason ?? ""}>{p.reason}</td>
                    <td className={td}><Link className="text-brand-600 hover:underline" href={src(p.vendorCode, p.category)}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

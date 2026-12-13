import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Kpi, FilterBar, FilterField, Badge, Dot, inputCls } from "@/components/ui";
import { PieChart } from "@/components/pie-chart";
import { PlantSelect } from "@/components/plant-select";
import { ExportButtons } from "@/components/export-buttons";
import { AlertList, checklistAlerts, ChecklistHistory14, checklistHistory14, checklistResponses, ResponseTable, type History14Row } from "@/components/screens/checklist";
import { departmentDay } from "@/lib/chief";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { addDays, fmtDate, fmtDateTime, isoDate, pickDate, qs } from "@/lib/format";
import { markAlertRead } from "@/app/mrp/alerts/actions";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 whitespace-nowrap";
const CK_LABEL = { ON_TIME: "Completed on time", GRACE: "Completed in grace", AFTER: "Completed after grace time", NOT: "Not submitted" } as const;
const CK_TONE = { ON_TIME: "green", GRACE: "yellow", AFTER: "orange", NOT: "red" } as const;
const time = (d: Date | null) => (d ? fmtDateTime(d).split(", ")[1] : "");

/** Matrix cell colour for one vendor-day of the 14-day history. */
const BUCKET_CELL = {
  ON_TIME: { cls: "bg-green-600 text-white", txt: "OK" }, GRACE: { cls: "bg-yellow-300 text-slate-900", txt: "G" },
  AFTER: { cls: "bg-orange-500 text-white", txt: "L" }, NOT: { cls: "bg-red-600 text-white", txt: "N" },
} as const;

function cellOf(r: History14Row | undefined) {
  if (!r) return { cls: "bg-slate-100 text-slate-400", txt: "-" };
  const st = r.checklist_status ?? "";
  if (!r.submitted_time_ist) return { cls: "bg-red-600 text-white", txt: "N" };
  if (st === "COMPLETED_IN_GRACE") return { cls: "bg-yellow-300 text-slate-900", txt: "G" };
  if (st === "COMPLETED_AFTER_GRACE" || st === "COMPLETED_LATE") return { cls: "bg-orange-500 text-white", txt: "L" };
  return { cls: "bg-green-600 text-white", txt: "OK" };
}

/** Chief MRP checklist view: 10:31 escalations, day status for every vendor, and the 14-day matrix. */
export default async function Page({ searchParams }: PageProps<"/chief/checklist-alerts">) {
  const s = await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const [dept, plants] = await Promise.all([departmentDay(date), plantCodes()]);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const mrp = dept.mrps.find((m) => m.mrp_code === sp.mrp);
  const vendors = dept.vendors.filter((v) => (!mrp || v.mrpCode === mrp.mrp_code) && (!plant || v.plants.includes(plant)));
  const vendorIds = vendors.map((v) => v.vendorId);
  const [alertsAll, hist] = await Promise.all([checklistAlerts(s.userId, { vendorIds }), checklistHistory14(vendorIds, date)]);
  const alerts = alertsAll.filter((a) => a.stage >= 2);
  const histBy = new Map(hist.map((r) => [`${r.vendor_id}|${isoDate(r.reporting_date)}`, r]));
  const days = Array.from({ length: 14 }, (_, i) => addDays(date, i - 13));
  const vendor = sp.vendor ? await prisma.vendor.findFirst({ where: { vendor_code: sp.vendor } }) : null;
  const detail = vendor ? await checklistResponses(vendor.vendor_id, date) : null;
  const count = (b: keyof typeof CK_LABEL) => vendors.filter((v) => v.checklist === b).length;
  const base = { date, plant, mrp: mrp?.mrp_code };

  // Parameters most often red over the 14 days (from submitted answers).
  const redCount = new Map<string, number>();
  for (const r of hist) for (const c of (r.red_point_codes ?? "").split(/[,\s]+/).filter(Boolean)) redCount.set(c, (redCount.get(c) ?? 0) + 1);
  const repeated = [...redCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const delayReasons = new Map<string, number>();
  for (const r of hist) if (r.delay_reason) delayReasons.set(r.delay_reason.trim(), (delayReasons.get(r.delay_reason.trim()) ?? 0) + 1);

  return (
    <div className="space-y-4">
      <PageHeader title="15-Parameter Checklist Alerts" subtitle={`Only 10:31 escalations come to you · ${fmtDate(date)}${plant ? ` · ${plant}` : ""}${mrp ? ` · ${mrp.mrp_code}` : ""}`}
        actions={<ExportButtons csvHref={`/chief/export${qs(base, { kind: "vendors" })}`} label="vendors" pdfHref={`/chief/pdf${qs(base, { kind: "checklist" })}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="MRP"><select name="mrp" defaultValue={mrp?.mrp_code ?? ""} className={inputCls}><option value="">All MRPs</option>{dept.mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
        <FilterField label="Vendor code (drill-down)"><input name="vendor" defaultValue={sp.vendor ?? ""} placeholder="e.g. V005" className={`${inputCls} w-28`} /></FilterField>
      </FilterBar>
      <div data-ck-kpis className="grid gap-4 sm:grid-cols-3 lg:grid-cols-7">
        <Kpi label="Vendors" value={vendors.length} />
        <Kpi label="On time" value={count("ON_TIME")} />
        <Kpi label="In grace" value={count("GRACE")} />
        <Kpi label="After grace time" value={count("AFTER")} />
        <Kpi label="Not submitted" value={count("NOT")} />
        <Kpi label="10:01 alerts" value={vendors.filter((v) => v.stage1At).length} hint="to vendor and MRP" />
        <Kpi label="10:31 escalations" value={vendors.filter((v) => v.stage2At).length} hint="to you" />
      </div>
      <div data-ck-pies className="grid gap-4 lg:grid-cols-2">
        <Card title={`Checklist submission on ${fmtDate(date)}`}>
          <PieChart title="Checklist submission" slices={[
            { label: "On time", value: count("ON_TIME"), color: "#10b981" }, { label: "In grace", value: count("GRACE"), color: "#facc15" },
            { label: "After grace time", value: count("AFTER"), color: "#f97316" }, { label: "Not submitted", value: count("NOT"), color: "#ef4444" }]} />
        </Card>
        <Card title={`Alerts on ${fmtDate(date)}`}>
          <PieChart title="Alerts" slices={[
            { label: "No alert", value: vendors.filter((v) => !v.stage1At && !v.stage2At).length, color: "#10b981" },
            { label: "10:01 alert only", value: vendors.filter((v) => v.stage1At && !v.stage2At).length, color: "#f59e0b" },
            { label: "Escalated at 10:31", value: vendors.filter((v) => v.stage2At).length, color: "#ef4444" }]} />
        </Card>
      </div>

      {detail && vendor && (
        <Card title={`${vendor.vendor_code} · ${vendor.vendor_name}: checklist answers on ${fmtDate(date)}`}>
          <ResponseTable rows={detail} />
          <div className="mt-4"><ChecklistHistory14 vendorIds={[vendor.vendor_id]} showVendor={false} /></div>
        </Card>
      )}

      <Card title="10:31 escalations received (last 14 days)" actions={<span className="flex items-center gap-1 text-xs text-slate-400"><Dot colour="RED" title="still open" /> still open <Dot colour="GREEN" title="vendor submitted" /> vendor submitted</span>}>
        <div data-chief-escalations className="max-h-[28rem] overflow-y-auto"><AlertList rows={alerts} markReadAction={markAlertRead} /></div>
      </Card>

      <Card title={`Vendor checklist status on ${fmtDate(date)} (${vendors.length} vendors)`}>
        <div className="overflow-x-auto">
          <table data-ck-status className="w-full border-collapse">
            <thead><tr>{["S.No", "Vendor", "MRP", "Plant", "Completion status", "Missing / red parameters", "Submitted", "10:01 alert", "10:31 escalation", "Late", "Delay reason", "History"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {vendors.map((v, i) => {
                const h = histBy.get(`${v.vendorId}|${date}`);
                const late = v.checklist === "GRACE" || v.checklist === "AFTER" || (v.checklist === "NOT" && !!v.stage1At);
                return (
                  <tr key={v.vendorId} data-ck-row>
                    <td className={`${td} text-right`}>{i + 1}</td>
                    <td className={td}><Link className="font-medium text-brand-600 hover:underline" href={`/chief/checklist-alerts${qs(base, { vendor: v.vendorCode })}`}>{v.vendorCode}</Link> {v.vendorName}</td>
                    <td className={td}>{v.mrpCode}</td>
                    <td className={td}>{v.plants.join(" / ")}</td>
                    <td className={td}><Badge tone={CK_TONE[v.checklist]}>{CK_LABEL[v.checklist]}</Badge></td>
                    <td className={`${td} max-w-64 truncate`} title={h?.red_point_codes ?? ""}>{v.checklist === "NOT" ? "All 15 parameters pending" : h?.red_points ? `${h.red_points} red: ${h.red_point_codes}` : "None"}</td>
                    <td className={td}>{time(v.checklistAt)}</td>
                    <td className={td}>{v.stage1At ? <Badge tone="yellow">{time(v.stage1At)}</Badge> : ""}</td>
                    <td className={td}>{v.stage2At ? <Badge tone="red">{time(v.stage2At)}</Badge> : ""}</td>
                    <td className={td}>{late ? <Badge tone="orange">Late</Badge> : ""}</td>
                    <td className={`${td} max-w-64 truncate`} title={v.delayReason ?? ""}>{v.delayReason}</td>
                    <td className={td}>
                      <span className="inline-flex gap-px">
                        {days.map((d) => { const c = d === date ? BUCKET_CELL[v.checklist] : cellOf(histBy.get(`${v.vendorId}|${d}`)); return <span key={d} title={fmtDate(d)} className={`inline-block h-3 w-2 ${c.cls}`} />; })}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="14-day checklist matrix" actions={<span className="text-xs text-slate-500">OK on time · G grace · L after grace time · N not submitted</span>}>
        <div className="overflow-x-auto">
          <table data-ck-matrix className="border-collapse text-xs">
            <thead><tr><th className={th}>Vendor</th><th className={th}>MRP</th>{days.map((d) => <th key={d} className={`${th} text-center`}>{fmtDate(d).slice(0, 6)}</th>)}<th className={th}>Missed</th><th className={th}>Late</th></tr></thead>
            <tbody>
              {vendors.map((v) => {
                const cells = days.map((d) => (d === date ? BUCKET_CELL[v.checklist] : cellOf(histBy.get(`${v.vendorId}|${d}`))));
                return (
                  <tr key={v.vendorId}>
                    <td className="border border-slate-200 px-2 py-0.5 font-medium"><Link className="text-brand-600 hover:underline" href={`/chief/checklist-alerts${qs(base, { vendor: v.vendorCode })}`}>{v.vendorCode}</Link></td>
                    <td className="border border-slate-200 px-2 py-0.5">{v.mrpCode}</td>
                    {cells.map((c, i) => <td key={days[i]} className={`border border-white px-1 py-0.5 text-center font-semibold ${c.cls}`}>{c.txt}</td>)}
                    <td className="border border-slate-200 px-2 py-0.5 text-right">{cells.filter((c) => c.txt === "N").length}</td>
                    <td className="border border-slate-200 px-2 py-0.5 text-right">{cells.filter((c) => c.txt === "G" || c.txt === "L").length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Parameters repeatedly outside norm (14 days)">
          {repeated.length === 0 ? <p className="text-sm text-slate-500">No parameter outside norm in the period.</p> : (
            <ul className="space-y-1 text-sm">{repeated.map(([c, n]) => <li key={c} className="flex justify-between border-b border-slate-100 py-1"><span>Parameter {c}</span><span className="font-semibold">{n} vendor-days</span></li>)}</ul>
          )}
        </Card>
        <Card title="Delay reasons given (14 days)">
          {delayReasons.size === 0 ? <p className="text-sm text-slate-500">No delay reasons recorded.</p> : (
            <ul className="space-y-1 text-sm">{[...delayReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, n]) => <li key={r} className="flex justify-between gap-3 border-b border-slate-100 py-1"><span className="truncate" title={r}>{r}</span><span className="font-semibold">{n}</span></li>)}</ul>
          )}
        </Card>
      </div>
    </div>
  );
}

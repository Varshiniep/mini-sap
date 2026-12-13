import Link from "next/link";
import type { ReactNode } from "react";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PageHeader, Card, Badge, Kpi, FilterBar, FilterField, inputCls } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { reviewFeasibility } from "../actions";
import { ReviewForm } from "../review-form";
import { ExportButtons } from "@/components/export-buttons";
import { consolidatedFeasibility } from "@/lib/chief-feasibility";
import { RESULT_LABEL } from "@/lib/plan-feasibility";

const RESULT_TONE: Record<string, string> = { FEASIBLE: "green", FEASIBLE_WITH_MONITORING: "yellow", FEASIBLE_AFTER_REPLENISHMENT: "orange", NOT_FEASIBLE: "red" };
const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 align-top";
const lower = (s: string) => s.replaceAll("_", " ").toLowerCase();

/** Production plan change reports: what changed, where, and each MRP's feasibility result for the Chief MRP to review. */
export default async function Page({ searchParams }: PageProps<"/chief/plan-changes">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const list = await prisma.plan_change_request.findMany({ orderBy: [{ revision_date: "desc" }, { change_code: "desc" }], take: 50, include: { production_plan: true } });
  const pick = list.find((c) => c.change_code === sp.change) ?? list[0];
  const c = pick ? await prisma.plan_change_request.findUnique({
    where: { change_request_id: pick.change_request_id },
    include: {
      production_plan: true,
      production_plan_version_plan_change_request_original_version_idToproduction_plan_version: true,
      production_plan_version_plan_change_request_revised_version_idToproduction_plan_version: true,
      plan_change_line: { include: { mrp: true, vendor_material_allocation: { include: { vendor: true, material: true, shop: { include: { plant: true } } } } }, orderBy: [{ requirement_date: "asc" }] },
      feasibility_assessment: { include: { vendor_material_allocation: { include: { vendor: true, material: true, shop: { include: { plant: true } } } }, mrp: true }, orderBy: [{ created_at: "asc" }] },
    },
  }) : null;

  if (!c) return (
    <div className="space-y-4">
      <PageHeader title="Production Plan Feasibility" subtitle="Revised plans, what changed, and whether every MRP can meet them." />
      <Card><p className="text-sm text-slate-400">No plan changes.</p></Card>
    </div>
  );

  const lines = c.plan_change_line;
  const alloc = (l: (typeof lines)[number]) => l.vendor_material_allocation;
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  const plants = uniq(lines.map((l) => alloc(l).shop.plant.plant_code)).sort();
  const shops = uniq(lines.map((l) => `${alloc(l).shop.plant.plant_code} ${alloc(l).shop.shop_name}`)).sort();
  const vendorMap = new Map<string, { code: string; name: string; mrp: string; lines: number; diff: number }>();
  for (const l of lines) {
    const v = alloc(l).vendor;
    const e = vendorMap.get(v.vendor_id) ?? { code: v.vendor_code, name: v.vendor_name, mrp: l.mrp?.mrp_code ?? "", lines: 0, diff: 0 };
    e.lines++; e.diff += Number(l.difference_qty ?? 0);
    vendorMap.set(v.vendor_id, e);
  }
  const vendors = [...vendorMap.values()].sort((a, b) => a.code.localeCompare(b.code));
  const materials = uniq(lines.map((l) => alloc(l).material.material_number));
  const prev = lines.reduce((s, l) => s + Number(l.original_qty ?? 0), 0);
  const rev = lines.reduce((s, l) => s + Number(l.revised_qty ?? 0), 0);
  const up = lines.filter((l) => Number(l.difference_qty) > 0).length;
  const down = lines.filter((l) => Number(l.difference_qty) < 0).length;
  // Latest check per part: an MRP's re-check after your clarification is a new version.
  const fa = Object.values(c.feasibility_assessment.reduce<Record<string, (typeof c.feasibility_assessment)[number]>>((m, f) => {
    if (!m[f.allocation_id] || m[f.allocation_id].version_no < f.version_no) m[f.allocation_id] = f;
    return m;
  }, {}));
  const investigated = new Set(fa.map((f) => f.allocation_id));
  const notInvestigated = uniq(lines.filter((l) => !investigated.has(l.allocation_id)).map((l) => l.allocation_id)).length;
  const origV = c.production_plan_version_plan_change_request_original_version_idToproduction_plan_version;
  const revV = c.production_plan_version_plan_change_request_revised_version_idToproduction_plan_version;
  const cf = await consolidatedFeasibility(c.change_code);
  const dayLabel = (d: string | null) => (d && cf ? `${fmtDate(d)} (D+${Math.round((Date.parse(d) - Date.parse(cf.date)) / 86400000)})` : "-");

  return (
    <div className="space-y-4">
      <PageHeader title="Production Plan Feasibility" subtitle="Revised plans, what changed, and whether every MRP can meet them."
        actions={<ExportButtons pdfHref={`/chief/pdf?kind=plan-change&change=${encodeURIComponent(c.change_code)}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Plan change">
          <select name="change" defaultValue={c.change_code} className={inputCls}>
            {list.map((x) => <option key={x.change_request_id} value={x.change_code}>{x.change_code} · {x.production_plan.plan_code} · {fmtDate(x.revision_date)} · {lower(x.status)}</option>)}
          </select>
        </FilterField>
      </FilterBar>

      <Card title={<span>{c.change_code} <Badge tone="blue">{lower(c.status)}</Badge></span>}>
        <dl data-plan-change-head className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-xs text-slate-500">Production plan</dt><dd className="font-medium">{c.production_plan.plan_code}{c.production_plan.plan_name ? ` · ${c.production_plan.plan_name}` : ""}</dd></div>
          <div><dt className="text-xs text-slate-500">Versions</dt><dd className="font-medium">v{origV.version_no} → v{revV.version_no}</dd></div>
          <div><dt className="text-xs text-slate-500">Revision date</dt><dd className="font-medium">{fmtDate(c.revision_date)}</dd></div>
          <div><dt className="text-xs text-slate-500">Plan horizon</dt><dd className="font-medium">{fmtDate(c.production_plan.horizon_start_date)} to {fmtDate(c.production_plan.horizon_end_date)}</dd></div>
        </dl>
        {c.revision_reason && <p className="mt-2 text-sm text-slate-600">Reason: {c.revision_reason}</p>}
      </Card>

      <div data-plan-change-kpis className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Changed lines" value={lines.length} hint={`${up} up · ${down} down`} />
        <Kpi label="Affected plants" value={plants.length} hint={plants.join(", ")} />
        <Kpi label="Affected shops" value={shops.length} />
        <Kpi label="Affected vendors" value={vendors.length} />
        <Kpi label="Affected materials" value={materials.length} />
        <Kpi label="Requirement" value={`${fmtQty(prev)} → ${fmtQty(rev)}`} hint={`net ${rev - prev >= 0 ? "+" : ""}${fmtQty(rev - prev)}`} />
      </div>

      {cf && (
        <Card title={<span data-consolidated-feasibility>Consolidated feasibility, all MRPs (D+0 to D+5 from {fmtDate(cf.date)}) {cf.overall && <Badge tone={RESULT_TONE[cf.overall]}>{RESULT_LABEL[cf.overall]}</Badge>}</span>}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead><tr>{["MRP", "Changed parts", "Feasible", "With monitoring", "After replenishment", "Not feasible", "First shortage", "Shortage qty", "To produce (D+3 on)", "Result", "MRP check sent"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {cf.rows.map((r) => (
                  <tr key={r.code}>
                    <td className={td}><span className="font-medium">{r.code}</span> {r.name}</td>
                    <td className={`${td} text-right`}>{r.parts}</td>
                    <td className={`${td} text-right`}>{r.feasible}</td>
                    <td className={`${td} text-right`}>{r.monitoring || ""}</td>
                    <td className={`${td} text-right`}>{r.replenish ? <span className="font-semibold text-orange-600">{r.replenish}</span> : ""}</td>
                    <td className={`${td} text-right`}>{r.notFeasible ? <span className="font-semibold text-red-700">{r.notFeasible}</span> : ""}</td>
                    <td className={`${td} whitespace-nowrap`}>{dayLabel(r.firstShort)}</td>
                    <td className={`${td} text-right ${r.short ? "font-semibold text-red-700" : ""}`}>{r.short ? fmtQty(r.short) : ""}</td>
                    <td className={`${td} text-right`}>{r.produce ? fmtQty(r.produce) : ""}</td>
                    <td className={td}>{r.result ? <Badge tone={RESULT_TONE[r.result]}>{RESULT_LABEL[r.result]}</Badge> : <span className="text-xs text-slate-400">no changed parts</span>}</td>
                    <td className={`${td} whitespace-nowrap text-xs`}>{r.sentAt ? fmtDateTime(r.sentAt) : <span className="text-slate-400">not yet</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Where and when the shortage comes ({cf.affected.length})</div>
              {cf.affected.length === 0 ? <p className="text-sm text-slate-500">No shortage in D+0 to D+5.</p> : (
                <div className="max-h-80 overflow-auto"><table className="w-full border-collapse">
                  <thead className="sticky top-0"><tr>{["Date", "Plant / shop", "Parts", "Shortage", "Vendors"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody>{cf.affected.map((a) => (
                    <tr key={`${a.date}|${a.plant}|${a.shop}`}><td className={`${td} whitespace-nowrap`}>{dayLabel(a.date)}</td><td className={td}>{a.plant} {a.shop}</td><td className={`${td} text-right`}>{a.parts}</td>
                      <td className={`${td} text-right font-semibold text-red-700`}>{fmtQty(a.short)}</td><td className={td}>{a.vendors.join(", ")}</td></tr>
                  ))}</tbody>
                </table></div>
              )}
            </div>
            <div>
              <div className="mb-1 text-xs font-semibold uppercase text-slate-500">What has to change, and by when ({cf.action.length} parts)</div>
              {cf.action.length === 0 ? <p className="text-sm text-slate-500">Every changed part can be met; follow the parts marked for monitoring.</p> : (
                <ul className="max-h-80 space-y-2 overflow-auto text-sm">
                  {cf.action.slice(0, 40).map((p) => (
                    <li key={p.allocationId} className="rounded border border-slate-200 p-2">
                      <div className="flex flex-wrap items-center gap-2"><Badge tone={RESULT_TONE[p.result]}>{RESULT_LABEL[p.result]}</Badge>
                        <span className="font-medium">{p.mrpCode} · {p.vendorCode}</span><span><span className="font-mono text-xs">{p.materialNumber}</span> {p.materialName}</span>
                        <span className="text-xs text-slate-500">{p.plantCode} {p.shopName}{p.firstShort ? ` · short from ${dayLabel(p.firstShort)}` : ""}{p.shortTotal ? ` · ${fmtQty(p.shortTotal)} short` : ""}</span></div>
                      <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">{p.reasons.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}</ul>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Affected vendors (${vendors.length})`}>
          <div className="max-h-72 overflow-auto">
            <table className="w-full border-collapse">
              <thead className="sticky top-0"><tr>{["Vendor", "MRP", "Lines", "Net change"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{vendors.map((v) => <tr key={v.code}><td className={td}><span className="font-medium">{v.code}</span> {v.name}</td><td className={td}>{v.mrp}</td><td className={`${td} text-right`}>{v.lines}</td><td className={`${td} text-right ${v.diff > 0 ? "text-red-700" : ""}`}>{v.diff > 0 ? "+" : ""}{fmtQty(v.diff)}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
        <Card title={`Affected plants and shops (${shops.length})`}>
          <div className="flex flex-wrap gap-2">{shops.map((s) => <Badge key={s} tone="grey">{s}</Badge>)}</div>
          <p className="mt-3 text-sm text-slate-600">{materials.length} materials changed. Feasibility checked for {investigated.size} parts; {notInvestigated} changed parts have no feasibility check yet.</p>
        </Card>
      </div>

      <Card title={`Feasibility sent by the MRPs (${fa.length})`}>
        {fa.length === 0 ? <p className="text-sm text-slate-400">No MRP has investigated this change yet.</p> : (
          <ul data-feasibility className="space-y-3">
            {fa.map((f) => {
              const a = f.vendor_material_allocation;
              const item = (label: string, value: ReactNode) => <div><dt className="text-[11px] font-semibold uppercase text-slate-500">{label}</dt><dd className="text-sm text-slate-800">{value || "-"}</dd></div>;
              return (
                <li key={f.assessment_id} className="rounded border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold">{f.mrp.mrp_code}</span>{f.version_no > 1 && <Badge tone="blue">re-check v{f.version_no}</Badge>}
                    <span><span className="font-medium">{a.vendor.vendor_code}</span> {a.vendor.vendor_name}</span>
                    <span className="text-slate-500">·</span>
                    <span><span className="font-mono text-xs">{a.material.material_number}</span> {a.material.material_name}</span>
                    <span className="text-slate-500">· {a.shop.plant.plant_code} {a.shop.shop_name}</span>
                    <span className="ml-auto flex gap-2">
                      {f.feasibility_result ? <Badge tone={RESULT_TONE[f.feasibility_result]}>{lower(f.feasibility_result)}</Badge> : <Badge tone="grey">not investigated</Badge>}
                      <Badge tone={f.review_status === "REVIEWED" ? "green" : f.review_status === "PENDING" ? "yellow" : "red"}>review: {lower(f.review_status)}</Badge>
                    </span>
                  </div>
                  <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                    {item("Previous → revised requirement", `${fmtQty(f.original_requirement_qty)} → ${fmtQty(f.revised_requirement_qty)}`)}
                    {item("FG stock / coverage", `${f.available_fg_stock_qty == null ? "not given" : fmtQty(f.available_fg_stock_qty)} · ${f.fg_coverage_days == null ? "-" : `${fmtQty(f.fg_coverage_days)} days`}`)}
                    {item("L2 availability", f.l2_availability_note)}
                    {item("KD availability", f.kd_availability_note)}
                    {item("Supply commitment", f.supply_commitment_note)}
                    {item("Expected replenishment", f.expected_replenishment_note)}
                    {item("Rolling plan position", f.rolling_plan_position_note)}
                    {item("Bottleneck", f.bottleneck)}
                  </dl>
                  {(f.mrp_remarks || f.investigated_at) && <p className="mt-2 text-sm text-slate-700">MRP remarks: {f.mrp_remarks ?? "-"}{f.investigated_at && <span className="text-xs text-slate-400"> ({fmtDateTime(f.investigated_at)})</span>}</p>}
                  {f.chief_mrp_comments && <p className="mt-1 text-xs text-slate-500">Your comment: {f.chief_mrp_comments}{f.reviewed_at ? ` (${fmtDateTime(f.reviewed_at)})` : ""}</p>}
                  {f.feasibility_result && f.review_status !== "REVIEWED" && <ReviewForm id={f.assessment_id} action={reviewFeasibility} investigate />}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title={`Changed lines (${lines.length})`}>
        <div className="max-h-[60vh] overflow-auto">
          <table data-change-lines className="w-full border-collapse">
            <thead className="sticky top-0"><tr>{["Date", "Plant / shop", "Vendor", "MRP", "Material", "Previous", "Revised", "Difference"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.change_line_id}>
                  <td className={`${td} whitespace-nowrap`}>{fmtDate(l.requirement_date)}</td>
                  <td className={td}>{alloc(l).shop.plant.plant_code} {alloc(l).shop.shop_name}</td>
                  <td className={td}>{alloc(l).vendor.vendor_code}</td>
                  <td className={td}>{l.mrp?.mrp_code}</td>
                  <td className={td}><span className="font-mono text-xs">{alloc(l).material.material_number}</span> {alloc(l).material.material_name}</td>
                  <td className={`${td} text-right`}>{fmtQty(l.original_qty)}</td>
                  <td className={`${td} text-right`}>{fmtQty(l.revised_qty)}</td>
                  <td className={`${td} text-right ${Number(l.difference_qty) > 0 ? "text-red-700" : ""}`}>{fmtQty(l.difference_qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500"><Link className="text-brand-600 hover:underline" href="/chief/archive?type=PLAN_CHANGE">Earlier plan change reports in the archive</Link></p>
      </Card>
    </div>
  );
}

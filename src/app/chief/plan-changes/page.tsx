import Link from "next/link";
import type { ReactNode } from "react";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PageHeader, Card, Badge, Kpi, FilterBar, FilterField, inputCls } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { reviewFeasibility, decidePlanChange } from "../actions";
import { latestPlanDecision } from "@/lib/plan-decision";
import { ReviewForm } from "../review-form";
import { ExportButtons } from "@/components/export-buttons";
import { consolidatedFeasibility, mrpCheckFeasibility } from "@/lib/chief-feasibility";
import { ConsolidatedFeasibility } from "./consolidated";
import { SimpleFeasibility } from "./simple";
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
  const origV = c.production_plan_version_plan_change_request_original_version_idToproduction_plan_version;
  const revV = c.production_plan_version_plan_change_request_revised_version_idToproduction_plan_version;
  const [cf, mc, decision] = await Promise.all([consolidatedFeasibility(c.change_code), mrpCheckFeasibility(), latestPlanDecision(c.change_request_id)]);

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
        <Card title={<span data-consolidated-feasibility>Plan change {c.change_code}: combined feasibility for all MRPs (D+0 to D+5 from {fmtDate(cf.date)})</span>}>
          <SimpleFeasibility date={cf.date} parts={cf.all} mrps={cf.rows.length} />
          <form data-plan-decision-form action={decidePlanChange} className="mt-4 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3">
            <input type="hidden" name="change" value={c.change_code} />
            <div className="text-sm font-semibold text-slate-800">Chief MRP decision (shown to all MRPs)</div>
            <label className="mt-2 flex items-center gap-2 text-sm font-medium text-slate-800">
              <input type="checkbox" name="feasible" defaultChecked={decision?.feasible ?? false} className="h-4 w-4" /> Plan change is feasible
            </label>
            <textarea name="remark" rows={2} defaultValue={decision?.remark ?? ""} placeholder="Remark for the MRPs (optional), e.g. V012 to send 120 pcs by 17 Dec" className={`${inputCls} mt-2 w-full`} />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button type="submit" className="rounded-md bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700">Submit</button>
              {decision && <span data-plan-decision className="text-sm text-slate-700">Last submitted {fmtDateTime(decision.at)}{decision.by ? ` by ${decision.by}` : ""}: <Badge tone={decision.feasible ? "green" : "red"}>{decision.feasible ? "Feasible" : "Not feasible"}</Badge></span>}
            </div>
          </form>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-medium text-brand-600">Per-MRP summary and where the shortage comes</summary>
            <div className="mt-3"><ConsolidatedFeasibility date={cf.date} rows={cf.rows} affected={cf.affected} action={[]} hideAction /></div>
          </details>
        </Card>
      )}

      <details className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-800">Checks sent by the MRPs for review ({fa.length})</summary>
      <div className="mt-3">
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
      </div>
      </details>

      <details className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-800">Changed plan lines ({lines.length})</summary>
      <div className="mt-3">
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
      </div>
      </details>

      <details className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <summary data-mrp-checks className="cursor-pointer text-sm font-semibold text-slate-800">Unpublished plan change files checked by the MRPs {mc.overall && <Badge tone={RESULT_TONE[mc.overall]}>{RESULT_LABEL[mc.overall]}</Badge>}</summary>
      <div className="mt-3">
        <p className="mb-3 text-sm text-slate-600">Each MRP uploads a plan change file in their portal and checks it for their vendors. The latest file of each MRP (last 30 days) is checked again here for D+0 to D+5 from {fmtDate(mc.date)} and put together.</p>
        <ConsolidatedFeasibility date={mc.date} rows={mc.rows} affected={mc.affected} action={mc.action} all={mc.all} extra={(code) => {
          const f = mc.files.find((x) => x.code === code);
          return f?.fileName ? <span><span className="font-medium">{f.fileName}</span><div className="text-[11px] text-slate-500">{f.uploadedAt ? fmtDateTime(f.uploadedAt) : ""} · {f.changedLines} changed lines · {f.plan}{f.reason ? ` · ${f.reason}` : ""}</div></span> : <span className="text-xs text-slate-400">no file uploaded</span>;
        }} />
        {mc.files.some((f) => !f.fileName) && <p className="mt-2 text-xs text-slate-500">No plan change file from {mc.files.filter((f) => !f.fileName).map((f) => f.code).join(", ")} in the last 30 days.</p>}
      </div>
      </details>
    </div>
  );
}

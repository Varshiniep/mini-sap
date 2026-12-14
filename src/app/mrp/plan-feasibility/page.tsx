import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { PageHeader, Card, Kpi, Badge, FilterBar, FilterField, Note, inputCls } from "@/components/ui";
import { PlantSelect } from "@/components/plant-select";
import { ExportButtons } from "@/components/export-buttons";
import { plantCodes } from "@/lib/mrp-fg-coverage";
import { affectedPlan, checkFeasibility, feasibilityScenarios, resolveScenario, RESULT_LABEL, RESULT_TONE, WINDOW, type Result } from "@/lib/plan-feasibility";
import { fmtDate, fmtDateTime, fmtQty, qs } from "@/lib/format";
import { SendFeasibilityForm } from "./send-form";
import { CheckPlanForm } from "./check-form";
import { FeasibilityPies } from "@/components/screens/feasibility-pies";
import { SimpleFeasibility } from "@/app/chief/plan-changes/simple";
import { latestPlanDecision } from "@/lib/plan-decision";

const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 align-top";
const RESULTS: Result[] = ["NOT_FEASIBLE", "FEASIBLE_AFTER_REPLENISHMENT", "FEASIBLE_WITH_MONITORING", "FEASIBLE"];

/** MRP Plan Feasibility: checks a plan, revision or plan change against stock, vendor coverage, T1 reserve, L2 and KD for D+0 to D+5. */
export default async function Page({ searchParams }: PageProps<"/mrp/plan-feasibility">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const date = businessToday();
  const [opts, plants] = await Promise.all([feasibilityScenarios(s.userId), plantCodes()]);
  // Opens on the latest plan change (the one to check); "Current plan" is still in the list.
  const latestChange = opts.changes.find((c) => c.status !== "CLOSED");
  const sc = await resolveScenario(sp.plan ?? (latestChange ? `change:${latestChange.change_code}` : undefined));
  const planKey = sc.kind === "change" ? `change:${sc.changeCode}` : sc.kind === "version" ? `version:${sc.revVersionId}` : sc.kind === "check" ? `check:${sc.checkId}` : "";
  const vendorIds = s.mrpId ? await assignedVendorIds(s.mrpId, date) : [];
  const all = await checkFeasibility(vendorIds, date, sc);
  const plant = sp.plant && plants.includes(sp.plant) ? sp.plant : undefined;
  const vendorCode = sp.vendor?.trim().toUpperCase() || undefined;
  const result = RESULTS.find((r) => r === sp.result);
  const onlyChanged = sc.kind !== "current" && sp.all !== "1";
  const scoped = all.filter((p) => (!plant || p.plantCode === plant) && (!vendorCode || p.vendorCode === vendorCode) && (!onlyChanged || p.changedInWindow || p.changedLater > 0));
  const parts = scoped.filter((p) => !result || p.result === result)
    .sort((a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result) || a.vendorCode.localeCompare(b.vendorCode) || a.materialNumber.localeCompare(b.materialNumber));
  const shown = sp.rows === "all" ? parts : parts.slice(0, 100);
  const count = (r: Result) => scoped.filter((p) => p.result === r).length;
  const noData = scoped.filter((p) => p.noData && p.reqTotal > 0).length;
  const affected = affectedPlan(scoped);
  const shortTotal = scoped.reduce((a, p) => a + p.shortTotal, 0);
  const produceTotal = scoped.reduce((a, p) => a + p.produceTotal, 0);
  const firstShort = scoped.map((p) => p.firstShort).filter(Boolean).sort()[0] ?? null;
  const days = Array.from({ length: WINDOW }, (_, k) => k);
  const overall: Result = count("NOT_FEASIBLE") ? "NOT_FEASIBLE" : count("FEASIBLE_AFTER_REPLENISHMENT") ? "FEASIBLE_AFTER_REPLENISHMENT" : count("FEASIBLE_WITH_MONITORING") ? "FEASIBLE_WITH_MONITORING" : "FEASIBLE";
  const sent = sc.kind === "change" && s.mrpId
    ? await prisma.feasibility_assessment.findFirst({ where: { change_request_id: sc.changeId, mrp_id: s.mrpId }, orderBy: { investigated_at: "desc" }, select: { investigated_at: true } })
    : null;
  const [decision, mrp] = await Promise.all([
    sc.kind === "change" ? latestPlanDecision(sc.changeId) : null,
    s.mrpId ? prisma.mrp.findUnique({ where: { mrp_id: s.mrpId }, select: { mrp_code: true } }) : null,
  ]);
  const changedForMe = sc.kind === "change" ? all.filter((p) => p.changedInWindow || p.changedLater > 0).length : 0;

  return (
    <div className="space-y-4">
      <PageHeader title="Plan Feasibility" subtitle={`${sc.label} · D+0 to D+5 from ${fmtDate(date)} · your ${vendorIds.length} vendors`}
        actions={<ExportButtons csvHref={`/mrp/plan-feasibility/export${qs({ plan: planKey || undefined, plant, vendor: vendorCode, all: sp.all }, {})}`} label="feasibility"
          pdfHref={`/mrp/plan-feasibility/pdf${qs({ plan: planKey || undefined, plant, vendor: vendorCode, result, all: sp.all }, {})}`} pdfLabel="Download feasibility report (PDF)" />} />
      <Card title="Upload a plan change to check">
        <p className="mb-2 text-sm text-slate-600">
          Upload the plan change Excel file with only the changed days (same headings as the plan template). Its quantities replace those days of the active plan
          and the feasibility of every affected part is checked below. The production plan itself is not changed here.
        </p>
        {sc.kind === "check" && (
          <p data-check-info className="mb-2 rounded border border-slate-200 bg-brand-50 px-3 py-2 text-sm text-slate-700">
            Checking <span className="font-medium">{sc.fileName}</span>, uploaded {fmtDateTime(sc.uploadedAt)}: {sc.changed.length} changed plan lines{sc.reason ? ` · ${sc.reason}` : ""}.
          </p>
        )}
        <CheckPlanForm />
      </Card>
      <FilterBar>
        <FilterField label="Plan to check">
          <select name="plan" defaultValue={planKey} className={`${inputCls} max-w-md`}>
            <option value="">Current plan (active versions)</option>
            {opts.checks.length > 0 && <optgroup label="Plan change files I uploaded">{opts.checks.map((c) => <option key={c.import_batch_id} value={`check:${c.import_batch_id}`}>{c.file_name} · {c.import_version ?? ""} · {fmtDateTime(c.imported_at)}</option>)}</optgroup>}
            {opts.changes.length > 0 && <optgroup label="Plan changes">{opts.changes.map((c) => <option key={c.change_request_id} value={`change:${c.change_code}`}>{c.change_code} · {c.production_plan.plan_code} · {fmtDate(c.revision_date)} · {c.status.replaceAll("_", " ").toLowerCase()}</option>)}</optgroup>}
            {opts.versions.length > 0 && <optgroup label="Uploaded revisions">{opts.versions.map((v) => <option key={v.plan_version_id} value={`version:${v.plan_version_id}`}>{v.plan_code} v{v.version_no} ({v.status.toLowerCase()}) against v{v.version_no - 1}</option>)}</optgroup>}
          </select>
        </FilterField>
        <FilterField label="Plant"><PlantSelect plants={plants} value={plant} /></FilterField>
        <FilterField label="Vendor code"><input name="vendor" defaultValue={vendorCode ?? ""} placeholder="e.g. V004" className={`${inputCls} w-24`} /></FilterField>
        <FilterField label="Result"><select name="result" defaultValue={result ?? ""} className={inputCls}><option value="">All results</option>{RESULTS.map((r) => <option key={r} value={r}>{RESULT_LABEL[r]}</option>)}</select></FilterField>
        {sc.kind !== "current" && <FilterField label="Parts"><select name="all" defaultValue={sp.all ?? ""} className={inputCls}><option value="">Only parts the plan changes</option><option value="1">All my parts</option></select></FilterField>}
      </FilterBar>

      {decision && (
        <div data-plan-decision className={`rounded-lg border px-4 py-3 text-sm ${decision.feasible ? "border-green-300 bg-green-50 text-green-900" : "border-red-300 bg-red-50 text-red-900"}`}>
          <div className="text-base font-semibold">Chief MRP decision: {decision.feasible ? "plan change is feasible" : "plan change is not feasible yet"}</div>
          <p className="mt-1">{decision.by ?? "Chief MRP"} · {fmtDateTime(decision.at)}{decision.remark ? ` · ${decision.remark}` : ""}</p>
        </div>
      )}
      {sc.kind !== "current" && (
        <Card title="Can the plan change be met? (simple view)">
          <SimpleFeasibility date={date} parts={scoped.map((p) => ({ ...p, mrpCode: mrp?.mrp_code ?? "" }))} mrps={1} />
        </Card>
      )}

      <Card title="Result">
        <div data-feasibility-overall className="flex flex-wrap items-center gap-3">
          <Badge tone={RESULT_TONE[overall]}>{overall === "FEASIBLE" ? "Plan is feasible" : overall === "NOT_FEASIBLE" ? "Plan is not feasible" : RESULT_LABEL[overall]}</Badge>
          <span className="text-sm text-slate-700">
            {scoped.length} parts checked. {count("NOT_FEASIBLE")} not feasible{noData ? ` (${noData} of them because the vendor has entered no FG stock or coverage for the part in the last 7 days)` : ""}, {count("FEASIBLE_AFTER_REPLENISHMENT")} feasible after replenishment, {count("FEASIBLE_WITH_MONITORING")} need monitoring.
            {shortTotal > 0 ? ` Shortage within the D+2 norm ${fmtQty(shortTotal)}, first on ${fmtDate(firstShort!)}.` : " No shortage within the D+2 norm."}
            {produceTotal > 0 ? ` ${fmtQty(produceTotal)} for D+3 to D+5 must come from vendor production.` : ""}
          </span>
        </div>
        <div data-feasibility-kpis className="mt-3 grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
          <Kpi label="Parts checked" value={scoped.length} />
          <Kpi label="Feasible" value={count("FEASIBLE")} />
          <Kpi label="With monitoring" value={count("FEASIBLE_WITH_MONITORING")} />
          <Kpi label="After replenishment" value={count("FEASIBLE_AFTER_REPLENISHMENT")} />
          <Kpi label="Not feasible" value={count("NOT_FEASIBLE")} hint={noData ? `${noData} with no vendor data` : undefined} />
          <Kpi label="To produce D+3 to D+5" value={fmtQty(produceTotal)} />
          <Kpi label="Short by D+2" value={fmtQty(shortTotal)} hint={firstShort ? `from ${fmtDate(firstShort)}` : "none"} />
        </div>
        {scoped.length > 0 && <div className="mt-4 border-t border-slate-100 pt-4"><FeasibilityPies parts={scoped} /></div>}
      </Card>

      {sc.kind === "change" && (
        <Card title={`Send to the Chief MRP (${sc.changeCode})`}>
          <p className="mb-2 text-sm text-slate-600">
            The result of each changed part of your vendors goes to the Chief MRP&apos;s Production Plan Feasibility page with its figures and reasons.
            {sent?.investigated_at ? ` Last sent ${fmtDateTime(sent.investigated_at)}.` : " Not sent yet."}
          </p>
          <SendFeasibilityForm change={sc.changeCode} parts={changedForMe} />
        </Card>
      )}

      <Card title={`Where the plan is affected (${affected.length})`}>
        {affected.length === 0 ? <p className="text-sm text-slate-500">No date, plant or shop is short from D+0 to D+5.</p> : (
          <div className="max-h-80 overflow-auto">
            <table data-affected className="w-full border-collapse">
              <thead className="sticky top-0"><tr>{["Date", "Plant", "Shop", "Parts short", "Requirement", "Short qty", "Vendors", "Materials"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {affected.map((a) => (
                  <tr key={`${a.date}|${a.plant}|${a.shop}`}>
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(a.date)}</td><td className={td}>{a.plant}</td><td className={td}>{a.shop}</td>
                    <td className={`${td} text-right`}>{a.parts}</td><td className={`${td} text-right`}>{fmtQty(a.req)}</td>
                    <td className={`${td} text-right font-semibold text-red-700`}>{fmtQty(a.short)}</td>
                    <td className={td}>{a.vendors.join(", ")}</td>
                    <td className={`${td} max-w-96 truncate`} title={a.materials.join("\n")}>{a.materials.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={`Part-wise feasibility (${parts.length})`} actions={<span className="text-xs text-slate-500">Each day: plan / supply. Red = short within D+2. Amber = to produce (D+3 to D+5).</span>}>
        {parts.length === 0 ? <p className="text-sm text-slate-500">No parts for these filters.</p> : (
          <div className="max-h-[75vh] overflow-auto">
            <table data-feasibility-parts className="w-full border-collapse">
              <thead className="sticky top-0 z-10">
                <tr>
                  {["Vendor", "Material", "Plant / shop", "HMI", "WH", "FG transit", "T1 + T1 transit", "Vendor cover"].map((h) => <th key={h} className={th}>{h}</th>)}
                  {days.map((k) => <th key={k} className={`${th} text-center`}>D+{k}</th>)}
                  <th className={th}>Covered to</th><th className={th}>Short</th><th className={th}>To produce</th><th className={th}>Result and reasons</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.allocationId} data-result={p.result}>
                    <td className={`${td} whitespace-nowrap`}><Link className="font-medium text-brand-600 hover:underline" href={`/mrp/coverage-status?vendor=${p.vendorCode}`}>{p.vendorCode}</Link><div className="text-[11px] text-slate-500">{p.vendorName}</div></td>
                    <td className={td}><span className="font-mono text-xs">{p.materialNumber}</span><div className="text-[11px] text-slate-500">{p.materialName}</div></td>
                    <td className={`${td} whitespace-nowrap`}>{p.plantCode}<div className="text-[11px] text-slate-500">{p.shopName}</div></td>
                    <td className={`${td} text-right`}>{p.hmi === null ? "-" : fmtQty(p.hmi)}</td>
                    <td className={`${td} text-right`}>{p.wh === null ? "-" : fmtQty(p.wh)}</td>
                    <td className={`${td} text-right`}>{p.transit === null ? "-" : fmtQty(p.transit)}</td>
                    <td className={`${td} text-right`}>{fmtQty(p.reserve)}</td>
                    <td className={`${td} text-right`}>{p.vendorCoverDays === null ? "-" : `D+${p.vendorCoverDays}`}</td>
                    {p.days.map((c) => (
                      <td key={c.date} title={`${fmtDate(c.date)}${c.prev !== null && c.prev !== c.req ? ` · was ${c.prev}` : ""}${c.remark ? ` · ${c.remark}` : ""}`}
                        className={`border border-slate-200 px-1.5 py-1 text-right text-xs tabular-nums ${c.short > 0 ? "bg-red-100 text-red-900" : c.produce > 0 ? "bg-amber-50 text-amber-900" : (c.req ?? 0) > 0 ? "bg-green-50" : ""} ${c.changed ? "outline outline-2 -outline-offset-2 outline-amber-400" : ""}`}>
                        <div className="font-semibold">{c.req === null ? "-" : fmtQty(c.req)}</div>
                        {c.prev !== null && c.prev !== c.req && <div className="text-[10px] text-slate-500 line-through">{fmtQty(c.prev)}</div>}
                        <div className="text-[11px] text-slate-600">{c.supply === null ? "no data" : fmtQty(c.supply)}{c.supplySource === "STOCK" ? "*" : c.supplySource === "VENDOR" ? "†" : ""}</div>
                        {c.short > 0 && <div className="text-[11px] font-semibold text-red-700">-{fmtQty(c.short)}</div>}
                        {c.produce > 0 && <div className="text-[11px] font-semibold text-amber-700">make {fmtQty(c.produce)}</div>}
                      </td>
                    ))}
                    <td className={`${td} whitespace-nowrap`}>{p.coveredTo < 0 ? "not D+0" : `D+${p.coveredTo}`}</td>
                    <td className={`${td} text-right ${p.shortTotal > 0 ? "font-semibold text-red-700" : ""}`}>{fmtQty(p.shortTotal)}</td>
                    <td className={`${td} text-right ${p.produceTotal > 0 ? "font-semibold text-amber-700" : ""}`}>{fmtQty(p.produceTotal)}</td>
                    <td className={`${td} min-w-80`}>
                      <Badge tone={RESULT_TONE[p.result]}>{RESULT_LABEL[p.result]}</Badge>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-slate-700">{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.length < parts.length && <p className="mt-2 text-sm text-slate-600">Showing the first {shown.length} of {parts.length} parts (not feasible first). <Link className="text-brand-600 hover:underline" href={`/mrp/plan-feasibility${qs({ plan: planKey || undefined, plant, vendor: vendorCode, result, all: sp.all, rows: "all" }, {})}`}>Show all {parts.length}</Link> or narrow with the filters.</p>}
        <p className="mt-2 text-xs text-slate-500">Supply: plain = the vendor&apos;s declared FG coverage (Vendor cover D+x), which covers the plan as it stood when declared (the old plan for a change); † = the vendor&apos;s day-wise coverage entry; * = free FG stock (stock not already earmarked for the declared days), used up day by day. Amber outline = day changed by the plan being checked; the old quantity is struck through.</p>
      </Card>
      <Note>How the result is decided (LP norm D+2): Feasible = the vendor&apos;s coverage and free FG stock cover every day to D+5, with no L2 or KD constraint. With monitoring = covered to at least D+2, but D+3 to D+5 still has to be produced, or an L2 / KD constraint applies. After replenishment = short before D+2, but T1 stock and T1 transit can close the gap and L2 is not late. Not feasible = short before D+2 and nothing in stock or transit closes it, or no vendor data in the last 7 days.</Note>
    </div>
  );
}

import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { activeOn } from "@/components/screens/vendor-detail";
import { Card, Kpi, PageHeader, Badge, FilterBar, FilterField, inputCls, HEAT_BG } from "@/components/ui";
import { PieChart } from "@/components/pie-chart";
import { departmentDay } from "@/lib/chief";
import { fmtDate, fmtDateTime, fmtQty, pickDate } from "@/lib/format";
import { ExportButtons } from "@/components/export-buttons";

const GREEN = "#16a34a", RED = "#dc2626", AMBER = "#f59e0b", ORANGE = "#ea580c", BLUE = "#2563eb", GREY = "#94a3b8";
const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700 whitespace-nowrap";
const td = "border border-slate-200 px-2 py-1 text-sm text-slate-800 whitespace-nowrap";
const time = (d: Date | null) => (d ? fmtDateTime(d).split(", ")[1] : "—");
const RESULT_TONE: Record<string, string> = { FEASIBLE: "green", FEASIBLE_WITH_MONITORING: "yellow", FEASIBLE_AFTER_REPLENISHMENT: "orange", NOT_FEASIBLE: "red" };

/** Department overview for the Chief MRP: reports in, escalations, critical risks and open investigations. Not a vendor console. */
export default async function ChiefDashboard({ searchParams }: PageProps<"/chief">) {
  const s = await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const [dept, materials, openChanges, feasDone, feasOpen, feasPending, recentDecisions, mgmt, followups] = await Promise.all([
    departmentDay(date),
    prisma.vendor_material_allocation.findMany({ where: { status: "ACTIVE", ...activeOn() }, distinct: ["material_id"], select: { material_id: true } }),
    prisma.plan_change_request.count({ where: { status: { not: "CLOSED" } } }),
    prisma.feasibility_assessment.count({ where: { feasibility_result: { not: null } } }),
    prisma.feasibility_assessment.count({ where: { feasibility_result: null } }),
    prisma.feasibility_assessment.findMany({ where: { feasibility_result: null }, include: { mrp: true, plan_change_request: true, vendor_material_allocation: { include: { vendor: true, material: true } } }, orderBy: { created_at: "desc" }, take: 8 }),
    prisma.feasibility_assessment.findMany({ where: { feasibility_result: { not: null } }, include: { mrp: true, plan_change_request: true, vendor_material_allocation: { include: { vendor: true, material: true } } }, orderBy: { investigated_at: "desc" }, take: 8 }),
    prisma.report_snapshot.count({ where: { report_type: "MANAGEMENT_DAILY", report_date: new Date(date) } }),
    prisma.vendor_followup.findMany({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, include: { vendor: true, mrp: true }, orderBy: { followup_date: "desc" }, take: 8 }),
  ]);
  const t = dept.total;
  const escalated = dept.vendors.filter((v) => v.stage2At);
  const critical = dept.vendors.filter((v) => v.fgColour === "RED" || v.kdColour === "RED");
  void s;

  return (
    <div className="space-y-6">
      <PageHeader title="Chief MRP Dashboard" subtitle={`Material Control department overview · ${fmtDate(date)} · plants HVF1 and HVF2`}
        actions={<ExportButtons pdfHref={`/chief/pdf?kind=dashboard&date=${date}`} pdfLabel="Download PDF" />} />
      <FilterBar><FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField></FilterBar>
      <div data-chief-kpis className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Total MRPs" value={t.mrps} href="/chief/mrp-reports" />
        <Kpi label="Total Vendors" value={t.vendors} hint="Unique vendors" href="/chief/consolidated" />
        <Kpi label="Total Materials" value={materials.length} hint="Unique active materials" />
        <Kpi label="MRP Reports Submitted" value={t.reportsIn} hint={`${t.reportsReviewed} reviewed`} href="/chief/mrp-reports" />
        <Kpi label="MRP Reports Pending" value={t.mrps - t.reportsIn} href="/chief/mrp-reports" />
        <Kpi label="Checklist Escalations (10:31)" value={t.stage2} hint={`${t.stage1} alerts at 10:01`} href="/chief/checklist-alerts" />
        <Kpi label="Critical Material Risks" value={t.red} hint="Vendors below norm (red)" href="/chief/heatmap" />
        <Kpi label="Open Production Plan Changes" value={openChanges} href="/chief/plan-changes" />
        <Kpi label="Feasibility Investigations Completed" value={feasDone} hint={`${feasOpen} still being investigated`} href="/chief/plan-changes" />
        <Kpi label="Management Reports Pending" value={mgmt ? 0 : 1} hint={mgmt ? "Today's report generated" : "Today's report not generated"} href="/chief/management-reports" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="MRP reports">
          <PieChart title="MRP reports" unit="MRPs" slices={[
            { label: "Reviewed", value: t.reportsReviewed, color: GREEN },
            { label: "Submitted, to review", value: t.reportsIn - t.reportsReviewed, color: BLUE },
            { label: "Not submitted", value: t.mrps - t.reportsIn, color: RED },
          ]} />
        </Card>
        <Card title="Daily checklist – all vendors">
          <PieChart title="Checklist timing" slices={[
            { label: "On time (by 10:00)", value: t.ck.ON_TIME, color: GREEN },
            { label: "In grace (10:01–10:30)", value: t.ck.GRACE, color: AMBER },
            { label: "After grace time", value: t.ck.AFTER, color: ORANGE },
            { label: "Not submitted", value: t.ck.NOT, color: RED },
          ]} />
        </Card>
        <Card title="FG coverage – all vendors">
          <PieChart title="FG coverage" slices={[
            { label: "Below norm (red)", value: t.red, color: RED },
            { label: "At D+2 (orange)", value: t.orange, color: ORANGE },
            { label: "Above norm (green)", value: t.green, color: GREEN },
            { label: "Not reported", value: t.notReported, color: GREY },
          ]} />
        </Card>
      </div>

      <Card title="MRP report submission status">
        <div className="overflow-x-auto">
          <table data-mrp-status className="w-full border-collapse">
            <thead><tr>{["MRP ID", "MRP Name", "Vendors", "FG Updated", "Checklist Not Submitted", "10:01 Alerts", "10:31 Escalations", "Red Vendors", "Open Follow-ups", "Daily Report", "Submitted", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {dept.byMrp.map((m) => (
                <tr key={m.mrpId} data-mrp={m.mrpCode}>
                  <td className={td}>{m.mrpCode}</td>
                  <td className={td}>{m.mrpName}</td>
                  <td className={`${td} text-right`}>{m.vendors}</td>
                  <td className={`${td} text-right`}>{m.fgUpdated} / {m.vendors}</td>
                  <td className={`${td} text-right`}>{m.ck.NOT ? <Badge tone="red">{m.ck.NOT}</Badge> : 0}</td>
                  <td className={`${td} text-right`}>{m.stage1}</td>
                  <td className={`${td} text-right`}>{m.stage2 ? <Badge tone="red">{m.stage2}</Badge> : 0}</td>
                  <td className={`${td} text-right`}>{m.red ? <Badge tone="red">{m.red}</Badge> : 0}</td>
                  <td className={`${td} text-right`}>{m.followupsOpen}</td>
                  <td className={td}>{m.report ? <Badge tone={m.report.status === "REVIEWED" ? "green" : m.report.status === "CLARIFICATION_REQUESTED" ? "red" : "blue"}>{m.report.status.replaceAll("_", " ").toLowerCase()}</Badge> : <Badge tone="red">not submitted</Badge>}</td>
                  <td className={td}>{m.report ? time(m.report.submittedAt) : "—"}</td>
                  <td className={td}><Link className="text-brand-600 hover:underline" href={`/chief/mrp-reports?mrp=${m.mrpCode}&date=${date}&view=report`}>Open report</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`10:31 checklist escalations (${escalated.length})`} actions={<Link href="/chief/checklist-alerts" className="text-sm text-brand-600 hover:underline">All alerts</Link>}>
          {escalated.length === 0 ? <p className="text-sm text-slate-400">No vendor was escalated at 10:31 on this day.</p> : (
            <ul data-escalations className="divide-y divide-slate-100 text-sm">
              {escalated.map((v) => (
                <li key={v.vendorId} className="flex items-center justify-between gap-2 py-1.5">
                  <span>{v.vendorCode} · {v.vendorName} <span className="text-xs text-slate-500">({v.mrpCode})</span></span>
                  {v.checklistAt ? <Badge tone="green">submitted {time(v.checklistAt)}</Badge> : <Badge tone="red">still not submitted</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={`Critical risks – vendors below norm (${critical.length})`} actions={<Link href="/chief/heatmap" className="text-sm text-brand-600 hover:underline">Risk heatmap</Link>}>
          {critical.length === 0 ? <p className="text-sm text-slate-400">No vendor is below the coverage norm.</p> : (
            <ul data-critical className="divide-y divide-slate-100 text-sm">
              {critical.slice(0, 12).map((v) => (
                <li key={v.vendorId} className="flex items-center justify-between gap-2 py-1.5">
                  <span>{v.vendorCode} · {v.vendorName} <span className="text-xs text-slate-500">({v.mrpCode} · {v.plants.join("/")})</span></span>
                  <span className="flex gap-1">
                    {v.fgColour === "RED" && <span className={`rounded px-2 py-0.5 text-xs font-semibold ${HEAT_BG.RED}`}>FG D+{v.fgDays}</span>}
                    {v.kdColour === "RED" && <span className={`rounded px-2 py-0.5 text-xs font-semibold ${HEAT_BG.RED}`}>KD {v.kdDays} days</span>}
                  </span>
                </li>
              ))}
              {critical.length > 12 && <li className="py-1.5 text-xs text-slate-500">and {critical.length - 12} more on the heatmap</li>}
            </ul>
          )}
        </Card>
        <Card title="Pending production plan investigations" actions={<Link href="/chief/plan-changes" className="text-sm text-brand-600 hover:underline">Plan changes</Link>}>
          {feasPending.length === 0 ? <p className="text-sm text-slate-400">Every MRP investigation is complete.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {feasPending.map((f) => (
                <li key={f.assessment_id} className="py-1.5">{f.plan_change_request.change_code} · {f.mrp.mrp_code} · {f.vendor_material_allocation.vendor.vendor_code} · {f.vendor_material_allocation.material.material_number} <span className="text-xs text-slate-500">({fmtQty(f.original_requirement_qty)} → {fmtQty(f.revised_requirement_qty)})</span></li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Completed feasibility decisions">
          {recentDecisions.length === 0 ? <p className="text-sm text-slate-400">None yet.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {recentDecisions.map((f) => (
                <li key={f.assessment_id} className="flex items-center justify-between gap-2 py-1.5">
                  <span>{f.plan_change_request.change_code} · {f.mrp.mrp_code} · {f.vendor_material_allocation.vendor.vendor_code} · {f.vendor_material_allocation.material.material_number}</span>
                  <span className="flex gap-1">
                    <Badge tone={RESULT_TONE[f.feasibility_result!]}>{f.feasibility_result!.replaceAll("_", " ").toLowerCase()}</Badge>
                    <Badge tone={f.review_status === "REVIEWED" ? "green" : "yellow"}>{f.review_status === "REVIEWED" ? "reviewed" : "to review"}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title={`Unresolved issues reported by MRPs (${followups.length})`}>
        {followups.length === 0 ? <p className="text-sm text-slate-400">No open follow-ups.</p> : (
          <ul data-unresolved className="divide-y divide-slate-100 text-sm">
            {followups.map((f) => (
              <li key={f.followup_id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>{f.mrp.mrp_code} · {f.vendor.vendor_code} {f.vendor.vendor_name} · <span className="text-slate-600">{f.issue_description}</span></span>
                <span className="text-xs text-slate-500">{fmtDate(f.followup_date)} · {f.status.replaceAll("_", " ").toLowerCase()}{f.expected_resolution_date ? ` · expected ${fmtDate(f.expected_resolution_date)}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, Badge, Kpi, inputCls } from "@/components/ui";
import { CommentList, ReportHeader, reportComments, REPORT_TONE } from "@/components/screens/reports";
import { CoverageStatusReport } from "@/components/screens/coverage-status-report";
import { ExportButtons } from "@/components/export-buttons";
import { departmentDay, type MrpDayRow } from "@/lib/chief";
import type { VendorCoverageRow } from "@/lib/mrp-fg-coverage";
import { addDays, fmtDate, fmtDateTime, pickDate } from "@/lib/format";
import { consolidatedCoverage } from "@/lib/mrp-analytics";
import { PieChart } from "@/components/pie-chart";
import { MrpAnalyticsView } from "@/components/screens/mrp-analytics-view";
import { reviewReport } from "../actions";
import { ReviewForm } from "../review-form";

/** The vendor table the MRP sent with the report, or null for reports sent before it was kept. */
function savedCoverage(data: unknown): VendorCoverageRow[] | null {
  const c = data && typeof data === "object" ? (data as { coverage?: unknown }).coverage : undefined;
  return Array.isArray(c) ? (c as VendorCoverageRow[]) : null;
}

function MrpStrip({ m }: { m: MrpDayRow }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi label="Assigned vendors" value={m.vendors} />
      <Kpi label="FG updated" value={`${m.fgUpdated} / ${m.vendors}`} />
      <Kpi label="Below / at / above D+2" value={<span><span className="text-red-600">{m.red}</span> / <span className="text-orange-500">{m.orange}</span> / <span className="text-emerald-600">{m.green}</span></span>} hint={`${m.notReported} not reported`} />
      <Kpi label="Checklist not submitted" value={m.ck.NOT} hint={`${m.ck.GRACE} in grace · ${m.ck.AFTER} after grace time`} />
      <Kpi label="10:01 / 10:31 alerts" value={`${m.stage1} / ${m.stage2}`} />
      <Kpi label="Open follow-ups" value={m.followupsOpen} />
    </div>
  );
}

/** First page: every MRP with its vendor and part update counts, pies, and a link to its analytics. */
async function MrpList({ date }: { date: string }) {
  const [c, reports] = await Promise.all([
    consolidatedCoverage(date),
    prisma.report_snapshot.findMany({ where: { report_type: "MRP_DAILY", report_date: new Date(date) }, select: { mrp_id: true, status: true }, orderBy: [{ version_no: "desc" }] }),
  ]);
  const statusOf = new Map<string, string>();
  for (const r of reports) if (r.mrp_id && !statusOf.has(r.mrp_id)) statusOf.set(r.mrp_id, r.status);
  const idOf = new Map(c.mrps.map((m) => [m.mrp_code, m.mrp_id]));
  const th = "px-3 py-2 text-xs font-semibold text-slate-600 whitespace-nowrap";
  const td = "px-3 py-2 tabular-nums";
  const red = (n: number) => <span className={n ? "font-semibold text-red-600" : ""}>{n}</span>;
  return (
    <div className="space-y-4">
      <Card title={`MRPs (${c.byMrp.length}) · FG coverage updates on ${fmtDate(date)}`}>
        <div className="overflow-x-auto">
          <table data-mrp-analytics-links className="min-w-full text-sm">
            <thead><tr className="border-b border-slate-200 bg-slate-50 text-left">
              <th className={th}>MRP code</th><th className={th}>MRP name</th>
              {["Vendors handled", "Vendors updated", "Vendors not updated", "Parts updated", "Parts not updated"].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}
              <th className={th}>Daily report</th><th className={th}></th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {c.byMrp.map((m) => {
                const st = statusOf.get(idOf.get(m.code) ?? "");
                return (
                  <tr key={m.code} data-mrp-row={m.code} data-mrp-counts>
                    <td className={`${td} font-semibold`}>{m.code}</td>
                    <td className={td}>{m.name}</td>
                    <td className={`${td} text-right`}>{m.assigned}{m.kdOnly > 0 && <span className="ml-1 text-xs text-slate-400">({m.kdOnly} KD only)</span>}</td>
                    <td className={`${td} text-right text-emerald-700`}>{m.updated}</td>
                    <td className={`${td} text-right`}>{red(m.vendors - m.updated)}</td>
                    <td className={`${td} text-right text-emerald-700`}>{m.partsUpdated}</td>
                    <td className={`${td} text-right`}>{red(m.parts - m.partsUpdated)}</td>
                    <td className={td}><Link href={`/chief/mrp-reports?mrp=${m.code}&date=${date}&view=report`}>{st ? <Badge tone={REPORT_TONE[st] ?? "grey"}>{st.replaceAll("_", " ").toLowerCase()}</Badge> : <Badge tone="red">not submitted</Badge>}</Link></td>
                    <td className={td}><Link href={`/chief/mrp-reports?mrp=${m.code}&date=${date}`} className="whitespace-nowrap rounded border border-brand-600 bg-brand-600 px-3 py-1 text-xs text-white hover:bg-brand-700">View analytics</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Parts updated by MRP">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {c.byMrp.map((m) => (
            <div key={m.code}>
              <div className="mb-1 text-sm font-medium text-slate-700">{m.code} · {m.name}</div>
              <PieChart title={`${m.code} parts`} unit="parts" slices={[
                { label: "Parts updated", value: m.partsUpdated, color: "#10b981" },
                { label: "Parts not updated", value: m.parts - m.partsUpdated, color: "#ef4444" },
              ]} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default async function Page({ searchParams }: PageProps<"/chief/mrp-reports">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const dept = await departmentDay(date);
  const mrp = dept.mrps.find((m) => m.mrp_code === sp.mrp);
  if (!mrp || sp.view !== "report") {
    return (
      <div className="space-y-4">
        <PageHeader title="Individual MRP Reports" subtitle={mrp ? `${mrp.mrp_code} · ${mrp.mrp_name} · analytics` : `Every MRP · ${fmtDate(date)} · choose an MRP to see its analytics`}
          actions={mrp ? undefined : <ExportButtons pdfHref={`/chief/pdf?kind=mrp-list&date=${date}`} pdfLabel="Download PDF" />} />
        {mrp ? <MrpAnalyticsView sp={sp} /> : (
          <>
            <FilterBar>
              <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
              <FilterField label="MRP"><select name="mrp" defaultValue="" className={inputCls}><option value="">All MRPs (list)</option>{dept.mrps.map((m) => <option key={m.mrp_id} value={m.mrp_code}>{m.mrp_code} · {m.mrp_name}</option>)}</select></FilterField>
            </FilterBar>
            <MrpList date={date} />
          </>
        )}
      </div>
    );
  }
  const shown = mrp ? dept.byMrp.filter((m) => m.mrpId === mrp.mrp_id) : dept.byMrp;
  const reports = await prisma.report_snapshot.findMany({
    where: { report_type: "MRP_DAILY", report_date: new Date(date), mrp_id: { in: shown.map((m) => m.mrpId) } },
    orderBy: [{ version_no: "desc" }],
  });
  const history = mrp ? await prisma.report_snapshot.findMany({
    where: { report_type: "MRP_DAILY", mrp_id: mrp.mrp_id, report_date: { gte: new Date(addDays(date, -13)), lte: new Date(date) } },
    orderBy: [{ report_date: "desc" }, { version_no: "desc" }],
  }) : [];
  const comments = await reportComments(reports.map((r) => r.report_id));

  return (
    <div className="space-y-4">
      <PageHeader title="Individual MRP Reports" subtitle={`${mrp ? `${mrp.mrp_code} · ${mrp.mrp_name}` : "Every MRP"} · ${fmtDate(date)}`} />
      <div className="flex gap-4 text-sm"><Link href={`/chief/mrp-reports?date=${date}`} className="text-brand-600 hover:underline">← All MRPs</Link><Link href={`/chief/mrp-reports?mrp=${mrp.mrp_code}&date=${date}`} className="text-brand-600 hover:underline">{mrp.mrp_code} analytics</Link></div>
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <input type="hidden" name="mrp" value={mrp.mrp_code} />
        <input type="hidden" name="view" value="report" />
      </FilterBar>

      {shown.map((m) => {
        const versions = reports.filter((r) => r.mrp_id === m.mrpId);
        const latest = versions[0];
        const saved = latest ? savedCoverage(latest.report_data) : null;
        const rows: VendorCoverageRow[] = saved ? saved.map((r) => ({ ...r, lastUpdated: r.lastUpdated ? new Date(r.lastUpdated) : null }))
          : dept.vendors.filter((v) => v.mrpCode === m.mrpCode);
        return (
          <Card key={m.mrpId} title={<span data-mrp-report={m.mrpCode}>{m.mrpCode} · {m.mrpName}</span>}
            actions={<div className="flex flex-wrap items-center gap-2"><Link href={`/chief/mrp-reports?mrp=${m.mrpCode}&date=${date}`} className="rounded border border-brand-600 bg-brand-600 px-3 py-1.5 text-sm text-white hover:bg-brand-700 print:hidden">View analytics</Link><ExportButtons csvHref={`/chief/export?kind=vendors&mrp=${m.mrpCode}&date=${date}`} label="vendor table" pdfHref={`/chief/pdf?kind=mrp-daily&mrp=${m.mrpCode}&date=${date}`} pdfLabel="Download PDF" /></div>}>
            <div className="space-y-3">
              {latest ? <ReportHeader r={latest} /> : (
                <p className="text-sm"><Badge tone="red">not submitted</Badge> <span className="text-slate-600">{m.mrpName} has not sent the {fmtDate(date)} report yet. Live figures are shown below.</span></p>
              )}
              {latest?.sdh_details && <div className="text-xs text-slate-500">SDH: {latest.sdh_details}</div>}
              {versions.length > 1 && <div className="text-xs text-slate-500">Earlier versions kept: {versions.slice(1).map((v) => `v${v.version_no} (${fmtDateTime(v.submitted_at)})`).join(", ")}</div>}
              <MrpStrip m={m} />
              <details open={!!mrp} className="rounded border border-slate-200 p-2">
                <summary className="cursor-pointer text-sm font-medium text-brand-700">{saved ? "Vendor stock coverage status report as sent by the MRP" : "Vendor stock coverage status (live)"} · {rows.length} vendors</summary>
                <div className="mt-3"><CoverageStatusReport rows={rows} date={date} linkBase={`/chief/consolidated`} /></div>
              </details>
              <CommentList items={comments.get(latest?.report_id ?? "")} />
              {latest && (latest.status === "SUBMITTED" || latest.status === "CORRECTED") && <ReviewForm id={latest.report_id} action={reviewReport} />}
            </div>
          </Card>
        );
      })}

      {mrp && (
        <Card title={`${mrp.mrp_code}: reports in the last 14 days`}>
          {history.length === 0 ? <p className="text-sm text-slate-400">No reports in this period.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {history.map((r) => (
                <li key={r.report_id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <Link className="font-mono text-xs text-brand-600 hover:underline" href={`/chief/mrp-reports?mrp=${mrp.mrp_code}&date=${r.report_date.toISOString().slice(0, 10)}&view=report`}>{r.report_code}</Link>
                  <span className="text-xs text-slate-500">{fmtDate(r.report_date)} · v{r.version_no} · sent {fmtDateTime(r.submitted_at)}</span>
                  <Badge tone={REPORT_TONE[r.status] ?? "grey"}>{r.status.replaceAll("_", " ").toLowerCase()}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

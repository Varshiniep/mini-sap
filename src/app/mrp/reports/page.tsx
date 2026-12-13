import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, FilterBar, FilterField, inputCls } from "@/components/ui";
import { CommentList, ReportHeader, reportComments } from "@/components/screens/reports";
import { CoverageStatusReport } from "@/components/screens/coverage-status-report";
import { vendorCoverageStatus, lastWorkingDay } from "@/lib/mrp-fg-coverage";
import { fmtDate, pickDate } from "@/lib/format";
import { SubmitReportForm } from "./submit-form";
import { ExportButtons } from "@/components/export-buttons";

export default async function Page({ searchParams }: PageProps<"/mrp/reports">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, await lastWorkingDay(today));
  const { ids } = await scopedVendors(s);
  const [mrp, rows, reports] = await Promise.all([
    s.mrpId ? prisma.mrp.findUnique({ where: { mrp_id: s.mrpId } }) : null,
    vendorCoverageStatus(ids, date),
    prisma.report_snapshot.findMany({ where: { report_type: "MRP_DAILY", mrp_id: s.mrpId ?? undefined }, orderBy: [{ report_date: "desc" }, { version_no: "desc" }], take: 20 }),
  ]);
  const comments = await reportComments(reports.map((r) => r.report_id));
  const todays = reports.filter((r) => r.report_date.toISOString().slice(0, 10) === today).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Daily Report" subtitle={`Vendor stock coverage status on ${fmtDate(date)} · MRP: ${mrp?.mrp_name ?? s.fullName}`}
        actions={<ExportButtons pdfHref={`/mrp/reports/pdf?date=${date}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
      </FilterBar>
      <CoverageStatusReport rows={rows} date={date} linkBase="/mrp/fg-monitoring" />
      {date === today && (
        <Card title="Send today's report to the Chief MRP">
          <SubmitReportForm existing={todays} />
        </Card>
      )}
      <Card title="Reports sent to the Chief MRP">
        <ul className="space-y-3">
          {reports.length === 0 && <li className="text-sm text-slate-400">No reports yet.</li>}
          {reports.map((r) => (
            <li key={r.report_id} className="rounded border border-slate-100 p-3">
              <ReportHeader r={r} />
              {r.sdh_details && <div className="mt-1 text-xs text-slate-500">{r.sdh_details}</div>}
              <CommentList items={comments.get(r.report_id)} />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

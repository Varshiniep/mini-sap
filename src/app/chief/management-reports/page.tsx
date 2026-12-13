import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { PageHeader, Card, Badge, FilterBar, FilterField, Note, inputCls } from "@/components/ui";
import { ExportButtons } from "@/components/export-buttons";
import { ManagementReportView } from "@/components/screens/management-report";
import { managementReport, type ManagementReport } from "@/lib/chief-management";
import { fmtDate, fmtDateTime, pickDate, qs } from "@/lib/format";
import { generateManagementReport } from "../actions";

/** Day-wise management report (sections A to L): live preview, stored versions, PDF and Excel. */
export default async function Page({ searchParams }: PageProps<"/chief/management-reports">) {
  await requireRole("CHIEF_MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const date = pickDate(sp.date, today);
  const versions = await prisma.report_snapshot.findMany({ where: { report_type: "MANAGEMENT_DAILY", report_date: new Date(date) }, orderBy: { version_no: "desc" } });
  const stored = (sp.report ? versions.find((v) => v.report_id === sp.report) : undefined) ?? (sp.live ? undefined : versions[0]);
  const report: ManagementReport = (stored?.report_data as ManagementReport | null) ?? (await managementReport(date, "Not stored yet (live preview)"));
  const csvHref = `/chief/export${qs({ date }, { kind: "management", report: stored?.report_id })}`;
  return (
    <div className="space-y-4">
      <PageHeader title="Day-wise Management Reports" subtitle={`${fmtDate(date)} · ${stored ? `${stored.report_code} (version ${stored.version_no})` : "live preview"}`}
        actions={<ExportButtons csvHref={csvHref} label="management report" pdfHref={`/chief/pdf${qs({ date }, { kind: "management", report: stored?.report_id })}`} pdfLabel="Download PDF" />} />
      <FilterBar>
        <FilterField label="Report date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
      </FilterBar>
      <Card title="Versions for this day">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link href={`/chief/management-reports${qs({ date }, { live: "1" })}`} className={`rounded border px-2 py-1 ${!stored ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>Live preview</Link>
          {versions.map((v) => (
            <Link key={v.report_id} href={`/chief/management-reports${qs({ date }, { report: v.report_id })}`} className={`rounded border px-2 py-1 ${stored?.report_id === v.report_id ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
              {v.report_code} <span className="text-xs opacity-75">{fmtDateTime(v.submitted_at ?? v.generated_at)}</span>
            </Link>
          ))}
          {versions.length === 0 && <Badge tone="yellow">no stored report for this day yet</Badge>}
        </div>
        <form action={generateManagementReport} className="mt-3 flex flex-wrap items-end gap-2" data-export>
          <input type="hidden" name="date" value={date} />
          <label className="flex flex-col text-xs text-slate-600">Your remarks for the conclusion (optional)
            <textarea name="remarks" maxLength={2000} rows={2} className={`${inputCls} w-[32rem] max-w-full`} />
          </label>
          <button className="rounded bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">{versions.length ? "Generate a new version" : "Generate and store report"}</button>
        </form>
      </Card>
      {!stored && <Note>This is a live preview built from the current data. Generate the report to store it in the archive; stored versions do not change.</Note>}
      <ManagementReportView r={report} />
    </div>
  );
}

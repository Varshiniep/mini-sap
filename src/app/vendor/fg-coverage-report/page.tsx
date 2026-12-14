import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { lateness } from "@/lib/submissions";
import { coverageReportRows, vendorLocation } from "@/lib/coverage-report";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate, fmtDateTime, pickDate } from "@/lib/format";
import { EntryFilters, PastDay, plantOf } from "@/components/entry-filters";
import { submitCoverageReport } from "./actions";
import { ReportTable, type ReportTableRow } from "./report-table";

const IST = "Asia/Kolkata";

export default async function Page({ searchParams }: PageProps<"/vendor/fg-coverage-report">) {
  const s = await requireRole("VENDOR");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const picked = pickDate(sp.date, today);
  const date = picked > today ? today : picked;
  const isToday = date === today;
  const plant = plantOf(sp);
  const [rows, loc, late] = await Promise.all([
    coverageReportRows(s.vendorId!, date),
    vendorLocation(s.vendorId!),
    lateness(s.vendorId!, "FG_COVERAGE", date),
  ]);
  const dueLabel = late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined;
  const plants = [...new Set(rows.map((r) => r.plantCode))].sort();
  const tableRows: ReportTableRow[] = rows.filter((r) => !plant || r.plantCode === plant).map((r) => {
    const at = r.savedAt ? new Date(r.savedAt) : null;
    return {
      allocationId: r.allocationId,
      materialNumber: r.materialNumber,
      materialName: r.materialName,
      plantCode: r.plantCode,
      department: r.department,
      values: r.values,
      coverageDays: r.coverageDays,
      threeDay: r.threeDay,
      threeParts: r.threeParts,
      plan: r.plan,
      updatedOn: at ? at.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }) : null,
      updatedTime: at ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: IST }) : null,
    };
  });
  // Remount after each save so the table shows what was saved.
  const version = rows.map((r) => r.savedAt ?? "").join("|");

  return (
    <div className="space-y-4">
      <PageHeader title="FG Stock Coverage Report" actions={<span className="text-sm text-slate-500" data-report-date>Reporting date {fmtDate(date)}</span>} />
      {isToday && late.late && <Note>The due time has passed and you have not sent this update today, so a delay reason is required.</Note>}
      <EntryFilters date={date} today={today} plants={plants} plant={plant} />
      {rows.length === 0 || !loc ? <Note>No FG materials are allocated to you.</Note> : !isToday ? (
        <PastDay><ReportTable key={`${date}${version}`} rows={tableRows} loc={loc} /></PastDay>
      ) : (
        <SubmitForm action={submitCoverageReport} late={late.late} dueLabel={dueLabel} submitLabel="Submit coverage report">
          <ReportTable key={version} rows={tableRows} loc={loc} />
        </SubmitForm>
      )}
    </div>
  );
}

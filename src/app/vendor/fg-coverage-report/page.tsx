import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { lateness } from "@/lib/submissions";
import { coverageReportRows, vendorLocation } from "@/lib/coverage-report";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { submitCoverageReport } from "./actions";
import { ReportTable, type ReportTableRow } from "./report-table";

const IST = "Asia/Kolkata";

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [rows, loc, late] = await Promise.all([
    coverageReportRows(s.vendorId!, date),
    vendorLocation(s.vendorId!),
    lateness(s.vendorId!, "FG_COVERAGE", date),
  ]);
  const dueLabel = late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined;
  const tableRows: ReportTableRow[] = rows.map((r) => {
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
      plan: r.plan,
      planAll: r.planAll,
      updatedOn: at ? at.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }) : null,
      updatedTime: at ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: IST }) : null,
    };
  });
  // Remount after each save so the table shows what was saved.
  const version = rows.map((r) => r.savedAt ?? "").join("|");

  return (
    <div className="space-y-4">
      <PageHeader title="FG Stock Coverage Report" subtitle={`Reporting date ${fmtDate(date)} · location and category come from your vendor profile`} />
      {late.late && <Note>The due time has passed and you have not sent this update today, so a delay reason is required.</Note>}
      {rows.length === 0 || !loc ? <Note>No FG materials are allocated to you.</Note> : (
        <SubmitForm action={submitCoverageReport} late={late.late} dueLabel={dueLabel} submitLabel="Submit coverage report">
          <Note>
            For each material enter the total stock, the sub-part stock and the T1 vendor stock. Coverage days (D+N) work themselves out from the total stock against the production plan.
            Updated on fills in by itself when you save, and the tick appears when every box in the row is filled. Leave a whole row blank to skip it.
          </Note>
          <ReportTable key={version} rows={tableRows} loc={loc} />
        </SubmitForm>
      )}
    </div>
  );
}

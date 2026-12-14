import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { lateness } from "@/lib/submissions";
import { fgDetailRows, FG_DAYS } from "@/lib/fg-details";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { submitFgStockDetails } from "./actions";
import { FgTable, type FgTableRow } from "./fg-table";

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
  const [rows, ...late] = await Promise.all([
    fgDetailRows(s.vendorId!, date),
    lateness(s.vendorId!, "FG_STOCK", date),
    lateness(s.vendorId!, "FG_COVERAGE", date),
    lateness(s.vendorId!, "ROLLING_PLAN", date),
  ]);
  const isLate = late.some((l) => l.late);
  const dueAt = late.find((l) => l.dueAt)?.dueAt;
  const dueLabel = dueAt ? `${fmtDateTime(dueAt).split(", ")[1]} due time` : undefined;

  const tableRows: FgTableRow[] = rows.map((r) => ({
    allocationId: r.allocationId,
    plantCode: r.plantCode,
    shopName: r.shopName,
    materialNumber: r.materialNumber,
    materialName: r.materialName,
    plan: r.plan,
    threeDay: r.threeDay,
    fourHour: r.fourHour,
    stock: r.stock,
    cover: r.cover,
    remarks: r.remarks,
    coverDays: r.coverDays,
    createdLabel: r.createdAt ? fmtDateTime(r.createdAt) : null,
    changedLabel: r.changedAt ? fmtDateTime(r.changedAt) : null,
  }));
  // Remount the table after each save so it shows the saved values.
  const version = rows.map((r) => `${r.createdAt ?? ""}${r.changedAt ?? ""}`).join("|");

  return (
    <div className="space-y-4">
      <PageHeader title="FG Stock Details" subtitle={`Reporting date ${fmtDate(date)} · plan figures come from the production plan and cannot be changed here`} />
      {isLate && <Note>The due time has passed and you have not sent this update today, so a delay reason is required.</Note>}
      {rows.length === 0 ? <Note>No FG materials are allocated to you.</Note> : (
        <SubmitForm action={submitFgStockDetails} late={isLate} dueLabel={dueLabel} submitLabel="Submit FG stock details">
          <Note>
            Enter your stock and the quantity you can supply for each day from D+0 to D+{FG_DAYS - 1}. The small grey figure under each box is the plan requirement. Stock coverage days (D+N) work themselves out from your supply against the production plan.
            If you enter less than the requirement, the box turns red and a remark is needed for that day before you can submit.
            Created on and Changed on fill in by themselves when you save. The tick at the end of a row appears by itself when every box in the row is filled. Leave a whole row blank to skip it.
          </Note>
          <FgTable key={version} rows={tableRows} date={fmtDate(date)} days={FG_DAYS} />
        </SubmitForm>
      )}
    </div>
  );
}

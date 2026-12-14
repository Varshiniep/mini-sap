import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { lateness } from "@/lib/submissions";
import { fgDetailRows, FG_DAYS } from "@/lib/fg-details";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate, fmtDateTime, pickDate } from "@/lib/format";
import { EntryFilters, PastDay, plantOf } from "@/components/entry-filters";
import { submitFgStockDetails } from "./actions";
import { FgTable, type FgTableRow } from "./fg-table";

export default async function Page({ searchParams }: PageProps<"/vendor/fg-stock">) {
  const s = await requireRole("VENDOR");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const picked = pickDate(sp.date, today);
  const date = picked > today ? today : picked;
  const isToday = date === today;
  const plant = plantOf(sp);
  const [rows, ...late] = await Promise.all([
    fgDetailRows(s.vendorId!, date),
    lateness(s.vendorId!, "FG_STOCK", date),
    lateness(s.vendorId!, "FG_COVERAGE", date),
    lateness(s.vendorId!, "ROLLING_PLAN", date),
  ]);
  const plants = [...new Set(rows.map((r) => r.plantCode))].sort();
  const isLate = isToday && late.some((l) => l.late);
  const dueAt = late.find((l) => l.dueAt)?.dueAt;
  const dueLabel = dueAt ? `${fmtDateTime(dueAt).split(", ")[1]} due time` : undefined;

  const tableRows: FgTableRow[] = rows.filter((r) => !plant || r.plantCode === plant).map((r) => ({
    allocationId: r.allocationId,
    plantCode: r.plantCode,
    shopName: r.shopName,
    materialNumber: r.materialNumber,
    materialName: r.materialName,
    plan: r.plan,
    threeDay: r.threeDay,
    threeParts: r.threeParts,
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
      <PageHeader title="FG Stock Details" actions={<span className="text-sm text-slate-500" data-report-date>Reporting date {fmtDate(date)}</span>} />
      {isLate && <Note>The due time has passed and you have not sent this update today, so a delay reason is required.</Note>}
      <EntryFilters date={date} today={today} plants={plants} plant={plant} />
      {rows.length === 0 ? <Note>No FG materials are allocated to you.</Note> : !isToday ? (
        <PastDay><FgTable key={`${date}${version}`} rows={tableRows} date={fmtDate(date)} days={FG_DAYS} /></PastDay>
      ) : (
        <SubmitForm action={submitFgStockDetails} late={isLate} dueLabel={dueLabel} submitLabel="Submit FG stock details">
          <FgTable key={version} rows={tableRows} date={fmtDate(date)} days={FG_DAYS} />
        </SubmitForm>
      )}
    </div>
  );
}

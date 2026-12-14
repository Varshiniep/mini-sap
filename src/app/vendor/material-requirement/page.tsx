import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { matReqRows, REQ_DAYS } from "@/lib/mat-req-plan";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate, pickDate } from "@/lib/format";
import { EntryFilters, PastDay } from "@/components/entry-filters";
import { submitMatReqPlan } from "./actions";
import { ReqTable, type ReqTableRow } from "./req-table";

const IST = "Asia/Kolkata";
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export default async function Page({ searchParams }: PageProps<"/vendor/material-requirement">) {
  const s = await requireRole("VENDOR");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const picked = pickDate(sp.date, today);
  const date = picked > today ? today : picked;
  const isToday = date === today;
  const rows = await matReqRows(s.vendorId!, date);
  const start = new Date(`${date}T00:00:00Z`);
  const dates = Array.from({ length: REQ_DAYS }, (_, k) => {
    const d = new Date(start); d.setUTCDate(d.getUTCDate() + k);
    return dm(d.toISOString().slice(0, 10));
  });
  const tableRows: ReqTableRow[] = rows.map((r) => {
    const at = r.savedAt ? new Date(r.savedAt) : null;
    return {
      ...r,
      // Prefill from today's saved values, otherwise from the production plan.
      required: r.required ?? r.plan,
      updatedOn: at ? at.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: IST }) : null,
      updatedTime: at ? at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: IST }) : null,
    };
  });
  const version = rows.map((r) => r.savedAt ?? "").join("|");

  return (
    <div className="space-y-4">
      <PageHeader title="Daily Material Requirement Plan" actions={<span className="text-sm text-slate-500" data-report-date>Reporting date {fmtDate(date)}</span>} />
      <EntryFilters date={date} today={today} />
      {rows.length === 0 ? <Note>No materials are allocated to you.</Note> : !isToday ? (
        <PastDay><ReqTable key={`${date}${version}`} rows={tableRows} dates={dates} /></PastDay>
      ) : (
        <SubmitForm action={submitMatReqPlan} late={false} submitLabel="Submit requirement plan">
          <ReqTable key={version} rows={tableRows} dates={dates} />
        </SubmitForm>
      )}
    </div>
  );
}

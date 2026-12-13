import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { matReqRows, REQ_DAYS } from "@/lib/mat-req-plan";
import { SubmitForm } from "@/components/submit-form";
import { PageHeader, Note } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { submitMatReqPlan } from "./actions";
import { ReqTable, type ReqTableRow } from "./req-table";

const IST = "Asia/Kolkata";
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export default async function Page() {
  const s = await requireRole("VENDOR");
  const date = businessToday();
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
      <PageHeader title="Daily Material Requirement Plan" subtitle={`Reporting date ${fmtDate(date)} · required quantity for D to D+14`} />
      {rows.length === 0 ? <Note>No materials are allocated to you.</Note> : (
        <SubmitForm action={submitMatReqPlan} late={false} submitLabel="Submit requirement plan">
          <Note>
            Enter the closing stock of yesterday and the WIP quantity. The required quantity for each day is filled in from the production plan; change it where needed.
            3-Day Plan = Closing Stock (Yesterday) + WIP + D + D+1 + D+2, and works itself out as you type.
            Works like Excel: Enter or the arrow keys move between cells, and you can paste a block copied from Excel.
          </Note>
          <ReqTable key={version} rows={tableRows} dates={dates} />
        </SubmitForm>
      )}
    </div>
  );
}

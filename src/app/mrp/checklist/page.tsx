import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { businessToday, scopedVendors } from "@/lib/scope";
import { PageHeader, Card, Kpi, FilterBar, FilterField, VendorSelect, Badge, inputCls } from "@/components/ui";
import { ChecklistHistory14, checklistHistory14, checklistResponses, ResponseTable } from "@/components/screens/checklist";
import { fmtDate, pickDate, isoDate } from "@/lib/format";
import { prisma } from "@/lib/db";
import { ChecklistTimer } from "./timer";
import { checklistOffsetMs } from "@/lib/checklist-clock";

type Bucket = "ON_TIME" | "GRACE" | "AFTER" | "NOT";
const bucket = (st: string | null | undefined): Bucket =>
  st === "COMPLETED_ON_TIME" ? "ON_TIME" : st === "COMPLETED_IN_GRACE" ? "GRACE" : st === "COMPLETED_AFTER_GRACE" || st === "COMPLETED_LATE" ? "AFTER" : "NOT";
const LABEL: Record<Bucket, string> = { ON_TIME: "On time (by 10:00)", GRACE: "In grace (10:01–10:30)", AFTER: "After grace time", NOT: "Not submitted" };
const TONE: Record<Bucket, string> = { ON_TIME: "green", GRACE: "yellow", AFTER: "orange", NOT: "red" };

function hhmm(t: Date | string | null) {
  if (!t) return "—";
  if (typeof t === "string") return t.slice(0, 5);
  return t.toISOString().slice(11, 16);
}

export default async function Page({ searchParams }: PageProps<"/mrp/checklist">) {
  const s = await requireRole("MRP");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const { vendors, ids, code } = await scopedVendors(s, sp.vendor);
  const date = pickDate(sp.date, today);
  const dayRows = (await checklistHistory14(ids, date)).filter((r) => isoDate(r.reporting_date) === date);
  const byVendor = new Map(dayRows.map((r) => [r.vendor_id, r]));
  const shown = vendors.filter((v) => ids.includes(v.vendor_id));
  const status = shown.map((v) => {
    const r = byVendor.get(v.vendor_id);
    return { ...v, bucket: bucket(r?.checklist_status), time: r ? hhmm(r.submitted_time_ist) : "—", reason: r?.delay_reason ?? null };
  });
  const count = (b: Bucket) => status.filter((x) => x.bucket === b).length;
  const detail = code && ids[0] ? await checklistResponses(ids[0], date) : null;

  // Today's 10:00 / 10:01 / 10:31 times from the compliance policy, and the alert e-mail status per vendor.
  const [policy, alerts] = await Promise.all([
    prisma.$queryRaw<{ due_at: Date; s1_at: Date; s2_at: Date }[]>`
      SELECT compliance.fn_business_ts(${date}::date, p.due_time, p.business_timezone) AS due_at,
             compliance.fn_business_ts(${date}::date, p.stage1_time, p.business_timezone) AS s1_at,
             compliance.fn_business_ts(${date}::date, p.stage2_time, p.business_timezone) AS s2_at
      FROM compliance.fn_policy_for(${date}::date) p`,
    prisma.$queryRaw<{ vendor_id: string; stage: number; delivery_status: string; sent_at: Date | null; error_message: string | null }[]>`
      SELECT DISTINCT ON (d.vendor_id) d.vendor_id, e.stage, r.delivery_status, r.sent_at, r.error_message
      FROM compliance.escalation_event e
      JOIN compliance.vendor_daily_compliance d ON d.vendor_daily_compliance_id = e.vendor_daily_compliance_id
      JOIN compliance.escalation_recipient r ON r.escalation_event_id = e.escalation_event_id AND r.channel = 'EMAIL'
      WHERE d.reporting_date = ${date}::date AND d.vendor_id = ANY(${ids}::uuid[])
      ORDER BY d.vendor_id, e.stage DESC`,
  ]);
  const alertBy = new Map(alerts.map((a) => [a.vendor_id, a]));
  const ist = (t: Date) => t.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
  const alertText = (vendorId: string) => {
    const a = alertBy.get(vendorId);
    if (!a) return "—";
    const what = a.stage === 1 ? "10:01 alert" : "10:31 escalation";
    if (a.delivery_status === "SENT") return `${what} e-mailed ${a.sent_at ? ist(a.sent_at) : ""}`.trim();
    if (a.delivery_status === "PENDING") return `${what} e-mail queued`;
    return a.error_message?.startsWith("Not sent:") ? `${what}: submitted before e-mail` : `${what} e-mail failed`;
  };
  const p0 = policy[0];
  // Demo mode shows the timer at the demo time (see checklist-clock); normally the offset is 0.
  const offsetMs = date === today ? await checklistOffsetMs(today) : 0;
  const showTimer = date === today && p0;   // HMI works every day, Sundays included
  const alerted = status.filter((v) => v.bucket === "NOT" && alertBy.has(v.vendor_id));

  return (
    <div className="space-y-4">
      <PageHeader title="Daily Checklist Monitoring" subtitle={`15-point daily checklist · your assigned vendors · ${fmtDate(date)}`} actions={<Link href="/mrp/alerts" className="text-sm text-brand-600 hover:underline">My checklist alerts</Link>} />
      <FilterBar>
        <FilterField label="Date"><input type="date" name="date" defaultValue={date} max={today} className={inputCls} /></FilterField>
        <FilterField label="Vendor"><VendorSelect vendors={vendors} value={code} /></FilterField>
      </FilterBar>
      {showTimer && <ChecklistTimer dueAt={p0.due_at.toISOString()} stage1At={p0.s1_at.toISOString()} stage2At={p0.s2_at.toISOString()} pending={count("NOT")} offsetMs={offsetMs} />}
      {alerted.length > 0 && (
        <div data-checklist-alert role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span className="font-semibold">Checklist alert:</span> {alerted.length} vendor{alerted.length === 1 ? " has" : "s have"} not submitted the {fmtDate(date)} checklist and {alerted.length === 1 ? "was" : "were"} sent the alert e-mail:{" "}
          {alerted.map((v) => v.vendor_code).join(", ")}. <Link href="/mrp/alerts" className="font-medium underline">Open Alerts &amp; Escalations</Link>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label={LABEL.ON_TIME} value={count("ON_TIME")} />
        <Kpi label={LABEL.GRACE} value={count("GRACE")} />
        <Kpi label={LABEL.AFTER} value={count("AFTER")} />
        <Kpi label={LABEL.NOT} value={count("NOT")} />
      </div>
      <Card title={`${date === today ? "Today's" : "Day"} status – ${fmtDate(date)}`}>
        <div className="overflow-x-auto">
          <table data-today-status className="w-full border-collapse text-sm">
            <thead>
              <tr>{["S.No", "Vendor Code", "Vendor Name", "Status", "Submitted (IST)", "Delay Reason", "Alert e-mail"].map((h) => <th key={h} className="border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold text-slate-700">{h}</th>)}</tr>
            </thead>
            <tbody>
              {status.length === 0 && <tr><td colSpan={7} className="border border-slate-200 px-2 py-1">No vendors.</td></tr>}
              {status.map((v, i) => (
                <tr key={v.vendor_id} data-vendor={v.vendor_code} data-bucket={v.bucket}>
                  <td className="border border-slate-200 px-2 py-1">{i + 1}</td>
                  <td className="border border-slate-200 px-2 py-1"><Link className="font-medium text-brand-600 hover:underline" href={`/mrp/checklist?vendor=${v.vendor_code}&date=${date}`}>{v.vendor_code}</Link></td>
                  <td className="border border-slate-200 px-2 py-1">{v.vendor_name}</td>
                  <td className="border border-slate-200 px-2 py-1"><Badge tone={TONE[v.bucket]}>{LABEL[v.bucket]}</Badge></td>
                  <td className="border border-slate-200 px-2 py-1">{v.time}</td>
                  <td className="border border-slate-200 px-2 py-1">{v.reason ?? "—"}</td>
                  <td className="border border-slate-200 px-2 py-1 whitespace-nowrap">{alertText(v.vendor_id)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {detail && <Card title={`${code}: checklist answers on ${fmtDate(date)}`}><ResponseTable rows={detail} /></Card>}
      <Card title="Last 14 days history">
        <ChecklistHistory14 vendorIds={ids} linkBase="/mrp/checklist" />
      </Card>
    </div>
  );
}

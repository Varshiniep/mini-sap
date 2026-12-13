import Link from "next/link";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { Badge, DataTable, Dot } from "@/components/ui";
import { fmtDate, fmtDateTime, isoDate } from "@/lib/format";
import { CHECKLIST_STATUS_LABEL, checklistTone } from "@/lib/checklist";

export type History14Row = {
  vendor_id: string; vendor_code: string; mrp_id: string | null; reporting_date: Date; checklist_status: string | null;
  submitted_time_ist: Date | string | null; delay_reason: string | null; stage1_sent: boolean; stage2_sent: boolean;
  alert_resolved_at: Date | null; red_points: number | null; yellow_points: number | null; red_point_codes: string | null;
};

function hhmm(t: Date | string | null) {
  if (!t) return "";
  if (typeof t === "string") return t.slice(0, 5);
  return t.toISOString().slice(11, 16);
}

export function ChecklistStatusBadge({ status }: { status: string | null | undefined }) {
  const s = status ?? "PENDING";
  return <Badge tone={checklistTone(s)}>{CHECKLIST_STATUS_LABEL[s] ?? s.toLowerCase()}</Badge>;
}

/** 14-day checklist tracking (reporting.fn_checklist_compliance_history): which vendor went wrong, when. */
export async function checklistHistory14(vendorIds: string[] | null, asOf = businessToday()) {
  if (vendorIds && vendorIds.length === 0) return [];
  const rows = await prisma.$queryRaw<History14Row[]>`
    SELECT * FROM reporting.fn_checklist_compliance_history(${asOf}::date)
    WHERE (${vendorIds === null} OR vendor_id = ANY(${vendorIds ?? []}::uuid[]))
    ORDER BY reporting_date DESC, vendor_code`;
  return rows;
}

export async function ChecklistHistory14({ vendorIds, showVendor = true, linkBase }: { vendorIds: string[] | null; showVendor?: boolean; linkBase?: string }) {
  const rows = await checklistHistory14(vendorIds);
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.vendor_id + isoDate(r.reporting_date)}
      empty="No checklist days in the last 14 days."
      columns={[
        { key: "d", header: "Date", cell: (r) => fmtDate(r.reporting_date) },
        ...(showVendor ? [{ key: "v", header: "Vendor", cell: (r: History14Row) => linkBase ? <Link className="font-medium text-brand-600 hover:underline" href={`${linkBase}?vendor=${r.vendor_code}&date=${isoDate(r.reporting_date)}`}>{r.vendor_code}</Link> : r.vendor_code }] : []),
        { key: "s", header: "Checklist", cell: (r) => <ChecklistStatusBadge status={r.checklist_status} /> },
        { key: "t", header: "Submitted (IST)", cell: (r) => hhmm(r.submitted_time_ist) },
        { key: "a1", header: "10:01 alert", cell: (r) => r.stage1_sent ? <Badge tone="yellow">sent</Badge> : <span className="text-slate-300">-</span> },
        { key: "a2", header: "10:31 alert", cell: (r) => r.stage2_sent ? <Badge tone="red">sent</Badge> : <span className="text-slate-300">-</span> },
        { key: "res", header: "Alert closed", cell: (r) => r.alert_resolved_at ? <Badge tone="green">vendor submitted {fmtDateTime(r.alert_resolved_at).split(", ")[1]}</Badge> : (r.stage1_sent ? <Badge tone="red">open</Badge> : "") },
        { key: "rp", header: "Red points", cell: (r) => r.red_points ? <span className="flex items-center gap-1"><Dot colour="RED" />{r.red_points} <span className="text-xs text-slate-500">{r.red_point_codes}</span></span> : <span className="text-slate-300">0</span> },
        { key: "yp", header: "Yellow", align: "right", cell: (r) => r.yellow_points || "" },
        { key: "why", header: "Delay remark", cell: (r) => <span className="block max-w-72 truncate" title={r.delay_reason ?? ""}>{r.delay_reason}</span> },
      ]}
    />
  );
}

export type AlertRow = {
  notification_id: string; recipient_role: string; stage: number; title: string; message: string | null; reporting_date: Date;
  vendor_id: string; vendor_code: string; alerted_at: Date; alert_status: string; resolved_at: Date | null; read_at: Date | null;
  alert_colour: string; alert_text: string;
};

/** The signed-in user's checklist alerts: red while open, green once the vendor submits. */
export async function checklistAlerts(userId: string, opts: { from?: string; to?: string; open?: boolean; vendorIds?: string[] | null } = {}) {
  const to = opts.to ?? businessToday();
  const from = opts.from ?? isoDate(new Date(Date.parse(to) - 13 * 86400000));
  const v = opts.vendorIds ?? null;
  return prisma.$queryRaw<AlertRow[]>`
    SELECT notification_id, recipient_role, stage, title, message, reporting_date, vendor_id, vendor_code, alerted_at,
           alert_status, resolved_at, read_at, alert_colour, alert_text
    FROM reporting.vw_checklist_alert
    WHERE user_id = ${userId}::uuid AND reporting_date BETWEEN ${from}::date AND ${to}::date
      AND (${!opts.open} OR alert_status = 'OPEN')
      AND (${v === null} OR vendor_id = ANY(${v ?? []}::uuid[]))
    ORDER BY alerted_at DESC
    LIMIT 500`;
}

export function AlertList({ rows, markReadAction }: { rows: AlertRow[]; markReadAction?: (fd: FormData) => Promise<void> }) {
  return (
    <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
      {rows.length === 0 && <li className="p-6 text-center text-sm text-slate-400">No checklist alerts.</li>}
      {rows.map((a) => (
        <li key={a.notification_id} className={`flex items-start gap-3 border-l-4 p-3 ${a.alert_colour === "GREEN" ? "border-l-emerald-500" : "border-l-red-600 bg-red-50/40"}`}>
          <Dot colour={a.alert_colour} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
              {a.title}
              <Badge tone={a.stage === 2 ? "red" : "yellow"}>{a.stage === 2 ? "10:31 escalation" : "10:01 alert"}</Badge>
              <Badge tone={a.alert_colour === "GREEN" ? "green" : "red"}>{a.alert_text}</Badge>
            </div>
            <div className="mt-0.5 text-xs text-slate-500">
              {a.vendor_code} · reporting date {fmtDate(a.reporting_date)} · alerted {fmtDateTime(a.alerted_at)}
              {a.read_at && ` · read ${fmtDateTime(a.read_at)}`}
            </div>
          </div>
          {markReadAction && !a.read_at && (
            <form action={markReadAction}><input type="hidden" name="id" value={a.notification_id} /><button className="text-xs text-brand-600 hover:underline">Mark read</button></form>
          )}
        </li>
      ))}
    </ul>
  );
}

export type ResponseRow = {
  parameter_code: string; sequence_no: number; category: string | null; parameter_name: string | null; factor_label: string | null;
  response_display: string | null; norm_indicator: string | null; remarks: string | null; submitted_at: Date; version_no: number;
  is_late: boolean; delay_reason: string | null;
};

/** One vendor's latest checklist answers for a day, with the red / yellow / green norm indicator. */
export async function checklistResponses(vendorId: string, date: string) {
  return prisma.$queryRaw<ResponseRow[]>`
    SELECT parameter_code, sequence_no, category, parameter_name, factor_label, response_display, norm_indicator, remarks,
           submitted_at, version_no, is_late, delay_reason
    FROM reporting.fact_checklist_response
    WHERE vendor_id = ${vendorId}::uuid AND reporting_date = ${date}::date AND is_latest_of_day
    ORDER BY sequence_no`;
}

export function ResponseTable({ rows }: { rows: ResponseRow[] }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.parameter_code}
      empty="No checklist submitted for this day."
      columns={[
        { key: "n", header: "#", cell: (r) => r.sequence_no },
        { key: "c", header: "Category", cell: (r) => r.category },
        { key: "p", header: "Parameter", cell: (r) => r.parameter_name },
        { key: "f", header: "Factor", cell: (r) => <span className="text-xs text-slate-500">{r.factor_label}</span> },
        { key: "a", header: "Answer", cell: (r) => r.response_display },
        { key: "i", header: "Norm", cell: (r) => r.norm_indicator ? <span className="flex items-center gap-1"><Dot colour={r.norm_indicator} /></span> : <span className="text-xs text-slate-300">no norm</span> },
        { key: "r", header: "Remarks", cell: (r) => r.remarks },
      ]}
    />
  );
}

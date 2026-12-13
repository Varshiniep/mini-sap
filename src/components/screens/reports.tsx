import { prisma } from "@/lib/db";
import { Badge, HeatBadge } from "@/components/ui";
import { readSummary } from "@/lib/reports";
import { fmtDate, fmtDateTime } from "@/lib/format";

export const REPORT_TONE: Record<string, string> = { DRAFT: "grey", SUBMITTED: "blue", REVIEWED: "green", CLARIFICATION_REQUESTED: "red", CORRECTED: "yellow" };

export function SummaryView({ data }: { data: unknown }) {
  const s = readSummary(data);
  if (s.legacy) {
    return <p className="text-sm text-slate-600">Vendors {s.legacy.vendors ?? "-"} · missed {s.legacy.missed ?? "-"} · late {s.legacy.late ?? "-"}</p>;
  }
  if (!s.checklist) return <p className="text-sm text-slate-400">No figures.</p>;
  const item = (label: string, v: number | string, tone?: string) => (
    <div className="rounded border border-slate-100 px-3 py-2"><div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div><div className={`text-lg font-semibold ${tone ?? "text-slate-900"}`}>{v}</div></div>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {item("Vendors", s.vendors ?? 0)}
        {item("Checklist on time", s.checklist.on_time, "text-emerald-700")}
        {item("In grace", s.checklist.in_grace, "text-amber-700")}
        {item("After grace time", s.checklist.after_grace, "text-orange-700")}
        {item("Not submitted", s.checklist.missed, "text-red-700")}
        {item("Red points", s.red_points ?? 0)}
        {item("10:01 alerts", s.alerts?.stage1 ?? 0)}
        {item("10:31 escalations", s.alerts?.stage2 ?? 0)}
        {item("Alerts still open", s.alerts?.open ?? 0)}
        {item("Open follow-ups", s.followups_open ?? 0)}
      </div>
      {s.heatmap && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">Heatmap (worst per vendor):
          {["RED", "ORANGE", "YELLOW", "GREEN", "GREY"].map((c) => <HeatBadge key={c} colour={c}>{s.heatmap![c] ?? 0}</HeatBadge>)}
        </div>
      )}
      {s.lowest_coverage && s.lowest_coverage.length > 0 && (
        <div className="text-xs text-slate-600">Lowest FG coverage: {s.lowest_coverage.map((l) => `${l.vendor_code} ${l.days ?? "n/a"}d`).join(" · ")}</div>
      )}
    </div>
  );
}

export async function reportComments(reportIds: string[]) {
  if (!reportIds.length) return new Map<string, { comment_type: string; comment_text: string; created_at: Date; by: string | null }[]>();
  const rows = await prisma.$queryRaw<{ report_id: string; comment_type: string; comment_text: string; created_at: Date; by: string | null }[]>`
    SELECT c.report_id, c.comment_type, c.comment_text, c.created_at, u.full_name AS by
    FROM analytics.report_comment c LEFT JOIN security.app_user u ON u.user_id = c.commented_by
    WHERE c.report_id = ANY(${reportIds}::uuid[]) ORDER BY c.created_at`;
  const m = new Map<string, typeof rows>();
  for (const r of rows) { if (!m.has(r.report_id)) m.set(r.report_id, []); m.get(r.report_id)!.push(r); }
  return m;
}

export function CommentList({ items }: { items?: { comment_type: string; comment_text: string; created_at: Date; by: string | null }[] }) {
  if (!items?.length) return null;
  return (
    <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs">
      {items.map((c, i) => (
        <li key={i}><Badge tone={c.comment_type === "CLARIFICATION_REQUEST" ? "red" : "blue"}>{c.comment_type.replaceAll("_", " ").toLowerCase()}</Badge> {c.comment_text} <span className="text-slate-400">· {c.by} {fmtDateTime(c.created_at)}</span></li>
      ))}
    </ul>
  );
}

export function ReportHeader({ r }: { r: { report_code: string; report_date: Date; version_no: number; status: string; submitted_at: Date | null; reviewed_at: Date | null } }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-mono text-xs">{r.report_code}</span>
      <span className="font-medium">{fmtDate(r.report_date)}</span>
      <span className="text-slate-500">v{r.version_no}</span>
      <Badge tone={REPORT_TONE[r.status] ?? "grey"}>{r.status.replaceAll("_", " ").toLowerCase()}</Badge>
      {r.submitted_at && <span className="text-xs text-slate-500">submitted {fmtDateTime(r.submitted_at)}</span>}
      {r.reviewed_at && <span className="text-xs text-slate-500">reviewed {fmtDateTime(r.reviewed_at)}</span>}
    </div>
  );
}

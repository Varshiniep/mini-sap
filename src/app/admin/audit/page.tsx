import { requireRole } from "@/lib/dal";
import { businessToday } from "@/lib/scope";
import { PageHeader, DataTable, FilterBar, FilterField, Pager, Kpi, Badge, Note, inputCls } from "@/components/ui";
import { pickDate, qs } from "@/lib/format";
import { activityLog, fmtStamp, CATEGORIES, CATEGORY_TONE, ROLES, RESULTS, type Category } from "@/lib/activity-log";

const PAGE = 100;
const RESULT_TONE: Record<string, string> = { OK: "green", FAILED: "red", LATE: "orange" };

export default async function Page({ searchParams }: PageProps<"/admin/audit">) {
  await requireRole("ADMIN");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const today = businessToday();
  const from = pickDate(sp.from, today);
  const toRaw = pickDate(sp.to, today);
  const to = toRaw < from ? from : toRaw;
  const page = Math.max(1, Number(sp.page) || 1);
  const filter = { from, to, category: sp.category && sp.category in CATEGORIES ? sp.category : "", role: sp.role ?? "", user: (sp.user ?? "").trim(), result: sp.result ?? "", q: (sp.q ?? "").trim() };
  const { rows, total, by } = await activityLog(filter, PAGE, (page - 1) * PAGE);
  const base = { ...sp, from, to };
  const link = (patch: Record<string, string | undefined>) => "/admin/audit" + qs(base, { ...patch, page: undefined });
  const exportHref = "/admin/audit/export" + qs({ ...filter }, {});
  const range = from === to ? from : `${from} to ${to}`;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Audit Logs"
        subtitle="Full activity trail, timestamped to the second (IST): who did what and when across the Vendor, MRP, Chief MRP, Planning and Admin portals, plus the system's alerts and e-mails."
        actions={<a href={exportHref} className="rounded border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-sm text-emerald-800 hover:bg-emerald-100" download>Download Excel (CSV)</a>}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Kpi label="All events" value={total.toLocaleString("en-IN")} hint={range} href={link({ category: undefined, result: undefined })} />
        <Kpi label="Logins" value={by("LOGIN", "OK")} hint={`${by("LOGIN", "FAILED")} failed / refused`} href={link({ category: "LOGIN", result: undefined })} />
        <Kpi label="Failed logins" value={by("LOGIN", "FAILED")} hint="wrong password, locked, no role" href={link({ category: "LOGIN", result: "FAILED" })} />
        <Kpi label="Vendor updates" value={by("SUBMISSION")} hint={`${by("SUBMISSION", "LATE")} late`} href={link({ category: "SUBMISSION", result: undefined })} />
        <Kpi label="Plan events" value={by("PLAN")} hint="uploads, publish, changes" href={link({ category: "PLAN", result: undefined })} />
        <Kpi label="MRP / Chief actions" value={by("ACTION")} hint="reviews, follow-ups, decisions" href={link({ category: "ACTION", result: undefined })} />
        <Kpi label="Portal alerts" value={by("ALERT")} hint="10:01, 10:31 and others" href={link({ category: "ALERT", result: undefined })} />
        <Kpi label="E-mails" value={by("EMAIL")} hint={`${by("EMAIL", "FAILED")} failed`} href={link({ category: "EMAIL", result: undefined })} />
      </div>
      <FilterBar>
        <FilterField label="From"><input type="date" name="from" defaultValue={from} className={inputCls} /></FilterField>
        <FilterField label="To"><input type="date" name="to" defaultValue={to} className={inputCls} /></FilterField>
        <FilterField label="Type">
          <select name="category" defaultValue={filter.category} className={inputCls}>
            <option value="">All</option>
            {(Object.keys(CATEGORIES) as Category[]).map((c) => <option key={c} value={c}>{CATEGORIES[c]}</option>)}
          </select>
        </FilterField>
        <FilterField label="Role">
          <select name="role" defaultValue={filter.role} className={inputCls}><option value="">All</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select>
        </FilterField>
        <FilterField label="Result">
          <select name="result" defaultValue={filter.result} className={inputCls}><option value="">All</option>{RESULTS.map((r) => <option key={r}>{r}</option>)}</select>
        </FilterField>
        <FilterField label="User / vendor"><input name="user" defaultValue={filter.user} placeholder="e.g. V001, MRP001" className={`${inputCls} w-36`} /></FilterField>
        <FilterField label="Search"><input name="q" defaultValue={filter.q} placeholder="action or details" className={`${inputCls} w-44`} /></FilterField>
      </FilterBar>
      <DataTable rows={rows} rowKey={(r) => `${r.source}${r.at.toISOString()}${r.action}${r.actor}${r.target}`} empty="No activity for these filters." columns={[
        { key: "t", header: "Time (IST)", cell: (r) => <span className="whitespace-nowrap font-mono text-xs">{fmtStamp(r.at)}</span> },
        { key: "c", header: "Type", cell: (r) => <Badge tone={CATEGORY_TONE[r.category]}>{CATEGORIES[r.category]}</Badge> },
        { key: "u", header: "Who", cell: (r) => r.actor ? <span><span className="font-medium">{r.actor}</span>{r.actor_name && <span className="block text-xs text-slate-500">{r.actor_name}</span>}</span> : <span className="text-slate-400">system</span> },
        { key: "r", header: "Role", cell: (r) => <span className="text-xs">{r.role}</span> },
        { key: "a", header: "Action", cell: (r) => <span className="font-medium">{r.action.replaceAll("_", " ")}</span> },
        { key: "g", header: "On / to", cell: (r) => <span className="block max-w-56 text-xs">{r.target}</span> },
        { key: "d", header: "Details", cell: (r) => <span className="block max-w-96 truncate text-xs text-slate-600" title={r.details ?? ""}>{r.details}</span> },
        { key: "s", header: "Result", cell: (r) => <Badge tone={RESULT_TONE[r.result] ?? "grey"}>{r.result}</Badge> },
        { key: "ip", header: "IP", cell: (r) => <span className="font-mono text-[11px] text-slate-500">{r.ip}</span> },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/admin/audit" + qs(base, { page: p })} />
      <Note>Read-only. Logins come from the login history, changes from the append-only audit log (the database blocks edits and deletes), vendor updates from the submission records, and alerts and e-mails from the notification and escalation records.</Note>
    </div>
  );
}

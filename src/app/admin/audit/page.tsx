import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { PageHeader, DataTable, FilterBar, FilterField, Pager, inputCls } from "@/components/ui";
import { fmtDateTime, pickDate, qs } from "@/lib/format";

const PAGE = 50;

export default async function Page({ searchParams }: PageProps<"/admin/audit">) {
  await requireRole("ADMIN");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const from = sp.from ? pickDate(sp.from, "") : "";
  const to = sp.to ? pickDate(sp.to, "") : "";
  const [actions, portals] = await Promise.all([
    prisma.audit_log.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } }),
    prisma.audit_log.findMany({ distinct: ["portal_code"], select: { portal_code: true }, orderBy: { portal_code: "asc" } }),
  ]);
  const where = {
    ...(sp.action ? { action: sp.action } : {}),
    ...(sp.portal ? { portal_code: sp.portal } : {}),
    ...(sp.entity ? { entity_id: sp.entity.trim() } : {}),
    ...(from || to ? { occurred_at: { ...(from ? { gte: new Date(from + "T00:00:00+05:30") } : {}), ...(to ? { lte: new Date(to + "T23:59:59+05:30") } : {}) } } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.audit_log.count({ where }),
    prisma.audit_log.findMany({ where, include: { app_user: { select: { login_id: true } } }, orderBy: { occurred_at: "desc" }, skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader title="Audit Logs" subtitle="Append-only: the database blocks changes and deletes to this log." />
      <FilterBar>
        <FilterField label="Action"><select name="action" defaultValue={sp.action ?? ""} className={inputCls}><option value="">All</option>{actions.map((a) => <option key={a.action}>{a.action}</option>)}</select></FilterField>
        <FilterField label="Portal"><select name="portal" defaultValue={sp.portal ?? ""} className={inputCls}><option value="">All</option>{portals.filter((p) => p.portal_code).map((p) => <option key={p.portal_code}>{p.portal_code}</option>)}</select></FilterField>
        <FilterField label="From"><input type="date" name="from" defaultValue={from} className={inputCls} /></FilterField>
        <FilterField label="To"><input type="date" name="to" defaultValue={to} className={inputCls} /></FilterField>
        <FilterField label="Record ID"><input name="entity" defaultValue={sp.entity ?? ""} className={`${inputCls} w-64`} /></FilterField>
      </FilterBar>
      <DataTable rows={rows} rowKey={(a) => String(a.audit_id)} empty="No audit events." columns={[
        { key: "t", header: "Time (IST)", cell: (a) => fmtDateTime(a.occurred_at) },
        { key: "u", header: "User", cell: (a) => a.app_user?.login_id ?? <span className="text-slate-400">system</span> },
        { key: "r", header: "Role", cell: (a) => a.user_role },
        { key: "p", header: "Portal / module", cell: (a) => [a.portal_code, a.module_code].filter(Boolean).join(" / ") },
        { key: "a", header: "Action", cell: (a) => <span className="font-medium">{a.action}</span> },
        { key: "e", header: "Record", cell: (a) => <span className="font-mono text-xs">{[a.entity_schema, a.entity_table].filter(Boolean).join(".")} {a.entity_id?.slice(0, 8)}</span> },
        { key: "d", header: "Change", cell: (a) => <span className="block max-w-96 truncate font-mono text-[11px] text-slate-500" title={JSON.stringify(a.after_data ?? a.before_data)}>{a.after_data ? JSON.stringify(a.after_data) : ""}</span> },
        { key: "why", header: "Reason", cell: (a) => <span className="block max-w-56 truncate" title={a.reason ?? ""}>{a.reason}</span> },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/admin/audit" + qs(sp, { page: p })} />
    </div>
  );
}

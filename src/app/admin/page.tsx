import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { Card, Kpi, PageHeader, DataTable, Badge } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";

export default async function AdminDashboard() {
  await requireRole("ADMIN");
  const [byStatus, mrps, activeMrps, resets, logins, audit] = await Promise.all([
    prisma.app_user.groupBy({ by: ["account_status"], _count: true }),
    prisma.mrp.count(),
    prisma.mrp.count({ where: { is_active: true } }),
    prisma.app_user.count({ where: { OR: [{ password_reset_required: true }, { account_status: "LOCKED" }] } }),
    prisma.login_history.findMany({ orderBy: { attempted_at: "desc" }, take: 8 }),
    prisma.audit_log.findMany({ orderBy: { occurred_at: "desc" }, take: 8 }),
  ]);
  const n = (s: string) => byStatus.find((b) => b.account_status === s)?._count ?? 0;
  const total = byStatus.reduce((a, b) => a + b._count, 0);
  return (
    <div className="space-y-6">
      <PageHeader title="Admin Dashboard" subtitle="Accounts, permissions and technical administration only." />
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Total users" value={total} href="/admin/users" />
        <Kpi label="Active users" value={n("ACTIVE")} />
        <Kpi label="Inactive users" value={n("INACTIVE")} />
        <Kpi label="Total MRPs" value={mrps} href="/admin/mrps" />
        <Kpi label="Active MRPs" value={activeMrps} />
        <Kpi label="Pending account actions" value={resets} hint="Locked or reset required" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Recent sign-ins">
          <DataTable rows={logins} rowKey={(l) => l.login_history_id} empty="No sign-ins yet." columns={[
            { key: "t", header: "Time", cell: (l) => fmtDateTime(l.attempted_at) },
            { key: "u", header: "User ID", cell: (l) => l.login_id_entered },
            { key: "r", header: "Result", cell: (l) => l.is_success ? <Badge tone="green">success</Badge> : <Badge tone="red">{l.failure_reason?.toLowerCase()}</Badge> },
          ]} />
        </Card>
        <Card title="Recent audit events">
          <DataTable rows={audit} rowKey={(a) => String(a.audit_id)} columns={[
            { key: "t", header: "Time", cell: (a) => fmtDateTime(a.occurred_at) },
            { key: "a", header: "Action", cell: (a) => a.action },
            { key: "e", header: "Entity", cell: (a) => [a.entity_schema, a.entity_table].filter(Boolean).join(".") },
          ]} />
        </Card>
      </div>
    </div>
  );
}

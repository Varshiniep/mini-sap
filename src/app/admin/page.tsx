import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { Card, Kpi, PageHeader, DataTable, Badge } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { PieChart } from "@/components/pie-chart";

export default async function AdminDashboard() {
  await requireRole("ADMIN");
  const today = new Date();
  const [byStatus, mrps, activeMrps, resets, logins, audit, roleRows, vendors, materials, plants, shops, allocations, failed24] = await Promise.all([
    prisma.app_user.groupBy({ by: ["account_status"], _count: true }),
    prisma.mrp.count(),
    prisma.mrp.count({ where: { is_active: true } }),
    prisma.app_user.count({ where: { OR: [{ password_reset_required: true }, { account_status: "LOCKED" }] } }),
    prisma.login_history.findMany({ orderBy: { attempted_at: "desc" }, take: 8 }),
    prisma.audit_log.findMany({ orderBy: { occurred_at: "desc" }, take: 8 }),
    prisma.user_role.findMany({ where: { effective_from: { lte: today }, OR: [{ effective_to: null }, { effective_to: { gte: today } }] }, select: { role: { select: { role_code: true } } } }),
    prisma.vendor.count(),
    prisma.material.count(),
    prisma.plant.count(),
    prisma.shop.count(),
    prisma.vendor_material_allocation.count(),
    prisma.login_history.count({ where: { is_success: false, attempted_at: { gte: new Date(today.getTime() - 86_400_000) } } }),
  ]);
  const byRole = (c: string) => roleRows.filter((r) => r.role.role_code === c).length;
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
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Vendors" value={vendors} href="/admin/vendors" />
        <Kpi label="Materials" value={materials} href="/admin/materials" />
        <Kpi label="Plants" value={plants} href="/admin/plants" />
        <Kpi label="Shops" value={shops} href="/admin/plants" />
        <Kpi label="Vendor-material allocations" value={allocations} href="/admin/allocations" />
        <Kpi label="Failed sign-ins (24 h)" value={failed24} href="/admin/audit" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Users by role">
          <PieChart title="Users by role" unit="users" slices={[
            { label: "Vendor", value: byRole("VENDOR"), color: "#2563eb" },
            { label: "MRP", value: byRole("MRP"), color: "#10b981" },
            { label: "Chief MRP", value: byRole("CHIEF_MRP"), color: "#f59e0b" },
            { label: "Admin", value: byRole("ADMIN"), color: "#8b5cf6" },
          ]} />
        </Card>
        <Card title="Account status">
          <PieChart title="Account status" unit="users" slices={[
            { label: "Active", value: n("ACTIVE"), color: "#10b981" },
            { label: "Inactive", value: n("INACTIVE"), color: "#94a3b8" },
            { label: "Locked", value: n("LOCKED"), color: "#ef4444" },
          ]} />
        </Card>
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

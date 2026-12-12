import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday, assignedVendorIds } from "@/lib/scope";
import { activeOn } from "@/components/screens/vendor-detail";
import { Card, Kpi, PageHeader, DataTable, Badge } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export default async function ChiefDashboard() {
  await requireRole("CHIEF_MRP");
  const today = businessToday();
  const [mrps, vendors, materials, compliance, changes, feasDone, feasAll] = await Promise.all([
    prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } }),
    prisma.vendor.count({ where: { account_status: "ACTIVE" } }),
    // Unique materials, not allocations: a material supplied to two shops counts once.
    prisma.vendor_material_allocation.findMany({ where: { status: "ACTIVE", ...activeOn() }, distinct: ["material_id"], select: { material_id: true } }),
    prisma.vendor_daily_compliance.groupBy({ by: ["responsible_mrp_id", "status"], where: { reporting_date: new Date(today) }, _count: true }),
    prisma.plan_change_request.count({ where: { status: { not: "CLOSED" } } }),
    prisma.feasibility_assessment.count({ where: { feasibility_result: { not: null } } }),
    prisma.feasibility_assessment.count(),
  ]);
  const rows = await Promise.all(mrps.map(async (m) => {
    const c = compliance.filter((x) => x.responsible_mrp_id === m.mrp_id);
    return {
      ...m,
      vendors: (await assignedVendorIds(m.mrp_id)).length,
      missed: c.filter((x) => x.status === "MISSED").reduce((n, x) => n + x._count, 0),
      done: c.filter((x) => x.status.startsWith("COMPLETED")).reduce((n, x) => n + x._count, 0),
    };
  }));
  const missed = rows.reduce((n, r) => n + r.missed, 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Chief MRP Dashboard" subtitle={`Department view · reporting date ${fmtDate(today)}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Total MRPs" value={mrps.length} />
        <Kpi label="Total vendors" value={vendors} hint="Unique vendors" />
        <Kpi label="Total materials" value={materials.length} hint="Active allocated, unique" />
        <Kpi label="Vendors missed today" value={missed} />
        <Kpi label="Feasibility completed" value={`${feasDone} / ${feasAll}`} hint={`${changes} open plan change(s)`} />
      </div>
      <Card title="MRP status today">
        <DataTable
          rows={rows}
          rowKey={(r) => r.mrp_id}
          columns={[
            { key: "id", header: "MRP ID", cell: (r) => r.mrp_code },
            { key: "n", header: "MRP name", cell: (r) => r.mrp_name },
            { key: "v", header: "Assigned vendors", align: "right", cell: (r) => r.vendors },
            { key: "d", header: "Vendors completed", align: "right", cell: (r) => r.done },
            { key: "m", header: "Vendors missed", align: "right", cell: (r) => r.missed ? <Badge tone="red">{r.missed}</Badge> : 0 },
            { key: "r", header: "Daily report", cell: () => <span className="text-slate-400">phase 5</span> },
          ]}
        />
      </Card>
    </div>
  );
}

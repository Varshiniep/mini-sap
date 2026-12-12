import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { visibleVendorIds, businessToday } from "@/lib/scope";
import { activeOn } from "@/components/screens/vendor-detail";
import { moduleSubmissions } from "@/components/screens/compliance";
import { Card, Kpi, PageHeader, DataTable, Badge } from "@/components/ui";
import { fmtDate, fmtQty } from "@/lib/format";

export default async function MrpDashboard() {
  const s = await requireRole("MRP");
  const today = businessToday();
  const ids = (await visibleVendorIds(s)) ?? [];
  const [materials, compliance, subs, feas] = await Promise.all([
    prisma.vendor_material_allocation.count({ where: { vendor_id: { in: ids }, status: "ACTIVE", ...activeOn() } }),
    prisma.vendor_daily_compliance.groupBy({ by: ["status"], where: { vendor_id: { in: ids }, reporting_date: new Date(today) }, _count: true }),
    moduleSubmissions(ids, today),
    prisma.feasibility_assessment.findMany({
      where: { mrp_id: s.mrpId ?? undefined },
      include: { vendor_material_allocation: { include: { vendor: true, material: true } }, plan_change_request: true },
      orderBy: { created_at: "desc" },
      take: 10,
    }),
  ]);
  const count = (pred: (st: string) => boolean) => compliance.filter((c) => pred(c.status)).reduce((n, c) => n + c._count, 0);
  const updated = [...subs.values()].filter((m) => m.has("FG_STOCK")).length;

  return (
    <div className="space-y-6">
      <PageHeader title="MRP Dashboard" subtitle={`${s.fullName} · reporting date ${fmtDate(today)}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Assigned vendors" value={ids.length} href="/mrp/vendors" />
        <Kpi label="Assigned materials" value={materials} />
        <Kpi label="FG stock updated" value={updated} hint={`${ids.length - updated} pending`} href="/mrp/vendors" />
        <Kpi label="Daily updates missed" value={count((st) => st === "MISSED")} hint={`${count((st) => st.startsWith("COMPLETED"))} completed`} />
      </div>
      <Card title="Revised-plan feasibility checks assigned to you" actions={<Link href="/mrp/production-plan?mode=compare" className="text-sm text-brand-600 hover:underline">Compare plan versions</Link>}>
        <DataTable
          rows={feas}
          rowKey={(f) => f.assessment_id}
          empty="No feasibility checks assigned."
          columns={[
            { key: "cr", header: "Change request", cell: (f) => f.plan_change_request.change_code },
            { key: "v", header: "Vendor", cell: (f) => f.vendor_material_allocation.vendor.vendor_code },
            { key: "m", header: "Material", cell: (f) => `${f.vendor_material_allocation.material.material_number} · ${f.vendor_material_allocation.material.material_name}` },
            { key: "o", header: "Original", align: "right", cell: (f) => fmtQty(f.original_requirement_qty) },
            { key: "r", header: "Revised", align: "right", cell: (f) => fmtQty(f.revised_requirement_qty) },
            { key: "res", header: "Result", cell: (f) => f.feasibility_result ? <Badge tone="blue">{f.feasibility_result.replaceAll("_", " ").toLowerCase()}</Badge> : <Badge tone="yellow">pending</Badge> },
            { key: "rev", header: "Chief review", cell: (f) => f.review_status.toLowerCase() },
          ]}
        />
      </Card>
    </div>
  );
}

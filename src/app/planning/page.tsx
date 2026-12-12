import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { activeOn } from "@/components/screens/vendor-detail";
import { Kpi, PageHeader, Card } from "@/components/ui";

export default async function PlanningDashboard() {
  await requireRole("PLANNING");
  const [vendors, byType, plants, shops, allocs, assigns, mappings, plans] = await Promise.all([
    prisma.vendor.groupBy({ by: ["vendor_category"], _count: true }),
    prisma.material.groupBy({ by: ["material_type"], _count: true }),
    prisma.plant.count(),
    prisma.shop.count(),
    prisma.vendor_material_allocation.count({ where: { status: "ACTIVE", ...activeOn() } }),
    prisma.mrp_vendor_assignment.count({ where: { status: "ACTIVE", ...activeOn() } }),
    prisma.fg_l2_mapping.count({ where: { status: "ACTIVE" } }),
    prisma.production_plan.count(),
  ]);
  const v = (c: string) => vendors.find((x) => x.vendor_category === c)?._count ?? 0;
  const m = (t: string) => byType.find((x) => x.material_type === t)?._count ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader title="Planning & Master Data" subtitle="The authorised operational source for vendors, materials, allocations, MRP assignments and production plans." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Vendors" value={v("LOCAL") + v("DOMESTIC") + v("IMPORT_KD")} hint={`${v("LOCAL")} local · ${v("DOMESTIC")} domestic · ${v("IMPORT_KD")} imported/KD`} href="/planning/vendors" />
        <Kpi label="Materials" value={m("FG") + m("KD") + m("L2")} hint={`${m("FG")} FG · ${m("KD")} KD · ${m("L2")} L2`} href="/planning/materials" />
        <Kpi label="Plants / shops" value={`${plants} / ${shops}`} href="/planning/plants" />
        <Kpi label="Production plans" value={plans} href="/planning/production-plan" />
        <Kpi label="Active allocations" value={allocs} href="/planning/allocations" />
        <Kpi label="Active MRP assignments" value={assigns} href="/planning/assignments" />
        <Kpi label="FG-to-L2 mappings" value={mappings} />
      </div>
      <Card title="About this portal">
        <p className="text-sm text-slate-600">
          The V5.1 schema has a separate Planning role for master data, so vendors and Admin cannot change allocations.
          This build shows the data read-only. Changing allocations and assignments (with history kept) comes later.
        </p>
      </Card>
    </div>
  );
}

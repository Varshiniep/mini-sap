import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { activeOn } from "@/components/screens/vendor-detail";
import { Card, PageHeader } from "@/components/ui";

export default async function Page() {
  await requireRole("PLANNING");
  const plants = await prisma.plant.findMany({
    include: { shop: { include: { _count: { select: { vendor_material_allocation: { where: { status: "ACTIVE", ...activeOn() } } } } }, orderBy: { shop_code: "asc" } } },
    orderBy: { plant_code: "asc" },
  });
  return (
    <div>
      <PageHeader title="Plants & Shops" />
      <div className="grid gap-4 md:grid-cols-2">
        {plants.map((p) => (
          <Card key={p.plant_id} title={`${p.plant_code} · ${p.plant_name}`}>
            <ul className="divide-y divide-slate-100 text-sm">
              {p.shop.map((s) => (
                <li key={s.shop_id} className="flex justify-between py-2">
                  <span>{s.shop_name} <span className="text-xs text-slate-400">{s.shop_code}</span></span>
                  <span className="text-slate-500">{s._count.vendor_material_allocation} active allocations</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

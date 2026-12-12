import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Badge, statusTone } from "@/components/ui";
import { fmtDate, fmtQty } from "@/lib/format";

export default async function Page() {
  const s = await requireRole("VENDOR");
  const rows = await prisma.fg_l2_mapping.findMany({
    where: { vendor_id: s.vendorId ?? "00000000-0000-0000-0000-000000000000" },
    include: {
      material: true,
      sub_vendor: true,
      vendor_material_allocation: { include: { material: true, shop: { include: { plant: true } } } },
    },
    orderBy: [{ mapping_code: "asc" }],
  });
  return (
    <div>
      <PageHeader title="FG-to-L2 Mapping" subtitle="Sub-parts required for each of your finished goods (one FG can map to many L2 parts). Maintained through the authorised master-data process." />
      <DataTable
        rows={rows}
        rowKey={(r) => r.mapping_id}
        empty="No FG-to-L2 mappings for your materials."
        columns={[
          { key: "code", header: "Mapping", cell: (r) => <span className="font-mono text-xs">{r.mapping_code}</span> },
          { key: "plant", header: "Plant / Shop", cell: (r) => `${r.vendor_material_allocation.shop.plant.plant_code} · ${r.vendor_material_allocation.shop.shop_name}` },
          { key: "fg", header: "FG material", cell: (r) => <span><span className="font-mono text-xs">{r.vendor_material_allocation.material.material_number}</span> · {r.vendor_material_allocation.material.material_name}</span> },
          { key: "vfg", header: "Vendor FG part", cell: (r) => r.vendor_fg_part_number ?? "" },
          { key: "usage", header: "Usage / FG", align: "right", cell: (r) => fmtQty(r.usage_qty_per_fg) },
          { key: "l2", header: "L2 material", cell: (r) => <span><span className="font-mono text-xs">{r.material.material_number}</span> · {r.material.material_name}</span> },
          { key: "sv", header: "Sub-vendor", cell: (r) => `${r.sub_vendor.sub_vendor_code} · ${r.sub_vendor.sub_vendor_name}` },
          { key: "loc", header: "Location", cell: (r) => r.location ?? r.sub_vendor.location ?? "" },
          { key: "src", header: "Source", cell: (r) => r.source_type },
          { key: "from", header: "Effective from", cell: (r) => fmtDate(r.effective_from) },
          { key: "st", header: "Status", cell: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
        ]}
      />
    </div>
  );
}

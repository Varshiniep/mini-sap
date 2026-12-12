import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { Badge, Card, DataTable, Field, statusTone } from "@/components/ui";
import { VENDOR_CATEGORY_LABEL, fmtDate } from "@/lib/format";

/** Active-on-date filter for effective-dated master records. */
export function activeOn(date = businessToday()) {
  const d = new Date(date);
  return { effective_from: { lte: d }, OR: [{ effective_to: null }, { effective_to: { gte: d } }] };
}

export async function loadVendorProfile(vendorId: string) {
  const vendor = await prisma.vendor.findUnique({ where: { vendor_id: vendorId } });
  if (!vendor) return null;
  const [allocations, assignment] = await Promise.all([
    prisma.vendor_material_allocation.findMany({
      where: { vendor_id: vendorId, status: "ACTIVE", ...activeOn() },
      include: { material: true, shop: { include: { plant: true } } },
      orderBy: [{ allocation_code: "asc" }],
    }),
    prisma.mrp_vendor_assignment.findFirst({
      where: { vendor_id: vendorId, status: "ACTIVE", ...activeOn() },
      include: { mrp: true },
    }),
  ]);
  return { vendor, allocations, assignment };
}

type Profile = NonNullable<Awaited<ReturnType<typeof loadVendorProfile>>>;

/** Vendor profile + mapped plants/shops/materials (blueprint 8.12 / 9.4). */
export function VendorProfileView({ profile }: { profile: Profile }) {
  const { vendor: v, allocations, assignment } = profile;
  const plants = [...new Set(allocations.map((a) => a.shop.plant.plant_code))].sort();
  const shops = [...new Set(allocations.map((a) => `${a.shop.plant.plant_code} ${a.shop.shop_name}`))].sort();
  const address = [v.address_line, v.village, v.town, v.district, v.state, v.country].filter(Boolean).join(", ");
  return (
    <div className="space-y-4">
      <Card title="Vendor profile" actions={<Badge tone={statusTone(v.account_status)}>{v.account_status}</Badge>}>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Vendor code">{v.vendor_code}</Field>
          <Field label="Supplier code">{v.supplier_code}</Field>
          <Field label="Vendor name">{v.vendor_name}</Field>
          <Field label="Category">{VENDOR_CATEGORY_LABEL[v.vendor_category] ?? v.vendor_category}</Field>
          <Field label="Contact person">{v.contact_person}</Field>
          <Field label="Email">{v.email}</Field>
          <Field label="Phone">{v.phone}</Field>
          <Field label="Assigned MRP">{assignment ? `${assignment.mrp.mrp_code} · ${assignment.mrp.mrp_name}` : null}</Field>
          <Field label="Buyer">{v.buyer_name}</Field>
          <Field label="Department">{v.department}</Field>
          <Field label="Region">{[v.vicinity, v.region].filter(Boolean).join(" · ") || null}</Field>
          <Field label="Address">{address || null}</Field>
          <Field label="Mapped plants">{plants.join(", ") || null}</Field>
          <Field label="Mapped shops">{shops.join(", ") || null}</Field>
          <Field label="Assigned materials">{allocations.length}</Field>
          <Field label="Created">{fmtDate(v.created_at)}</Field>
        </dl>
      </Card>
      <Card title={`Allocated materials (${allocations.length})`}>
        <DataTable
          rows={allocations}
          rowKey={(a) => a.allocation_id}
          columns={[
            { key: "code", header: "Allocation", cell: (a) => <span className="font-mono text-xs">{a.allocation_code}</span> },
            { key: "plant", header: "Plant", cell: (a) => a.shop.plant.plant_code },
            { key: "shop", header: "Shop", cell: (a) => a.shop.shop_name },
            { key: "num", header: "Material", cell: (a) => <span className="font-mono text-xs">{a.material.material_number}</span> },
            { key: "name", header: "Material name", cell: (a) => a.material.material_name },
            { key: "type", header: "Type", cell: (a) => a.material.material_type },
            { key: "share", header: "Supply share", align: "right", cell: (a) => `${Number(a.supply_share_pct)}%` },
            { key: "from", header: "Effective from", cell: (a) => fmtDate(a.effective_from) },
            { key: "ver", header: "Ver.", align: "right", cell: (a) => a.version_no },
          ]}
        />
      </Card>
    </div>
  );
}

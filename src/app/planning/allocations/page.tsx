import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Pager, Badge, statusTone } from "@/components/ui";
import { fmtDate, qs } from "@/lib/format";

const PAGE = 50;

export default async function Page({ searchParams }: PageProps<"/planning/allocations">) {
  await requireRole("PLANNING");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const q = sp.q ? { contains: sp.q, mode: "insensitive" as const } : undefined;
  const where = q ? { OR: [{ allocation_code: q }, { vendor: { vendor_code: q } }, { vendor: { vendor_name: q } }, { material: { material_number: q } }, { material: { material_name: q } }] } : {};
  const [total, rows] = await Promise.all([
    prisma.vendor_material_allocation.count({ where }),
    prisma.vendor_material_allocation.findMany({ where, include: { vendor: true, material: true, shop: { include: { plant: true } } }, orderBy: [{ allocation_code: "asc" }, { version_no: "asc" }], skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return (
    <div>
      <PageHeader title="Vendor-Material Allocations" subtitle="Which vendor may update which material, at which plant and shop. History is kept as effective-dated versions." />
      <form className="mb-3"><input name="q" defaultValue={sp.q} placeholder="Allocation, vendor or material" className="w-72 rounded-md border border-slate-300 px-3 py-1.5 text-sm" /></form>
      <DataTable rows={rows} rowKey={(r) => r.allocation_id} columns={[
        { key: "a", header: "Allocation", cell: (r) => <span className="font-mono text-xs">{r.allocation_code}</span> },
        { key: "v", header: "Vendor", cell: (r) => `${r.vendor.vendor_code} · ${r.vendor.vendor_name}` },
        { key: "m", header: "Material", cell: (r) => `${r.material.material_number} · ${r.material.material_name}` },
        { key: "p", header: "Plant", cell: (r) => r.shop.plant.plant_code },
        { key: "s", header: "Shop", cell: (r) => r.shop.shop_name },
        { key: "sh", header: "Share", align: "right", cell: (r) => `${Number(r.supply_share_pct)}%` },
        { key: "f", header: "From", cell: (r) => fmtDate(r.effective_from) },
        { key: "t", header: "To", cell: (r) => fmtDate(r.effective_to) },
        { key: "ver", header: "Ver.", align: "right", cell: (r) => r.version_no },
        { key: "st", header: "Status", cell: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
        { key: "by", header: "Authorised by", cell: (r) => r.authorised_by ?? "" },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/planning/allocations" + qs({ q: sp.q }, { page: p })} />
    </div>
  );
}

import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Pager, Badge } from "@/components/ui";
import { qs } from "@/lib/format";

const PAGE = 50;

export default async function Page({ searchParams }: PageProps<"/planning/materials">) {
  await requireRole("PLANNING");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const page = Math.max(1, Number(sp.page) || 1);
  const where = {
    ...(sp.type ? { material_type: sp.type } : {}),
    ...(sp.q ? { OR: [{ material_number: { contains: sp.q, mode: "insensitive" as const } }, { material_name: { contains: sp.q, mode: "insensitive" as const } }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.material.count({ where }),
    prisma.material.findMany({ where, include: { _count: { select: { vendor_material_allocation: true } } }, orderBy: { material_number: "asc" }, skip: (page - 1) * PAGE, take: PAGE }),
  ]);
  return (
    <div>
      <PageHeader title="Materials" subtitle="Material Number is the unique business key; names come only from this master." />
      <form className="mb-3 flex gap-2">
        <input name="q" defaultValue={sp.q} placeholder="Number or name" className="w-64 rounded-md border border-slate-300 px-3 py-1.5 text-sm" />
        <select name="type" defaultValue={sp.type ?? ""} className="rounded-md border border-slate-300 px-2 py-1.5 text-sm">
          <option value="">All types</option><option value="FG">FG</option><option value="KD">KD</option><option value="L2">L2</option>
        </select>
        <button className="rounded-md bg-brand-600 px-3 py-1.5 text-sm text-white">Search</button>
      </form>
      <DataTable rows={rows} rowKey={(r) => r.material_id} columns={[
        { key: "n", header: "Material number", cell: (r) => <span className="font-mono text-xs">{r.material_number}</span> },
        { key: "name", header: "Material name", cell: (r) => r.material_name },
        { key: "t", header: "Type", cell: (r) => r.material_type },
        { key: "l", header: "EndPart / SubPart", cell: (r) => r.part_level === "END_PART" ? "EndPart" : "SubPart" },
        { key: "c", header: "Category", cell: (r) => r.material_category ?? "" },
        { key: "a", header: "Allocations", align: "right", cell: (r) => r._count.vendor_material_allocation },
        { key: "s", header: "Status", cell: (r) => <Badge tone={r.is_active ? "green" : "grey"}>{r.is_active ? "ACTIVE" : "INACTIVE"}</Badge> },
      ]} />
      <Pager page={page} pageSize={PAGE} total={total} hrefFor={(p) => "/planning/materials" + qs({ q: sp.q, type: sp.type }, { page: p })} />
    </div>
  );
}

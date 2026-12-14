import Link from "next/link";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { activeOn } from "@/components/screens/vendor-detail";
import { ComplianceBadge, moduleSubmissions, MODULES, MODULE_LABEL } from "@/components/screens/compliance";
import { DataTable, Badge } from "@/components/ui";
import { VENDOR_CATEGORY_LABEL, fmtDateTime } from "@/lib/format";
import { kdWeekMonday } from "@/lib/kd-subparts";

// Rolling plan is not shown here; KD stock is a weekly (Monday) update.
const SHOWN = MODULES.filter((m) => m !== "ROLLING_PLAN");

/** One row per vendor with today's update status (blueprint 9.4). */
export async function VendorStatusTable({ vendorIds, linkBase, date }: { vendorIds: string[] | null; linkBase: string; date?: string }) {
  const today = date ?? businessToday();
  const vendors = await prisma.vendor.findMany({
    where: vendorIds ? { vendor_id: { in: vendorIds } } : {},
    include: {
      vendor_material_allocation: { where: { status: "ACTIVE", ...activeOn(today) }, include: { shop: { include: { plant: true } }, material: true } },
      mrp_vendor_assignment: { where: { status: "ACTIVE", ...activeOn(today) }, include: { mrp: true } },
      vendor_daily_compliance: { where: { reporting_date: new Date(today) } },
    },
    orderBy: { vendor_code: "asc" },
  });
  const week = kdWeekMonday(today);
  const [subs, kdSubs] = await Promise.all([
    moduleSubmissions(vendors.map((v) => v.vendor_id), today),
    moduleSubmissions(vendors.map((v) => v.vendor_id), week),
  ]);
  const lastUpdate = (id: string) => {
    const m = subs.get(id);
    return m && m.size ? new Date(Math.max(...[...m.values()].map((d) => d.getTime()))) : null;
  };

  return (
    <DataTable
      rows={vendors}
      rowKey={(v) => v.vendor_id}
      columns={[
        { key: "code", header: "Vendor", cell: (v) => <Link className="font-medium text-brand-600 hover:underline" href={`${linkBase}/${v.vendor_code}`}>{v.vendor_code} · {v.vendor_name}</Link> },
        { key: "cat", header: "Category", cell: (v) => VENDOR_CATEGORY_LABEL[v.vendor_category] },
        { key: "mrp", header: "MRP", cell: (v) => v.mrp_vendor_assignment[0]?.mrp.mrp_code ?? "" },
        { key: "plant", header: "Plants", cell: (v) => [...new Set(v.vendor_material_allocation.map((a) => a.shop.plant.plant_code))].sort().join(", ") },
        { key: "parts", header: "Parts", align: "right", cell: (v) => v.vendor_material_allocation.length },
        ...SHOWN.map((m) => ({
          key: m,
          header: MODULE_LABEL[m],
          cell: (v: (typeof vendors)[number]) => {
            if (m === "KD_STOCK") {
              // KD parts: Available with this week's update status; no KD parts: Not available.
              if (!v.vendor_material_allocation.some((a) => a.material.material_type === "KD")) return <span data-kd="none" className="text-xs text-slate-500">Not available</span>;
              const done = (kdSubs.get(v.vendor_id)?.has("KD_STOCK") ?? false) || (subs.get(v.vendor_id)?.has("KD_STOCK") ?? false);
              return (
                <span data-kd={done ? "updated" : "pending"} className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="text-xs font-medium text-slate-700">Available</span>
                  {done ? <Badge tone="green">✓ Updated</Badge> : <Badge tone="grey">Pending</Badge>}
                </span>
              );
            }
            return subs.get(v.vendor_id)?.has(m) ? <Badge tone="green">✓ Updated</Badge> : <Badge tone="grey">Pending</Badge>;
          },
        })),
        { key: "last", header: "Last updated", cell: (v) => fmtDateTime(lastUpdate(v.vendor_id)) },
        { key: "overall", header: today === businessToday() ? "Today" : "Status", cell: (v) => <ComplianceBadge status={v.vendor_daily_compliance[0]?.status} /> },
      ]}
    />
  );
}

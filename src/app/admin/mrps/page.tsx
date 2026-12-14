import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { assignedVendorIds } from "@/lib/scope";
import { DataTable, PageHeader, Badge, Card, Kpi } from "@/components/ui";
import { PieChart } from "@/components/pie-chart";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { createMrp } from "../actions";
import { Flash, In, fieldCls, btnCls } from "../form-bits";

const COLOURS = ["#2563eb", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#64748b", "#14b8a6", "#a855f7"];

export default async function Page({ searchParams }: PageProps<"/admin/mrps">) {
  await requireRole("ADMIN");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const [mrps, vendorCount, minLen] = await Promise.all([
    prisma.mrp.findMany({ include: { app_user: true }, orderBy: { mrp_code: "asc" } }),
    prisma.vendor.count(),
    getSetting("password.min_length", 8),
  ]);
  const rows = await Promise.all(mrps.map(async (m) => ({ ...m, vendors: (await assignedVendorIds(m.mrp_id)).length })));
  const assigned = rows.reduce((a, r) => a + r.vendors, 0);
  return (
    <div className="space-y-4">
      <PageHeader title="MRP Management" subtitle="Create MRP accounts, edit their details, move vendors between MRPs, hand over and deactivate. Every change is audited." />
      <Flash sp={sp} />
      <div className="grid gap-4 sm:grid-cols-4">
        <Kpi label="MRPs" value={rows.length} />
        <Kpi label="Active MRPs" value={rows.filter((r) => r.is_active).length} />
        <Kpi label="Vendors assigned" value={`${assigned} / ${vendorCount}`} />
        <Kpi label="Vendors without an MRP" value={Math.max(0, vendorCount - assigned)} />
      </div>
      <details className="rounded-lg border border-slate-200 bg-white" open={!!sp.err}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">+ Create MRP</summary>
        <form action={createMrp} className="grid gap-3 border-t border-slate-100 p-4 sm:grid-cols-3">
          <In label="MRP name"><input name="full_name" required maxLength={150} className={fieldCls} /></In>
          <In label="Email"><input name="email" type="email" maxLength={150} className={fieldCls} /></In>
          <In label="Phone"><input name="phone" maxLength={30} className={fieldCls} /></In>
          <In label="Department"><input name="department" required defaultValue="Material Control" maxLength={100} className={fieldCls} /></In>
          <In label="Temporary password" hint={`At least ${minLen} characters with letters and numbers.`}><input name="password" type="password" required autoComplete="new-password" className={fieldCls} /></In>
          <div className="flex items-end"><p className="text-xs text-slate-500">The MRP ID and sign-in (MRP0NN) are given automatically.</p></div>
          <div className="sm:col-span-3"><button className={btnCls}>Create MRP</button></div>
        </form>
      </details>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="MRPs" className="lg:col-span-2">
          <DataTable rows={rows} rowKey={(m) => m.mrp_id} columns={[
            { key: "id", header: "MRP ID", cell: (m) => <Link href={`/admin/mrps/${m.mrp_code}`} className="font-medium text-brand-700 hover:underline">{m.mrp_code}</Link> },
            { key: "n", header: "MRP name", cell: (m) => m.mrp_name },
            { key: "e", header: "Email", cell: (m) => m.app_user.email ?? "" },
            { key: "c", header: "Contact", cell: (m) => m.app_user.phone ?? "" },
            { key: "d", header: "Department", cell: (m) => m.department },
            { key: "v", header: "Vendors", align: "right", cell: (m) => m.vendors },
            { key: "s", header: "Status", cell: (m) => <Badge tone={m.is_active ? "green" : "grey"}>{m.is_active ? "ACTIVE" : "INACTIVE"}</Badge> },
            { key: "cr", header: "Created", cell: (m) => fmtDate(m.created_at) },
            { key: "l", header: "Last login", cell: (m) => fmtDateTime(m.app_user.last_login_at) },
            { key: "h", header: "Handover", cell: (m) => m.handover_status === "NONE" ? "" : m.handover_status.replace("_", " ").toLowerCase() },
            { key: "a", header: "", cell: (m) => <Link href={`/admin/mrps/${m.mrp_code}`} className="text-xs text-brand-700 hover:underline">Manage</Link> },
          ]} />
        </Card>
        <Card title="Vendors per MRP">
          <PieChart title="Vendors per MRP" slices={[
            ...rows.filter((r) => r.vendors > 0).map((r, i) => ({ label: `${r.mrp_code} · ${r.mrp_name.split(" ")[0]}`, value: r.vendors, color: COLOURS[i % COLOURS.length] })),
            ...(vendorCount > assigned ? [{ label: "No MRP", value: vendorCount - assigned, color: "#cbd5e1" }] : []),
          ]} />
        </Card>
      </div>
    </div>
  );
}

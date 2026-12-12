import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { assignedVendorIds } from "@/lib/scope";
import { DataTable, PageHeader, Badge } from "@/components/ui";
import { fmtDate, fmtDateTime } from "@/lib/format";

export default async function Page() {
  await requireRole("ADMIN");
  const mrps = await prisma.mrp.findMany({ include: { app_user: true }, orderBy: { mrp_code: "asc" } });
  const rows = await Promise.all(mrps.map(async (m) => ({ ...m, vendors: (await assignedVendorIds(m.mrp_id)).length })));
  return (
    <div>
      <PageHeader title="MRP Management" subtitle="Admin manages MRP accounts and handover; vendor reassignment belongs to the operational authority (Planning)." />
      <DataTable rows={rows} rowKey={(m) => m.mrp_id} columns={[
        { key: "id", header: "MRP ID", cell: (m) => m.mrp_code },
        { key: "n", header: "MRP name", cell: (m) => m.mrp_name },
        { key: "e", header: "Email", cell: (m) => m.app_user.email ?? "" },
        { key: "c", header: "Contact", cell: (m) => m.app_user.phone ?? "" },
        { key: "d", header: "Department", cell: (m) => m.department },
        { key: "v", header: "Assigned vendors", align: "right", cell: (m) => m.vendors },
        { key: "s", header: "Status", cell: (m) => <Badge tone={m.is_active ? "green" : "grey"}>{m.is_active ? "ACTIVE" : "INACTIVE"}</Badge> },
        { key: "cr", header: "Created", cell: (m) => fmtDate(m.created_at) },
        { key: "l", header: "Last login", cell: (m) => fmtDateTime(m.app_user.last_login_at) },
        { key: "h", header: "Handover", cell: (m) => m.handover_status },
      ]} />
    </div>
  );
}

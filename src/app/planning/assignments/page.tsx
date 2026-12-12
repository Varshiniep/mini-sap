import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { DataTable, PageHeader, Badge, statusTone } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export default async function Page() {
  await requireRole("PLANNING");
  const rows = await prisma.mrp_vendor_assignment.findMany({ include: { mrp: true, vendor: true }, orderBy: [{ mrp: { mrp_code: "asc" } }, { vendor: { vendor_code: "asc" } }, { effective_from: "asc" }] });
  return (
    <div>
      <PageHeader title="MRP-Vendor Assignments" subtitle="An MRP sees only the vendors assigned here. Reassignment is an operational decision, kept with history." />
      <DataTable rows={rows} rowKey={(r) => r.assignment_id} columns={[
        { key: "a", header: "Assignment", cell: (r) => <span className="font-mono text-xs">{r.assignment_code}</span> },
        { key: "m", header: "MRP", cell: (r) => `${r.mrp.mrp_code} · ${r.mrp.mrp_name}` },
        { key: "v", header: "Vendor", cell: (r) => `${r.vendor.vendor_code} · ${r.vendor.vendor_name}` },
        { key: "f", header: "From", cell: (r) => fmtDate(r.effective_from) },
        { key: "t", header: "To", cell: (r) => fmtDate(r.effective_to) },
        { key: "s", header: "Status", cell: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> },
        { key: "r", header: "Reason", cell: (r) => r.reason ?? "" },
      ]} />
    </div>
  );
}

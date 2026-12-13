import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { Card, DataTable, PageHeader, Badge } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { UploadForm } from "./form";

export default async function Page() {
  await requireRole("PLANNING");
  const recent = await prisma.$queryRaw<{ import_batch_id: string; file_name: string; import_version: string | null; imported_at: Date; status: string; total_rows: number; valid_rows: number; rejected_rows: number; duplicate_rows: number; uploader: string | null }[]>`
    SELECT b.import_batch_id, b.file_name, b.import_version, b.imported_at, b.status, b.total_rows, b.valid_rows, b.rejected_rows, b.duplicate_rows,
           u.full_name AS uploader
    FROM integration.import_batch b LEFT JOIN security.app_user u ON u.user_id = b.uploaded_by
    WHERE b.import_type = 'PRODUCTION_PLAN' AND COALESCE(b.metadata->>'mode', 'FULL') <> 'CHECK'
    ORDER BY b.imported_at DESC LIMIT 15`;

  return (
    <div>
      <PageHeader
        title="Upload Production Plan"
        subtitle="Publish a monthly plan from Excel. Vendors, MRPs and Chief MRP see it read-only on their Production Plan screen."
        actions={<Link href="/planning/production-plan" className="text-sm text-brand-600 hover:underline">Back to Production Plan</Link>}
      />
      <div className="mb-4 grid gap-4 md:grid-cols-3">
        <Card title="Upload" className="md:col-span-2"><UploadForm /></Card>
        <Card title="File format">
          <ul className="list-disc space-y-1 pl-4 text-sm text-slate-600">
            <li>First sheet, headings in row 1. Mandatory: <b>S.No, Required Date, Plant, Shop, Material, Part Description, Requirement Qty</b>.</li>
            <li>Material is the 6-digit material number, e.g. 100001.</li>
            <li><b>4-Hour Plan</b> (optional): quantity to supply in each 4-hour slot of the day, from 12 AM. If blank it is the day qty ÷ 6, rounded up.</li>
            <li>One month per file. The month picks the plan, e.g. Jan 2027 → PLAN-2027-01.</li>
            <li>Qty is the whole-material demand; dual-sourced parts are split by supply share.</li>
            <li>If any row is wrong nothing is published.</li>
            <li>A month that already has a plan gets a new version; the old one is kept.</li>
          </ul>
          <a href="/templates/Production_Plan_Template.xlsx" download className="mt-3 inline-block text-sm text-brand-600 hover:underline">Download the template</a>
        </Card>
      </div>
      <Card title="Recent plan uploads">
        <DataTable
          rows={recent}
          rowKey={(r) => r.import_batch_id}
          empty="No plan has been uploaded from Excel yet."
          columns={[
            { key: "at", header: "Uploaded", cell: (r) => fmtDateTime(r.imported_at) },
            { key: "file", header: "File", cell: (r) => r.file_name },
            { key: "plan", header: "Plan", cell: (r) => r.import_version ?? "–" },
            { key: "by", header: "By", cell: (r) => r.uploader ?? "–" },
            { key: "st", header: "Result", cell: (r) => <Badge tone={r.status === "COMPLETED" ? "green" : "red"}>{r.status === "COMPLETED" ? "Published" : "Refused"}</Badge> },
            { key: "rows", header: "Rows", align: "right", cell: (r) => `${r.valid_rows} / ${r.total_rows}` },
            { key: "bad", header: "To fix", align: "right", cell: (r) => r.rejected_rows + r.duplicate_rows },
          ]}
        />
      </Card>
    </div>
  );
}

import Link from "next/link";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { Card, DataTable, PageHeader, Badge } from "@/components/ui";
import { fmtDate, fmtQty } from "@/lib/format";
import { UploadForm } from "../production-plan/upload/form";

/** Planning portal: upload a plan change that holds only the changed days; see each change and its feasibility progress. */
export default async function Page() {
  await requireRole("PLANNING");
  const changes = await prisma.$queryRaw<{
    change_request_id: string; change_code: string; plan_code: string; v_from: number; v_to: number; revision_date: Date; revision_reason: string | null; status: string;
    lines: number; days: number; vendors: number; net: unknown; checked: number; parts: number; not_feasible: number;
  }[]>`
    SELECT c.change_request_id, c.change_code, p.plan_code, ov.version_no AS v_from, rv.version_no AS v_to, c.revision_date, c.revision_reason, c.status,
           (SELECT count(*) FROM planning.plan_change_line l WHERE l.change_request_id = c.change_request_id)::int AS lines,
           (SELECT count(DISTINCT l.requirement_date) FROM planning.plan_change_line l WHERE l.change_request_id = c.change_request_id)::int AS days,
           (SELECT count(DISTINCT a.vendor_id) FROM planning.plan_change_line l JOIN core.vendor_material_allocation a USING (allocation_id) WHERE l.change_request_id = c.change_request_id)::int AS vendors,
           (SELECT sum(l.difference_qty) FROM planning.plan_change_line l WHERE l.change_request_id = c.change_request_id) AS net,
           (SELECT count(DISTINCT f.allocation_id) FROM planning.feasibility_assessment f WHERE f.change_request_id = c.change_request_id AND f.feasibility_result IS NOT NULL)::int AS checked,
           (SELECT count(DISTINCT l.allocation_id) FROM planning.plan_change_line l WHERE l.change_request_id = c.change_request_id)::int AS parts,
           (SELECT count(DISTINCT f.allocation_id) FROM planning.feasibility_assessment f WHERE f.change_request_id = c.change_request_id AND f.feasibility_result = 'NOT_FEASIBLE')::int AS not_feasible
    FROM planning.plan_change_request c
    JOIN planning.production_plan p ON p.production_plan_id = c.production_plan_id
    JOIN planning.production_plan_version ov ON ov.plan_version_id = c.original_version_id
    JOIN planning.production_plan_version rv ON rv.plan_version_id = c.revised_version_id
    ORDER BY c.revision_date DESC, c.change_code DESC LIMIT 30`;

  return (
    <div>
      <PageHeader
        title="Plan Change Upload"
        subtitle="Upload only the days that change. They replace those days in the active plan; every other day stays as it is."
        actions={<Link href="/planning/production-plan" className="text-sm text-brand-600 hover:underline">Back to Production Plans</Link>}
      />
      <div className="mb-4 grid gap-4 md:grid-cols-3">
        <Card title="Upload a plan change" className="md:col-span-2"><UploadForm mode="CHANGE" /></Card>
        <Card title="How a plan change works">
          <ul className="list-disc space-y-1 pl-4 text-sm text-slate-600">
            <li>Same headings as the plan template: <b>S.No, Required Date, Plant, Shop, Material, Part Description, Requirement Qty</b> (4-Hour Plan optional).</li>
            <li>Put in only the changed days. Each row replaces that date, plant, shop and material in the active plan.</li>
            <li>A material that is not in the file keeps its plan. To stop a requirement, enter Qty 0.</li>
            <li>The month must already have a plan. The change becomes the next version; the old one is kept.</li>
            <li>Every changed line goes to the responsible MRP for the Plan Feasibility check, and to the Chief MRP.</li>
          </ul>
          <a href="/templates/Production_Plan_Template.xlsx" download className="mt-3 inline-block text-sm text-brand-600 hover:underline">Download the template</a>
        </Card>
      </div>
      <Card title="Plan changes">
        <div data-plan-change-list>
          <DataTable
            rows={changes}
            rowKey={(r) => r.change_request_id}
            empty="No plan change yet."
            columns={[
              { key: "c", header: "Change", cell: (r) => <span className="font-mono text-xs">{r.change_code}</span> },
              { key: "p", header: "Plan", cell: (r) => `${r.plan_code} v${r.v_from} → v${r.v_to}` },
              { key: "d", header: "Revised on", cell: (r) => fmtDate(r.revision_date) },
              { key: "r", header: "Reason", cell: (r) => <span className="block max-w-72 truncate" title={r.revision_reason ?? ""}>{r.revision_reason}</span> },
              { key: "l", header: "Changed lines", align: "right", cell: (r) => `${r.lines} (${r.days} days)` },
              { key: "v", header: "Vendors", align: "right", cell: (r) => r.vendors },
              { key: "n", header: "Net change", align: "right", cell: (r) => fmtQty(r.net) },
              { key: "f", header: "Feasibility checked", cell: (r) => <span>{r.checked} of {r.parts} parts{r.not_feasible ? <Badge tone="red"> {r.not_feasible} not feasible</Badge> : null}</span> },
              { key: "s", header: "Status", cell: (r) => <Badge tone={r.status === "REVIEWED" || r.status === "CLOSED" ? "green" : "yellow"}>{r.status.replaceAll("_", " ").toLowerCase()}</Badge> },
            ]}
          />
        </div>
      </Card>
    </div>
  );
}

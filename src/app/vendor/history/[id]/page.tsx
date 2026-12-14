import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { Card, Field, PageHeader, Badge } from "@/components/ui";
import { MODULE_LABEL } from "@/components/screens/compliance";
import { fmtDate, fmtDateTime } from "@/lib/format";

// Detail rows per module, joined to master data for readable names.
const DETAIL_SQL: Record<string, string> = {
  FG_STOCK: `SELECT m.material_number AS "Material", p.plant_code || ' ' || s.shop_name AS "Plant / Shop", x.hmi_stock_qty AS "HMI", x.vendor_warehouse_stock_qty AS "Vendor WH", x.t1_vendor_stock_qty AS "T1 vendor", x.vendor_transit_qty AS "Vendor transit", x.t1_vendor_transit_qty AS "T1 transit", x.wip_qty AS "WIP", x.remarks AS "Remarks"
             FROM vendor_ops.fg_stock_position x JOIN core.vendor_material_allocation a USING (allocation_id) JOIN core.material m ON m.material_id = a.material_id JOIN core.shop s ON s.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = s.plant_id WHERE x.submission_id = $1::uuid ORDER BY 1, 2`,
  FG_COVERAGE: `SELECT m.material_number AS "Material", p.plant_code || ' ' || s.shop_name AS "Plant / Shop", x.d_plus_2_coverage_qty AS "D+2 qty", x.d_plus_3_coverage_qty AS "D+3 qty", x.vendor_reported_coverage_days AS "Days", x.vendor_reported_coverage_hours AS "Hours", x.remarks AS "Remarks"
             FROM vendor_ops.fg_coverage_detail x JOIN core.vendor_material_allocation a USING (allocation_id) JOIN core.material m ON m.material_id = a.material_id JOIN core.shop s ON s.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = s.plant_id WHERE x.submission_id = $1::uuid ORDER BY 1, 2`,
  ROLLING_PLAN: `SELECT m.material_number AS "Material", d.slot_code AS "Slot", x.slot_date AS "Slot date", x.planned_supply_qty AS "Planned", x.actual_supply_qty AS "Actual", x.expected_supply_qty AS "Expected", x.balance_qty AS "Balance", x.supply_status AS "Status", x.remarks AS "Remarks"
             FROM vendor_ops.rolling_plan_slot x JOIN core.vendor_material_allocation a USING (allocation_id) JOIN core.material m ON m.material_id = a.material_id JOIN planning.slot_definition d ON d.slot_definition_id = x.slot_definition_id WHERE x.submission_id = $1::uuid ORDER BY 1, d.slot_seq`,
  L2_STOCK: `SELECT fm.material_number AS "FG", lm.material_number AS "L2", sv.sub_vendor_code AS "Sub-vendor", x.required_qty AS "Required", x.available_stock_qty AS "Available", x.transit_qty AS "Transit", x.expected_replenishment_date AS "Exp. date", x.expected_replenishment_qty AS "Exp. qty", x.vendor_reported_coverage_days AS "Days", x.remarks AS "Remarks"
             FROM vendor_ops.l2_stock_position x JOIN core.fg_l2_mapping mp USING (mapping_id) JOIN core.vendor_material_allocation a ON a.allocation_id = mp.fg_allocation_id JOIN core.material fm ON fm.material_id = a.material_id JOIN core.material lm ON lm.material_id = mp.l2_material_id JOIN core.sub_vendor sv ON sv.sub_vendor_id = mp.sub_vendor_id WHERE x.submission_id = $1::uuid ORDER BY 1, 2`,
  KD_STOCK: `SELECT m.material_number AS "KD material", x.available_kd_stock_qty AS "Available", x.transit_qty AS "Transit", x.required_qty AS "Required", x.vendor_reported_coverage_days AS "Coverage days", x.remarks AS "Remarks"
             FROM vendor_ops.kd_stock_position x JOIN core.vendor_material_allocation a USING (allocation_id) JOIN core.material m ON m.material_id = a.material_id WHERE x.submission_id = $1::uuid ORDER BY 1`,
  MAT_REQ_PLAN: `SELECT m.material_number AS "Material", p.plant_code || ' ' || s.shop_name AS "Plant / Shop", x.closing_stock_qty AS "Closing stock (yesterday)", x.wip_qty AS "WIP", x.required_qty[1] AS "D", x.required_qty[2] AS "D+1", x.required_qty[3] AS "D+2", array_to_string(x.required_qty[4:15], ', ', '-') AS "D+3 to D+14", (COALESCE(x.closing_stock_qty, 0) + COALESCE(x.wip_qty, 0) + COALESCE(x.required_qty[1], 0) + COALESCE(x.required_qty[2], 0) + COALESCE(x.required_qty[3], 0)) AS "3-day plan"
             FROM vendor_ops.material_requirement_plan_line x JOIN core.vendor_material_allocation a USING (allocation_id) JOIN core.material m ON m.material_id = a.material_id JOIN core.shop s ON s.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = s.plant_id WHERE x.submission_id = $1::uuid ORDER BY m.material_number`,
  CHECKLIST: `SELECT parameter_code AS "Parameter", parameter_name AS "Name", factor_label AS "Factor", COALESCE(response_display, '(unanswered)') AS "Response", COALESCE(lower(norm_indicator), '') AS "Norm", remarks AS "Remarks"
             FROM reporting.fact_checklist_response WHERE submission_id = $1::uuid ORDER BY sequence_no`,
};

export default async function Page({ params }: PageProps<"/vendor/history/[id]">) {
  const s = await requireRole("VENDOR");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const sub = await prisma.vendor_submission.findUnique({ where: { submission_id: id }, include: { app_user: true, production_plan_version: { include: { production_plan: true } } } });
  if (!sub || sub.vendor_id !== s.vendorId) notFound();
  const rows = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(DETAIL_SQL[sub.module_code], id);
  const cols = rows[0] ? Object.keys(rows[0]) : [];
  const next = await prisma.vendor_submission.findFirst({ where: { supersedes_submission_id: sub.submission_id } });

  return (
    <div className="space-y-4">
      <PageHeader title={`${MODULE_LABEL[sub.module_code]} · ${fmtDate(sub.reporting_date)} · version ${sub.version_no}`} actions={<Link href="/vendor/history" className="text-sm text-brand-600 hover:underline">Back to history</Link>} />
      <Card>
        <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Submitted">{fmtDateTime(sub.submitted_at)}</Field>
          <Field label="By">{sub.app_user?.login_id}</Field>
          <Field label="Validation"><Badge tone="green">{sub.status.toLowerCase()}</Badge></Field>
          <Field label="Plan">{sub.production_plan_version ? `${sub.production_plan_version.production_plan.plan_code} v${sub.production_plan_version.version_no}` : null}</Field>
          <Field label="Late">{sub.is_late ? `Yes: ${sub.delay_reason}` : "No"}</Field>
          <Field label="Revision">
            {sub.supersedes_submission_id ? <Link className="text-brand-600 hover:underline" href={`/vendor/history/${sub.supersedes_submission_id}`}>previous v{sub.version_no - 1}</Link> : "first"}
            {next && <> · <Link className="text-brand-600 hover:underline" href={`/vendor/history/${next.submission_id}`}>next v{next.version_no}</Link></>}
          </Field>
        </dl>
      </Card>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50"><tr>{cols.map((c) => <th key={c} className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">{c}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={i}>{cols.map((c) => {
                const v = r[c];
                return <td key={c} className="whitespace-nowrap px-3 py-1.5 text-slate-700">{v instanceof Date ? fmtDate(v) : v === null || v === undefined ? "" : String(v)}</td>;
              })}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

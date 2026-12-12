import Link from "next/link";
import { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { businessToday } from "@/lib/scope";
import { getSetting } from "@/lib/settings";
import { fgRows, latestToday } from "@/lib/vendor-data";
import { lateness } from "@/lib/submissions";
import { SubmitForm, NumInput } from "@/components/submit-form";
import { PageHeader, Note, Badge } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { submitFgStock, submitFgCoverage, submitRollingPlan } from "./actions";

type StockRow = { hmi_stock_qty: Prisma.Decimal | null; vendor_warehouse_stock_qty: Prisma.Decimal | null; t1_vendor_stock_qty: Prisma.Decimal | null; vendor_transit_qty: Prisma.Decimal | null; t1_vendor_transit_qty: Prisma.Decimal | null; wip_qty: Prisma.Decimal | null };
type CovRow = { d_plus_2_coverage_qty: Prisma.Decimal | null; d_plus_3_coverage_qty: Prisma.Decimal | null; vendor_reported_coverage_days: Prisma.Decimal | null };

const th = "whitespace-nowrap px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500";
const td = "whitespace-nowrap px-2 py-1.5 text-sm text-slate-700";

const TABS = [
  { id: "stock", label: "A. Actual FG Stock" },
  { id: "coverage", label: "B. FG Stock Coverage" },
  { id: "rolling", label: "C. Four-Hour Rolling Plan" },
];

export default async function Page({ searchParams }: PageProps<"/vendor/fg-stock">) {
  const s = await requireRole("VENDOR");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const tab = TABS.some((t) => t.id === sp.tab) ? sp.tab! : "stock";
  const date = businessToday();
  const rows = await fgRows(s.vendorId!, date);
  const moduleCode = tab === "stock" ? "FG_STOCK" : tab === "coverage" ? "FG_COVERAGE" : "ROLLING_PLAN";
  const late = await lateness(s.vendorId!, moduleCode, date);
  const dueLabel = late.dueAt ? `${fmtDateTime(late.dueAt).split(", ")[1]} due time` : undefined;

  const identity = (r: (typeof rows)[number]) => (
    <>
      <td className={td}>{r.plant_code} · {r.shop_name}</td>
      <td className={td}><span className="font-mono text-xs">{r.material_number}</span> · {r.material_name}</td>
      <td className={td}>{r.plan_code ? `${r.plan_code} v${r.plan_version_no}` : <span className="text-amber-700">no plan line</span>}</td>
    </>
  );

  let body: React.ReactNode;
  if (tab === "stock") {
    const last = await latestToday<StockRow>("fg_stock_position", "allocation_id", s.vendorId!, date);
    body = (
      <SubmitForm action={submitFgStock} late={late.late} dueLabel={dueLabel} submitLabel="Submit FG stock">
        <Note>Transit and WIP are stored separately and are not counted as usable stock until HMIL confirms the rule. Submit genuine values even when stock is below requirement. Leave a row blank to skip it.</Note>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50"><tr>
              <th className={th}>Plant / Shop</th><th className={th}>Material</th><th className={th}>Plan</th>
              <th className={th}>D+0</th><th className={th}>D+1</th><th className={th}>D+2</th><th className={th}>3-day</th>
              <th className={th}>HMI stock</th><th className={th}>Vendor WH</th><th className={th}>T1 vendor</th>
              <th className={th}>Vendor transit</th><th className={th}>T1 transit</th><th className={th}>WIP</th><th className={th}>Remarks</th><th className={th}>Last today</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const l = last.get(r.allocation_id);
                return (
                  <tr key={r.allocation_id}>
                    {identity(r)}
                    <td className={`${td} text-right tabular-nums`}>{fmtQty(r.d0_qty)}</td>
                    <td className={`${td} text-right tabular-nums`}>{fmtQty(r.d1_qty)}</td>
                    <td className={`${td} text-right tabular-nums`}>{fmtQty(r.d2_qty)}</td>
                    <td className={`${td} text-right font-semibold tabular-nums`}>{fmtQty(r.three_day_qty)}</td>
                    {(["hmi", "wh", "t1", "transit", "t1transit", "wip"] as const).map((f) => <td key={f} className={td}><NumInput name={`${f}.${r.allocation_id}`} /></td>)}
                    <td className={td}><input name={`remarks.${r.allocation_id}`} maxLength={1000} className="w-40 rounded border border-slate-300 px-2 py-1 text-sm" /></td>
                    <td className={`${td} text-xs text-slate-500`}>
                      {l ? <>v{l.version_no} {fmtDateTime(l.submitted_at).split(", ")[1]}<br />HMI {fmtQty(l.hmi_stock_qty)} · WH {fmtQty(l.vendor_warehouse_stock_qty)} · T1 {fmtQty(l.t1_vendor_stock_qty)}<br />Transit {fmtQty(l.vendor_transit_qty)} · T1T {fmtQty(l.t1_vendor_transit_qty)} · WIP {fmtQty(l.wip_qty)}</> : <Badge tone="grey">Pending</Badge>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SubmitForm>
    );
  } else if (tab === "coverage") {
    const last = await latestToday<CovRow>("fg_coverage_detail", "allocation_id", s.vendorId!, date);
    body = (
      <SubmitForm action={submitFgCoverage} late={late.late} dueLabel={dueLabel} submitLabel="Submit FG coverage">
        <Note>D+2 and D+3 coverage quantities and coverage days are your own figures. Mini-SAP calculates shortage and coverage separately once the formula is approved.</Note>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50"><tr>
              <th className={th}>Plant / Shop</th><th className={th}>Material</th><th className={th}>Plan</th><th className={th}>3-day req.</th>
              <th className={th}>D+2 coverage qty</th><th className={th}>D+3 coverage qty</th><th className={th}>Coverage days</th><th className={th}>Coverage hours</th><th className={th}>Remarks</th><th className={th}>Last today</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const l = last.get(r.allocation_id);
                return (
                  <tr key={r.allocation_id}>
                    {identity(r)}
                    <td className={`${td} text-right tabular-nums`}>{fmtQty(r.three_day_qty)}</td>
                    {(["d2", "d3", "days", "hours"] as const).map((f) => <td key={f} className={td}><NumInput name={`${f}.${r.allocation_id}`} /></td>)}
                    <td className={td}><input name={`remarks.${r.allocation_id}`} maxLength={1000} className="w-40 rounded border border-slate-300 px-2 py-1 text-sm" /></td>
                    <td className={`${td} text-xs text-slate-500`}>{l ? <>v{l.version_no} · D+2 {fmtQty(l.d_plus_2_coverage_qty)} · D+3 {fmtQty(l.d_plus_3_coverage_qty)} · {fmtQty(l.vendor_reported_coverage_days)} days</> : <Badge tone="grey">Pending</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">Coverage days are needed for the daily FG coverage update to count as complete.</p>
      </SubmitForm>
    );
  } else {
    const selected = rows.find((r) => r.allocation_id === sp.alloc) ?? rows[0];
    const [slots, t01] = await Promise.all([
      prisma.slot_definition.findMany({ where: { approval_status: { not: "RETIRED" }, plant_id: null }, orderBy: { slot_seq: "asc" } }),
      getSetting<string | null>("rolling_plan.t01_start_time", null),
    ]);
    const done = await prisma.$queryRaw<{ allocation_id: string; n: bigint }[]>`
      SELECT x.allocation_id, count(DISTINCT s.submission_id) AS n FROM vendor_ops.rolling_plan_slot x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ${s.vendorId}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      GROUP BY 1`;
    const doneMap = new Map(done.map((d) => [d.allocation_id, Number(d.n)]));
    const current = selected ? await prisma.$queryRaw<{ slot_code: string; planned_supply_qty: Prisma.Decimal | null; actual_supply_qty: Prisma.Decimal | null; expected_supply_qty: Prisma.Decimal | null; supply_status: string; version_no: number; submitted_at: Date }[]>`
      SELECT DISTINCT ON (d.slot_code) d.slot_code, x.planned_supply_qty, x.actual_supply_qty, x.expected_supply_qty, x.supply_status, s.version_no, s.submitted_at
      FROM vendor_ops.rolling_plan_slot x
      JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      JOIN planning.slot_definition d ON d.slot_definition_id = x.slot_definition_id
      WHERE x.allocation_id = ${selected.allocation_id}::uuid AND s.reporting_date = ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY d.slot_code, s.submitted_at DESC` : [];
    const cur = new Map(current.map((c) => [c.slot_code, c]));

    body = !selected ? <Note>No FG materials are allocated to you.</Note> : (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {rows.map((r) => (
            <Link key={r.allocation_id} href={`/vendor/fg-stock?tab=rolling&alloc=${r.allocation_id}`}
              className={`rounded-md px-2.5 py-1 text-xs ring-1 ${r.allocation_id === selected.allocation_id ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-slate-700 ring-slate-200"}`}>
              {r.material_number} · {r.plant_code} {r.shop_name.replace(" Shop", "")} {doneMap.get(r.allocation_id) ? "✓" : ""}
            </Link>
          ))}
        </div>
        <Note>
          T01–T12 are twelve four-hour slots covering 48 hours from {fmtDate(date)} (V5.1 schema). Every save is kept; the latest one is the current position.
          {t01 ? ` T01 starts at ${t01}.` : " Slot clock times are not shown because the T01 start time is still waiting for HMIL approval."} The balance formula is not approved yet, so balance is left empty.
        </Note>
        <SubmitForm action={submitRollingPlan} late={late.late} dueLabel={dueLabel} submitLabel={`Submit rolling plan for ${selected.material_number}`}>
          <input type="hidden" name="allocationId" value={selected.allocation_id} />
          <div className="text-sm text-slate-600">{selected.plant_code} · {selected.shop_name} · <span className="font-mono text-xs">{selected.material_number}</span> {selected.material_name} · {selected.plan_code ? `${selected.plan_code} v${selected.plan_version_no}` : "no plan line"} · 3-day requirement {fmtQty(selected.three_day_qty)}</div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50"><tr>
                <th className={th}>Slot</th><th className={th}>Day</th><th className={th}>Planned</th><th className={th}>Actual</th><th className={th}>Expected</th><th className={th}>Status</th><th className={th}>Remarks</th><th className={th}>Current position</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {slots.map((sl) => {
                  const c = cur.get(sl.slot_code);
                  return (
                    <tr key={sl.slot_definition_id}>
                      <td className={`${td} font-medium`}>{sl.slot_code}</td>
                      <td className={td}>D+{Math.floor(sl.start_offset_minutes / 1440)}</td>
                      <td className={td}><NumInput name={`planned.${sl.slot_code}`} /></td>
                      <td className={td}><NumInput name={`actual.${sl.slot_code}`} /></td>
                      <td className={td}><NumInput name={`expected.${sl.slot_code}`} /></td>
                      <td className={td}>
                        <select name={`status.${sl.slot_code}`} defaultValue="PENDING" className="rounded border border-slate-300 px-1 py-1 text-sm">
                          <option>PENDING</option><option>SUPPLIED</option><option>PARTIAL</option><option>DELAYED</option>
                        </select>
                      </td>
                      <td className={td}><input name={`remarks.${sl.slot_code}`} maxLength={500} className="w-40 rounded border border-slate-300 px-2 py-1 text-sm" /></td>
                      <td className={`${td} text-xs text-slate-500`}>
                        {c ? <>P {fmtQty(c.planned_supply_qty)} · A {fmtQty(c.actual_supply_qty)} · E {fmtQty(c.expected_supply_qty)} <Badge tone={c.supply_status === "DELAYED" ? "red" : c.supply_status === "SUPPLIED" ? "green" : "yellow"}>{c.supply_status.toLowerCase()}</Badge> v{c.version_no}</> : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SubmitForm>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader title="FG Stock Details" subtitle={`Reporting date ${fmtDate(date)} · material and plan identity come from your production plan`} />
      <div className="flex gap-1 text-sm">
        {TABS.map((t) => (
          <Link key={t.id} href={`/vendor/fg-stock?tab=${t.id}`} className={`rounded-md px-3 py-1.5 ${tab === t.id ? "bg-brand-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>{t.label}</Link>
        ))}
      </div>
      {late.late && <Note>The due time has passed and you have not sent this update today, so a delay reason is required.</Note>}
      {body}
    </div>
  );
}

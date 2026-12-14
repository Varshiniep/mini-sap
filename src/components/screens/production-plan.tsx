import Link from "next/link";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type { SessionPayload } from "@/lib/session";
import { visibleVendorIds, businessToday } from "@/lib/scope";
import { Note, PageHeader, Pager } from "@/components/ui";
import { fmtDate, fmtQty, isoDate, qs } from "@/lib/format";
import { MonthSelect } from "./month-select";

type Params = Record<string, string | undefined>;

export const PLAN_DAYS = 10; // D+0 .. D+9

type PlanRow = {
  plan_line_id: string;
  requirement_date: Date;
  vendor_code: string;
  vendor_name: string;
  plant_code: string;
  shop_name: string;
  material_number: string;
  material_name: string;
  dq: (Prisma.Decimal | null)[];
  fh: Prisma.Decimal | null;
  mr3: Prisma.Decimal | null;
};

type DiffRow = {
  allocation_code: string;
  requirement_date: Date;
  vendor_code: string;
  vendor_name: string;
  plant_code: string;
  shop_name: string;
  material_number: string;
  material_name: string;
  old_qty: Prisma.Decimal | null;
  new_qty: Prisma.Decimal | null;
};

const PAGE_SIZE = 50;
const ROLLING = "3m";

/** 4-hour plan: qty per 4-hour slot of the required date (day starts 12 AM). From the plan file, else day qty / 6 rounded up. */
function fourHourPlan(r: PlanRow): number | null {
  if (r.fh !== null) return Number(r.fh);
  return r.dq[0] === null ? null : Math.ceil(Number(r.dq[0]) / 6);
}

const monthLabel = (ym: string) =>
  new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const addMonths = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

const th = "px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap";
const td = "px-3 py-2 whitespace-nowrap";

/**
 * Production Plan screen, shared by every portal and read-only for all of them
 * (the plan is preloaded; MRPs check plan changes in Plan Feasibility).
 * Shows the ACTIVE version of each monthly plan: the 3-month rolling plan by
 * default, or one month picked from the Period dropdown. Each row is one
 * requirement date; D+0..D+9 are the same part's requirement on that date and
 * the nine calendar days after it. The three-day plan is the vendor's saved
 * Daily Material Requirement Plan for that day (closing + WIP + D + D+1 + D+2),
 * else D+0 + D+1 + D+2, the same value the stock pages and MRP/Chief portals show.
 */
export async function ProductionPlanScreen({ session, params, basePath }: { session: SessionPayload; params: Params; basePath: string }) {
  const vendorIds = await visibleVendorIds(session);
  const today = businessToday();
  const isVendor = session.role === "VENDOR";

  const plans = await prisma.production_plan.findMany({ orderBy: { horizon_start_date: "asc" } });
  if (plans.length === 0) return <PageHeader title="Production Plan" subtitle="No production plans have been published." />;

  // Compare mode is kept for MRP feasibility checks (linked from the MRP dashboard); vendors never see it.
  if (params.mode === "compare" && !isVendor) return <CompareView params={params} basePath={basePath} vendorIds={vendorIds} plans={plans} />;

  const thisMonth = today.slice(0, 7);
  const planMonths = [...new Set(plans.map((p) => isoDate(p.horizon_start_date).slice(0, 7)))];
  const options = [
    { value: ROLLING, label: `3-month plan (${monthLabel(thisMonth)} – ${monthLabel(addMonths(thisMonth, 2))})` },
    ...planMonths.slice().reverse().map((m) => ({ value: m, label: monthLabel(m) })),
  ];
  const month = params.month && planMonths.includes(params.month) ? params.month : ROLLING;
  // The rolling view starts today, so its first rows are the ones the stock pages check against.
  const from = month === ROLLING ? today : month + "-01";
  const to = month === ROLLING ? monthEnd(addMonths(thisMonth, 2)) : monthEnd(month);
  const page = Math.max(1, Number(params.page) || 1);

  const conds: Prisma.Sql[] = [
    Prisma.sql`pv.status = 'ACTIVE'`,
    Prisma.sql`pl.requirement_date BETWEEN ${from}::date AND ${to}::date`,
  ];
  if (vendorIds !== null) {
    if (vendorIds.length === 0) conds.push(Prisma.sql`FALSE`);
    else conds.push(Prisma.sql`a.vendor_id IN (${Prisma.join(vendorIds.map((id) => Prisma.sql`${id}::uuid`))})`);
  }
  const fromSql = Prisma.sql`
    FROM planning.production_plan_line pl
    JOIN planning.production_plan_version pv ON pv.plan_version_id = pl.plan_version_id
    JOIN core.vendor_material_allocation a   ON a.allocation_id = pl.allocation_id
    JOIN core.vendor v   ON v.vendor_id = a.vendor_id
    JOIN core.material m ON m.material_id = a.material_id
    JOIN core.shop s     ON s.shop_id = a.shop_id
    JOIN core.plant p    ON p.plant_id = s.plant_id
    WHERE ${Prisma.join(conds, " AND ")}`;
  const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n ${fromSql}`;
  const total = Number(n);

  // Page first, then look up D+0..D+9 from the ACTIVE version of whichever plan covers each date.
  const rows = await prisma.$queryRaw<PlanRow[]>`
    SELECT x.*, ARRAY(
             -- D+n = the n-th plan day from the required date (HMI plans every day, so this is
             -- the calendar day), the same rule as fact_plan_requirement.
             SELECT d.qty FROM (
               SELECT DISTINCT ON (l2.requirement_date) l2.requirement_date AS dt, l2.requirement_qty AS qty
               FROM planning.production_plan_line l2
               JOIN planning.production_plan_version v2 ON v2.plan_version_id = l2.plan_version_id AND v2.status = 'ACTIVE'
               WHERE l2.allocation_id = x.allocation_id AND l2.requirement_date >= x.requirement_date
               ORDER BY l2.requirement_date LIMIT ${PLAN_DAYS}) d
             ORDER BY d.dt) AS dq,
           -- per-slot qty: the file's 4-Hour Plan is stored in all six slots; older slot data is averaged
           (SELECT CEIL(sum(sd.demand_qty) / count(*))
            FROM planning.slot_demand sd
            JOIN planning.production_plan_version v3 ON v3.plan_version_id = sd.plan_version_id AND v3.status = 'ACTIVE'
            WHERE sd.allocation_id = x.allocation_id AND sd.demand_date = x.requirement_date
            HAVING count(*) > 0) AS fh,
           -- 3-day plan the vendor saved for that day in the Daily Material Requirement Plan
           -- (closing stock + WIP + D + D+1 + D+2), the same value the stock pages and MRP/Chief portals use
           (SELECT COALESCE(ml.closing_stock_qty, 0) + COALESCE(ml.wip_qty, 0) + COALESCE(ml.required_qty[1], 0)
                   + COALESCE(ml.required_qty[2], 0) + COALESCE(ml.required_qty[3], 0)
            FROM vendor_ops.material_requirement_plan_line ml
            JOIN vendor_ops.vendor_submission ms ON ms.submission_id = ml.submission_id
            WHERE ml.allocation_id = x.allocation_id AND ms.reporting_date = x.requirement_date AND ms.status IN ('SUBMITTED','VALIDATED')
            ORDER BY ms.version_no DESC LIMIT 1) AS mr3
    FROM (
      SELECT pl.plan_line_id, pl.allocation_id, pl.requirement_date, v.vendor_code, v.vendor_name,
             p.plant_code, s.shop_code, s.shop_name, m.material_number, m.material_name
      ${fromSql}
      ORDER BY pl.requirement_date, p.plant_code, s.shop_code, m.material_number, v.vendor_code
      LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}
    ) x
    ORDER BY x.requirement_date, x.plant_code, x.shop_code, x.material_number, x.vendor_code`;

  const days = Array.from({ length: PLAN_DAYS }, (_, i) => i);
  const firstNo = (page - 1) * PAGE_SIZE;

  return (
    <div>
      <PageHeader
        title="Production Plan"
        subtitle={isVendor ? undefined : "Three-month rolling plan, by part and required date. View only."}
      />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <MonthSelect basePath={basePath} value={month} options={options} />
        {!isVendor && (
          <span className="text-xs text-slate-500">
            Three-day plan = closing stock + WIP + D + D+1 + D+2 from the vendor&apos;s Daily Material Requirement Plan (plan D + D+1 + D+2 until it is saved). 4-hour plan = quantity to supply in each 4-hour slot of the required date (from 12 AM).
            D+n is the requirement n days after the required date (HMI produces every day).
          </span>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left">
            <tr>
              <th className={th}>S.No</th>
              <th className={th}>Required date</th>
              {!isVendor && <th className={th}>Vendor</th>}
              <th className={th}>Plant</th>
              <th className={th}>Shop</th>
              <th className={th}>Material</th>
              <th className={th}>Part description</th>
              <th className={`${th} text-right bg-brand-50 text-brand-700`}>Three-day plan</th>
              <th className={`${th} text-right bg-amber-50 text-amber-800`}>4-hour plan</th>
              {days.map((d) => <th key={d} className={`${th} text-right`}>D+{d}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={10 + PLAN_DAYS} className="px-3 py-6 text-center text-slate-500">No plan lines for this period.</td></tr>
            )}
            {rows.map((r, i) => {
              const three = r.mr3 !== null ? Number(r.mr3) : [0, 1, 2].reduce((sum, k) => sum + Number(r.dq[k] ?? 0), 0);
              const fh = fourHourPlan(r);
              return (
                <tr key={r.plan_line_id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={`${td} text-slate-500`}>{firstNo + i + 1}</td>
                  <td className={td}>{fmtDate(r.requirement_date)}</td>
                  {!isVendor && <td className={td} title={r.vendor_name}>{r.vendor_code}</td>}
                  <td className={td}>{r.plant_code}</td>
                  <td className={td}>{r.shop_name}</td>
                  <td className={`${td} font-mono text-xs`}>{r.material_number}</td>
                  <td className={td}>{r.material_name}</td>
                  <td className={`${td} bg-brand-50 text-right font-semibold`}>{fmtQty(three)}</td>
                  <td className={`${td} bg-amber-50 text-right font-semibold`}>{fh === null ? <span className="text-slate-300">–</span> : fmtQty(fh)}</td>
                  {days.map((d) => <td key={d} className={`${td} text-right`}>{r.dq[d] === null ? <span className="text-slate-300">–</span> : fmtQty(r.dq[d])}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => basePath + qs({ month }, { page: p })} />
    </div>
  );
}

type PlanRec = Awaited<ReturnType<typeof prisma.production_plan.findMany>>[number];

/** Version comparison (MRP feasibility checks). Not shown to vendors. */
async function CompareView({ params, basePath, vendorIds, plans }: { params: Params; basePath: string; vendorIds: string[] | null; plans: PlanRec[] }) {
  const today = businessToday();
  const withVersions = await prisma.production_plan_version.groupBy({ by: ["production_plan_id"], _count: true });
  const revised = plans.filter((p) => (withVersions.find((w) => w.production_plan_id === p.production_plan_id)?._count ?? 0) > 1);
  const current = plans.find((p) => isoDate(p.horizon_start_date) <= today && today <= isoDate(p.horizon_end_date));
  const plan = plans.find((p) => p.plan_code === params.plan) ?? (current && revised.includes(current) ? current : revised.at(-1) ?? current ?? plans.at(-1)!);
  const versions = await prisma.production_plan_version.findMany({ where: { production_plan_id: plan.production_plan_id }, orderBy: { version_no: "desc" } });
  const version = versions.find((v) => String(v.version_no) === params.version) ?? versions.find((v) => v.status === "ACTIVE") ?? versions[0];
  const page = Math.max(1, Number(params.page) || 1);
  const back = <Link href={basePath} className="text-sm text-brand-600 hover:underline">Back to Production Plan</Link>;

  const older = versions.find((v) => v.plan_version_id === version.supersedes_version_id) ?? versions.find((v) => v.version_no < version.version_no);
  if (!older) {
    return (
      <div>
        <PageHeader title="Compare plan versions" subtitle={`${plan.plan_code}`} actions={back} />
        <Note>{plan.plan_code} has only one version, so there is nothing to compare.</Note>
      </div>
    );
  }
  const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (vendorIds !== null) {
    if (vendorIds.length === 0) conds.push(Prisma.sql`FALSE`);
    else conds.push(Prisma.sql`v.vendor_id IN (${Prisma.join(vendorIds.map((id) => Prisma.sql`${id}::uuid`))})`);
  }
  const from = Prisma.sql`
    FROM (
      SELECT COALESCE(o.allocation_id, n.allocation_id) AS allocation_id,
             COALESCE(o.requirement_date, n.requirement_date) AS requirement_date,
             o.requirement_qty AS old_qty, n.requirement_qty AS new_qty
      FROM (SELECT * FROM planning.production_plan_line WHERE plan_version_id = ${older.plan_version_id}::uuid) o
      FULL JOIN (SELECT * FROM planning.production_plan_line WHERE plan_version_id = ${version.plan_version_id}::uuid) n
        ON n.allocation_id = o.allocation_id AND n.requirement_date = o.requirement_date
      WHERE o.requirement_qty IS DISTINCT FROM n.requirement_qty
    ) d
    JOIN core.vendor_material_allocation a ON a.allocation_id = d.allocation_id
    JOIN core.vendor v   ON v.vendor_id = a.vendor_id
    JOIN core.material m ON m.material_id = a.material_id
    JOIN core.shop s     ON s.shop_id = a.shop_id
    JOIN core.plant p    ON p.plant_id = s.plant_id
    WHERE ${Prisma.join(conds, " AND ")}`;
  const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n ${from}`;
  const rows = await prisma.$queryRaw<DiffRow[]>`
    SELECT a.allocation_code, d.requirement_date, d.old_qty, d.new_qty,
           v.vendor_code, v.vendor_name, p.plant_code, s.shop_name, m.material_number, m.material_name
    ${from}
    ORDER BY d.requirement_date, v.vendor_code, m.material_number
    LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`;
  const base = { mode: "compare", plan: plan.plan_code, version: String(version.version_no) };

  return (
    <div>
      <PageHeader title="Compare plan versions" subtitle={`${plan.plan_code}: v${older.version_no} → v${version.version_no}${version.revision_reason ? ` · ${version.revision_reason}` : ""}`} actions={back} />
      <p className="mb-3 text-sm text-slate-600">
        Showing requirement changes from version {older.version_no} to version {version.version_no}. Both versions are kept; nothing is overwritten.
      </p>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left">
            <tr>
              <th className={th}>Required date</th><th className={th}>Vendor</th><th className={th}>Plant / Shop</th><th className={th}>Material</th>
              <th className={`${th} text-right`}>v{older.version_no} qty</th><th className={`${th} text-right`}>v{version.version_no} qty</th><th className={`${th} text-right`}>Difference</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">No requirement differences.</td></tr>}
            {rows.map((r) => {
              const diff = Number(r.new_qty ?? 0) - Number(r.old_qty ?? 0);
              return (
                <tr key={r.allocation_code + isoDate(r.requirement_date)} className="border-t border-slate-100">
                  <td className={td}>{fmtDate(r.requirement_date)}</td>
                  <td className={td}>{r.vendor_code} · {r.vendor_name}</td>
                  <td className={td}>{r.plant_code} · {r.shop_name}</td>
                  <td className={td}><span className="font-mono text-xs">{r.material_number}</span> · {r.material_name}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.old_qty)}</td>
                  <td className={`${td} text-right`}>{fmtQty(r.new_qty)}</td>
                  <td className={`${td} text-right font-semibold ${diff > 0 ? "text-red-700" : "text-emerald-700"}`}>{diff > 0 ? "+" : ""}{fmtQty(diff)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageSize={PAGE_SIZE} total={Number(n)} hrefFor={(p) => basePath + qs(base, { page: p })} />
    </div>
  );
}

import Link from "next/link";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import type { SessionPayload } from "@/lib/session";
import { visibleVendorIds, businessToday } from "@/lib/scope";
import { Badge, Card, DataTable, Note, PageHeader, Pager, statusTone } from "@/components/ui";
import { fmtDate, fmtQty, isoDate, qs } from "@/lib/format";

type Params = Record<string, string | undefined>;

type PlanRow = {
  plan_line_id: string;
  plan_code: string;
  plan_version_no: number;
  plan_version_status: string;
  requirement_date: Date;
  d0_qty: Prisma.Decimal;
  d1_qty: Prisma.Decimal | null;
  d2_qty: Prisma.Decimal | null;
  three_day_qty: Prisma.Decimal;
  vendor_code: string;
  vendor_name: string;
  plant_code: string;
  shop_name: string;
  material_number: string;
  material_name: string;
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

const inputCls = "rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm";

/**
 * Production Plan screen (blueprint 6, 8.3). Shared by every portal; what the
 * user sees is limited by visibleVendorIds(). D+0/D+1/D+2 and the three-day
 * requirement come from reporting.fact_plan_requirement so the formula lives
 * in one place (the database), not in each screen.
 */
export async function ProductionPlanScreen({ session, params, basePath }: { session: SessionPayload; params: Params; basePath: string }) {
  const vendorIds = await visibleVendorIds(session);
  const today = businessToday();

  const plans = await prisma.production_plan.findMany({ orderBy: { horizon_start_date: "desc" } });
  if (plans.length === 0) return <PageHeader title="Production Plan" subtitle="No production plans have been published." />;

  // Default to the plan whose horizon contains today, else the latest.
  const defaultPlan = plans.find((p) => isoDate(p.horizon_start_date) <= today && today <= isoDate(p.horizon_end_date)) ?? plans[0];
  const plan = plans.find((p) => p.plan_code === params.plan) ?? defaultPlan;

  const versions = await prisma.production_plan_version.findMany({
    where: { production_plan_id: plan.production_plan_id },
    orderBy: { version_no: "desc" },
  });
  const active = versions.find((v) => v.status === "ACTIVE") ?? versions[0];
  const version = versions.find((v) => String(v.version_no) === params.version) ?? active;
  const mode = params.mode === "compare" && versions.length > 1 ? "compare" : "lines";

  const shops = await prisma.shop.findMany({ include: { plant: true }, orderBy: [{ plant: { plant_code: "asc" } }, { shop_code: "asc" }] });
  const page = Math.max(1, Number(params.page) || 1);

  const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (vendorIds !== null) {
    if (vendorIds.length === 0) where.push(Prisma.sql`FALSE`);
    else where.push(Prisma.sql`v.vendor_id IN (${Prisma.join(vendorIds.map((id) => Prisma.sql`${id}::uuid`))})`);
  }
  if (params.plant) where.push(Prisma.sql`p.plant_code = ${params.plant}`);
  if (params.shop) where.push(Prisma.sql`s.shop_code = ${params.shop}`);
  if (params.material) {
    const like = `%${params.material}%`;
    where.push(Prisma.sql`(m.material_number ILIKE ${like} OR m.material_name ILIKE ${like})`);
  }
  if (params.vendor && session.role !== "VENDOR") {
    const like = `%${params.vendor}%`;
    where.push(Prisma.sql`(v.vendor_code ILIKE ${like} OR v.vendor_name ILIKE ${like})`);
  }
  const dateFilter = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : undefined;

  const baseParams: Params = {
    plan: plan.plan_code,
    version: String(version.version_no),
    mode,
    date: dateFilter,
    plant: params.plant,
    shop: params.shop,
    material: params.material,
    vendor: params.vendor,
  };

  let table: React.ReactNode;
  let total = 0;

  if (mode === "lines") {
    const conds = [...where, Prisma.sql`f.plan_version_id = ${version.plan_version_id}::uuid`];
    if (dateFilter) conds.push(Prisma.sql`f.requirement_date = ${dateFilter}::date`);
    const whereSql = Prisma.join(conds, " AND ");
    const from = Prisma.sql`
      FROM reporting.fact_plan_requirement f
      JOIN core.vendor v   ON v.vendor_id = f.vendor_id
      JOIN core.material m ON m.material_id = f.material_id
      JOIN core.shop s     ON s.shop_id = f.shop_id
      JOIN core.plant p    ON p.plant_id = s.plant_id
      WHERE ${whereSql}`;
    const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n ${from}`;
    total = Number(n);
    const rows = await prisma.$queryRaw<PlanRow[]>`
      SELECT f.plan_line_id, f.plan_code, f.plan_version_no, f.plan_version_status, f.requirement_date,
             f.d0_qty, f.d1_qty, f.d2_qty, f.three_day_qty,
             v.vendor_code, v.vendor_name, p.plant_code, s.shop_name, m.material_number, m.material_name
      ${from}
      ORDER BY f.requirement_date, v.vendor_code, p.plant_code, s.shop_code, m.material_number
      LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`;

    table = (
      <>
        <DataTable
          rows={rows}
          rowKey={(r) => r.plan_line_id}
          empty="No plan lines match these filters."
          columns={[
            { key: "date", header: "Requirement date", cell: (r) => fmtDate(r.requirement_date) },
            ...(session.role === "VENDOR" ? [] : [{ key: "vendor", header: "Vendor", cell: (r: PlanRow) => <span title={r.vendor_name}>{r.vendor_code} · {r.vendor_name}</span> }]),
            { key: "plant", header: "Plant", cell: (r) => r.plant_code },
            { key: "shop", header: "Shop", cell: (r) => r.shop_name },
            { key: "mat", header: "Material", cell: (r) => <span><span className="font-mono text-xs">{r.material_number}</span> · {r.material_name}</span> },
            { key: "d0", header: "D+0", align: "right", cell: (r) => fmtQty(r.d0_qty) },
            { key: "d1", header: "D+1", align: "right", cell: (r) => fmtQty(r.d1_qty) },
            { key: "d2", header: "D+2", align: "right", cell: (r) => fmtQty(r.d2_qty) },
            { key: "d3", header: "Three-day", align: "right", cell: (r) => <span className="font-semibold">{fmtQty(r.three_day_qty)}</span> },
          ]}
        />
        <Pager page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => basePath + qs(baseParams, { page: p })} />
      </>
    );
  } else {
    // Compare the selected version with the one it supersedes (blueprint 6.4 step 7).
    const older = versions.find((v) => v.plan_version_id === version.supersedes_version_id)
      ?? versions.find((v) => v.version_no < version.version_no);
    if (!older) {
      table = <Note>Version {version.version_no} is the first version of this plan, so there is nothing to compare with.</Note>;
    } else {
      const conds = [...where];
      if (dateFilter) conds.push(Prisma.sql`d.requirement_date = ${dateFilter}::date`);
      const whereSql = Prisma.join(conds, " AND ");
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
        WHERE ${whereSql}`;
      const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n ${from}`;
      total = Number(n);
      const rows = await prisma.$queryRaw<DiffRow[]>`
        SELECT a.allocation_code, d.requirement_date, d.old_qty, d.new_qty,
               v.vendor_code, v.vendor_name, p.plant_code, s.shop_name, m.material_number, m.material_name
        ${from}
        ORDER BY d.requirement_date, v.vendor_code, m.material_number
        LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`;
      table = (
        <>
          <p className="mb-3 text-sm text-slate-600">
            Showing requirement changes from version {older.version_no} to version {version.version_no}. Both versions are kept; nothing is overwritten.
          </p>
          <DataTable
            rows={rows}
            rowKey={(r) => r.allocation_code + isoDate(r.requirement_date)}
            empty="No requirement differences for these filters."
            columns={[
              { key: "date", header: "Requirement date", cell: (r) => fmtDate(r.requirement_date) },
              ...(session.role === "VENDOR" ? [] : [{ key: "vendor", header: "Vendor", cell: (r: DiffRow) => `${r.vendor_code} · ${r.vendor_name}` }]),
              { key: "plant", header: "Plant / Shop", cell: (r) => `${r.plant_code} · ${r.shop_name}` },
              { key: "mat", header: "Material", cell: (r) => <span><span className="font-mono text-xs">{r.material_number}</span> · {r.material_name}</span> },
              { key: "old", header: `v${older.version_no} qty`, align: "right", cell: (r) => fmtQty(r.old_qty) },
              { key: "new", header: `v${version.version_no} qty`, align: "right", cell: (r) => fmtQty(r.new_qty) },
              {
                key: "diff", header: "Difference", align: "right",
                cell: (r) => {
                  const diff = Number(r.new_qty ?? 0) - Number(r.old_qty ?? 0);
                  return <span className={diff > 0 ? "font-semibold text-red-700" : "font-semibold text-emerald-700"}>{diff > 0 ? "+" : ""}{fmtQty(diff)}</span>;
                },
              },
            ]}
          />
          <Pager page={page} pageSize={PAGE_SIZE} total={total} hrefFor={(p) => basePath + qs(baseParams, { page: p })} />
        </>
      );
    }
  }

  return (
    <div>
      <PageHeader
        title="Production Plan"
        subtitle={session.role === "VENDOR" ? "Your three-month rolling plan, by material and requirement date. View only." : "Material-and-date requirements by plan version."}
        actions={session.role === "PLANNING" ? (
          <Link href="/planning/production-plan/upload" className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">Upload plan from Excel</Link>
        ) : undefined}
      />

      <div className="mb-4 grid gap-4 md:grid-cols-3">
        <Card title="Plan">
          <div className="text-sm">
            <div className="font-semibold">{plan.plan_code}</div>
            <div className="text-slate-500">{plan.plan_name}</div>
            <div className="mt-1 text-slate-500">{fmtDate(plan.horizon_start_date)} – {fmtDate(plan.horizon_end_date)}</div>
          </div>
        </Card>
        <Card title="Version">
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold">v{version.version_no}</span>
            <Badge tone={statusTone(version.status)}>{version.status}</Badge>
          </div>
          <div className="mt-1 text-sm text-slate-500">Planning date {fmtDate(version.planning_date)}</div>
          {version.revision_date && <div className="text-sm text-slate-500">Revised {fmtDate(version.revision_date)}</div>}
        </Card>
        <Card title="Revision reason">
          <div className="text-sm text-slate-700">{version.revision_reason ?? <span className="text-slate-400">Original plan</span>}</div>
        </Card>
      </div>

      <form className="mb-4 flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3" action={basePath}>
        <input type="hidden" name="mode" value={mode} />
        <label className="text-xs text-slate-500">Plan<br />
          <select name="plan" defaultValue={plan.plan_code} className={inputCls}>
            {plans.map((p) => <option key={p.plan_code} value={p.plan_code}>{p.plan_code}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">Version<br />
          <select name="version" defaultValue={String(version.version_no)} className={inputCls}>
            {versions.map((v) => <option key={v.version_no} value={v.version_no}>v{v.version_no} ({v.status.toLowerCase()})</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">Requirement date<br />
          <input type="date" name="date" defaultValue={dateFilter ?? ""} className={inputCls} />
        </label>
        <label className="text-xs text-slate-500">Plant<br />
          <select name="plant" defaultValue={params.plant ?? ""} className={inputCls}>
            <option value="">All</option>
            {[...new Set(shops.map((s) => s.plant.plant_code))].map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">Shop<br />
          <select name="shop" defaultValue={params.shop ?? ""} className={inputCls}>
            <option value="">All</option>
            {[...new Set(shops.map((s) => s.shop_code))].map((c) => <option key={c} value={c}>{shops.find((s) => s.shop_code === c)?.shop_name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">Material<br />
          <input name="material" defaultValue={params.material ?? ""} placeholder="Number or name" className={inputCls} />
        </label>
        {session.role !== "VENDOR" && (
          <label className="text-xs text-slate-500">Vendor<br />
            <input name="vendor" defaultValue={params.vendor ?? ""} placeholder="Code or name" className={inputCls} />
          </label>
        )}
        <button className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">Apply</button>
        <Link href={`${basePath}?date=${today}`} className="text-sm text-brand-600 hover:underline">Today</Link>
        <Link href={basePath} className="text-sm text-slate-500 hover:underline">Clear</Link>
      </form>

      <div className="mb-3 flex gap-1 text-sm">
        <Link href={basePath + qs(baseParams, { mode: "lines", page: undefined })}
          className={`rounded-md px-3 py-1.5 ${mode === "lines" ? "bg-brand-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>Plan lines</Link>
        {versions.length > 1 && (
          <Link href={basePath + qs(baseParams, { mode: "compare", page: undefined })}
            className={`rounded-md px-3 py-1.5 ${mode === "compare" ? "bg-brand-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>Compare versions</Link>
        )}
      </div>

      {table}
    </div>
  );
}

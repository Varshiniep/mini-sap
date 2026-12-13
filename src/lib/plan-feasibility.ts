import "server-only";
import { prisma } from "@/lib/db";
import { addDays } from "@/lib/format";
import { l2MonitorRows, kdMonitorRows } from "@/lib/mrp-monitoring";
import { LP_MIN_DAYS, KD_MIN_DAYS } from "@/lib/mrp-fg-coverage";

/**
 * Plan Feasibility (MRP portal).
 *
 * For every part of the MRP's vendors it compares, day by day from D+0 to D+5:
 *   requirement   the plan being checked (current plan, an uploaded revision or a plan change)
 *   supply        a day-wise FG coverage quantity the vendor entered; else, up to the vendor's declared
 *                 FG coverage (D+x), the plan it was declared against (the old plan for a change); any
 *                 increase above that from free FG stock (stock not earmarked for the declared days)
 *   reserve       T1 vendor stock and T1 transit that can still be converted
 * Days up to the D+2 norm that are not covered are shortages; D+3 to D+5 not covered by stock
 * must come from the vendor's extra production and are shown as "to produce".
 *   constraints   L2 sub-parts short of requirement (with expected replenishment), KD below 35 days
 * and gives a result per part (feasible, feasible with monitoring, feasible after replenishment,
 * not feasible) with the reasons, plus where the plan is affected (date, plant, shop).
 */

export const WINDOW = 6; // D+0 .. D+5
export type Result = "FEASIBLE" | "FEASIBLE_WITH_MONITORING" | "FEASIBLE_AFTER_REPLENISHMENT" | "NOT_FEASIBLE";
export const RESULT_LABEL: Record<Result, string> = {
  FEASIBLE: "Feasible", FEASIBLE_WITH_MONITORING: "Feasible with monitoring", FEASIBLE_AFTER_REPLENISHMENT: "Feasible after replenishment", NOT_FEASIBLE: "Not feasible",
};
export const RESULT_TONE: Record<Result, string> = { FEASIBLE: "green", FEASIBLE_WITH_MONITORING: "yellow", FEASIBLE_AFTER_REPLENISHMENT: "orange", NOT_FEASIBLE: "red" };

export type Scenario =
  | { kind: "current"; label: string }
  | { kind: "version"; label: string; planId: string; revVersionId: string; prevVersionId: string | null }
  | { kind: "change"; label: string; planId: string; revVersionId: string; prevVersionId: string; changeId: string; changeCode: string }
  | { kind: "check"; label: string; planId: string; revVersionId: string; prevVersionId: string; checkId: string; fileName: string; reason: string | null;
      uploadedAt: Date; overlay: [string, string, number][]; changed: [string, string][] };

export type DayCell = {
  date: string; req: number | null; prev: number | null; changed: boolean;
  supply: number | null; supplySource: "VENDOR" | "DECLARED" | "STOCK" | null; short: number; produce: number; remark: string | null;
};

export type PartFeasibility = {
  allocationId: string; vendorId: string; vendorCode: string; vendorName: string;
  materialNumber: string; materialName: string; plantCode: string; shopName: string;
  stockDate: string | null; coverDate: string | null;
  hmi: number | null; wh: number | null; transit: number | null; t1: number | null; t1transit: number | null;
  reportStock: number | null; fgAvailable: number; reserve: number; vendorCoverDays: number | null;
  noData: boolean; days: DayCell[]; reqTotal: number; prevTotal: number | null; supplyTotal: number; shortTotal: number; produceTotal: number;
  coveredTo: number;             // last day fully covered (-1 = not even D+0)
  prevCoveredTo: number | null;  // the same under the plan it replaces
  firstShort: string | null;
  l2Short: { l2: string; need: number | null; have: number | null; exp: string | null }[];
  kdLow: { sub: string; days: number }[];
  changedInWindow: boolean; changedLater: number; // plan change lines after D+5
  result: Result; reasons: string[];
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The plans an MRP can check: current plan, plan change files they uploaded, plan changes and uploaded revisions. */
export async function feasibilityScenarios(userId?: string) {
  const [versions, changes, checks] = await Promise.all([
    prisma.$queryRaw<{ plan_version_id: string; production_plan_id: string; plan_code: string; version_no: number; status: string; supersedes_version_id: string | null; planning_date: Date }[]>`
      SELECT v.plan_version_id, v.production_plan_id, p.plan_code, v.version_no, v.status, v.supersedes_version_id, v.planning_date
      FROM planning.production_plan_version v JOIN planning.production_plan p USING (production_plan_id)
      WHERE v.version_no > 1 AND p.horizon_end_date >= CURRENT_DATE - 31
      ORDER BY p.plan_code DESC, v.version_no DESC`,
    prisma.plan_change_request.findMany({ orderBy: [{ revision_date: "desc" }, { change_code: "desc" }], take: 30, include: { production_plan: true } }),
    userId
      ? prisma.$queryRaw<{ import_batch_id: string; file_name: string; import_version: string | null; imported_at: Date }[]>`
          SELECT import_batch_id, file_name, import_version, imported_at FROM integration.import_batch
          WHERE uploaded_by = ${userId}::uuid AND status = 'COMPLETED' AND metadata->>'mode' = 'CHECK'
          ORDER BY imported_at DESC LIMIT 10`
      : Promise.resolve([] as { import_batch_id: string; file_name: string; import_version: string | null; imported_at: Date }[]),
  ]);
  return { versions, changes, checks };
}

export async function resolveScenario(key: string | undefined): Promise<Scenario> {
  if (key?.startsWith("check:") && /^[0-9a-f-]{36}$/i.test(key.slice(6))) {
    const b = await prisma.import_batch.findUnique({ where: { import_batch_id: key.slice(6) } });
    const m = (b?.metadata ?? {}) as { mode?: string; planId?: string; versionId?: string; versionNo?: number; reason?: string | null; overlay?: [string, string, number][]; changed?: [string, string][] };
    if (b && b.status === "COMPLETED" && m.mode === "CHECK" && m.planId && m.versionId) {
      return {
        kind: "check", label: `Uploaded file ${b.file_name} against ${b.import_version ?? "the plan"} v${m.versionNo ?? "?"} (not published)`,
        planId: m.planId, revVersionId: m.versionId, prevVersionId: m.versionId, checkId: b.import_batch_id, fileName: b.file_name, reason: m.reason ?? null,
        uploadedAt: b.imported_at, overlay: m.overlay ?? [], changed: m.changed ?? [],
      };
    }
  }
  if (key?.startsWith("change:")) {
    const c = await prisma.plan_change_request.findUnique({ where: { change_code: key.slice(7) }, include: { production_plan: true } });
    if (c) return { kind: "change", label: `Plan change ${c.change_code} (${c.production_plan.plan_code})`, planId: c.production_plan_id, revVersionId: c.revised_version_id, prevVersionId: c.original_version_id, changeId: c.change_request_id, changeCode: c.change_code };
  }
  if (key?.startsWith("version:")) {
    const v = await prisma.production_plan_version.findUnique({ where: { plan_version_id: key.slice(8) }, include: { production_plan: true } }).catch(() => null);
    if (v) return { kind: "version", label: `${v.production_plan.plan_code} v${v.version_no}${v.supersedes_version_id ? " against the version before" : ""}`, planId: v.production_plan_id, revVersionId: v.plan_version_id, prevVersionId: v.supersedes_version_id };
  }
  return { kind: "current", label: "Current plan (active versions)" };
}

export async function checkFeasibility(vendorIds: string[], date: string, sc: Scenario): Promise<PartFeasibility[]> {
  if (!vendorIds.length) return [];
  const end = addDays(date, WINDOW - 1);
  const planId = sc.kind === "current" ? null : sc.planId;
  const revV = sc.kind === "current" ? null : sc.revVersionId;
  const prevV = sc.kind === "current" ? null : sc.prevVersionId;

  const [parts, req, stock, cover, report, changed, l2, kd] = await Promise.all([
    prisma.$queryRaw<{ allocation_id: string; vendor_id: string; vendor_code: string; vendor_name: string; material_number: string; material_name: string; plant_code: string; shop_name: string }[]>`
      SELECT a.allocation_id, v.vendor_id, v.vendor_code, v.vendor_name, m.material_number, m.material_name, p.plant_code, sh.shop_name
      FROM core.vendor_material_allocation a
      JOIN core.vendor v ON v.vendor_id = a.vendor_id
      JOIN core.material m ON m.material_id = a.material_id AND m.material_type = 'FG'
      JOIN core.shop sh ON sh.shop_id = a.shop_id JOIN core.plant p ON p.plant_id = sh.plant_id
      WHERE a.vendor_id = ANY(${vendorIds}::uuid[]) AND a.status = 'ACTIVE'
        AND ${date}::date BETWEEN a.effective_from AND COALESCE(a.effective_to, 'infinity'::date)
      ORDER BY v.vendor_code, p.plant_code, sh.shop_name, m.material_number`,
    // Requirement being checked (rev) and the one it replaces (prev), per part and day.
    prisma.$queryRaw<{ allocation_id: string; d: string; rev: unknown; prev: unknown }[]>`
      WITH r AS (
        SELECT l.allocation_id, l.requirement_date, l.requirement_qty FROM planning.production_plan_line l
        JOIN planning.production_plan_version v ON v.plan_version_id = l.plan_version_id
        WHERE l.requirement_date BETWEEN ${date}::date AND ${end}::date
          AND ((${revV}::uuid IS NOT NULL AND v.plan_version_id = ${revV}::uuid) OR (v.status = 'ACTIVE' AND v.production_plan_id IS DISTINCT FROM ${planId}::uuid))
      ), pv AS (
        SELECT l.allocation_id, l.requirement_date, l.requirement_qty FROM planning.production_plan_line l
        WHERE ${prevV}::uuid IS NOT NULL AND l.plan_version_id = ${prevV}::uuid AND l.requirement_date BETWEEN ${date}::date AND ${end}::date
      )
      SELECT COALESCE(r.allocation_id, pv.allocation_id) AS allocation_id, to_char(COALESCE(r.requirement_date, pv.requirement_date), 'YYYY-MM-DD') AS d,
             r.requirement_qty AS rev, pv.requirement_qty AS prev
      FROM r FULL JOIN pv ON pv.allocation_id = r.allocation_id AND pv.requirement_date = r.requirement_date`,
    // Latest FG stock entry on or before the day (up to 7 days old).
    prisma.$queryRaw<{ allocation_id: string; d: string; hmi: unknown; wh: unknown; t1: unknown; transit: unknown; t1transit: unknown }[]>`
      SELECT DISTINCT ON (x.allocation_id) x.allocation_id, to_char(s.reporting_date, 'YYYY-MM-DD') AS d, x.hmi_stock_qty AS hmi, x.vendor_warehouse_stock_qty AS wh,
             x.t1_vendor_stock_qty AS t1, x.vendor_transit_qty AS transit, x.t1_vendor_transit_qty AS t1transit
      FROM vendor_ops.fg_stock_position x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date BETWEEN ${date}::date - 7 AND ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY x.allocation_id, s.reporting_date DESC, s.version_no DESC`,
    // Latest FG coverage entry (day-wise coverage quantities) on or before the day.
    prisma.$queryRaw<{ allocation_id: string; d: string; cover_date: string; q: unknown; remarks: string | null; days: unknown }[]>`
      WITH latest AS (
        SELECT DISTINCT ON (c.allocation_id) c.allocation_id, c.submission_id, s.reporting_date
        FROM vendor_ops.fg_coverage_day c JOIN vendor_ops.vendor_submission s ON s.submission_id = c.submission_id
        WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date BETWEEN ${date}::date - 7 AND ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
        ORDER BY c.allocation_id, s.reporting_date DESC, s.version_no DESC
      )
      SELECT DISTINCT ON (c.allocation_id, c.coverage_date) c.allocation_id, to_char(l.reporting_date, 'YYYY-MM-DD') AS d, to_char(c.coverage_date, 'YYYY-MM-DD') AS cover_date,
             c.coverage_qty AS q, c.remarks,
             (SELECT floor(dt.vendor_reported_coverage_days) FROM vendor_ops.fg_coverage_detail dt WHERE dt.submission_id = c.submission_id AND dt.allocation_id = c.allocation_id LIMIT 1) AS days
      FROM vendor_ops.fg_coverage_day c JOIN latest l ON l.submission_id = c.submission_id AND l.allocation_id = c.allocation_id
      WHERE c.coverage_date BETWEEN ${date}::date AND ${end}::date
      ORDER BY c.allocation_id, c.coverage_date, c.fg_coverage_day_id`,
    prisma.$queryRaw<{ allocation_id: string; d: string; total: unknown; days: unknown }[]>`
      SELECT DISTINCT ON (x.allocation_id) x.allocation_id, to_char(s.reporting_date, 'YYYY-MM-DD') AS d, x.total_stock_qty AS total, x.coverage_days AS days
      FROM vendor_ops.fg_coverage_report_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date BETWEEN ${date}::date - 7 AND ${date}::date AND s.status IN ('SUBMITTED','VALIDATED')
      ORDER BY x.allocation_id, s.reporting_date DESC, s.version_no DESC`,
    sc.kind === "check"
      ? Promise.resolve(sc.changed.map(([allocation_id, d]) => ({ allocation_id, d })))
      : sc.kind === "change"
      ? prisma.$queryRaw<{ allocation_id: string; d: string }[]>`
          SELECT allocation_id, to_char(requirement_date, 'YYYY-MM-DD') AS d FROM planning.plan_change_line WHERE change_request_id = ${sc.changeId}::uuid`
      : Promise.resolve([] as { allocation_id: string; d: string }[]),
    l2MonitorRows(vendorIds, date),
    kdMonitorRows(vendorIds, date),
  ]);

  const days = Array.from({ length: WINDOW }, (_, k) => addDays(date, k));
  const reqBy = new Map(req.map((r) => [`${r.allocation_id}|${r.d}`, r]));
  // An uploaded plan change file: its quantities replace those days of the active plan.
  if (sc.kind === "check") {
    for (const [a, d, q] of sc.overlay) {
      if (d < date || d > end) continue;
      const k = `${a}|${d}`;
      const e = reqBy.get(k);
      if (e) reqBy.set(k, { ...e, rev: q });
      else reqBy.set(k, { allocation_id: a, d, rev: q, prev: null });
    }
  }
  const stockBy = new Map(stock.map((s) => [s.allocation_id, s]));
  const coverBy = new Map(cover.map((c) => [`${c.allocation_id}|${c.cover_date}`, c]));
  const coverMeta = new Map(cover.map((c) => [c.allocation_id, c]));
  const reportBy = new Map(report.map((r) => [r.allocation_id, r]));
  const changedSet = new Set(changed.map((c) => `${c.allocation_id}|${c.d}`));
  const changedLater = new Map<string, number>();
  for (const c of changed) if (c.d > end) changedLater.set(c.allocation_id, (changedLater.get(c.allocation_id) ?? 0) + 1);
  const l2By = new Map<string, typeof l2>();
  for (const r of l2) if (r.critical) l2By.set(`${r.vendorCode}|${r.fgNumber}|${r.plantCode}`, [...(l2By.get(`${r.vendorCode}|${r.fgNumber}|${r.plantCode}`) ?? []), r]);
  const kdBy = new Map<string, typeof kd>();
  for (const r of kd) if (r.days !== null && r.days < KD_MIN_DAYS) kdBy.set(`${r.vendorCode}|${r.endNumber}`, [...(kdBy.get(`${r.vendorCode}|${r.endNumber}`) ?? []), r]);

  return parts.map((p): PartFeasibility => {
    const st = stockBy.get(p.allocation_id);
    const rp = reportBy.get(p.allocation_id);
    const hmi = n(st?.hmi), wh = n(st?.wh), transit = n(st?.transit), t1 = n(st?.t1), t1transit = n(st?.t1transit);
    const reportStock = n(rp?.total);
    const fgAvailable = Math.max(reportStock ?? 0, (hmi ?? 0) + (wh ?? 0) + (transit ?? 0));
    const reserve = (t1 ?? 0) + (t1transit ?? 0);
    const hasStock = !!st || reportStock !== null;
    const declared = n(rp?.days) ?? n(coverMeta.get(p.allocation_id)?.days);
    const reqOf = (d: string) => n(reqBy.get(`${p.allocation_id}|${d}`)?.rev) ?? 0;
    const prevOf = (d: string) => n(reqBy.get(`${p.allocation_id}|${d}`)?.prev) ?? 0;
    // The plan the vendor's FG coverage was declared against: the old plan for a change, else the plan itself.
    const baseOf = sc.kind === "current" ? reqOf : prevOf;
    // Supply per day:
    //   1. a day-wise coverage quantity the vendor entered for that day;
    //   2. else, up to the vendor's declared FG coverage (D+x), the plan it was declared against;
    //   3. anything above that comes from free FG stock (stock not already earmarked for the declared days), used up day by day.
    const simulate = (qty: (d: string) => number) => {
      const earmarked = declared === null ? 0 : days.reduce((a, d, k) => a + (k <= declared && !coverBy.has(`${p.allocation_id}|${d}`) ? baseOf(d) : 0), 0);
      let left = Math.max(0, fgAvailable - earmarked);
      return days.map((d, k) => {
        const need = qty(d);
        const c = coverBy.get(`${p.allocation_id}|${d}`);
        if (c) { const q = n(c.q) ?? 0; return { supply: q, src: "VENDOR" as const, uncovered: Math.max(0, need - q) }; }
        if (!hasStock && declared === null) return { supply: null, src: null, uncovered: need };
        const dec = declared !== null && k <= declared ? Math.min(need, baseOf(d)) : 0;
        const q = Math.max(0, Math.min(need - dec, left)); left = Math.max(0, left - q);
        return { supply: dec + q, src: dec > 0 ? ("DECLARED" as const) : ("STOCK" as const), uncovered: need - dec - q };
      });
    };
    const sim = simulate(reqOf);
    const cells: DayCell[] = days.map((d, k) => {
      const r = reqBy.get(`${p.allocation_id}|${d}`);
      const reqQ = n(r?.rev), prevQ = n(r?.prev);
      const x = sim[k];
      return {
        date: d, req: reqQ, prev: sc.kind === "current" ? null : prevQ,
        changed: changedSet.has(`${p.allocation_id}|${d}`) || (sc.kind === "version" && reqQ !== prevQ),
        supply: x.supply, supplySource: x.src,
        short: k <= LP_MIN_DAYS ? x.uncovered : 0, produce: k > LP_MIN_DAYS ? x.uncovered : 0,
        remark: coverBy.get(`${p.allocation_id}|${d}`)?.remarks ?? null,
      };
    });
    const coveredUpTo = (u: number[]) => { let c = -1; for (let k = 0; k < WINDOW; k++) { if (u[k] > 0) break; c = k; } return c; };
    const coveredTo = coveredUpTo(sim.map((x) => x.uncovered));
    const prevCoveredTo = sc.kind === "current" ? null : coveredUpTo(simulate(prevOf).map((x) => x.uncovered));
    const reqTotal = cells.reduce((a, c) => a + (c.req ?? 0), 0);
    const prevTotal = sc.kind === "current" ? null : cells.reduce((a, c) => a + (c.prev ?? 0), 0);
    const supplyTotal = cells.reduce((a, c) => a + Math.min(c.req ?? 0, c.supply ?? 0), 0);
    const shortTotal = cells.reduce((a, c) => a + c.short, 0);
    const produceTotal = cells.reduce((a, c) => a + c.produce, 0);
    const firstShortCell = cells.find((c) => c.short > 0);
    const l2Short = (l2By.get(`${p.vendor_code}|${p.material_number}|${p.plant_code}`) ?? []).map((r) => ({ l2: `${r.l2Number} ${r.l2Name}`, need: r.req, have: r.avail, exp: r.expDate ? iso(r.expDate) : null }));
    const kdLow = (kdBy.get(`${p.vendor_code}|${p.material_number}`) ?? []).map((r) => ({ sub: r.subName, days: r.days! }));
    const noData = !hasStock && declared === null && !coverMeta.get(p.allocation_id);

    // Result and reasons.
    const reasons: string[] = [];
    const change = sc.kind !== "current" && prevTotal !== null && reqTotal !== prevTotal;
    if (change) reasons.push(`The plan for D+0 to D+5 changes from ${fmt(prevTotal!)} to ${fmt(reqTotal)} (${reqTotal > prevTotal! ? "+" : ""}${fmt(reqTotal - prevTotal!)}).`);
    if (prevCoveredTo !== null && prevCoveredTo !== coveredTo) reasons.push(`Coverage moves from ${cov(prevCoveredTo)} on the old plan to ${cov(coveredTo)} on this plan.`);
    let result: Result;
    if (reqTotal === 0) {
      result = "FEASIBLE";
      reasons.push("No requirement in D+0 to D+5.");
    } else if (noData) {
      result = "NOT_FEASIBLE";
      reasons.push("The vendor has not entered FG stock or coverage in the last 7 days, so the plan cannot be confirmed.");
    } else if (shortTotal === 0 && produceTotal === 0) {
      result = "FEASIBLE";
      reasons.push(`Vendor coverage${declared !== null ? ` (declared D+${declared})` : ""} and FG stock cover every day to D+5.`);
    } else if (shortTotal === 0) {
      result = "FEASIBLE_WITH_MONITORING";
      reasons.push(`Covered to ${cov(coveredTo)}, meeting the D+2 norm; ${fmt(produceTotal)} for D+${coveredTo + 1} to D+5 must come from the vendor's production.`);
    } else {
      const firstK = cells.findIndex((c) => c.short > 0);
      const l2Late = l2Short.some((x) => !x.exp || x.exp > firstShortCell!.date);
      if (reserve >= shortTotal && !l2Late) {
        result = "FEASIBLE_AFTER_REPLENISHMENT";
        reasons.push(`Covered only to ${cov(coveredTo)}: short ${fmt(shortTotal)} by D+2 from D+${firstK}; T1 stock and T1 transit (${fmt(reserve)}) can close it if converted in time.`);
      } else {
        result = "NOT_FEASIBLE";
        reasons.push(`Covered only to ${cov(coveredTo)}: short ${fmt(shortTotal)} by D+2 from D+${firstK} (${firstShortCell!.date}); free FG stock and the T1 reserve (${fmt(reserve)}) do not cover it.`);
      }
      if (produceTotal > 0) reasons.push(`A further ${fmt(produceTotal)} for D+3 to D+5 must come from production.`);
    }
    for (const x of l2Short.slice(0, 3)) reasons.push(`L2 ${x.l2} is short (${x.have ?? "-"} of ${x.need ?? "-"} needed)${x.exp ? `, replenishment expected ${x.exp}` : ", no replenishment date given"}.`);
    if (l2Short.length > 3) reasons.push(`${l2Short.length - 3} more L2 sub-parts are short; see L2 Sub-Part Monitoring.`);
    if (l2Short.length && result === "FEASIBLE") result = "FEASIBLE_WITH_MONITORING";
    for (const x of kdLow) {
      reasons.push(`KD sub-part ${x.sub} has ${x.days} days of stock (norm ${KD_MIN_DAYS} to 45).`);
      if (result === "FEASIBLE") result = "FEASIBLE_WITH_MONITORING";
    }
    const stockDate = st?.d ?? rp?.d ?? null, coverDate = coverMeta.get(p.allocation_id)?.d ?? null;
    if ((stockDate && stockDate < date) || (coverDate && coverDate < date)) reasons.push(`Uses the vendor's last entry from ${[stockDate, coverDate].filter(Boolean).sort()[0]}; today's update is not in yet.`);
    if (changedLater.get(p.allocation_id)) reasons.push(`${changedLater.get(p.allocation_id)} changed plan days are after D+5; check again nearer those dates.`);

    return {
      allocationId: p.allocation_id, vendorId: p.vendor_id, vendorCode: p.vendor_code, vendorName: p.vendor_name,
      materialNumber: p.material_number, materialName: p.material_name, plantCode: p.plant_code, shopName: p.shop_name,
      stockDate, coverDate, hmi, wh, transit, t1, t1transit, reportStock, fgAvailable, reserve, vendorCoverDays: declared, noData,
      days: cells, reqTotal, prevTotal, supplyTotal, shortTotal, produceTotal, coveredTo, prevCoveredTo, firstShort: firstShortCell?.date ?? null,
      l2Short, kdLow, changedInWindow: cells.some((c) => c.changed), changedLater: changedLater.get(p.allocation_id) ?? 0,
      result, reasons,
    };
  });
}

const fmt = (v: number) => Math.round(v).toLocaleString("en-IN");
const cov = (k: number) => (k < 0 ? "less than D+0" : `D+${k}`);

/** Where the plan is affected: one row per date, plant and shop with parts short. */
export function affectedPlan(parts: PartFeasibility[]) {
  const m = new Map<string, { date: string; plant: string; shop: string; parts: number; short: number; req: number; vendors: Set<string>; materials: string[] }>();
  for (const p of parts) for (const c of p.days) {
    if (c.short <= 0) continue;
    const k = `${c.date}|${p.plantCode}|${p.shopName}`;
    const e = m.get(k) ?? { date: c.date, plant: p.plantCode, shop: p.shopName, parts: 0, short: 0, req: 0, vendors: new Set<string>(), materials: [] };
    e.parts++; e.short += c.short; e.req += c.req ?? 0; e.vendors.add(p.vendorCode); e.materials.push(`${p.materialNumber} ${p.materialName}`);
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date) || a.plant.localeCompare(b.plant) || a.shop.localeCompare(b.shop))
    .map((e) => ({ ...e, vendors: [...e.vendors].sort() }));
}

import { prisma } from "@/lib/db";
import { addDays } from "@/lib/format";

/** One vendor's FG coverage on one reporting day, from the latest version of that day's FG coverage report. */
export type CoverageDay = { date: string; parts: number; avgDays: number; minDays: number; low: number };
export type CoverageTrend = {
  vendorId: string;
  days: CoverageDay[];
  /** Days in the period with an FG coverage report. */
  reported: number;
  /** Mean of the daily average coverage over the reported days. */
  avgDays: number | null;
  /** Last reported day in the period. */
  latest: CoverageDay | null;
  /** Latest average minus the average of the first week of the period; null without both. */
  change: number | null;
  direction: "Improving" | "Worsening" | "Steady" | "No data";
};

/** Share of a day's parts at or below D+2 that turns the day amber or red on the trend strip. */
export const LOW_AMBER = 0.1;
export const LOW_RED = 0.3;

/** "green" when under 10% of the parts are at or below D+2, "amber" from 10% to under 30%, "red" from 30%; "none" without a report. */
export function dayColour(d: CoverageDay | undefined): "green" | "amber" | "red" | "none" {
  if (!d || !d.parts) return "none";
  const share = d.low / d.parts;
  return share >= LOW_RED ? "red" : share >= LOW_AMBER ? "amber" : "green";
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** FG coverage per vendor per day between from and to (inclusive), in the order of vendorIds. */
export async function coverageTrend(vendorIds: string[], from: string, to: string): Promise<Map<string, CoverageTrend>> {
  const out = new Map<string, CoverageTrend>();
  if (!vendorIds.length) return out;
  const rows = await prisma.$queryRaw<{ vendor_id: string; d: Date; parts: number; avg: unknown; min: unknown; low: number }[]>`
    WITH l AS (
      SELECT DISTINCT ON (s.vendor_id, s.reporting_date, x.allocation_id) s.vendor_id, s.reporting_date AS d, x.coverage_days AS days
      FROM vendor_ops.fg_coverage_report_line x JOIN vendor_ops.vendor_submission s ON s.submission_id = x.submission_id
      WHERE s.vendor_id = ANY(${vendorIds}::uuid[]) AND s.reporting_date BETWEEN ${from}::date AND ${to}::date
        AND s.status IN ('SUBMITTED','VALIDATED') AND x.coverage_days IS NOT NULL
      ORDER BY s.vendor_id, s.reporting_date, x.allocation_id, s.version_no DESC
    )
    SELECT vendor_id, d, count(*)::int AS parts, avg(days) AS avg, min(days) AS min, sum((days <= 2)::int)::int AS low
    FROM l GROUP BY vendor_id, d ORDER BY vendor_id, d`;
  const byVendor = new Map<string, CoverageDay[]>();
  for (const r of rows) {
    const list = byVendor.get(r.vendor_id) ?? [];
    list.push({ date: r.d.toISOString().slice(0, 10), parts: r.parts, avgDays: round1(Number(r.avg)), minDays: Number(r.min), low: r.low });
    byVendor.set(r.vendor_id, list);
  }
  const firstWeekEnd = addDays(from, 6);
  for (const id of vendorIds) {
    const days = byVendor.get(id) ?? [];
    const latest = days.at(-1) ?? null;
    const early = days.filter((d) => d.date <= firstWeekEnd && d !== latest);
    const earlyAvg = early.length ? early.reduce((a, d) => a + d.avgDays, 0) / early.length : null;
    const change = latest && earlyAvg !== null ? round1(latest.avgDays - earlyAvg) : null;
    out.set(id, {
      vendorId: id, days, reported: days.length,
      avgDays: days.length ? round1(days.reduce((a, d) => a + d.avgDays, 0) / days.length) : null,
      latest, change,
      direction: change === null ? "No data" : change >= 0.5 ? "Improving" : change <= -0.5 ? "Worsening" : "Steady",
    });
  }
  return out;
}

/** Everything the Vendor Performance Analysis page and its PDF show, for one filter. */
export async function vendorAnalysis(opts: { days: number; mrp?: string; vendor?: string; to: string }) {
  const { vendorPerformance } = await import("@/components/screens/analysis");
  const from = addDays(opts.to, -(opts.days - 1));
  const mrps = await prisma.mrp.findMany({ where: { is_active: true }, orderBy: { mrp_code: "asc" } });
  const mrp = mrps.find((m) => m.mrp_code === opts.mrp);
  const ids = (await prisma.mrp_vendor_assignment.findMany({ where: { status: "ACTIVE", ...(mrp ? { mrp_id: mrp.mrp_id } : { mrp_id: { in: mrps.map((m) => m.mrp_id) } }) }, select: { vendor_id: true } })).map((a) => a.vendor_id);
  const vendorCode = opts.vendor?.trim().toUpperCase() || undefined;
  const rows = (await vendorPerformance([...new Set(ids)], from, opts.to))
    .filter((r) => !vendorCode || r.vendor_code === vendorCode)
    .sort((a, b) => a.vendor_code.localeCompare(b.vendor_code));
  const trend = await coverageTrend(rows.map((r) => r.vendor_id), from, opts.to);
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
  const latest = [...trend.values()].map((t) => t.latest).filter((d): d is CoverageDay => !!d);
  const totals = {
    vendors: rows.length,
    vendorDays: sum((r) => r.days),
    onTime: sum((r) => r.on_time),
    late: sum((r) => r.in_grace + r.after_grace),
    missed: sum((r) => r.missed),
    stage1: sum((r) => r.stage1),
    stage2: sum((r) => r.stage2),
    latestParts: latest.reduce((a, d) => a + d.parts, 0),
    latestLow: latest.reduce((a, d) => a + d.low, 0),
    latestAvg: latest.length ? round1(latest.reduce((a, d) => a + d.avgDays * d.parts, 0) / Math.max(1, latest.reduce((a, d) => a + d.parts, 0))) : null,
    improving: [...trend.values()].filter((t) => t.direction === "Improving").length,
    worsening: [...trend.values()].filter((t) => t.direction === "Worsening").length,
  };
  /** The period's days, oldest first; the trend strip shows at most the last 30. */
  const dates: string[] = [];
  for (let d = opts.days > 30 ? addDays(opts.to, -29) : from; d <= opts.to; d = addDays(d, 1)) dates.push(d);
  return { from, to: opts.to, mrps, mrp, vendorCode, rows, trend, totals, dates };
}

import "server-only";
import { prisma } from "@/lib/db";
import { vendorCoverageDetail, lpColour } from "@/lib/mrp-fg-coverage";
import type { DeptVendorRow } from "@/lib/chief";

export type MaterialRisk = {
  vendorCode: string; vendorName: string; mrpCode: string; materialNumber: string; materialName: string; plantCode: string; shopName: string;
  stock: number | null; requirement: number; shortage: number; days: number | null; colour: "RED" | "ORANGE" | "GREEN" | null;
};

/**
 * Material-level risks for the given vendors on a day: every FG part at or below the D+2 norm,
 * with the stock the vendor reported (HMI + vendor WH + T1) against the 3-day plan.
 */
export async function materialRisks(vendors: DeptVendorRow[], date: string, all = false): Promise<MaterialRisk[]> {
  if (!vendors.length) return [];
  const mrpBy = new Map(vendors.map((v) => [v.vendorCode, v.mrpCode]));
  const parts = await vendorCoverageDetail(vendors.map((v) => v.vendorId), date);
  const rows = parts.map((p): MaterialRisk => {
    const colour = p.days === null ? null : (lpColour(p.days) as MaterialRisk["colour"]);
    const stock = p.total;
    return {
      vendorCode: p.vendorCode, vendorName: p.vendorName, mrpCode: mrpBy.get(p.vendorCode) ?? "", materialNumber: p.materialNumber, materialName: p.materialName,
      plantCode: p.plantCode, shopName: p.shopName, stock, requirement: p.threeDay, shortage: Math.max(0, p.threeDay - (stock ?? 0)), days: p.days, colour,
    };
  });
  const rank = (c: MaterialRisk["colour"]) => (c === "RED" ? 0 : c === "ORANGE" ? 1 : c === null ? 2 : 3);
  return rows.filter((r) => all || r.colour === "RED" || r.colour === "ORANGE")
    .sort((a, b) => rank(a.colour) - rank(b.colour) || (a.days ?? -1) - (b.days ?? -1) || a.vendorCode.localeCompare(b.vendorCode));
}

export type PartRisk = {
  vendorId: string; vendorCode: string; materialNumber: string; materialName: string; plantCode: string; shopName: string;
  category: string; sev: number; reason: string | null;
};

/** Part-level risk cells from the latest assessment of a day, filtered by plant, material and category. */
export async function partRisks(vendorIds: string[], date: string, f: { plant?: string; material?: string; category?: string; minSev?: number } = {}) {
  if (!vendorIds.length) return [];
  const mat = f.material ? `%${f.material}%` : null;
  return prisma.$queryRaw<PartRisk[]>`
    SELECT r.vendor_id AS "vendorId", v.vendor_code AS "vendorCode", m.material_number AS "materialNumber", m.material_name AS "materialName",
           ds.plant_code AS "plantCode", ds.shop_name AS "shopName", r.risk_category AS category, max(r.risk_severity)::int AS sev,
           (array_agg(r.reason ORDER BY r.risk_severity DESC NULLS LAST))[1] AS reason
    FROM reporting.fact_risk r
    JOIN core.vendor v ON v.vendor_id = r.vendor_id
    JOIN reporting.dim_material m ON m.material_id = r.material_id
    JOIN reporting.dim_shop ds ON ds.shop_id = r.shop_id
    WHERE r.reporting_date = ${date}::date AND r.is_latest_of_day AND r.allocation_id IS NOT NULL
      AND r.vendor_id = ANY(${vendorIds}::uuid[])
      AND (${!f.plant} OR ds.plant_code = ${f.plant ?? null})
      AND (${!f.category} OR r.risk_category = ${f.category ?? null})
      AND (${mat === null} OR m.material_number ILIKE ${mat} OR m.material_name ILIKE ${mat})
    GROUP BY r.vendor_id, v.vendor_code, m.material_number, m.material_name, ds.plant_code, ds.shop_name, r.risk_category
    HAVING max(r.risk_severity) >= ${f.minSev ?? 3}
    ORDER BY sev DESC, v.vendor_code, m.material_number
    LIMIT 500`;
}

/** Latest day on or before `date` that has a risk assessment (today's runs may not have happened yet). */
export async function lastAssessedDay(date: string): Promise<string | null> {
  const [r] = await prisma.$queryRaw<{ d: string | null }[]>`SELECT max(reporting_date)::text AS d FROM reporting.fact_risk WHERE reporting_date <= ${date}::date AND reporting_date >= ${date}::date - 7`;
  return r?.d ?? null;
}

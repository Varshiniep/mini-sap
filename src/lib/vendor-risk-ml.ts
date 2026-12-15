import { prisma } from "@/lib/db";
import { M, predictRisk, bandOf, confidenceOf, type RiskPrediction } from "@/lib/vendor-risk-model";

export { RISK_MODEL, type RiskPrediction } from "@/lib/vendor-risk-model";

/**
 * Live scoring of the LightGBM vendor-risk model on features from analytics.fn_vendor_ml_features(date),
 * the same SQL function the model was trained on.
 */
/** Predictions for the given vendors as of a date (features use only data reported on or before it). */
export async function vendorRiskPredictions(vendorIds: string[], asOf: string): Promise<Map<string, RiskPrediction>> {
  const out = new Map<string, RiskPrediction>();
  if (!vendorIds.length) return out;
  const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
    SELECT * FROM analytics.fn_vendor_ml_features(${asOf}::date) WHERE vendor_id = ANY(${vendorIds}::uuid[])`;
  for (const r of rows) {
    const f = M.features.map((k) => (r[k] === null || r[k] === undefined ? null : Number(r[k])));
    const p = predictRisk(f);
    const ls7 = r.low_share_7 == null ? null : Math.round(Number(r.low_share_7) * 100);
    const a7 = r.avg_days_7 == null ? null : Math.round(Number(r.avg_days_7) * 10) / 10;
    const drivers = a7 === null ? "No FG coverage reports in the last 28 days" : `7-day avg cover D+${a7}, ${ls7} % of parts at or below D+2`;
    out.set(String(r.vendor_id), { vendorId: String(r.vendor_id), risk: p, band: bandOf(p), confidence: confidenceOf(p), drivers });
  }
  return out;
}

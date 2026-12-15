import model from "@/lib/ml/vendor-risk-model.json";

/**
 * LightGBM model for the Vendor Performance Analysis page: the chance that a vendor's next 7 days are a
 * "red" FG-coverage week (on average 30 % or more of its parts at or below D+2).
 * Trained in Python (ml/train_vendor_risk.py) and exported as JSON trees; scored here in TypeScript.
 */
type Node = { v: number } | { f: number; d: number; m: "N" | "Z" | "A"; t?: number; c?: number[]; l: Node; r: Node };
type Model = Omit<typeof model, "tree"> & { tree: Node[] };
export const M = model as unknown as Model;

export const RISK_MODEL = {
  name: M.name, target: M.target, trainedOn: M.trainedOn, trees: M.trees, lightgbm: M.lightgbm,
  importance: M.importance, validation: M.validation, test: M.test,
};

function leaf(n: Node, x: number[]): number {
  while (!("v" in n)) {
    let v = x[n.f];
    let left: boolean;
    if (n.c) {
      left = Number.isFinite(v) && v >= 0 && n.c.includes(Math.trunc(v));
    } else {
      const missing = n.m === "A" ? Number.isNaN(v) : n.m === "Z" ? Number.isNaN(v) || v === 0 : false;
      if (missing) left = n.d === 1;
      else {
        if (Number.isNaN(v)) v = 0; // missing_type None: LightGBM treats NaN as 0
        left = v <= (n.t as number);
      }
    }
    n = left ? n.l : n.r;
  }
  return n.v;
}

/** Probability of a red week from one feature row (values in M.features order; null = missing). */
export function predictRisk(features: (number | null)[]): number {
  const x = features.map((v) => (v === null || v === undefined ? NaN : Number(v)));
  const raw = M.tree.reduce((a, t) => a + leaf(t, x), 0);
  return 1 / (1 + Math.exp(-raw));
}

export type RiskPrediction = { vendorId: string; risk: number; band: "High" | "Medium" | "Low"; confidence: "High" | "Medium" | "Low"; drivers: string };

/** How sure the model is: distance of the probability from 50 %. */
export const confidenceOf = (p: number): RiskPrediction["confidence"] => (Math.abs(p - 0.5) >= 0.25 ? "High" : Math.abs(p - 0.5) >= 0.12 ? "Medium" : "Low");
export const bandOf = (p: number): RiskPrediction["band"] => (p >= 0.6 ? "High" : p >= 0.4 ? "Medium" : "Low");


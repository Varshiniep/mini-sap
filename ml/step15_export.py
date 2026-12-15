import pandas as pd, numpy as np, json, lightgbm as lgb
FEAT = ["low_share_last","avg_days_last","min_days_last","parts_last","low_share_7","low_share_28","avg_days_7","avg_days_28","trend_7",
        "reported_7","reported_28","ck_ontime_28","ck_late_14","stage1_28","category_code","dow"]
V = json.load(open("val_results.json")); T = json.load(open("test_results.json"))
df = pd.read_parquet("model_frame.parquet")
b = lgb.train(V["best_params"], lgb.Dataset(df[FEAT], df.red_week, categorical_feature=["category_code"]), V["best_iters"])
b.save_model("vendor_risk_model.txt")
d = b.dump_model()
def conv(n):
    if "leaf_value" in n: return {"v": round(n["leaf_value"], 8)}
    o = {"f": n["split_feature"], "d": 1 if n["default_left"] else 0, "m": {"None": "N", "Zero": "Z", "NaN": "A"}[n["missing_type"]]}
    if n["decision_type"] == "==": o["c"] = [int(x) for x in str(n["threshold"]).split("||")]
    else: o["t"] = n["threshold"]
    o["l"] = conv(n["left_child"]); o["r"] = conv(n["right_child"]); return o
imp = pd.Series(b.feature_importance("gain"), index=FEAT); imp = (imp / imp.sum() * 100).round(1).sort_values(ascending=False)
LABEL = {"low_share_last":"Share of parts at or below D+2, latest report","avg_days_last":"Average FG coverage, latest report","min_days_last":"Lowest part coverage, latest report",
 "parts_last":"Parts reported","low_share_7":"Share of parts at or below D+2, last 7 days","low_share_28":"Share of parts at or below D+2, last 28 days",
 "avg_days_7":"Average FG coverage, last 7 days","avg_days_28":"Average FG coverage, last 28 days","trend_7":"Coverage change vs the week before",
 "reported_7":"Coverage reports sent, last 7 days","reported_28":"Coverage reports sent, last 28 days","ck_ontime_28":"Checklist on-time rate, last 28 days",
 "ck_late_14":"Checklist late or missed days, last 14 days","stage1_28":"10:01 alerts, last 28 days","category_code":"Vendor category","dow":"Day of the week"}
model = {
  "name": "Vendor FG-coverage risk (LightGBM)", "lightgbm": lgb.__version__, "objective": "binary",
  "target": "Next 7 days: average share of FG parts at or below D+2 is 30 % or more (a red week)",
  "features": FEAT, "labels": LABEL, "trainedOn": "Vendor-days 31 Aug - 8 Dec 2026 (demo data), refit on all periods after testing",
  "params": {k: v for k, v in V["best_params"].items() if k not in ("verbose",)}, "trees": len(d["tree_info"]),
  "importance": [{"feature": k, "label": LABEL[k], "pct": float(v)} for k, v in imp.items() if v > 0],
  "validation": {"period": "10-16 Nov 2026", **V["results"]},
  "test": {"period": "24 Nov - 8 Dec 2026", **{k: float(v) for k, v in T.items()}},
  "tree": [conv(t["tree_structure"]) for t in d["tree_info"]],
}
json.dump(model, open("vendor-risk-model.json", "w"), separators=(",", ":"))
# reference predictions for the TS check
s = df.sample(300, random_state=1); s[FEAT].assign(p=b.predict(s[FEAT])).to_json("ref_preds.json", orient="records")
import os; print(os.path.getsize("vendor-risk-model.json"), model["trees"], imp.head(6).to_dict())

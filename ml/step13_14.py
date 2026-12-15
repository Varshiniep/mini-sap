import pandas as pd, numpy as np, sys, json, matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
import lightgbm as lgb
from sklearn.metrics import roc_auc_score, average_precision_score, accuracy_score, brier_score_loss
from sklearn.calibration import calibration_curve
sys.path.insert(0, "ml_pipeline"); import guard
FEAT = ["low_share_last","avg_days_last","min_days_last","parts_last","low_share_7","low_share_28","avg_days_7","avg_days_28","trend_7",
        "reported_7","reported_28","ck_ontime_28","ck_late_14","stage1_28","category_code","dow"]
V = json.load(open("val_results.json")); P, IT = V["best_params"], V["best_iters"]
tr = pd.read_parquet("train.parquet"); va = pd.read_parquet("val.parquet"); te = pd.read_parquet("test.parquet")
b = lgb.train(P, lgb.Dataset(tr[FEAT], tr.red_week, categorical_feature=["category_code"]), IT)
va = va.assign(p=b.predict(va[FEAT]))
# 13 error analysis on validation
print(va.groupby("category_code").apply(lambda g: pd.Series(dict(n=len(g), auc=roc_auc_score(g.red_week, g.p) if g.red_week.nunique()>1 else np.nan, acc=accuracy_score(g.red_week, g.p>=.5)))).round(3))
va["err"] = (va.p - va.red_week).abs(); print(va.sort_values("err", ascending=False)[["vendor_code","as_of","p","red_week","avg_days_7","low_share_7"]].head(8).to_string())
fy, fx = calibration_curve(va.red_week, va.p, n_bins=8)
fig, ax = plt.subplots(figsize=(5,4)); ax.plot(fx, fy, "o-", label="LightGBM"); ax.plot([0,1],[0,1],"k--",lw=.8); ax.set_xlabel("predicted risk"); ax.set_ylabel("observed red-week rate"); ax.legend()
guard.fig(13, "calibration", fig, "Calibration on validation: points near the diagonal mean a predicted 60 % risk really turns red about 60 % of the time; the curve shows where the model is over- or under-confident.")
# 14 final test once: model refit on train+val with the chosen settings
tv = pd.concat([tr, va.drop(columns=["p","err"])])
bf = lgb.train(P, lgb.Dataset(tv[FEAT], tv.red_week, categorical_feature=["category_code"]), IT)
def roc_auc(y, p): return roc_auc_score(y, p)
score = guard.final_test(lambda X: bf.predict(X[FEAT]), te, target="red_week", metric_fn=roc_auc)
pt = bf.predict(te[FEAT]); y = te.red_week
pers = (te.low_share_7.fillna(0) >= .30).astype(float)
out = dict(test_auc=round(roc_auc_score(y, pt),4), test_pr_auc=round(average_precision_score(y, pt),4), test_acc=round(accuracy_score(y, pt>=.5),4), test_brier=round(brier_score_loss(y, pt),4),
  persistence_auc=round(roc_auc_score(y, pers),4), persistence_acc=round(accuracy_score(y, pers>=.5),4), majority_acc=round(max(y.mean(),1-y.mean()),4), n_test=len(te), test_pos=round(y.mean(),3))
out["local_only_test_auc"]=round(roc_auc_score(y[te.category_code==0], pt[(te.category_code==0).values]),4)
out["persistence_local_auc"]=round(roc_auc_score(y[te.category_code==0], pers[te.category_code==0]),4)
json.dump(out, open("test_results.json","w"), indent=1); print(score, out)

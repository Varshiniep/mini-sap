import pandas as pd, numpy as np, sys, json, itertools, matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
import lightgbm as lgb
from sklearn.metrics import roc_auc_score, average_precision_score, accuracy_score, brier_score_loss, RocCurveDisplay, ConfusionMatrixDisplay
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
sys.path.insert(0, "ml_pipeline"); import guard
FEAT = ["low_share_last","avg_days_last","min_days_last","parts_last","low_share_7","low_share_28","avg_days_7","avg_days_28","trend_7",
        "reported_7","reported_28","ck_ontime_28","ck_late_14","stage1_28","category_code","dow"]
tr = pd.read_parquet("train.parquet"); va = pd.read_parquet("val.parquet")
Xtr, ytr, Xva, yva = tr[FEAT], tr.red_week, va[FEAT], va.red_week
def m(y, p): return dict(auc=round(roc_auc_score(y, p),4), pr_auc=round(average_precision_score(y, p),4), acc=round(accuracy_score(y, p>=0.5),4), brier=round(brier_score_loss(y,p),4))
res = {}
res["dummy"] = m(yva, np.full(len(yva), ytr.mean()))
res["persistence"] = m(yva, (va.low_share_7.fillna(0) >= 0.30).astype(float)*0.98+0.01)
lr = make_pipeline(SimpleImputer(), StandardScaler(), LogisticRegression(max_iter=2000)).fit(Xtr, ytr)
res["logistic"] = m(yva, lr.predict_proba(Xva)[:,1])
runs = []
for nl, mdl, lr_, ff in itertools.product([7,15,31],[50,200],[0.03,0.08],[0.8,1.0]):
    params = dict(objective="binary", num_leaves=nl, min_data_in_leaf=mdl, learning_rate=lr_, feature_fraction=ff, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0, verbose=-1, seed=7)
    b = lgb.train(params, lgb.Dataset(Xtr, ytr, categorical_feature=["category_code"]), 1500, valid_sets=[lgb.Dataset(Xva, yva)], callbacks=[lgb.early_stopping(50, verbose=False)])
    p = b.predict(Xva, num_iteration=b.best_iteration); r = m(yva, p); r.update(params=params, iters=b.best_iteration); runs.append(r)
runs.sort(key=lambda r: -r["auc"]); best = runs[0]
res["lightgbm_best"] = {k: best[k] for k in ("auc","pr_auc","acc","brier","iters")}
json.dump(dict(results=res, best_params=best["params"], best_iters=best["iters"], runs=[{k:r[k] for k in ("auc","iters")}|{"nl":r["params"]["num_leaves"],"mdl":r["params"]["min_data_in_leaf"],"lr":r["params"]["learning_rate"],"ff":r["params"]["feature_fraction"]} for r in runs]), open("val_results.json","w"), indent=1)
print(json.dumps(res, indent=1)); print(runs[:3][0]["params"], best["iters"])
b = lgb.train(best["params"], lgb.Dataset(Xtr, ytr, categorical_feature=["category_code"]), best["iters"])
p = b.predict(Xva)
fig, axs = plt.subplots(1, 2, figsize=(10, 4))
RocCurveDisplay.from_predictions(yva, p, name="LightGBM", ax=axs[0]); RocCurveDisplay.from_predictions(yva, lr.predict_proba(Xva)[:,1], name="Logistic", ax=axs[0])
axs[0].plot([0,1],[0,1],"k--",lw=.8); axs[0].set_title("Validation ROC")
ConfusionMatrixDisplay.from_predictions(yva, (p>=0.5).astype(int), ax=axs[1], display_labels=["not red","red week"]); axs[1].set_title("LightGBM at 0.5")
guard.fig(12, "validation_roc_confusion", fig, f"On the validation week LightGBM reaches ROC-AUC {res['lightgbm_best']['auc']} vs logistic {res['logistic']['auc']} and the persistence rule {res['persistence']['auc']}; the confusion matrix shows how many red weeks it catches at a 50 % cut-off.")
imp = pd.Series(b.feature_importance("gain"), index=FEAT).sort_values()
fig, ax = plt.subplots(figsize=(6, 5)); (imp/imp.sum()*100).plot.barh(ax=ax); ax.set_xlabel("% of total gain")
guard.fig(12, "feature_importance", fig, "Gain importance: which inputs the trees split on most; coverage level and recent low-part share dominate, checklist behaviour adds a little.")
print((imp/imp.sum()*100).round(1).sort_values(ascending=False).to_string())

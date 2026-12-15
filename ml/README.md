# Vendor FG-coverage risk model (LightGBM)

Shown on Chief MRP > Vendor Performance Analysis ("Next-week red risk" column and "What drives the prediction").

- **Predicts:** the chance that a vendor's next 7 days are a red FG coverage week (on average 30 % or more of its parts at or below D+2).
- **Features:** `analytics.fn_vendor_ml_features(date)` (sql/39_vendor_ml_features_v5_1.sql). The same SQL function builds the training rows and the live page's inputs, so they cannot drift apart.
- **Training (Python 3, lightgbm 4.7, scikit-learn, pandas):** run in order with `U` set to the database URL:
  `build_dataset.py` → `step1_3.py` (profile, EDA) → `step4_8.py` (chronological split with 7-day purge) → `step9_12.py` (baselines, LightGBM grid with early stopping on validation) → `step13_14.py` (error analysis, one final test) → `step15_export.py` (refit on all periods, export `vendor-risk-model.json`).
  `step*.py` use `ml_pipeline/guard.py` from the ml-pipeline plugin for profiling, figures and the frozen test set.
- **Serving:** `src/lib/ml/vendor-risk-model.json` holds the 70 trees; `src/lib/vendor-risk-model.ts` walks them in TypeScript (checked against LightGBM's own predictions on 300 rows: max difference 1.6e-8). No Python is needed on Vercel.
- **Results (demo data, prototype):** see PIPELINE.md, val_results.json and test_results.json. Validation ROC-AUC 0.74 against 0.63 for logistic regression and 0.58 for the "same as last week" rule. Final test ROC-AUC 0.70, about the same as that rule (0.70), with accuracy 62 % against 68 % for the rule.
- **Retraining:** re-run the scripts when real plant history is available; watch the weekly red-week rate and the live AUC, and retrain if the AUC falls below the simple rule for 2 weeks.

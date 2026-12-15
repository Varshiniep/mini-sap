# ML pipeline: vendor FG-coverage risk (Vendor Performance Analysis)

| # | Step | Status | Result |
|---|---|---|---|
| 1 | Data inspection | done | 16,514 vendor-days (203 vendors, 31 Aug to 8 Dec 2026, demo data), 18 features, no leakage suspects |
| 2 | EDA | done | target 48.7 % positive; strongest signals avg_days_7 (-0.47), low_share_28 (0.45); persistence rule scores 62.6 % |
| 3 | Problem definition | done | contract below |
| 4 | Data cleaning | done | 0 duplicate vendor-days; 38 rows with no coverage history kept (NaN, handled by LightGBM); rows with <3 future reports already excluded from the target |
| 5 | Data engineering | done | one row per vendor per as_of from analytics.fn_vendor_ml_features (SQL, only data <= as_of) |
| 6 | Split | done | chronological: train 31 Aug-2 Nov (10,560), val 10-16 Nov (1,155), test 24 Nov-8 Dec (2,489); 7-day purge gaps |
| 7 | Feature engineering | done | rolling-window features are computed per row from that vendor's own past only; no dataset-level statistics are fitted |
| 8 | Preprocessing | done | none needed for trees: no scaling; missing values left as NaN; category as integer code |
| 9 | Baseline | todo | |
| 10 | Training | todo | |
| 11 | Tuning | todo | |
| 12 | Evaluation | todo | |
| 13 | Error analysis | todo | |
| 14 | Final test | todo | |
| 15 | Deployment | todo | |
| 16 | Monitoring | todo | |

## Prediction contract (step 3)
- Target `red_week`: 1 when the vendor's share of FG parts at or below D+2, averaged over its FG coverage reports in the next 7 days (as_of+1 .. as_of+7), is 30 % or more (the page's red band). Rows need at least 3 future reports.
- Unit: one active vendor on one business date (as_of). Population: all active vendors.
- Prediction time: end of day as_of; only data reported on or before as_of (analytics.fn_vendor_ml_features, the same SQL used live).
- Features: latest / 7-day / 28-day FG coverage (avg days, min days, low share, parts), 7-day trend, report counts, checklist on-time rate, late days, 10:01 alerts, vendor category, weekday.
- Objective: rank vendors by risk so MRP / Chief act before coverage drops. Metric: ROC-AUC primary, PR-AUC and accuracy at 0.5 secondary, always against the persistence rule (low_share_7 >= 0.30) and a majority dummy.
- Constraints: LightGBM (as presented to the jury); model exported as JSON and scored in TypeScript on the live page; no new npm packages; demo data, so metrics are prototype results.
- Split: chronological (train before 2026-11-10, validation 2026-11-10..2026-11-23, test 2026-11-24..2026-12-08), all vendors in each period; a 7-day gap is not needed between train and val targets because each row's target window ends at most 7 days later, so the last 7 days of train are dropped (purge).

## Figures
- Figure 01_missingness.png: 10 of 19 columns have missing values; worst is low_share_last at 0.2%.
- Figure 02_target_balance.png: red_week=0 is 51.3% of 16,514 rows, so a majority-class dummy scores 51.3%; the minority share is 48.7%.
- Figure 02_distributions.png: Histograms of 12 numeric features; 9 are strongly skewed (avg_days_last, min_days_last, parts_last, low_share_7, low_share_28), which matters for scaling and outliers.
- Figure 02_correlations.png: Strongest correlation with red_week: avg_days_7 (0.47); anything above 0.95 is a leakage suspect.
- Figure 02_temporal_coverage.png: as_of spans 2026-08-31 to 2026-12-08 over 5 months; a chronological split must hold out the latest period.

## Gates
- Gate A: approved 2026-12-15 (user replied "continueeee" to the card option "Yes, train and push it")
- Figure 04_split_timeline.png: Train covers 31 Aug-2 Nov, validation 10-16 Nov and test 24 Nov-8 Dec, with 7-day gaps so no target window overlaps the next period; the red-week rate differs by period, so validation and test are honest out-of-time checks.

Model rationale:
- traits: binary, 16,514 rows (medium), minority 48.7%, has_datetime, groups (vendor) repeated over time
- baseline: majority-class dummy + persistence rule (low_share_7 >= 0.30) + logistic regression
- candidates: LightGBM with small trees (num_leaves 7-31, strong min_data_in_leaf), early stopping on validation
- ruled out: neural nets (tabular, modest rows); random split (temporal data, would leak); per-vendor ID feature (would memorise vendors)
- metric: ROC-AUC primary, PR-AUC and accuracy at 0.5 secondary, compared to the persistence rule
- Override: Gate B - user approved going straight through data prep, training and evaluation without a separate stop 2026-12-15 - reason: user replied "continueeee" to "Yes, train and push it" (demo deadline)
- Figure 12_validation_roc_confusion.png: On the validation week LightGBM reaches ROC-AUC 0.7422 vs logistic 0.6326 and the persistence rule 0.5797; the confusion matrix shows how many red weeks it catches at a 50 % cut-off.
- Figure 12_feature_importance.png: Gain importance: which inputs the trees split on most; coverage level and recent low-part share dominate, checklist behaviour adds a little.
- Override: Gate C - user approved running evaluation, error analysis and the final test in one go without stopping 2026-12-15 - reason: user replied "continueeee" to "Yes, train and push it" (demo deadline)
- Figure 13_calibration.png: Calibration on validation: points near the diagonal mean a predicted 60 % risk really turns red about 60 % of the time; the curve shows where the model is over- or under-confident.
- Step 14 final test: roc_auc=0.7041 (touch 1, 2026-12-15)

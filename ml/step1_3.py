import pandas as pd, numpy as np, sys
sys.path.insert(0, "ml_pipeline"); import guard
df = pd.read_parquet("panel.parquet")
df["as_of"] = pd.to_datetime(df["as_of"])
df = df[df["future_reports"].fillna(0) >= 3].copy()
df["red_week"] = (df["future_low_share"] >= 0.30).astype(int)
df = df.drop(columns=["future_low_share", "future_reports", "vendor_id"])
df.to_parquet("model_frame.parquet")
print(df.shape, df["red_week"].mean().round(3))
p = guard.profile(df, target="red_week", time_col="as_of", group_col="vendor_code")
guard.eda_figures(df, target="red_week", time_col="as_of")
import json; print(json.dumps({k: p[k] for k in ("traits","leakage_suspects") if k in p}, indent=1, default=str)[:2500])

import os, subprocess, pandas as pd, psycopg2
url = os.environ["U"]
q = """
SELECT d::date AS as_of, f.*, t.future_low_share, t.future_reports
FROM generate_series(DATE '2026-08-31', DATE '2026-12-08', interval '1 day') d
CROSS JOIN LATERAL analytics.fn_vendor_ml_features(d::date) f
LEFT JOIN LATERAL analytics.fn_vendor_ml_target(d::date) t ON t.vendor_id = f.vendor_id
"""
with psycopg2.connect(url) as c:
    df = pd.read_sql(q, c)
df.to_parquet("panel.parquet")
print(df.shape); print(df.describe().T.round(3).to_string())

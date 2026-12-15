import pandas as pd, numpy as np, sys, matplotlib; matplotlib.use("Agg"); import matplotlib.pyplot as plt
sys.path.insert(0, "ml_pipeline"); import guard
df = pd.read_parquet("model_frame.parquet")
n0 = len(df)
dup = df.duplicated(["as_of", "vendor_code"]).sum()
df = df.drop_duplicates(["as_of", "vendor_code"])
print("rows", n0, "dups", dup, "no-history rows", df.low_share_7.isna().sum())
tr = df[df.as_of < "2026-11-03"]; va = df[(df.as_of >= "2026-11-10") & (df.as_of < "2026-11-17")]
te = df[df.as_of >= "2026-11-24"]
for n, x in (("train", tr), ("val", va), ("test", te)): print(n, len(x), x.as_of.min().date(), x.as_of.max().date(), round(x.red_week.mean(), 3))
guard.check_no_overlap(tr, va, te)
tr.to_parquet("train.parquet"); va.to_parquet("val.parquet"); te.to_parquet("test.parquet")
fig, ax = plt.subplots(figsize=(8, 3))
for n, x, c in (("train", tr, "tab:blue"), ("validation", va, "tab:orange"), ("test", te, "tab:red")):
    s = x.groupby("as_of").red_week.mean(); ax.plot(s.index, s.values, c, label=f"{n} ({len(x):,} rows)")
ax.set_ylabel("share of red weeks"); ax.legend(); ax.set_title("Chronological split with 7-day purge gaps")
guard.fig(4, "split_timeline", fig, "Train covers 31 Aug-2 Nov, validation 10-16 Nov and test 24 Nov-8 Dec, with 7-day gaps so no target window overlaps the next period; the red-week rate differs by period, so validation and test are honest out-of-time checks.")

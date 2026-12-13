#!/usr/bin/env python3
"""
validate.py: can the 15 planted patterns be recovered from the CLEAN data?

It never looks at the generator's internals. It re-estimates every pattern from
data/clean/*.parquet with standard statistics and compares the answer with the
strength planted in config.yaml:

  * Price patterns   -> regression of log(first listed price) on model, age, km,
                        owners, city, ... (Spinny + Cars24 pooled).
  * Speed patterns   -> survival regression (log-normal AFT) of days-to-sell.
                        Live cars count as "still unsold" (censored), so slow
                        cars are not lost. Spinny cars are censored at their first
                        price cut, so a cut does not hide how slow the car was.
  * Margins, price cuts, year-end discount, holding cost -> direct comparisons.

A check PASSES if the recovered value is within tolerance of the planted value
(10% for multipliers, or an absolute tolerance), or if the planted value lies
inside the 95% confidence interval, and the direction is right.
Writes the result table into data/planted_patterns.md.

Run:  .venv/bin/python data/validate.py
"""
from __future__ import annotations

import datetime as dt
import math
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import statsmodels.formula.api as smf
import yaml
from lifelines import LogNormalAFTFitter

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
CFG = yaml.safe_load((HERE / "config.yaml").read_text())
P = CFG["patterns"]
WIN_START = pd.Timestamp(str(CFG["meta"]["window_start"]))
SNAP = pd.Timestamp(str(CFG["meta"]["snapshot_date"]))

sp = pd.read_parquet(HERE / "clean" / "spinny_owned.parquet")
c24 = pd.read_parquet(HERE / "clean" / "cars24.parquet")


# ----------------------------------------------------------------------------
# Features (definitions follow the business rules in the brief, not the generator code)
# ----------------------------------------------------------------------------
def features(df: pd.DataFrame, platform: str) -> pd.DataFrame:
    f = pd.DataFrame(index=df.index)
    f["platform"] = platform
    f["listed"] = df["listed_date" if platform == "spinny" else "first_seen_date"]
    f["price"] = df["first_listed_price"]
    for c in ["model", "brand", "city", "segment", "fuel", "age_years", "km_driven", "owners", "out_of_state"]:
        f[c] = df[c]
    age, km, city = f["age_years"], f["km_driven"], f["city"]
    p1, p5 = P["p01_odometer_sweet_spot"], P["p05_city_taste"]
    f["kb_lt15"] = (km < 15_000).astype(int)
    f["kb_15_30"] = ((km >= 15_000) & (km < 30_000)).astype(int)
    f["kb_30_60"] = ((km >= 30_000) & (km < 60_000)).astype(int)
    f["kb_100p"] = (km > 100_000).astype(int)
    f["sweet"] = (f["model"].isin(p1["sweet_spot_models"]) & age.between(*p1["sweet_spot_age"])
                  & (f["kb_30_60"] == 1)).astype(int)
    delhi_diesel = (city == "Delhi NCR") & (f["fuel"] == "Diesel")
    f["dd78"] = (delhi_diesel & age.between(7, 8)).astype(int)
    f["dd9"] = (delhi_diesel & (age >= 9)).astype(int)
    f["oos_def"] = (f["out_of_state"] & (city != "Bengaluru")).astype(int)
    f["oos_blr"] = (f["out_of_state"] & (city == "Bengaluru")).astype(int)
    f["lsed_slow"] = (f["model"].isin(p5["large_sedan_models"])
                      & city.isin(list(p5["large_sedan_slow_cities"]))).astype(int)
    f["suv_chd"] = (f["segment"].isin(p5["suv_segments"]) & (city == "Chandigarh Tricity")).astype(int)
    f["owner2"] = (f["owners"] == 2).astype(int)
    f["owner3"] = (f["owners"] >= 3).astype(int)
    f["rare"] = f["brand"].isin(P["p12_rare_brands"]["brands"]).astype(int)
    f["mini_bm"] = ((f["brand"] == "Mini") & city.isin(["Bengaluru", "Mumbai"])).astype(int)
    f["mini_chd"] = ((f["brand"] == "Mini") & (city == "Chandigarh Tricity")).astype(int)
    m = (f["listed"] + pd.Timedelta(days=14)).dt.month
    f["s_octnov"] = m.isin([10, 11]).astype(int)
    f["s_dec"] = (m == 12).astype(int)
    f["s_mar"] = (m == 3).astype(int)
    f["is_cars24"] = int(platform == "cars24")
    g = P["p06_cars24_pricing"]
    young = (age <= g["young_lowkm"]["max_age"]) & (km < g["young_lowkm"]["max_km"])
    old = ((age >= g["old_highkm"]["min_age"]) | (km > g["old_highkm"]["min_km"])) & ~young
    c24_ = int(platform == "cars24")
    f["c24_young"] = young.astype(int) * c24_
    f["c24_old"] = old.astype(int) * c24_
    f["c24_other"] = (~young & ~old).astype(int) * c24_
    # price-model terms
    f["age_jlr"] = age * f["brand"].isin(["Land Rover", "Jaguar"])
    f["age_pl"] = age * f["brand"].isin(["Porsche", "Lexus"])
    f["age_audi"] = age * (f["brand"] == "Audi")
    f["ev3"] = (f["fuel"] == "Electric") * np.minimum(age, P["p10_ev_depreciation"]["years"])
    f["hybrid"] = (f["fuel"] == "Hybrid").astype(int)
    lim = CFG["depreciation"]["km_adj_cap"] / abs(CFG["depreciation"]["km_adj_per_10k_vs_expected"])
    f["xkm"] = ((km - CFG["km"]["mean_km_per_year"] * np.maximum(age, 0.5)) / 1e4).clip(-lim, lim)
    f["cliff"] = f["kb_100p"]
    return f


FSP, F24 = features(sp, "spinny"), features(c24, "cars24")
results = []   # (pattern, check, planted, recovered, lo, hi, n, ok)
Z = 2.576      # 99% intervals: ~40 checks run at once, so 95% would give ~2 false alarms by chance
MIN_N = 15     # fewer cars than this cannot test the effect; shown as LOW-N, not graded


def judge(pattern, name, planted, est, lo, hi, n, kind="mult", tol=None):
    if kind == "mult":
        within = abs(est / planted - 1) <= (tol or 0.10)
        # wrong direction only if the whole interval sits on the other side of "no effect"
        direction = not ((planted > 1 and hi < 1) or (planted < 1 and lo > 1))
    else:
        within = abs(est - planted) <= tol
        direction = not ((planted > 0 and hi < 0) or (planted < 0 and lo > 0))
    ok = bool((within or (lo <= planted <= hi)) and direction)
    results.append((pattern, name, planted, est, lo, hi, n, ok if n >= MIN_N else None))


# ----------------------------------------------------------------------------
# A. Price model (log first listed price), Spinny + Cars24
# ----------------------------------------------------------------------------
price_df = pd.concat([FSP, F24])
price_terms = ("age_years + age_jlr + age_pl + age_audi + ev3 + xkm + cliff + owner2 + owner3 + dd78 + dd9"
               " + oos_def + oos_blr + hybrid + c24_young + c24_old + c24_other + C(model) + C(city)")
pm = smf.ols(f"np.log(price) ~ {price_terms}", data=price_df).fit()
ci = pm.conf_int(alpha=0.01)
FSP["r"] = pm.resid.loc[price_df["platform"] == "spinny"].values   # log price index vs fitted book


def price_mult(pattern, name, term, planted, n):
    b, (lo, hi) = pm.params[term], ci.loc[term]
    judge(pattern, name, planted, math.exp(b), math.exp(lo), math.exp(hi), n)


nn = lambda col: int(price_df[col].astype(bool).sum())
price_mult(2, "Price × above 1 lakh km", "cliff", P["p02_lakh_km_cliff"]["price_mult"], nn("cliff"))
b3 = P["p03_delhi_diesel_age"]["bands"]
price_mult(3, "Delhi diesel 7–8 yrs: price ×", "dd78", b3[0]["price_mult"], nn("dd78"))
price_mult(3, "Delhi diesel ≥9 yrs: price ×", "dd9", b3[1]["price_mult"], nn("dd9"))
p4 = P["p04_out_of_state"]
price_mult(4, "Out-of-state (not Bengaluru): price ×", "oos_def", p4["default"]["price_mult"], nn("oos_def"))
price_mult(4, "Out-of-state in Bengaluru: price ×", "oos_blr", p4["Bengaluru"]["price_mult"], nn("oos_blr"))
p11 = P["p11_owner_count"]
price_mult(11, "2nd owner: price ×", "owner2", p11["2"]["price_mult"], nn("owner2"))
price_mult(11, "3rd+ owner: price ×", "owner3", p11["3"]["price_mult"], nn("owner3"))

b, (lo, hi) = pm.params["ev3"], ci.loc["ev3"]
judge(10, "EV extra value loss per year (first 3 yrs)", P["p10_ev_depreciation"]["extra_loss_per_yr"],
      1 - math.exp(b), 1 - math.exp(hi), 1 - math.exp(lo), int((price_df.fuel == "Electric").sum()), "abs", 0.02)
base_rate = CFG["depreciation"]["base_rate"]
for term, name, planted, br in [("age_jlr", "JLR yearly retention vs base (pts)", -0.03, ["Land Rover", "Jaguar"]),
                                ("age_pl", "Porsche/Lexus yearly retention vs base (pts)", 0.02, ["Porsche", "Lexus"])]:
    b, (lo, hi) = pm.params[term], ci.loc[term]
    tr = lambda x: base_rate * (math.exp(x) - 1)
    judge(12, name, planted, tr(b), tr(lo), tr(hi), int(price_df.brand.isin(br).sum()), "abs", 0.01)
p6 = P["p06_cars24_pricing"]
for term, name, rng_ in [("c24_young", "Cars24 vs Spinny price, ≤3 yrs & <40k km", p6["young_lowkm"]["premium"]),
                         ("c24_old", "Cars24 vs Spinny price, ≥6 yrs or >80k km", p6["old_highkm"]["premium"])]:
    b, (lo, hi) = pm.params[term], ci.loc[term]
    judge(6, name, float(np.mean(rng_)), math.exp(b) - 1, math.exp(lo) - 1, math.exp(hi) - 1, nn(term), "abs", 0.01)

# ----------------------------------------------------------------------------
# B. Days-to-sell survival model (log-normal AFT), listings from window start
# ----------------------------------------------------------------------------
def durations_sp(f: pd.DataFrame) -> pd.DataFrame:
    first_cut = sp["price_cut_dates"].map(lambda s: pd.NaT if s == "" else pd.Timestamp(s.split(";")[0]))
    sold = sp["status"] == "sold"
    t = np.where(first_cut.notna(), (first_cut - f["listed"]).dt.days,
                 np.where(sold, sp["days_to_sell"], (SNAP - f["listed"]).dt.days))
    e = np.where(first_cut.notna(), 0, sold.astype(int))
    f = f.assign(T=np.maximum(t, 0.5), E=e)
    f["r_sp"] = f["r"]
    f["heavy_old"] = ((sp["age_years"] >= P["p13_refurb_payback"]["min_age"])
                      & (sp["refurb_cost"] / sp["first_listed_price"] > P["p13_refurb_payback"]["min_refurb_pct"])
                      ).astype(int)
    return f


def durations_c24(f: pd.DataFrame) -> pd.DataFrame:
    return f.assign(T=np.maximum(c24["days_on_site"], 0.5), E=(c24["status"] == "delisted").astype(int),
                    r_sp=0.0, heavy_old=0)


DSP = durations_sp(FSP)
DSP = DSP[DSP["r"].abs() <= 0.25]                          # drop the handful of price outliers
D24 = durations_c24(F24)
days_df = pd.concat([DSP, D24])
days_df = days_df[days_df["listed"] >= WIN_START]          # cohort fully observed from listing

seg = pd.get_dummies(days_df["segment"], prefix="seg").drop(columns="seg_mid_suv").astype(int)
cty = pd.get_dummies(days_df["city"], prefix="city").drop(columns="city_Delhi NCR").astype(int)
cty.columns = [c.replace(" ", "_") for c in cty.columns]
xcols = ["kb_lt15", "kb_15_30", "kb_30_60", "kb_100p", "sweet", "dd78", "dd9", "oos_def", "oos_blr",
         "lsed_slow", "suv_chd", "owner2", "owner3", "rare", "mini_bm", "mini_chd", "s_octnov", "s_dec",
         "s_mar", "is_cars24", "c24_young", "r_sp", "heavy_old"]
X = pd.concat([days_df[xcols + ["T", "E"]].reset_index(drop=True),
               seg.reset_index(drop=True), cty.reset_index(drop=True)], axis=1).astype(float)
aft = LogNormalAFTFitter().fit(X, duration_col="T", event_col="E")
S = aft.summary.loc["mu_"].copy()
S["coef lower 95%"] = S["coef"] - Z * S["se(coef)"]     # (column names kept; these are 99% bounds)
S["coef upper 95%"] = S["coef"] + Z * S["se(coef)"]


def days_mult(pattern, name, term, planted, invert=False, scale=1.0):
    b, lo, hi = S.loc[term, "coef"], S.loc[term, "coef lower 95%"], S.loc[term, "coef upper 95%"]
    if invert:
        b, lo, hi = -b, -hi, -lo
    judge(pattern, name, planted, math.exp(b) * scale, math.exp(lo) * scale, math.exp(hi) * scale,
          int(X[term].astype(bool).sum()))


kb = P["p01_odometer_sweet_spot"]["km_band_days_mult"]
ref = kb["60-100k"]
days_mult(1, "Days × <15k km (vs 60–100k)", "kb_lt15", kb["0-15k"] / ref)
days_mult(1, "Days × 15–30k km", "kb_15_30", kb["15-30k"] / ref)
days_mult(1, "Days × 30–60k km (sweet spot)", "kb_30_60", kb["30-60k"] / ref)
days_mult(1, "Days × >100k km", "kb_100p", kb["100k+"] / ref)
days_mult(1, "Extra × entry/mid SUV, 3–5 yrs, 30–60k", "sweet", P["p01_odometer_sweet_spot"]["sweet_spot_extra_mult"])
days_mult(3, "Delhi diesel 7–8 yrs: days ×", "dd78", b3[0]["days_mult"])
days_mult(3, "Delhi diesel ≥9 yrs: days ×", "dd9", b3[1]["days_mult"])
days_mult(4, "Out-of-state (not Bengaluru): days ×", "oos_def", p4["default"]["days_mult"])
days_mult(4, "Out-of-state in Bengaluru: days ×", "oos_blr", p4["Bengaluru"]["days_mult"])
days_mult(5, "Large sedans in Chandigarh/Hyderabad: days ×", "lsed_slow", 1.5)
days_mult(5, "SUVs in Chandigarh: days ×", "suv_chd", P["p05_city_taste"]["suv_cities"]["Chandigarh Tricity"])
days_mult(6, "Cars24 young low-km: days ×", "c24_young", p6["young_lowkm"]["days_mult"])
b, lo, hi = S.loc["r_sp", "coef"], S.loc["r_sp", "coef lower 95%"], S.loc["r_sp", "coef upper 95%"]
judge(7, "Overpricing k in days × exp(k·(index−1))", P["p07_overpricing"]["elasticity_k"], b, lo, hi,
      int((X.is_cars24 == 0).sum()), "mult", 0.15)
dm = P["p09_seasonality"]["month_demand_mult"]
days_mult(9, "Demand × Oct–Nov (festive)", "s_octnov", dm[10], invert=True)
days_mult(9, "Demand × December", "s_dec", dm[12], invert=True)
days_mult(9, "Demand × March", "s_mar", dm[3], invert=True)
segs = CFG["segments"]
days_mult(10, "EV: days × (vs same-base non-EV)", "seg_ev", P["p10_ev_depreciation"]["days_mult"],
          scale=segs["mid_suv"]["base_days"] / segs["ev"]["base_days"])
days_mult(11, "2nd owner: days ×", "owner2", p11["2"]["days_mult"])
days_mult(11, "3rd+ owner: days ×", "owner3", p11["3"]["days_mult"])
days_mult(12, "Rare brands: days ×", "rare", P["p12_rare_brands"]["days_mult"])
days_mult(13, "≥5 yrs with refurb >3%: days ×", "heavy_old", P["p13_refurb_payback"]["days_mult"])
pm15 = P["p15_mini_cities"]["city_days_mult"]
days_mult(15, "Mini in Bengaluru/Mumbai: days ×", "mini_bm", pm15["Bengaluru"])
days_mult(15, "Mini in Chandigarh: days ×", "mini_chd", pm15["Chandigarh Tricity"])

# ----------------------------------------------------------------------------
# C. Price cuts (pattern 8): remaining time after the cut, cut vs not cut
# ----------------------------------------------------------------------------
p8 = P["p08_price_cuts"]
c = sp.assign(listed=FSP["listed"])
c = c[(c["listed"] >= WIN_START) & (c["listed"] + pd.Timedelta(days=p8["check_day"] + 2) <= SNAP)]
first_cut = c["price_cut_dates"].map(lambda s: pd.NaT if s == "" else pd.Timestamp(s.split(";")[0]))
total = np.where(c["status"] == "sold", c["days_to_sell"], (SNAP - c["listed"]).dt.days)
cut_day = np.where(first_cut.notna(), (first_cut - c["listed"]).dt.days, p8["check_day"])
at_risk = first_cut.notna() | (total > p8["check_day"])
R = pd.DataFrame({"T": np.maximum(total - cut_day, 0.5), "E": (c["status"] == "sold").astype(int),
                  "cut": first_cut.notna().astype(int)})[at_risk.values]
aft8 = LogNormalAFTFitter().fit(R, duration_col="T", event_col="E").summary.loc[("mu_", "cut")]
judge(8, "Remaining time after a cut × (vs no cut)", p8["post_cut_remaining_mult"], math.exp(aft8["coef"]),
      math.exp(aft8["coef"] - Z * aft8["se(coef)"]), math.exp(aft8["coef"] + Z * aft8["se(coef)"]), len(R), "mult", 0.15)
share = R["cut"].mean()
se = math.sqrt(share * (1 - share) / len(R))
judge(8, "Share of cars unsold at ~day 21 that get a cut", p8["cut_share_of_unsold"], share,
      share - Z * se, share + Z * se, len(R), "abs", 0.05)

# ----------------------------------------------------------------------------
# D. Margins, year-end discount, holding cost (Spinny sold cars)
# ----------------------------------------------------------------------------
s = sp[sp["status"] == "sold"].copy()
s["r"] = FSP.loc[s.index, "r"]
s["gm"] = (s.final_sale_price - s.purchase_price - s.refurb_cost) / s.final_sale_price
s["rare"] = FSP.loc[s.index, "rare"]
s["heavy"] = (s.refurb_cost / s.first_listed_price > P["p13_refurb_payback"]["min_refurb_pct"]).astype(int)
s["discount"] = np.log(s.final_sale_price / s.first_listed_price)

mm = smf.ols("gm ~ rare + heavy + discount + r", data=s).fit()
lo, hi = mm.conf_int(alpha=0.01).loc["rare"]
judge(12, "Rare brands: gross margin vs others (pts)", float(np.mean(P["p12_rare_brands"]["margin_bonus_pts"])),
      mm.params["rare"], lo, hi, int(s.rare.sum()), "abs", 0.01)
old = s[s.age_years >= P["p13_refurb_payback"]["min_age"]]
m13 = smf.ols("gm ~ heavy + rare + discount + r", data=old).fit()
lo, hi = m13.conf_int(alpha=0.01).loc["heavy"]
judge(13, "≥5 yrs with refurb >3%: gross margin (pts)", -P["p13_refurb_payback"]["margin_penalty_pts"],
      m13.params["heavy"], lo, hi, int(old.heavy.sum()), "abs", 0.01)

s["neg"] = s.final_sale_price / s.current_listed_price
dec = s.sold_date.dt.month == 12
diff = s.loc[dec, "neg"].mean() - s.loc[~dec, "neg"].mean()
se = math.sqrt(s.loc[dec, "neg"].var() / dec.sum() + s.loc[~dec, "neg"].var() / (~dec).sum())
judge(9, "December year-end discount at sale (vs other months)",
      -float(np.mean(P["p09_seasonality"]["december_prev_model_year_cut"])), diff, diff - Z * se,
      diff + Z * se, int(dec.sum()), "abs", 0.01)

hc = CFG["holding_cost"]
s["owned"] = (s.sold_date - s.stock_in_date).dt.days
s["hold"] = s.owned * (hc["pct_of_purchase_per_day"] * s.purchase_price + hc["fixed_inr_per_day"])
s["nm"] = s.gm - s.hold / s.final_sale_price
n_flip = int(((s.gm > 0) & (s.nm < 0)).sum())
slow_m, fast_m = s.days_to_sell > 60, s.days_to_sell <= 30
prof = s.gm > 0          # profitable before holding cost
loss_slow = (s.loc[slow_m & prof, "nm"] < 0).mean()
loss_fast = (s.loc[fast_m & prof, "nm"] < 0).mean()
eat_slow = (s.loc[slow_m, "hold"].sum() / (s.loc[slow_m, "gm"] * s.loc[slow_m, "final_sale_price"]).sum())
eat_fast = (s.loc[fast_m, "hold"].sum() / (s.loc[fast_m, "gm"] * s.loc[fast_m, "final_sale_price"]).sum())
ok14 = n_flip > 0 and eat_slow > eat_fast          # loss shares are reported but too noisy to grade
results.append((14, f"Holding cost turns {n_flip} profitable cars into losses: {loss_slow:.0%} of profitable cars held "
                    f">60 days vs {loss_fast:.0%} of those sold in ≤30 days; holding cost eats {eat_slow:.0%} vs {eat_fast:.0%} "
                    f"of gross margin",
                "rule", None, None, None, len(s), ok14))

# ----------------------------------------------------------------------------
# Report
# ----------------------------------------------------------------------------
def fmt(v, kind_abs):
    if v is None:
        return "–"
    return f"{v:+.3f}" if kind_abs else f"{v:.2f}"


by_pattern = {}
for r in results:
    by_pattern.setdefault(r[0], [])
    if r[-1] is not None:
        by_pattern[r[0]].append(r[-1])
label = lambda ok: "LOW-N (not graded)" if ok is None else "PASS" if ok else "FAIL"
lines = ["| # | Check | Planted | Recovered | 99% CI | n | Result |", "|---|---|---:|---:|---|---:|---|"]
for pat, name, planted, est, lo, hi, n, ok in results:
    if planted == "rule":
        lines.append(f"| {pat} | {name} | rule | – | – | {n} | {label(ok)} |")
        continue
    is_abs = abs(planted) < 0.5 and not name.startswith("Overpricing")
    lines.append(f"| {pat} | {name} | {fmt(planted, is_abs)} | {fmt(est, is_abs)} | "
                 f"{fmt(lo, is_abs)} – {fmt(hi, is_abs)} | {n} | {label(ok)} |")

summary = [f"Pattern {p}: {'PASS' if (v and all(v)) else 'FAIL'}" for p, v in sorted(by_pattern.items())]
n_pass = sum(bool(v) and all(v) for v in by_pattern.values())

sold = sp[sp.status == "sold"]
win = sold[(sold.sold_date >= WIN_START) & (sold.sold_date <= pd.Timestamp(str(CFG["meta"]["window_end"])))]
gm_all = (win.final_sale_price - win.purchase_price - win.refurb_cost) / win.final_sale_price
realism = [
    f"- Spinny sold in window: **{len(win)}**; live/reserved at {SNAP.date()}: **{(sp.status != 'sold').sum()}**",
    f"- Cars24 delisted in window: **{((c24.status == 'delisted') & (c24.last_seen_date <= pd.Timestamp(str(CFG['meta']['window_end'])))).sum()}**; live: **{(c24.status == 'live').sum()}**",
    f"- Median Spinny days-to-sell: **{sold.days_to_sell.median():.0f}** (target 25–35); over 90 days: **{(sold.days_to_sell > 90).mean():.1%}**",
    f"- Average gross margin: **{gm_all.mean():.1%}** (target 6–9%); average net margin after holding cost: **{s.loc[s.index.isin(win.index), 'nm'].mean():.1%}** (cars sold in window)",
    f"- Price model R² (log price): **{pm.rsquared:.3f}**; days model concordance: **{aft.concordance_index_:.2f}**",
]

out = ["<!-- VALIDATION:START -->", f"## Validation results (`validate.py`, run {dt.date.today()})", "",
       f"**{n_pass} / {len(by_pattern)} patterns recovered.**", "", *lines, "",
       "### Realism checks", "", *realism, "<!-- VALIDATION:END -->"]
print("\n".join(lines))
print()
print("\n".join(summary))
print("\n".join(realism).replace("**", ""))
print(f"\n{n_pass}/{len(by_pattern)} patterns PASS")

# machine-readable copy for the dashboard's Method tab
import json
_num = lambda v: None if v is None or isinstance(v, str) else round(float(v), 4)
(HERE / "clean" / "validation.json").write_text(json.dumps({
    "run_date": str(dt.date.today()), "n_pass": n_pass, "n_patterns": len(by_pattern),
    "checks": [{"pattern": int(p_), "check": nm, "planted": planted if planted == "rule" else _num(planted),
                "recovered": _num(est), "lo": _num(lo), "hi": _num(hi), "n": int(n), "result": label(ok)}
               for p_, nm, planted, est, lo, hi, n, ok in results],
    "realism": [r.replace("**", "").lstrip("- ") for r in realism]}, ensure_ascii=False, indent=1))

md = HERE / "planted_patterns.md"
text = md.read_text() if md.exists() else ""
if "<!-- VALIDATION:START -->" in text:
    head, rest = text.split("<!-- VALIDATION:START -->", 1)
    tail = rest.split("<!-- VALIDATION:END -->", 1)[1]
    text = head + "\n".join(out) + tail
else:
    text = text + "\n\n" + "\n".join(out) + "\n"
md.write_text(text)
sys.exit(0 if n_pass == len(by_pattern) else 1)

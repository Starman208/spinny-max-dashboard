#!/usr/bin/env python3
"""
models.py: fits the models the dashboard uses, and exports them as plain numbers.

1. Fair-price model   log(first listed price) ~ model + age (slope per brand) + km vs normal
                      + 1-lakh-km flag + EV age + owners + fuel + city + Delhi diesel age band
                      + out-of-state (per city) + listing month.            (ordinary least squares)
2. Days-to-sell model log(days) ~ segment + city + km band + body-type x city + brand + owners
                      + Delhi diesel age band + out-of-state (per city) + sale month
                      + heavy refurb + log(price index).                    (log-normal survival model)
   Live cars count as "still unsold" (censored); a car is censored at its first price cut,
   so the model answers "how long at THIS price".
3. Price elasticity   = the coefficient on log(price index) in model 2:
                        % change in days for a 1% change in price vs fair.
4. Kaplan-Meier "still unsold after N days" curves by platform, segment and km band.

The browser recomputes predictions from the exported coefficients. Every feature is named
"family=level" (one-hot) or a plain numeric name, and models.json lists them, so the
TypeScript port only has to rebuild the same features. Test cases with expected outputs
are exported so the port can be checked.

Accuracy is measured on a 20% hold-out sample the model never saw; the exported model is
then refitted on all rows.

The planted-pattern answer key (config.yaml -> patterns) is NOT used here: the models only
use generic business groupings (segment, brand, city, km band, registration, fuel, age).

Run:   .venv/bin/python data/models.py
Out:   data/clean/models.json, data/clean/km_curves.json, data/clean/scored_*.parquet
"""
from __future__ import annotations

import json
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import statsmodels.api as sm
import yaml
from lifelines import KaplanMeierFitter, LogNormalAFTFitter
from lifelines.utils import concordance_index

warnings.filterwarnings("ignore")
HERE = Path(__file__).resolve().parent
CFG = yaml.safe_load((HERE / "config.yaml").read_text())
SNAP = pd.Timestamp(str(CFG["meta"]["snapshot_date"]))
WIN_START = pd.Timestamp(str(CFG["meta"]["window_start"]))

MODELS = list(CFG["models"])                       # reference level = first model in config
BRANDS = list(CFG["brands"])
CITIES = list(CFG["cities"])                       # reference = Delhi NCR
SEGMENTS = list(CFG["segments"])
KM_PER_YEAR = CFG["km"]["mean_km_per_year"]        # "normal" km for the age, a public rule of thumb
XKM_CAP = 8.0                                      # km vs normal, capped at +/-80,000 km
KM_BANDS = [(0, 15_000, "<15k"), (15_000, 30_000, "15-30k"), (30_000, 60_000, "30-60k"),
            (60_000, 100_000, "60-100k"), (100_000, 10**9, "100k+")]
REF_KM_BAND = "60-100k"
SUV_SEGS = ["entry_suv", "mid_suv", "large_suv"]
COMPACT_SUV = ["entry_suv", "mid_suv"]
DIESEL_BANDS = [(7, 8, "7-8"), (9, 99, "9+")]      # Delhi NCR: 10-year diesel rule bites as cars near it


def km_band(km: pd.Series) -> pd.Series:
    out = pd.Series(index=km.index, dtype=object)
    for lo, hi, name in KM_BANDS:
        out[(km >= lo) & (km < hi)] = name
    return out


def onehot(values: pd.Series, family: str, levels: list, ref) -> pd.DataFrame:
    return pd.DataFrame({f"{family}={lv}": (values == lv).astype(float) for lv in levels if lv != ref},
                        index=values.index)


# ----------------------------------------------------------------------------
# Feature builders. Input columns: model, brand, segment, city, fuel, age_years, km_driven,
# owners, out_of_state, month (1-12), [heavy_refurb], [lpi]
# ----------------------------------------------------------------------------
def price_features(d: pd.DataFrame) -> pd.DataFrame:
    age, km, city, fuel = d["age_years"].astype(float), d["km_driven"].astype(float), d["city"], d["fuel"]
    X = pd.DataFrame(index=d.index)
    X["age"] = age
    X = X.join(pd.DataFrame({f"age_x_brand={b}": age * (d["brand"] == b) for b in BRANDS[1:]}, index=d.index))
    X["ev_age_first3"] = (fuel == "Electric") * np.minimum(age, 3)
    X["km_vs_normal_10k"] = ((km - KM_PER_YEAR * np.maximum(age, 0.5)) / 1e4).clip(-XKM_CAP, XKM_CAP)
    X["km_over_1lakh"] = (km > 100_000).astype(float)
    X["owners=2"] = (d["owners"] == 2).astype(float)
    X["owners=3+"] = (d["owners"] >= 3).astype(float)
    X = X.join(onehot(fuel, "fuel", ["Petrol", "Diesel", "Hybrid", "Electric"], "Petrol"))
    X = X.join(onehot(city, "city", CITIES, CITIES[0]))
    for lo, hi, name in DIESEL_BANDS:
        X[f"delhi_diesel_age={name}"] = ((city == "Delhi NCR") & (fuel == "Diesel") & age.between(lo, hi)).astype(float)
    X["out_of_state"] = d["out_of_state"].astype(float)
    X = X.join(pd.DataFrame({f"out_of_state_x_city={c}": d["out_of_state"] * (city == c) for c in CITIES[1:]},
                            index=d.index).astype(float))
    X = X.join(onehot(d["month"], "month", list(range(1, 13)), 1))
    X = X.join(onehot(d["model"], "model", MODELS, MODELS[0]))
    return X


def days_features(d: pd.DataFrame) -> pd.DataFrame:
    age, km, city, seg, fuel = (d["age_years"].astype(float), d["km_driven"].astype(float), d["city"],
                                d["segment"], d["fuel"])
    kb = km_band(km)
    X = pd.DataFrame(index=d.index)
    X = X.join(onehot(seg, "segment", SEGMENTS, "mid_suv"))
    X = X.join(onehot(city, "city", CITIES, CITIES[0]))
    X = X.join(onehot(kb, "km_band", [b[2] for b in KM_BANDS], REF_KM_BAND))
    X["compact_suv_3to5yrs_30to60k"] = (seg.isin(COMPACT_SUV) & age.between(3, 5) & (kb == "30-60k")).astype(float)
    for body, mask in [("large_sedan", seg == "large_sedan"), ("suv", seg.isin(SUV_SEGS)), ("hatch", seg == "hatch")]:
        for c in CITIES[1:]:
            X[f"{body}_x_city={c}"] = (mask & (city == c)).astype(float)
    X = X.join(onehot(d["brand"], "brand", BRANDS, BRANDS[0]))
    X["owners=2"] = (d["owners"] == 2).astype(float)
    X["owners=3+"] = (d["owners"] >= 3).astype(float)
    for lo, hi, name in DIESEL_BANDS:
        X[f"delhi_diesel_age={name}"] = ((city == "Delhi NCR") & (fuel == "Diesel") & age.between(lo, hi)).astype(float)
    X["out_of_state"] = d["out_of_state"].astype(float)
    X = X.join(pd.DataFrame({f"out_of_state_x_city={c}": d["out_of_state"] * (city == c) for c in CITIES[1:]},
                            index=d.index).astype(float))
    # demand month = the month the car is likely to sell in (about two weeks after listing)
    X = X.join(onehot(d["sale_month"], "sale_month", list(range(1, 13)), 1))
    X["heavy_refurb"] = d.get("heavy_refurb", pd.Series(0, index=d.index)).astype(float)
    X["log_price_index"] = d.get("lpi", pd.Series(0.0, index=d.index)).astype(float)
    return X


def drop_empty(X: pd.DataFrame) -> pd.DataFrame:
    """Drop dummy columns with no cars (cannot be estimated)."""
    return X.loc[:, (X != 0).any() | X.columns.isin(["age", "log_price_index"])]


# ----------------------------------------------------------------------------
# Data
# ----------------------------------------------------------------------------
c24 = pd.read_parquet(HERE / "clean" / "cars24_owned.parquet")
sp = pd.read_parquet(HERE / "clean" / "spinny.parquet")
c24["month"] = c24["listed_date"].dt.month
c24["sale_month"] = (c24["listed_date"] + pd.Timedelta(days=14)).dt.month
c24["heavy_refurb"] = (c24["refurb_cost"] / c24["first_listed_price"] > 0.03) & (c24["age_years"] >= 5)
sp["month"] = sp["first_seen_date"].dt.month
sp["sale_month"] = (sp["first_seen_date"] + pd.Timedelta(days=14)).dt.month
rng = np.random.default_rng(0)
c24["holdout"] = rng.random(len(c24)) < 0.2

# ----------------------------------------------------------------------------
# 1. Fair-price model
# ----------------------------------------------------------------------------
def fit_price(rows: pd.DataFrame):
    X = drop_empty(price_features(rows))
    y = np.log(rows["first_listed_price"].astype(float))
    m = sm.OLS(y, sm.add_constant(X)).fit()
    keep = (m.resid.abs() <= 0.25)                       # refit without the few price outliers
    X2 = drop_empty(X[keep])
    return sm.OLS(y[keep], sm.add_constant(X2)).fit(), int((~keep).sum())


def predict_price(model, rows: pd.DataFrame) -> pd.Series:
    X = sm.add_constant(price_features(rows), has_constant="add")
    X = X.reindex(columns=model.params.index, fill_value=0.0)
    return np.exp(X @ model.params)


train, test = c24[~c24.holdout], c24[c24.holdout]
pm_cv, _ = fit_price(train)
pred_test = predict_price(pm_cv, test)
ape = (pred_test / test["first_listed_price"] - 1).abs()
y_t = np.log(test["first_listed_price"])
r2_test = 1 - ((y_t - np.log(pred_test)) ** 2).sum() / ((y_t - y_t.mean()) ** 2).sum()
# how much of the error is the car's own price positioning (the price index) vs the model:
# sold-price error is what a buyer of the car would see
sold_t = test[test.status == "sold"]
ape_sale = (predict_price(pm_cv, sold_t) * 0.985 / sold_t["final_sale_price"] - 1).abs()

pm, n_out = fit_price(c24)
c24["fair_price"] = predict_price(pm, c24).round(-3)
c24["price_index"] = c24["first_listed_price"] / c24["fair_price"]
c24["lpi"] = np.log(c24["price_index"])
sp["fair_price"] = predict_price(pm, sp).round(-3)
sp["price_index"] = sp["first_listed_price"] / sp["fair_price"]      # vs Cars24's fair level

price_metrics = {
    "r2_log_holdout": round(float(r2_test), 3),
    "median_abs_pct_error_listed_holdout": round(float(ape.median()), 4),
    "p90_abs_pct_error_listed_holdout": round(float(ape.quantile(0.9)), 4),
    "median_abs_pct_error_sale_holdout": round(float(ape_sale.median()), 4),
    "n_train": int(len(train)), "n_holdout": int(len(test)), "n_outliers_dropped": n_out,
    "resid_sd_log": round(float(np.sqrt(pm.scale)), 4),
}

# ----------------------------------------------------------------------------
# 2. Days-to-sell survival model (Cars24, listed from window start)
# ----------------------------------------------------------------------------
first_cut = c24["price_cut_dates"].map(lambda s: pd.NaT if s == "" else pd.Timestamp(s.split(";")[0]))
sold = c24["status"] == "sold"
c24["T_price"] = np.maximum(np.where(first_cut.notna(), (first_cut - c24["listed_date"]).dt.days,
                            np.where(sold, c24["days_to_sell"], (SNAP - c24["listed_date"]).dt.days)), 0.5)
c24["E_price"] = np.where(first_cut.notna(), 0, sold.astype(int))
cohort = c24[(c24["listed_date"] >= WIN_START) & (c24["lpi"].abs() <= 0.25)]
PENALTY = 0.002                                          # tiny ridge, keeps sparse city x body terms stable


def fit_days(rows: pd.DataFrame):
    X = drop_empty(days_features(rows))
    df = X.assign(T=rows["T_price"].values, E=rows["E_price"].values)
    return LogNormalAFTFitter(penalizer=PENALTY).fit(df, duration_col="T", event_col="E")


def days_mu(aft, rows: pd.DataFrame) -> pd.Series:
    X = days_features(rows)
    coef = aft.params_.loc["mu_"]
    X = X.reindex(columns=[c for c in coef.index if c != "Intercept"], fill_value=0.0)
    return coef["Intercept"] + X @ coef.drop("Intercept")


d_train, d_test = cohort[~cohort.holdout], cohort[cohort.holdout]
aft_cv = fit_days(d_train)
mu_t = days_mu(aft_cv, d_test)
c_index = concordance_index(d_test["T_price"], mu_t, d_test["E_price"])
ev_t = d_test[d_test.E_price == 1]
ratio = np.exp(days_mu(aft_cv, ev_t)) / ev_t["T_price"]
aft = fit_days(cohort)
coef = aft.params_.loc["mu_"]
sigma = float(np.exp(aft.params_.loc["sigma_", "Intercept"]))
elasticity = float(coef["log_price_index"])
se_el = float(aft.standard_errors_.loc[("mu_", "log_price_index")])

c24["expected_days"] = np.exp(days_mu(aft, c24)).round(1)           # median days at the car's own price
c24["expected_days_at_fair"] = np.exp(days_mu(aft, c24.assign(lpi=0.0))).round(1)

days_metrics = {
    "concordance_holdout": round(float(c_index), 3),
    "median_ratio_pred_to_actual_holdout": round(float(ratio.median()), 3),
    "share_within_2x_holdout": round(float(((ratio >= 0.5) & (ratio <= 2)).mean()), 3),
    "n_train": int(len(d_train)), "n_holdout": int(len(d_test)), "sigma": round(sigma, 4),
}

# ----------------------------------------------------------------------------
# 3. Kaplan-Meier curves ("% still unsold after N days"), full history incl. price cuts
# ----------------------------------------------------------------------------
HORIZON = 180
grid = np.arange(0, HORIZON + 1)
c24["T_all"] = np.where(sold, c24["days_to_sell"], (SNAP - c24["listed_date"]).dt.days).clip(min=0.5)
c24["E_all"] = sold.astype(int)
sp["T_all"] = sp["days_on_site"].clip(lower=0.5)
sp["E_all"] = (sp["status"] == "delisted").astype(int)
k24 = c24[c24.listed_date >= WIN_START]
ksp = sp[sp.first_seen_date >= WIN_START]


def km_curve(T, E):
    if len(T) < 10:
        return None
    k = KaplanMeierFitter().fit(T, E)
    s = k.survival_function_at_times(grid).values
    med = k.median_survival_time_
    return {"n": int(len(T)), "events": int(E.sum()), "median_days": None if np.isinf(med) else float(med),
            "survival": [round(float(v), 3) for v in s]}


curves = {"grid_step_days": 1, "horizon_days": HORIZON,
          "note": "Cars listed from the window start. Live cars are censored. Spinny 'sold' = delisted (proxy).",
          "platform": {"Cars24": km_curve(k24.T_all, k24.E_all), "Spinny": km_curve(ksp.T_all, ksp.E_all)},
          "segment": {}, "km_band": {}, "segment_spinny": {}}
for s_ in SEGMENTS:
    curves["segment"][s_] = km_curve(k24[k24.segment == s_].T_all, k24[k24.segment == s_].E_all)
    curves["segment_spinny"][s_] = km_curve(ksp[ksp.segment == s_].T_all, ksp[ksp.segment == s_].E_all)
kb24 = km_band(k24["km_driven"])
for _, _, b in KM_BANDS:
    curves["km_band"][b] = km_curve(k24[kb24 == b].T_all, k24[kb24 == b].E_all)

# ----------------------------------------------------------------------------
# 4. Empirical numbers the simulators need (from the data, not the generator)
# ----------------------------------------------------------------------------
s24 = c24[sold]
purchase_ratio = c24["purchase_price"] / c24["fair_price"]
refurb_ratio = c24["refurb_cost"] / c24["fair_price"]
age_band = pd.cut(c24["age_years"], [-1, 2, 4, 6, 99], labels=["0-2", "3-4", "5-6", "7+"])
RARE = [b for b, v in CFG["brands"].items() if v.get("rare")]      # brand grouping, not a pattern strength
rare = c24["brand"].isin(RARE)
cut_any = c24["n_price_cuts"] > 0
amts = c24.loc[cut_any, "price_cut_amounts"].map(lambda s: float(s.split(";")[0]))
first_cut_pct = amts / c24.loc[cut_any, "first_listed_price"]
cut_day = (first_cut[cut_any] - c24.loc[cut_any, "listed_date"]).dt.days

q = lambda s: {"mean": round(float(s.mean()), 4), "p10": round(float(s.quantile(.1)), 4),
               "p50": round(float(s.median()), 4), "p90": round(float(s.quantile(.9)), 4)}
empirical = {
    "purchase_to_fair": q(purchase_ratio),
    "purchase_to_fair_by_brand_group": {"common": q(purchase_ratio[~rare]), "rare": q(purchase_ratio[rare])},
    "refurb_to_fair_by_age": {str(b): q(refurb_ratio[age_band == b]) for b in age_band.cat.categories},
    "listed_to_fair": q(c24["price_index"]),
    "sale_to_last_listed": q(s24["final_sale_price"] / s24["current_listed_price"]),
    "price_cuts": {"share_of_cars_cut": round(float(cut_any.mean()), 3), "first_cut_pct": q(first_cut_pct),
                   "first_cut_day": q(cut_day)},
    "rare_brands_used_for_grouping": RARE,
}

# ----------------------------------------------------------------------------
# Export
# ----------------------------------------------------------------------------
def coef_dict(params: pd.Series, drop=("const", "Intercept")) -> dict:
    return {k: round(float(v), 6) for k, v in params.items() if k not in drop}


# test cases for the TypeScript port: inputs -> expected fair price and median days
tc_rows = c24.sample(8, random_state=1)
tests = [{"input": {"model": r.model, "brand": r.brand, "segment": r.segment, "city": r.city, "fuel": r.fuel,
                    "age_years": int(r.age_years), "km_driven": int(r.km_driven), "owners": int(r.owners),
                    "out_of_state": bool(r.out_of_state), "month": int(r.month), "sale_month": int(r.sale_month),
                    "heavy_refurb": bool(r.heavy_refurb), "price_index": round(float(r.price_index), 4)},
          "expected_fair_price": float(predict_price(pm, tc_rows.loc[[i]]).iloc[0]),
          "expected_median_days": float(np.exp(days_mu(aft, tc_rows.loc[[i]].assign(
              lpi=np.log(round(float(r.price_index), 4))))).iloc[0])}
         for i, r in tc_rows.iterrows()]

out = {
    "fair_price": {
        "target": "log(first listed price, rupees)", "method": "OLS",
        "intercept": round(float(pm.params["const"]), 6), "coef": coef_dict(pm.params),
        "metrics": price_metrics,
    },
    "days_to_sell": {
        "target": "log(days from listing to sale at the first listed price)",
        "method": "Log-normal accelerated failure time (survival) model; live cars and cars at their "
                  "first price cut are censored",
        "intercept": round(float(coef["Intercept"]), 6), "coef": coef_dict(coef), "sigma": round(sigma, 6),
        "metrics": days_metrics,
    },
    "elasticity": {
        "days_per_1pct_price": round(elasticity / 100, 5),
        "coef_log_price_index": round(elasticity, 4),
        "ci99": [round(elasticity - 2.576 * se_el, 3), round(elasticity + 2.576 * se_el, 3)],
        "plain": f"Pricing 1% above fair adds about {np.expm1(elasticity / 100):.1%} to expected days-to-sell; "
                 f"pricing 1% below takes off about {-np.expm1(-elasticity / 100):.1%}.",
    },
    "features": {
        "reference_levels": {"model": MODELS[0], "brand": BRANDS[0], "city": CITIES[0], "segment": "mid_suv",
                             "fuel": "Petrol", "km_band": REF_KM_BAND, "month": 1, "sale_month": 1},
        "km_bands": [{"lo": lo, "hi": hi if hi < 10**9 else None, "name": n} for lo, hi, n in KM_BANDS],
        "km_per_year_normal": KM_PER_YEAR, "km_vs_normal_cap_10k": XKM_CAP,
        "suv_segments": SUV_SEGS, "compact_suv_segments": COMPACT_SUV,
        "delhi_diesel_bands": [{"lo": lo, "hi": hi, "name": n} for lo, hi, n in DIESEL_BANDS],
        "sale_month_offset_days": 14, "heavy_refurb_rule": "refurb > 3% of listed price and age >= 5",
        "doc": {
            "age": "model age in years at listing", "age_x_brand=B": "extra yearly slope for brand B",
            "ev_age_first3": "min(age, 3) for electric cars",
            "km_vs_normal_10k": "(km - 11,500 x max(age, 0.5)) / 10,000, capped at +/-8",
            "km_over_1lakh": "1 if km > 1,00,000", "delhi_diesel_age=7-8 / 9+": "Delhi NCR diesel in that age band",
            "out_of_state_x_city=C": "extra out-of-state effect in city C",
            "compact_suv_3to5yrs_30to60k": "entry/mid SUV aged 3-5 with 30-60k km",
            "large_sedan_x_city / suv_x_city / hatch_x_city": "body-type taste by city",
            "log_price_index": "ln(listed price / fair price)",
        },
    },
    "empirical": empirical,
    "test_cases": tests,
}
(HERE / "clean" / "models.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
(HERE / "clean" / "km_curves.json").write_text(json.dumps(curves, ensure_ascii=False))
c24.drop(columns=["T_price", "E_price", "T_all", "E_all"]).to_parquet(HERE / "clean" / "scored_cars24.parquet", index=False)
sp.drop(columns=["T_all", "E_all"]).to_parquet(HERE / "clean" / "scored_spinny.parquet", index=False)

# ----------------------------------------------------------------------------
print("FAIR-PRICE MODEL (hold-out 20%)")
for k, v in price_metrics.items():
    print(f"  {k}: {v}")
print("DAYS-TO-SELL MODEL (hold-out 20%)")
for k, v in days_metrics.items():
    print(f"  {k}: {v}")
print(f"ELASTICITY: {elasticity:.2f} (99% CI {out['elasticity']['ci99']}) -> {out['elasticity']['plain']}")
print("KM medians:", {k: (v or {}).get("median_days") for k, v in curves["segment"].items()})
print("Platform medians:", {k: v["median_days"] for k, v in curves["platform"].items()})
print("Empirical:", json.dumps({k: empirical[k] for k in ["purchase_to_fair", "listed_to_fair", "price_cuts"]}))

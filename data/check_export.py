#!/usr/bin/env python3
"""check_export.py: rebuilds predictions from web/public/data/<src>/models.json alone (as the browser will) and compares with the test cases.
Run: .venv/bin/python data/check_export.py web/public/data/sim"""
# Re-implements the predictions using ONLY the exported JSON (as the browser will), checks test cases.
import json, math, sys
D = sys.argv[1]
M = json.load(open(f"{D}/models.json")); F = M["features"]
def kb(km):
    for b in F["km_bands"]:
        if km >= b["lo"] and (b["hi"] is None or km < b["hi"]): return b["name"]
def dd(x):
    for b in F["delhi_diesel_bands"]:
        if x["city"] == "Delhi NCR" and x["fuel"] == "Diesel" and b["lo"] <= x["age_years"] <= b["hi"]: return b["name"]
def common(x, f):
    f[f"owners={'3+' if x['owners']>=3 else x['owners']}"] = 1
    f[f"city={x['city']}"] = 1
    if dd(x): f[f"delhi_diesel_age={dd(x)}"] = 1
    if x["out_of_state"]:
        f["out_of_state"] = 1; f[f"out_of_state_x_city={x['city']}"] = 1
def price(x):
    a = x["age_years"]; f = {"age": a, f"age_x_brand={x['brand']}": a, f"fuel={x['fuel']}": 1,
         f"month={x['month']}": 1, f"model={x['model']}": 1}
    if x["fuel"] == "Electric": f["ev_age_first3"] = min(a, 3)
    f["km_vs_normal_10k"] = max(-F["km_vs_normal_cap_10k"], min(F["km_vs_normal_cap_10k"],
        (x["km_driven"] - F["km_per_year_normal"] * max(a, 0.5)) / 1e4))
    f["km_over_1lakh"] = int(x["km_driven"] > 100000)
    common(x, f); m = M["fair_price"]
    return math.exp(m["intercept"] + sum(m["coef"].get(k, 0) * v for k, v in f.items()))
def days(x):
    a = x["age_years"]; s = x["segment"]; c = x["city"]; b = kb(x["km_driven"])
    f = {f"segment={s}": 1, f"km_band={b}": 1, f"brand={x['brand']}": 1, f"sale_month={x['sale_month']}": 1,
         "heavy_refurb": int(x["heavy_refurb"]), "log_price_index": math.log(x["price_index"])}
    if s in F["compact_suv_segments"] and 3 <= a <= 5 and b == "30-60k": f["compact_suv_3to5yrs_30to60k"] = 1
    for body, ok in [("large_sedan", s == "large_sedan"), ("suv", s in F["suv_segments"]), ("hatch", s == "hatch")]:
        if ok: f[f"{body}_x_city={c}"] = 1
    common(x, f); m = M["days_to_sell"]
    return math.exp(m["intercept"] + sum(m["coef"].get(k, 0) * v for k, v in f.items()))
worst = 0
for t in M["test_cases"]:
    p, d = price(t["input"]), days(t["input"])
    e1, e2 = p / t["expected_fair_price"] - 1, d / t["expected_median_days"] - 1
    worst = max(worst, abs(e1), abs(e2))
    print(f"{t['input']['model']:<22} fair {p/1e5:7.2f}L vs {t['expected_fair_price']/1e5:7.2f}L | days {d:6.1f} vs {t['expected_median_days']:6.1f}")
print("max relative diff:", worst); assert worst < 1e-4

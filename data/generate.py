#!/usr/bin/env python3
"""
generate.py: writes the RAW, deliberately messy CSVs of SIMULATED listings.

Nothing produced here is real Spinny or Cars24 data. Every number (volumes,
prices, pattern strengths) is read from data/config.yaml.

How one simulated car is made (see BRIEF.md section 5):
  1. Profile: brand, model, city, hub, age, fuel, km, owners, registration.
  2. Book value: new price × depreciation(age) × km/owner/fuel/city adjustments,
     plus the price-side planted patterns (1-lakh-km cliff, Delhi diesel, ...).
  3. Prices: listed = book × price index; purchase = noisy value × 0.82–0.90.
  4. Days to sell: base days × every planted multiplier × log-normal noise.
     Price cuts at ~day 21 speed up the rest of the sale (pattern 8).
  5. Everything is then written out the way a scraper would see it: "₹25.90 lakh",
     "MERCEDES", "HR26", missing cells, duplicate rows and a few impossible values.

Run:  .venv/bin/python data/generate.py
Out:  data/raw/spinny_owned_raw.csv, data/raw/cars24_raw.csv
"""
from __future__ import annotations

import datetime as dt
import math
import re
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

HERE = Path(__file__).resolve().parent
CFG = yaml.safe_load((HERE / "config.yaml").read_text())
P = CFG["patterns"]
MODELS = CFG["models"]
CITIES = CFG["cities"]
BRANDS = CFG["brands"]
SEED = CFG["meta"]["seed"]


def to_date(x) -> dt.date:
    return x if isinstance(x, dt.date) else dt.date.fromisoformat(str(x))


WIN_START = to_date(CFG["meta"]["window_start"])
WIN_END = to_date(CFG["meta"]["window_end"])
SNAP = to_date(CFG["meta"]["snapshot_date"])
ARR_START = to_date(CFG["arrivals"]["start"])

RARE = set(P["p12_rare_brands"]["brands"])
SUV_SEGMENTS = set(P["p05_city_taste"]["suv_segments"])
LARGE_SEDANS = set(P["p05_city_taste"]["large_sedan_models"])
SWEET_MODELS = set(P["p01_odometer_sweet_spot"]["sweet_spot_models"])
K_ELASTIC = P["p07_overpricing"]["elasticity_k"]
PI = CFG["pricing"]["price_index"]
PI_MEAN = PI["base"] + PI["gamma_shape"] * PI["gamma_scale"]   # Spinny's average price index


# ----------------------------------------------------------------------------
# Small helpers
# ----------------------------------------------------------------------------
def pick(rng, weights: dict):
    """Pick one key from {key: weight}."""
    keys = list(weights)
    p = np.array([float(weights[k]) for k in keys])
    return keys[rng.choice(len(keys), p=p / p.sum())]


def km_band(km: float) -> str:
    if km < 15_000:
        return "0-15k"
    if km < 30_000:
        return "15-30k"
    if km < 60_000:
        return "30-60k"
    if km <= 100_000:
        return "60-100k"
    return "100k+"


def demand(d: dt.date) -> float:
    return P["p09_seasonality"]["month_demand_mult"][d.month]


def cars24_group(age: int, km: int) -> str:
    g = P["p06_cars24_pricing"]
    if age <= g["young_lowkm"]["max_age"] and km < g["young_lowkm"]["max_km"]:
        return "young_lowkm"
    if age >= g["old_highkm"]["min_age"] or km > g["old_highkm"]["min_km"]:
        return "old_highkm"
    return "other"


DIESEL_BADGE = re.compile(r"\d+L?d\b|TDI|CDI|\bD[45]\b|Diesel|Cooper D\b")


def pick_variant(rng, variants: list, fuel: str) -> str:
    """Choose a variant whose badge matches the fuel (no '320d' on a petrol car)."""
    diesel = [v for v in variants if DIESEL_BADGE.search(v)]
    hybrid = [v for v in variants if "Hybrid" in v]
    if fuel == "Diesel":
        ok = diesel or [v for v in variants if v not in hybrid]
    elif fuel == "Hybrid":
        ok = hybrid or [v for v in variants if v not in diesel]
    else:
        ok = [v for v in variants if v not in diesel and v not in hybrid]
    ok = ok or variants
    return str(ok[rng.integers(len(ok))])


# ----------------------------------------------------------------------------
# 1. Car profile
# ----------------------------------------------------------------------------
def make_profile(rng, platform: str, listed: dt.date) -> dict:
    sp = platform == "spinny"
    brand_w = {b: v["weight"] for b, v in BRANDS.items()} if sp else CFG["cars24_brand_weights"]
    brand = pick(rng, brand_w)
    model = pick(rng, {m: v["w"] for m, v in MODELS.items() if v["brand"] == brand})
    m = MODELS[model]

    city = pick(rng, {c: v["share" if sp else "cars24_share"] for c, v in CITIES.items()})
    hubs = CITIES[city]["hubs"]
    if sp:
        if len(hubs) == 2:
            f = CFG["hub_split_first"]
            hub = hubs[0] if rng.random() < f else hubs[1]
        else:
            hub = hubs[0]
        hub_name, hub_state = hub["name"], hub["state"]
    else:
        hub_name = str(rng.choice(CFG["cars24"]["hubs"][city]))
        hub_state = hubs[0]["state"]

    # Age: never older than the model's availability in India
    since = CFG["model_since"].get(model, CFG["model_since"]["default"])
    max_age = listed.year - since
    aw = CFG["age_mix"]["weights" if sp else "cars24_weights"]
    aw = {int(a): w for a, w in aw.items() if int(a) <= max_age}
    age = int(pick(rng, aw)) if aw else max(max_age, 0)
    year = listed.year - age

    # Fuel: older cars skew diesel
    fw = dict(m["fuels"])
    if "Diesel" in fw:
        fw["Diesel"] *= 1 + CFG["age_mix"]["diesel_tilt_per_year"] * age
        p3 = P["p03_delhi_diesel_age"]
        if city == p3["city"] and age >= p3["supply_min_age"]:
            fw["Diesel"] *= p3["supply_mult"]
    fuel = pick(rng, fw)

    # Odometer: ~11.5k km per year, log-normal spread
    kc = CFG["km"]
    expected = kc["mean_km_per_year"] * max(age, 0.5)
    s = kc["lognormal_sigma"]
    km = int(max(kc["min_km"], round(expected * math.exp(rng.normal(-s * s / 2, s)))))
    if not sp:
        km = int(max(500, round(km / 500) * 500))   # competitor public view: km rounded to 0.5k (simulated display)

    owners = int(pick(rng, CFG["owners"] if age > 2 else CFG["owners_young"]))

    # Registration: mostly home-state, some out-of-state
    reg = CFG["registration"]
    home = CITIES[city]["home_states"]
    oos_p = reg["out_of_state_share_bengaluru"] if city == "Bengaluru" else reg["out_of_state_share"]
    if rng.random() < oos_p:
        state = str(rng.choice([s for s in reg["out_of_state_pool"] if s not in home]))
    elif len(home) == 1 or rng.random() < 0.65:
        state = hub_state
    else:
        state = str(rng.choice(home))
    reg_code = str(rng.choice(CFG["rto_codes"][state]))

    return dict(
        brand=brand, model=model, variant=pick_variant(rng, m["variants"], fuel), segment=m["segment"],
        city=city, hub=hub_name, age=age, year=year, fuel=fuel, km=km, owners=owners,
        reg_state=state, reg_code=reg_code, out_of_state=state not in home,
        colour=pick(rng, CFG["colours"]), rare=brand in RARE,
    )


# ----------------------------------------------------------------------------
# 2. Book value (price-side patterns live here)
# ----------------------------------------------------------------------------
def delhi_diesel_band(pf: dict) -> dict:
    p3 = P["p03_delhi_diesel_age"]
    if pf["city"] == p3["city"] and pf["fuel"] == p3["fuel"]:
        for b in p3["bands"]:
            if b["age_min"] <= pf["age"] <= b["age_max"]:
                return b
    return {"price_mult": 1.0, "days_mult": 1.0}


def oos_effect(pf: dict) -> dict:
    p4 = P["p04_out_of_state"]
    if not pf["out_of_state"]:
        return {"price_mult": 1.0, "days_mult": 1.0}
    return p4.get(pf["city"], p4["default"])


def book_value(pf: dict) -> float:
    dep = CFG["depreciation"]
    age, km = pf["age"], pf["km"]
    rate = dep["base_rate"] + BRANDS[pf["brand"]]["retention_adj_per_yr"]      # pattern 12 (value)
    v = MODELS[pf["model"]]["new_price_lakh"] * 1e5 * dep["base_level"] * rate ** age
    if pf["fuel"] == "Electric":                                                # pattern 10
        p10 = P["p10_ev_depreciation"]
        v *= (1 - p10["extra_loss_per_yr"]) ** min(age, p10["years"])
    expected = CFG["km"]["mean_km_per_year"] * max(age, 0.5)
    cap = dep["km_adj_cap"]
    v *= 1 + float(np.clip(dep["km_adj_per_10k_vs_expected"] * (km - expected) / 1e4, -cap, cap))
    if km > P["p02_lakh_km_cliff"]["km_threshold"]:                             # pattern 2
        v *= P["p02_lakh_km_cliff"]["price_mult"]
    v *= P["p11_owner_count"][str(pf["owners"])]["price_mult"]                  # pattern 11
    v *= dep["fuel_mult"][pf["fuel"]]
    v *= CITIES[pf["city"]]["price_mult"]
    v *= delhi_diesel_band(pf)["price_mult"]                                    # pattern 3
    v *= oos_effect(pf)["price_mult"]                                           # pattern 4
    return v


# ----------------------------------------------------------------------------
# 3. Days-to-sell multipliers shared by both platforms (market behaviour)
# ----------------------------------------------------------------------------
def market_days_mult(pf: dict) -> float:
    band = km_band(pf["km"])
    p1 = P["p01_odometer_sweet_spot"]
    f = p1["km_band_days_mult"][band]                                           # pattern 1
    a0, a1 = p1["sweet_spot_age"]
    if pf["model"] in SWEET_MODELS and a0 <= pf["age"] <= a1 and band == "30-60k":
        f *= p1["sweet_spot_extra_mult"]
    f *= delhi_diesel_band(pf)["days_mult"]                                     # pattern 3
    f *= oos_effect(pf)["days_mult"]                                            # pattern 4
    p5 = P["p05_city_taste"]                                                    # pattern 5
    if pf["model"] in LARGE_SEDANS:
        f *= p5["large_sedan_slow_cities"].get(pf["city"], 1.0)
    if pf["segment"] in SUV_SEGMENTS:
        f *= p5["suv_cities"].get(pf["city"], 1.0)
    if pf["fuel"] == "Electric":                                                # pattern 10
        f *= P["p10_ev_depreciation"]["days_mult"]
    f *= P["p11_owner_count"][str(pf["owners"])]["days_mult"]                   # pattern 11
    if pf["rare"]:                                                              # pattern 12
        f *= P["p12_rare_brands"]["days_mult"]
    if pf["brand"] == P["p15_mini_cities"]["brand"]:                            # pattern 15
        f *= P["p15_mini_cities"]["city_days_mult"].get(pf["city"], 1.0)
    return f


def base_days(pf: dict) -> float:
    return (CFG["segments"][pf["segment"]]["base_days"] * CITIES[pf["city"]]["days_mult"]
            * CFG["days"]["global_mult"])


def noise_days(rng) -> float:
    return math.exp(rng.normal(0, CFG["days"]["lognormal_sigma"]))


def clip_days(t: float) -> int:
    return int(min(max(round(t), CFG["days"]["min_days"]), CFG["days"]["max_days"]))


# ----------------------------------------------------------------------------
# 4a. Spinny owned stock: pricing, refurb, price cuts, sale
# ----------------------------------------------------------------------------
def sim_spinny(rng, pf: dict, listed: dt.date, book: float | None = None) -> dict:
    pr, rf = CFG["pricing"], CFG["refurb"]
    book = book_value(pf) if book is None else book
    pi = min(PI["base"] + rng.gamma(PI["gamma_shape"], PI["gamma_scale"]), PI["max"])
    first = round(book * pi, -3)

    noise = CFG["depreciation"]["price_noise_pct"]
    fair = book * (1 + rng.uniform(-noise, noise))           # this car's true condition value
    ratio = rng.uniform(*pr["purchase_ratio"])
    if pf["rare"]:                                             # pattern 12: buy rare brands cheaper
        ratio -= rng.uniform(*P["p12_rare_brands"]["margin_bonus_pts"])
    purchase = round(fair * ratio, -3)

    old = pf["age"] >= rf["old_age"]
    heavy_p = (rf["heavy_share_old"] + (rf["heavy_highkm_bonus"] if pf["km"] > 80_000 else 0)
               if old else rf["heavy_share_young"])
    heavy = rng.random() < heavy_p
    pct = rng.uniform(*rf["heavy_pct"]) if heavy else rng.uniform(*rf["light_pct_old" if old else "light_pct_young"])
    refurb = round(fair * pct, -2)

    p13 = P["p13_refurb_payback"]
    t0 = (base_days(pf) * market_days_mult(pf)
          * (p13["days_mult"] if (heavy and pf["age"] >= p13["min_age"]) else 1.0)   # pattern 13
          * math.exp(K_ELASTIC * (pi - 1))                                            # pattern 7
          / demand(listed + dt.timedelta(days=14))                                    # pattern 9
          * noise_days(rng))

    # Pattern 8: ~40% of cars still unsold at ~day 21 get a 3–5% cut and sell faster
    p8 = P["p08_price_cuts"]
    cuts, price, t = [], first, t0
    c = p8["check_day"] + int(rng.integers(-2, 3))
    if t0 > c and rng.random() < p8["cut_share_of_unsold"]:
        t = c + (t0 - c) * p8["post_cut_remaining_mult"]
        amt = round(price * rng.uniform(*p8["cut_size"]), -3)
        price -= amt
        cuts.append((c, amt))
        d = c + p8["second_cut_gap_days"]
        while len(cuts) < p8["max_cuts"] and t > d and rng.random() < p8["followup_cut_prob"]:
            amt = round(price * rng.uniform(*p8["cut_size"]), -3)
            price -= amt
            cuts.append((d, amt))
            d += p8["second_cut_gap_days"]
    days = clip_days(t)
    sold = listed + dt.timedelta(days=days)

    final = price * rng.uniform(*pr["negotiation"])
    if sold.month == 12 and pf["year"] < sold.year:            # pattern 9: year-end clearance
        final *= 1 - rng.uniform(*P["p09_seasonality"]["december_prev_model_year_cut"])

    return dict(first=first, purchase=purchase, refurb=refurb, cuts=cuts,
                days=days, sold=sold, final=round(final, -3))


# ----------------------------------------------------------------------------
# 4b. Cars24 (public view)
# ----------------------------------------------------------------------------
def sim_cars24(rng, pf: dict, listed: dt.date) -> dict:
    c24, p6 = CFG["cars24"], P["p06_cars24_pricing"]
    grp = cars24_group(pf["age"], pf["km"])
    prem_rng = (p6["young_lowkm"]["premium"] if grp == "young_lowkm"
                else p6["old_highkm"]["premium"] if grp == "old_highkm" else p6["other_premium"])
    noise = rng.normal(0, c24["price_noise_sd"])
    first = round(book_value(pf) * PI_MEAN * (1 + rng.uniform(*prem_rng)) * (1 + noise), -3)

    t = (base_days(pf) * c24["base_days_mult"] * market_days_mult(pf)
         * (p6["young_lowkm"]["days_mult"] if grp == "young_lowkm" else 1.0)          # pattern 6
         * math.exp(K_ELASTIC * noise)                                                # pattern 7
         / demand(listed + dt.timedelta(days=14))
         * noise_days(rng))
    days = clip_days(t)
    last = first
    if rng.random() < c24["reprice_share"]:                    # fixed-price model: no speed effect
        last = first - round(first * rng.uniform(*c24["reprice_pct"]), -3)
    return dict(first=first, last=last, days=days, delisted=listed + dt.timedelta(days=days))


# ----------------------------------------------------------------------------
# 5. Arrivals over time → keep cars sold in the window or live at the snapshot
# ----------------------------------------------------------------------------
def run_platform(platform: str, scale: float):
    rng = np.random.default_rng(SEED + (0 if platform == "spinny" else 1))
    growth = CFG["arrivals"][f"{platform}_growth_per_month"]
    rows, d = [], ARR_START
    while d <= SNAP:
        months = (d - WIN_START).days / 30.44
        lam = scale * (1 + growth) ** months * (demand(d) if CFG["arrivals"]["follow_seasonality"] else 1)
        for _ in range(rng.poisson(lam)):
            pf = make_profile(rng, platform, d)
            out = sim_spinny(rng, pf, d) if platform == "spinny" else sim_cars24(rng, pf, d)
            end = out["sold"] if platform == "spinny" else out["delisted"]
            if end < WIN_START:
                continue                                   # sold before our window: never seen
            rows.append((d, pf, out))
        d += dt.timedelta(days=1)
    return rows, rng


def count_window(rows, platform):
    key = "sold" if platform == "spinny" else "delisted"
    sold = sum(1 for _, _, o in rows if WIN_START <= o[key] <= WIN_END)
    live = sum(1 for _, _, o in rows if o[key] > SNAP)
    return sold, live


def simulate(platform: str):
    """Tune the arrival rate (2 passes) so ~target cars are sold within the window."""
    target = CFG["volumes"]["spinny_sold" if platform == "spinny" else "cars24_listings"]
    scale = target / 365
    for _ in range(3):
        rows, rng = run_platform(platform, scale)
        sold, live = count_window(rows, platform)
        scale *= target / max(sold, 1)
    return rows, rng


# ----------------------------------------------------------------------------
# 6. Build clean "truth" records
# ----------------------------------------------------------------------------
def spinny_records(rows, rng) -> list[dict]:
    recs = []
    all_hubs = {c: [h["name"] for h in v["hubs"]] for c, v in CITIES.items()}
    for listed, pf, o in sorted(rows, key=lambda r: r[0]):
        is_live = o["sold"] > SNAP
        cuts = [(listed + dt.timedelta(days=c), a) for c, a in o["cuts"]]
        if is_live:
            cuts = [(cd, a) for cd, a in cuts if cd <= SNAP]
        current = o["first"] - sum(a for _, a in cuts)
        status = ("reserved" if o["sold"] <= SNAP + dt.timedelta(days=4) else "live") if is_live else "sold"
        transferred = ""
        if rng.random() < CFG["transfers"]["past_transfer_share"]:
            others = [h for c, hs in all_hubs.items() for h in hs if h != pf["hub"]]
            transferred = str(rng.choice(others))
        recs.append(dict(
            city=pf["city"], hub=pf["hub"], brand=pf["brand"], model=pf["model"], variant=pf["variant"],
            year=pf["year"], fuel=pf["fuel"], transmission="Automatic", km_driven=pf["km"],
            owners=pf["owners"], reg_code=pf["reg_code"], colour=pf["colour"],
            stock_in_date=listed - dt.timedelta(days=int(rng.integers(6, 21))),
            purchase_price=o["purchase"], refurb_cost=o["refurb"],
            listed_date=listed, first_listed_price=o["first"],
            price_cuts=cuts, current_listed_price=current, status=status,
            sold_date=None if is_live else o["sold"], final_sale_price=None if is_live else o["final"],
            transferred_from_hub=transferred,
        ))
    return recs


def add_outliers(recs, rng):
    """A few deliberately odd cars (Maybach-style flagship, very cheap old diesels)."""
    for i, ol in enumerate(CFG["outliers"]):
        listed = WIN_START + dt.timedelta(days=int(rng.integers(30, 300)))
        pf = make_profile(rng, "spinny", listed)
        m = MODELS[ol["model"]]
        hub = CITIES[ol["city"]]["hubs"][0]
        pf.update(brand=m["brand"], model=ol["model"], variant=ol["variant"], segment=m["segment"],
                  city=ol["city"], hub=hub["name"], year=ol["year"], age=listed.year - ol["year"],
                  km=ol["km"], fuel=ol["fuel"], rare=m["brand"] in RARE)
        o = sim_spinny(rng, pf, listed, book=ol["fair_price_lakh"] * 1e5)
        rows = [(listed, pf, o)]
        recs.extend(spinny_records(rows, rng))
    return recs


def cars24_records(rows) -> list[dict]:
    recs = []
    for listed, pf, o in sorted(rows, key=lambda r: r[0]):
        live = o["delisted"] > SNAP
        recs.append(dict(
            city=pf["city"], hub=pf["hub"], brand=pf["brand"], model=pf["model"], variant=pf["variant"],
            year=pf["year"], fuel=pf["fuel"], transmission="Automatic", km_driven=pf["km"],
            owners=pf["owners"], reg_code=pf["reg_code"],
            first_seen_date=listed, last_seen_date=SNAP if live else o["delisted"],
            first_listed_price=o["first"], last_listed_price=o["last"],
            status="live" if live else "delisted",
        ))
    return recs


# ----------------------------------------------------------------------------
# 7. Messy rendering (what a scraper / internal export would actually give you)
# ----------------------------------------------------------------------------
MESS = CFG["messiness"]


def indian_commas(n: int) -> str:
    s = str(abs(int(n)))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts + [tail])
    return ("-" if n < 0 else "") + s


def r_price(rng, inr, cars24=False) -> str:
    if inr is None or (isinstance(inr, float) and math.isnan(inr)):
        return ""
    lakh = inr / 1e5
    if cars24:
        return f"{lakh:.2f} Lakh" if rng.random() < 0.85 else f"₹{lakh:.2f} lakh"
    if abs(inr) >= 1e7 and rng.random() < 0.7:
        return f"₹{inr / 1e7:.2f} Crore"
    u = rng.random()
    return f"₹{lakh:.2f} lakh" if u < 0.6 else f"₹{lakh:.2f}L" if u < 0.8 else f"{lakh:.2f} Lakh"


def r_rupees(rng, inr) -> str:
    return f"₹{indian_commas(int(inr))}" if rng.random() < 0.7 else str(int(inr))


def r_km(rng, km, cars24=False) -> str:
    if cars24:
        return f"{km / 1000:g}K km" if rng.random() < 0.9 else f"{indian_commas(km)} km"
    return f"{indian_commas(km)} km" if rng.random() < 0.7 else f"{km:,} km"


def r_reg(rng, code, cars24=False) -> str:
    st, num = code.split("-")
    if cars24:
        return f"{st}{num}" if rng.random() < 0.9 else code
    u = rng.random()
    return code if u < 0.8 else f"{st}{num}" if u < 0.9 else f"{st} {num}"


def r_date(rng, d) -> str:
    if d is None:
        return ""
    return d.strftime(MESS["date_formats"][0] if rng.random() < 0.75 else MESS["date_formats"][1])


def r_case(rng, s: str) -> str:
    mode = MESS["variant_case_mix"][rng.integers(len(MESS["variant_case_mix"]))]
    return s.upper() if mode == "upper" else s.lower() if mode == "lower" else s.title() if mode == "title" else s


def r_model(rng, s: str) -> str:
    u = rng.random()
    return s if u < 0.7 else s.upper() if u < 0.85 else s.replace("-", " ")


def r_owners(rng, n: int) -> str:
    ords = {1: "1st Owner", 2: "2nd Owner", 3: "3rd Owner"}
    u = rng.random()
    return str(n) if u < 0.5 else ords[n] if u < 0.9 else ("3+" if n == 3 else str(n))


def r_fuel(rng, f):
    return f if rng.random() < 0.9 else f.upper()


def r_trans(rng, t):
    return ["Automatic", "Auto", "AT"][rng.choice(3, p=[0.5, 0.4, 0.1])]


def r_status(rng, s):
    return s if rng.random() < 0.7 else s.title() if rng.random() < 0.5 else s.upper()


def render_spinny(rng, r: dict) -> dict:
    return {
        "stock_id": r["stock_id"],
        "city": str(rng.choice(MESS["city_spellings"][r["city"]])),
        "hub": r["hub"],
        "brand": str(rng.choice(MESS["brand_spellings"][r["brand"]])),
        "model": r_model(rng, r["model"]),
        "variant": r_case(rng, r["variant"]),
        "year": str(r["year"]),
        "fuel": r_fuel(rng, r["fuel"]),
        "transmission": r_trans(rng, r["transmission"]),
        "km_driven": r_km(rng, r["km_driven"]),
        "owners": r_owners(rng, r["owners"]),
        "reg_code": r_reg(rng, r["reg_code"]),
        "colour": r["colour"],
        "stock_in_date": r_date(rng, r["stock_in_date"]),
        "purchase_price": r_price(rng, r["purchase_price"]),
        "refurb_cost": r_rupees(rng, r["refurb_cost"]),
        "listed_date": r_date(rng, r["listed_date"]),
        "first_listed_price": r_price(rng, r["first_listed_price"]),
        "price_cut_dates": "|".join(r_date(rng, d) for d, _ in r["price_cuts"]),
        "price_cut_amounts": "|".join(r_rupees(rng, a) for _, a in r["price_cuts"]),
        "current_listed_price": r_price(rng, r["current_listed_price"]),
        "status": r_status(rng, r["status"]),
        "sold_date": r_date(rng, r["sold_date"]),
        "final_sale_price": r_price(rng, r["final_sale_price"]),
        "transferred_from_hub": r["transferred_from_hub"],
    }


def render_cars24(rng, r: dict) -> dict:
    return {
        "listing_id": r["listing_id"],
        "city": str(rng.choice(MESS["city_spellings"][r["city"]])),
        "hub": r["hub"],
        "brand": str(rng.choice(MESS["brand_spellings"][r["brand"]])),
        "model": r_model(rng, r["model"]),
        "variant": r_case(rng, r["variant"]),
        "year": str(r["year"]),
        "fuel": r_fuel(rng, r["fuel"]),
        "transmission": r_trans(rng, r["transmission"]),
        "km_driven": r_km(rng, r["km_driven"], cars24=True),
        "owners": r_owners(rng, r["owners"]),
        "reg_code": r_reg(rng, r["reg_code"], cars24=True),
        "first_seen_date": r_date(rng, r["first_seen_date"]),
        "last_seen_date": r_date(rng, r["last_seen_date"]),
        "first_listed_price": r_price(rng, r["first_listed_price"], cars24=True),
        "last_listed_price": r_price(rng, r["last_listed_price"], cars24=True),
        "status": r_status(rng, r["status"]),
    }


MISSABLE = ["colour", "variant", "owners", "reg_code", "km_driven", "fuel", "transmission"]


def make_messy(rng, recs: list[dict], render, price_col: str) -> pd.DataFrame:
    """Render every record, then inject missing cells, impossible values and duplicates."""
    n = len(recs)
    rows = [render(rng, r) for r in recs]
    idx = rng.permutation(n)
    n_dup = int(round(MESS["duplicate_rate"] * n))
    dup_idx, rest = idx[:n_dup], idx[n_dup:]
    imp = MESS["impossible_values"]

    # impossible values (on rows that are not duplicated, so counts stay clean)
    old_rows = [i for i in rest if recs[i]["year"] <= SNAP.year - 6]
    zero_km = list(rng.choice(old_rows, size=min(imp["zero_km_old_car"], len(old_rows)), replace=False))
    pool = [i for i in rest if i not in zero_km]
    future = list(rng.choice(pool, size=imp["future_year"], replace=False))
    pool = [i for i in pool if i not in future]
    negative = list(rng.choice(pool, size=imp["negative_price"], replace=False))
    for i in zero_km:
        rows[i]["km_driven"] = "0 km"
    for i in future:
        rows[i]["year"] = str(SNAP.year + int(rng.integers(1, 3)))
    for i in negative:
        rows[i][price_col] = "-" + rows[i][price_col].replace("₹", "")

    # ~2% of rows lose one field
    pool = [i for i in pool if i not in negative]
    for i in rng.choice(pool, size=int(round(MESS["missing_rate"] * n)), replace=False):
        cols = [c for c in MISSABLE if c in rows[i]]
        rows[i][cols[rng.integers(len(cols))]] = ""

    # ~1% duplicates, re-rendered (so formats differ and a naive drop_duplicates misses them)
    rows += [render(rng, recs[i]) for i in dup_idx]
    df = pd.DataFrame(rows)
    return df.iloc[rng.permutation(len(df))].reset_index(drop=True)


# ----------------------------------------------------------------------------
def main():
    (HERE / "raw").mkdir(exist_ok=True)

    rows, rng = simulate("spinny")
    sold, live = count_window(rows, "spinny")
    recs = add_outliers(spinny_records(rows, rng), rng)
    recs.sort(key=lambda r: r["listed_date"])
    for i, r in enumerate(recs, 1):
        r["stock_id"] = f"SPMX-{i:06d}"
    df = make_messy(np.random.default_rng(SEED + 10), recs, render_spinny, "first_listed_price")
    df.to_csv(HERE / "raw" / "spinny_owned_raw.csv", index=False)
    print(f"Spinny: {len(recs)} cars ({sold} sold in window, {live} live at {SNAP}) "
          f"-> {len(df)} raw rows")

    srows, _ = simulate("cars24")
    ssold, slive = count_window(srows, "cars24")
    srecs = cars24_records(srows)
    for i, r in enumerate(srecs, 1):
        r["listing_id"] = f"C24-{100000 + i}"
    sdf = make_messy(np.random.default_rng(SEED + 11), srecs, render_cars24, "first_listed_price")
    sdf.to_csv(HERE / "raw" / "cars24_raw.csv", index=False)
    print(f"Cars24: {len(srecs)} listings ({ssold} delisted in window, {slive} live) "
          f"-> {len(sdf)} raw rows")


if __name__ == "__main__":
    main()

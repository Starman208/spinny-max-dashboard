#!/usr/bin/env python3
"""
export.py: writes the JSON files the dashboard reads.

The dashboard reads ONLY web/public/data/<source>/*.json. To run it on real data later,
map the real feed into the clean schema (scrapers/adapter_template.py), re-run models.py
and this script with --source live, and nothing in the web app has to change.

  spinny.json      one row per Spinny owned-stock car (incl. model fair price, price index,
                   expected days)
  cars24.json      one row per Cars24 listing (public fields only; no costs or margins)
  models.json      fair-price + days-to-sell coefficients, elasticity, accuracy, empirical ratios
  km_curves.json   Kaplan-Meier "% still unsold" curves
  meta.json        reference data: brands, models, segments, cities, hubs, distances,
                   transport and holding-cost defaults, target (assumption), snapshot date
  method.json      cleaning log, pattern validation, model accuracy, for the Method tab

Run:  .venv/bin/python data/export.py [--source sim|live]
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import pandas as pd
import yaml

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CFG = yaml.safe_load((HERE / "config.yaml").read_text())
CLEAN = HERE / "clean"


def to_records(df: pd.DataFrame) -> list[dict]:
    out = []
    for rec in df.to_dict(orient="records"):
        r = {}
        for k, v in rec.items():
            if v is None or (isinstance(v, float) and math.isnan(v)) or v is pd.NaT or v is pd.NA:
                r[k] = None
            elif isinstance(v, pd.Timestamp):
                r[k] = v.strftime("%Y-%m-%d")
            elif hasattr(v, "item"):                      # numpy scalars
                r[k] = v.item()
            else:
                r[k] = v
        out.append(r)
    return out


def write(path: Path, obj) -> int:
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    return path.stat().st_size


def spinny_rows(c: pd.DataFrame) -> list[dict]:
    def cuts(row):
        if not row.price_cut_dates:
            return []
        return [[d, int(float(a))] for d, a in zip(row.price_cut_dates.split(";"), row.price_cut_amounts.split(";"))]

    df = pd.DataFrame({
        "id": c.stock_id, "city": c.city, "hub": c.hub, "brand": c.brand, "model": c.model, "variant": c.variant,
        "segment": c.segment, "year": c.year.astype(int), "age": c.age_years.astype(int), "fuel": c.fuel,
        "trans": c.transmission, "km": c.km_driven, "owners": c.owners, "reg": c.reg_code, "reg_state": c.reg_state,
        "oos": c.out_of_state, "colour": c.colour, "stock_in": c.stock_in_date, "purchase": c.purchase_price,
        "refurb": c.refurb_cost, "listed": c.listed_date, "first_price": c.first_listed_price,
        "price": c.current_listed_price, "status": c.status, "sold": c.sold_date,
        "sale_price": c.final_sale_price.round(0), "days": c.days_to_sell,
        "from_hub": c.transferred_from_hub.replace("", None), "fair": c.fair_price.astype(int),
        "pi": c.price_index.round(4), "exp_days": c.expected_days, "exp_days_fair": c.expected_days_at_fair,
        "imputed": c.km_imputed | c.owners_imputed | c.fuel_imputed,
    })
    rows = to_records(df)
    for r, (_, src) in zip(rows, c.iterrows()):
        r["cuts"] = cuts(src)
    return rows


def cars24_rows(s: pd.DataFrame) -> list[dict]:
    df = pd.DataFrame({
        "id": s.listing_id, "city": s.city, "hub": s.hub, "brand": s.brand, "model": s.model, "variant": s.variant,
        "segment": s.segment, "year": s.year.astype(int), "age": s.age_years.astype(int), "fuel": s.fuel,
        "trans": s.transmission, "km": s.km_driven, "owners": s.owners, "reg": s.reg_code, "oos": s.out_of_state,
        "first_seen": s.first_seen_date, "last_seen": s.last_seen_date, "first_price": s.first_listed_price,
        "price": s.last_listed_price, "status": s.status, "days": s.days_on_site,
        "fair": s.fair_price.astype(int), "pi": s.price_index.round(4),
        "imputed": s.km_imputed | s.owners_imputed | s.fuel_imputed,
    })
    return to_records(df)


def meta() -> dict:
    m = CFG["meta"]
    return {
        "data_source": "simulated",
        "title": "Luxury Stock Intelligence",
        "subtitle": "Concept build for Spinny Max by Tushar Gupta. Simulated data modelled on public listings.",
        "window_start": str(m["window_start"]), "window_end": str(m["window_end"]),
        "snapshot_date": str(m["snapshot_date"]),
        "assumptions": CFG["assumptions"],
        "brands": {b: {"rare": bool(v.get("rare", False))} for b, v in CFG["brands"].items()},
        "segments": {s: {"label": v.get("label", s.replace("_", " ").title())} for s, v in CFG["segments"].items()},
        "models": {k: {"brand": v["brand"], "segment": v["segment"], "new_price_lakh": v["new_price_lakh"],
                       "fuels": list(v["fuels"]), "fuel_mix": v["fuels"], "variants": v.get("variants", [])}
                   for k, v in CFG["models"].items()},
        "cities": {c: {"home_states": v["home_states"],
                       "hubs": [{"name": h["name"], "state": h["state"], "capacity": h["capacity"]} for h in v["hubs"]]}
                   for c, v in CFG["cities"].items()},
        "cars24_hubs": CFG["cars24"].get("hubs", {}),
        "city_distance_km": CFG["city_distance_km"],
        "transport": CFG["transport"],
        "holding_cost": CFG["holding_cost"],
        "rto_codes": CFG.get("rto_codes", {}),
    }


def method(models: dict) -> dict:
    val = json.loads((CLEAN / "validation.json").read_text())
    log = json.loads((CLEAN / "cleaning_log.json").read_text())
    return {
        "cleaning": log,
        "validation": val,
        "model_accuracy": {"fair_price": models["fair_price"]["metrics"],
                           "days_to_sell": models["days_to_sell"]["metrics"],
                           "elasticity": models["elasticity"]},
        "calibration_notes": (ROOT / "calibration" / "calibration_notes.md").read_text(),
        "calibration_samples": int(sum(1 for _ in open(ROOT / "calibration" / "calibration_samples.csv")) - 1),
        "pattern_names": {
            1: "Odometer sweet spot (30–60k km sells fastest)", 2: "1 lakh km price cliff", 3: "Delhi NCR diesel age rule",
            4: "Out-of-state registration penalty", 5: "City taste (large sedans, SUVs)", 6: "Cars24 vs Spinny pricing by age/km",
            7: "Overpricing penalty", 8: "Price cuts speed up sales", 9: "Seasonality (festive peak, Dec slump)",
            10: "EVs lose value faster", 11: "Owner count", 12: "Rare brands: slow but high-margin",
            13: "Refurb payback on older cars", 14: "Holding cost turns slow movers loss-making", 15: "Mini in young-buyer cities",
        },
        "clean_schema": {
            "spinny": list(pd.read_parquet(CLEAN / "spinny_owned.parquet").columns),
            "cars24": list(pd.read_parquet(CLEAN / "cars24.parquet").columns),
        },
        "limitations": [
            "All car-level data is simulated. Ranges were calibrated on a handful of public listing pages "
            "(12 Dec 2026); nothing here is a real Spinny or Cars24 figure.",
            "Cars24 'sold' means the listing disappeared from the site (delisted). Delisted is not always sold.",
            "Purchase prices, refurb costs and margins are simulated; Cars24 margins are not visible at all.",
            "The annual target and last year's volume are not filled in yet ([SPINNY DATA NEEDED]); enter a target on the dashboard.",
            "Delhi NCR and Bengaluru hub names are as seen on Spinny's public luxury listings; other cities use generic names, and all capacities are placeholders ([SPINNY DATA NEEDED]).",
            "Models are fitted on about 1,200 simulated Spinny cars; small groups (under 15 cars) are flagged as low-confidence.",
        ],
        "real_data_plan": [
            "scrapers/adapter_template.py maps any real source (an internal export or a feed) into the clean schema.",
            "Re-run data/models.py and data/export.py --source live; the dashboard reads web/public/data/live/.",
            "No dashboard code changes are needed: every chart reads the same JSON files.",
        ],
        "built_with": "Built with Claude Code: data generation, cleaning, modelling and dashboard.",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", default="sim", choices=["sim", "live"])
    src = ap.parse_args().source
    out = ROOT / "web" / "public" / "data" / src
    out.mkdir(parents=True, exist_ok=True)

    c = pd.read_parquet(CLEAN / "scored_spinny.parquet")
    s = pd.read_parquet(CLEAN / "scored_cars24.parquet")
    models = json.loads((CLEAN / "models.json").read_text())
    curves = json.loads((CLEAN / "km_curves.json").read_text())
    m = meta()
    m["data_source"] = "simulated" if src == "sim" else "live"

    sizes = {
        "spinny.json": write(out / "spinny.json", spinny_rows(c)),
        "cars24.json": write(out / "cars24.json", cars24_rows(s)),
        "models.json": write(out / "models.json", models),
        "km_curves.json": write(out / "km_curves.json", curves),
        "meta.json": write(out / "meta.json", m),
        "method.json": write(out / "method.json", method(models)),
    }
    for k, v in sizes.items():
        print(f"  {k:16s} {v / 1024:7.1f} KB")
    print(f"Wrote {len(sizes)} files to {out.relative_to(ROOT)} ({sum(sizes.values()) / 1024:.0f} KB total)")


if __name__ == "__main__":
    main()

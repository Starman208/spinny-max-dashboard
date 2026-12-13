"""
Adapter template: turn ANY real data source into the format this project's pipeline already understands.

How real data would plug in
---------------------------
    real source (internal export / feed / listing snapshot)
        -> adapter_template.py      rename columns, map statuses (this file)
        -> data/clean.py            the same cleaning rules the simulated data goes through
        -> data/models.py           refit fair-price + days-to-sell models
        -> data/export.py --source live   writes web/public/data/live/*.json
        -> dashboard: flip the header toggle to "Live". No dashboard code changes.

The adapter's only job is to RENAME and MAP. Messy values (prices like "₹25.90 lakh", km like "79,874 km",
brand spellings like "MERCEDES", dates as dd/mm/yyyy) are fine: clean.py already fixes them and logs every fix.

This is a stub: nothing here fetches data. Try the dry run, which maps a small fake "internal export"
with different column names and pushes it through the real cleaning code:

    .venv/bin/python scrapers/adapter_template.py --dry-run
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

import yaml

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "data"))
CITIES = list(yaml.safe_load((ROOT / "data" / "config.yaml").read_text())["cities"])

# ---------------------------------------------------------------------------------------------
# 1. The column names the pipeline expects (the "raw" schema produced by data/generate.py)
# ---------------------------------------------------------------------------------------------
CARS24_RAW_COLUMNS = [
    "stock_id", "city", "hub", "brand", "model", "variant", "year", "fuel", "transmission", "km_driven", "owners",
    "reg_code", "colour", "stock_in_date", "purchase_price", "refurb_cost", "listed_date", "first_listed_price",
    "price_cut_dates", "price_cut_amounts", "current_listed_price", "status", "sold_date", "final_sale_price",
    "transferred_from_hub",
]
SPINNY_RAW_COLUMNS = [
    "listing_id", "city", "brand", "model", "variant", "year", "fuel", "transmission", "km_driven", "owners",
    "reg_code", "first_seen_date", "last_seen_date", "first_listed_price", "last_listed_price", "status",
]
REQUIRED = {
    "cars24": ["stock_id", "city", "hub", "brand", "model", "year", "km_driven", "stock_in_date", "purchase_price",
               "listed_date", "first_listed_price", "current_listed_price", "status"],
    "spinny": ["listing_id", "city", "brand", "model", "year", "km_driven", "first_seen_date", "last_seen_date",
               "first_listed_price", "last_listed_price", "status"],
}

# ---------------------------------------------------------------------------------------------
# 2. EDIT THESE: map your source's column names -> pipeline column names
#    (example values below are for a made-up internal export)
# ---------------------------------------------------------------------------------------------
CARS24_FIELD_MAP = {
    "Stock No": "stock_id", "City": "city", "Hub Name": "hub", "Make": "brand", "Model": "model",
    "Variant": "variant", "Mfg Year": "year", "Fuel Type": "fuel", "Gearbox": "transmission", "Odometer": "km_driven",
    "Owner Serial": "owners", "RTO": "reg_code", "Colour": "colour", "Procured On": "stock_in_date",
    "Procurement Price": "purchase_price", "Refurb Spend": "refurb_cost", "Live On": "listed_date",
    "Launch Price": "first_listed_price", "Price Drop Dates": "price_cut_dates", "Price Drop Amounts": "price_cut_amounts",
    "Current Price": "current_listed_price", "Stage": "status", "Delivered On": "sold_date",
    "Invoice Value": "final_sale_price", "Moved From": "transferred_from_hub",
}
# Map your status labels onto the three the dashboard uses: live / reserved / sold
CARS24_STATUS_MAP = {"in stock": "live", "listed": "live", "booked": "reserved", "token received": "reserved",
                     "delivered": "sold", "sold": "sold"}

# Real sources name localities; the dashboard groups by the 5 city markets
CITY_MAP = {"gurgaon": "Delhi NCR", "gurugram": "Delhi NCR", "new delhi": "Delhi NCR", "delhi": "Delhi NCR",
            "noida": "Delhi NCR", "ghaziabad": "Delhi NCR", "faridabad": "Delhi NCR", "bangalore": "Bengaluru",
            "bengaluru": "Bengaluru", "mumbai": "Mumbai", "navi mumbai": "Mumbai", "thane": "Mumbai",
            "hyderabad": "Hyderabad", "secunderabad": "Hyderabad", "chandigarh": "Chandigarh Tricity",
            "mohali": "Chandigarh Tricity", "panchkula": "Chandigarh Tricity", "zirakpur": "Chandigarh Tricity"}

SPINNY_FIELD_MAP = {  # a public listing snapshot: first/last time each listing was seen
    "id": "listing_id", "city": "city", "make": "brand", "model": "model", "variant": "variant", "year": "year",
    "fuel": "fuel", "transmission": "transmission", "km": "km_driven", "owner": "owners", "rto": "reg_code",
    "first_seen": "first_seen_date", "last_seen": "last_seen_date", "first_price": "first_listed_price",
    "last_price": "last_listed_price", "status": "status",
}
SPINNY_STATUS_MAP = {"live": "live", "active": "live", "gone": "delisted", "delisted": "delisted"}


# ---------------------------------------------------------------------------------------------
# 3. The adapter itself (normally no edits needed below)
# ---------------------------------------------------------------------------------------------
def adapt(src: pd.DataFrame, kind: str) -> pd.DataFrame:
    fmap, smap, cols = ((CARS24_FIELD_MAP, CARS24_STATUS_MAP, CARS24_RAW_COLUMNS) if kind == "cars24"
                        else (SPINNY_FIELD_MAP, SPINNY_STATUS_MAP, SPINNY_RAW_COLUMNS))
    out = src.rename(columns=fmap)
    missing = [c for c in REQUIRED[kind] if c not in out.columns]
    if missing:
        raise SystemExit(f"[{kind}] source is missing required fields: {missing}. Fix the FIELD_MAP.")
    for c in cols:  # optional fields may be absent: clean.py imputes or marks them 'Unknown'
        if c not in out.columns:
            out[c] = ""
    st = out["status"].astype(str).str.strip().str.lower()
    unknown = sorted(set(st) - set(smap))
    if unknown:
        raise SystemExit(f"[{kind}] unmapped status labels: {unknown}. Add them to the STATUS_MAP.")
    out["status"] = st.map(smap)
    city = out["city"].astype(str).str.strip().str.lower()
    unknown_c = sorted(set(city) - set(CITY_MAP) - {c.lower() for c in CITIES})
    if unknown_c:
        raise SystemExit(f"[{kind}] unmapped cities: {unknown_c}. Add them to CITY_MAP (or drop those rows).")
    out["city"] = [CITY_MAP.get(c, next((k for k in CITIES if k.lower() == c), c)) for c in city]
    return out[cols].astype(str).replace({"nan": "", "None": "", "NaT": ""})


def dry_run() -> None:
    """Map a fake 'internal export' with different column names and run it through the real cleaner."""
    from clean import Log, clean_cars24  # the same code the simulated data goes through

    fake = pd.DataFrame([
        {"Stock No": "INT-1", "City": "Gurgaon", "Hub Name": "M3M Urbana, Golf Course Ext., Gurugram", "Make": "MERCEDES",
         "Model": "GLA", "Variant": "200 progressive line", "Mfg Year": "2022", "Fuel Type": "petrol", "Gearbox": "AT",
         "Odometer": "41,250 km", "Owner Serial": "1st Owner", "RTO": "HR26", "Procured On": "03/10/2026",
         "Procurement Price": "₹31.20 lakh", "Refurb Spend": "₹42,000", "Live On": "2026-10-12",
         "Launch Price": "₹35.75 lakh", "Current Price": "₹35.75 lakh", "Stage": "Delivered",
         "Delivered On": "2026-10-30", "Invoice Value": "₹35.10 lakh"},
        {"Stock No": "INT-2", "City": "Bangalore", "Hub Name": "Bengaluru Hub – East (simulated)", "Make": "Bmw",
         "Model": "x1", "Mfg Year": "2021", "Fuel Type": "Diesel", "Odometer": "58000", "Owner Serial": "2",
         "RTO": "KA-03", "Procured On": "2026-11-20", "Procurement Price": "2650000", "Live On": "2026-11-28",
         "Launch Price": "30.5 Lakh", "Current Price": "29.9 Lakh", "Stage": "In stock"},
    ])
    raw = adapt(fake, "cars24")
    log = Log("dry run")
    clean = clean_cars24(raw, log)
    print("Adapted raw rows:\n", raw[["stock_id", "city", "brand", "model", "km_driven", "purchase_price", "status"]], "\n")
    print("After data/clean.py:\n", clean[["stock_id", "city", "brand", "model", "km_driven", "owners", "reg_code",
                                         "purchase_price", "first_listed_price", "status"]])
    print("\nDry run OK: a differently-shaped export cleans into the dashboard schema.")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="map a built-in fake export and clean it")
    ap.add_argument("--kind", choices=["cars24", "spinny"])
    ap.add_argument("--input", type=Path, help="CSV or Excel file from the real source")
    ap.add_argument("--out", type=Path, help="where to write the raw-format CSV (e.g. data/live/raw/cars24_owned_raw.csv)")
    a = ap.parse_args()
    if a.dry_run:
        return dry_run()
    if not (a.kind and a.input and a.out):
        ap.error("give --kind, --input and --out (or --dry-run)")
    src = pd.read_excel(a.input, dtype=str) if a.input.suffix in {".xlsx", ".xls"} else pd.read_csv(a.input, dtype=str)
    out = adapt(src, a.kind)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(a.out, index=False)
    print(f"Wrote {len(out)} rows to {a.out}")


if __name__ == "__main__":
    main()

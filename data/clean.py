#!/usr/bin/env python3
"""
clean.py: raw messy CSVs -> clean parquet tables, logging every fix.

Works the same on simulated or real (adapter-mapped) data: it only assumes the
raw column names of section 4 of BRIEF.md. Reference lists (brands, models,
cities, home states) come from config.yaml.

Run:  .venv/bin/python data/clean.py
Out:  data/clean/spinny_owned.parquet, data/clean/cars24.parquet, data/cleaning_log.md
"""
from __future__ import annotations

import datetime as dt
import re
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

HERE = Path(__file__).resolve().parent
CFG = yaml.safe_load((HERE / "config.yaml").read_text())
SNAP = dt.date.fromisoformat(str(CFG["meta"]["snapshot_date"]))


def key(s) -> str:
    """Lower-case, letters and digits only: 'Mercedes Benz' == 'MERCEDES-BENZ'."""
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


# Lookup tables built from the config (the "master data")
BRAND_MAP = {key(spell): b for b, sps in CFG["messiness"]["brand_spellings"].items() for spell in sps + [b]}
BRAND_MAP.update({"mercedes": "Mercedes-Benz", "landrover": "Land Rover"})
MODEL_MAP = {key(m): m for m in CFG["models"]}
CITY_MAP = {key(spell): c for c, sps in CFG["messiness"]["city_spellings"].items() for spell in sps + [c]}
VARIANT_MAP = {(m, key(v)): v for m, mv in CFG["models"].items() for v in mv["variants"]}
FUEL_MAP = {"petrol": "Petrol", "diesel": "Diesel", "hybrid": "Hybrid", "electric": "Electric", "ev": "Electric"}
TRANS_MAP = {"automatic": "Automatic", "auto": "Automatic", "at": "Automatic", "manual": "Manual", "mt": "Manual"}


class Log:
    """Collects (step, rows affected, note) for cleaning_log.md."""

    def __init__(self, name):
        self.name, self.items = name, []

    def add(self, step, n, note=""):
        self.items.append((step, int(n), note))
        print(f"  [{self.name}] {step}: {n} {note}")


# ----------------------------------------------------------------------------
# Parsers
# ----------------------------------------------------------------------------
def parse_price(s):
    """'₹25.90 lakh' | '₹25.90L' | '25.90 Lakh' | '₹1.32 Crore' | '₹45,000' | '45000' -> rupees."""
    if pd.isna(s) or str(s).strip() == "":
        return np.nan
    t = str(s).replace("₹", "").replace(",", "").strip().lower()
    m = re.match(r"^(-?\d+(?:\.\d+)?)\s*(crore|cr|lakh|lakhs|l)?$", t)
    if not m:
        return np.nan
    v = float(m.group(1))
    unit = m.group(2)
    if unit in ("crore", "cr"):
        v *= 1e7
    elif unit in ("lakh", "lakhs", "l"):
        v *= 1e5
    return round(v)


def parse_km(s):
    """'79,874 km' | '1,39,131 km' | '59.5K km' -> km."""
    if pd.isna(s) or str(s).strip() == "":
        return np.nan
    t = str(s).lower().replace("km", "").replace(",", "").strip()
    if t.endswith("k"):
        return round(float(t[:-1]) * 1000)
    return float(t)


def parse_date(s):
    """ISO 'YYYY-MM-DD' or Indian 'DD/MM/YYYY'."""
    if pd.isna(s) or str(s).strip() == "":
        return pd.NaT
    s = str(s).strip()
    fmt = "%d/%m/%Y" if "/" in s else "%Y-%m-%d"
    return pd.to_datetime(s, format=fmt)


def parse_owners(s):
    if pd.isna(s) or str(s).strip() == "":
        return np.nan
    m = re.match(r"(\d)", str(s))
    return min(int(m.group(1)), 3) if m else np.nan


def parse_reg(s):
    """'HR26' | 'HR 26' | 'HR-26' -> ('HR-26', 'HR'). Also 'DL1C' -> 'DL-1C'."""
    if pd.isna(s) or str(s).strip() == "":
        return (np.nan, np.nan)
    t = re.sub(r"[\s\-]", "", str(s).upper())
    m = re.match(r"^([A-Z]{2})(\w+)$", t)
    return (f"{m.group(1)}-{m.group(2)}", m.group(1)) if m else (np.nan, np.nan)


# ----------------------------------------------------------------------------
# Shared cleaning steps
# ----------------------------------------------------------------------------
def standardise_common(df: pd.DataFrame, log: Log) -> pd.DataFrame:
    df = df.copy()
    for c in df.columns:
        df[c] = df[c].astype("string").str.strip()

    before = df["city"].copy()
    df["city"] = df["city"].map(lambda s: CITY_MAP.get(key(s), s))
    log.add("City names standardised (e.g. 'Bangalore' → 'Bengaluru')", (before != df["city"]).sum())

    before = df["brand"].copy()
    df["brand"] = df["brand"].map(lambda s: BRAND_MAP.get(key(s), s))
    log.add("Brand spellings unified (e.g. 'MERCEDES', 'Landrover')", (before != df["brand"]).sum())

    before = df["model"].copy()
    df["model"] = df["model"].map(lambda s: MODEL_MAP.get(key(s), s))
    log.add("Model names standardised (case / hyphens)", (before != df["model"]).sum())
    bad = ~df["model"].isin(CFG["models"]) | ~df["brand"].isin(CFG["brands"])
    if bad.any():
        log.add("Dropped: brand/model not in luxury scope", bad.sum())
        df = df[~bad]

    miss_var = df["variant"].isna() | (df["variant"] == "")
    before = df["variant"].copy()
    df["variant"] = [VARIANT_MAP.get((m, key(v)), v) if not pd.isna(v) else v
                     for m, v in zip(df["model"], df["variant"])]
    log.add("Variant text case standardised (e.g. '320D LUXURY LINE')",
            ((before != df["variant"]) & ~miss_var).sum())
    df.loc[miss_var, "variant"] = "Unknown"
    log.add("Missing variant → 'Unknown'", miss_var.sum())

    df["year"] = pd.to_numeric(df["year"], errors="coerce")
    df["km_driven"] = df["km_driven"].map(parse_km)
    df["owners_raw_missing"] = df["owners"].isna() | (df["owners"] == "")
    df["owners"] = df["owners"].map(parse_owners)

    fuel_missing = df["fuel"].isna() | (df["fuel"] == "")
    df["fuel"] = df["fuel"].map(lambda s: FUEL_MAP.get(str(s).lower(), np.nan) if not pd.isna(s) else np.nan)
    df["fuel_imputed"] = fuel_missing
    trans_missing = df["transmission"].isna() | (df["transmission"] == "")
    df["transmission"] = df["transmission"].map(lambda s: TRANS_MAP.get(str(s).lower(), "Automatic")
                                                if not pd.isna(s) else "Automatic")
    log.add("Missing transmission → 'Automatic' (luxury stock is ~all auto)", trans_missing.sum())

    raw_reg = df["reg_code"].copy()
    regs = df["reg_code"].map(parse_reg)
    df["reg_code"] = [r[0] for r in regs]
    df["reg_state"] = [r[1] for r in regs]
    log.add("Registration codes normalised to 'ST-NN' (e.g. 'HR26' → 'HR-26')",
            (df["reg_code"].notna() & (raw_reg != df["reg_code"])).sum())
    return df


def fix_years(df, date_col, log):
    future = df["year"] > SNAP.year
    log.add(f"Dropped: model year in the future (> {SNAP.year})", future.sum())
    df = df[~future].copy()
    df["age_years"] = df[date_col].dt.year - df["year"]
    neg = df["age_years"] < 0
    if neg.any():
        log.add("Dropped: model year after listing date", neg.sum())
        df = df[~neg].copy()
    return df


def fix_km(df, log):
    zero_old = (df["km_driven"] <= 0) & (df["age_years"] >= 2)
    log.add("Impossible km (0 km on a car ≥2 years old) → treated as missing", zero_old.sum())
    df.loc[zero_old, "km_driven"] = np.nan
    miss = df["km_driven"].isna()
    # impute from the clean data's own median km per year of age
    rate = (df.loc[~miss, "km_driven"] / df.loc[~miss, "age_years"].clip(lower=0.5)).median()
    df["km_imputed"] = miss
    df.loc[miss, "km_driven"] = (df.loc[miss, "age_years"].clip(lower=0.5) * rate).round(-2)
    log.add(f"Missing km imputed as age × median km/yr ({rate:,.0f})", miss.sum())
    df["km_driven"] = df["km_driven"].astype(int)
    return df


def fix_rest(df, log):
    miss = df["owners"].isna()
    df["owners_imputed"] = miss
    df.loc[miss, "owners"] = 1
    log.add("Missing owners → 1 (most common)", miss.sum())
    df["owners"] = df["owners"].astype(int)

    miss = df["fuel"].isna()
    mode = df[~miss].groupby("model")["fuel"].agg(lambda s: s.mode().iat[0])
    df.loc[miss, "fuel"] = df.loc[miss, "model"].map(mode)
    df["fuel_imputed"] = miss
    log.add("Missing fuel → most common fuel for that model", miss.sum())

    miss = df["reg_code"].isna()
    df.loc[miss, ["reg_code", "reg_state"]] = "Unknown"
    log.add("Missing registration → 'Unknown' (treated as in-state)", miss.sum())

    home = {c: set(v["home_states"]) for c, v in CFG["cities"].items()}
    df["out_of_state"] = [(s != "Unknown") and (s not in home[c]) for c, s in zip(df["city"], df["reg_state"])]
    df["segment"] = df["model"].map({m: v["segment"] for m, v in CFG["models"].items()})
    return df


def dedupe(df, id_col, log):
    dup = df.duplicated(id_col, keep="first")
    log.add(f"Duplicate rows removed (same {id_col}, different formatting)", dup.sum())
    return df[~dup].copy()


# ----------------------------------------------------------------------------
# Spinny
# ----------------------------------------------------------------------------
def clean_spinny(raw: pd.DataFrame, log: Log) -> pd.DataFrame:
    log.add("Rows in", len(raw))
    df = standardise_common(raw, log)

    if "colour" in df:
        miss = df["colour"].isna() | (df["colour"] == "")
        df.loc[miss, "colour"] = "Unknown"
        log.add("Missing colour → 'Unknown'", miss.sum())

    for c in ["purchase_price", "refurb_cost", "first_listed_price", "current_listed_price", "final_sale_price"]:
        df[c] = df[c].map(parse_price)
        neg = df[c] < 0
        if neg.any():
            log.add(f"Negative {c} (sign error) → made positive", neg.sum())
            df.loc[neg, c] = -df.loc[neg, c]
    log.add("Prices parsed from '₹x lakh' / 'Crore' / '₹1,23,000' text to rupees", len(df))

    for c in ["stock_in_date", "listed_date", "sold_date"]:
        df[c] = df[c].map(parse_date)
    log.add("Dates parsed (ISO and Indian dd/mm/yyyy)", len(df))

    def cut_dates(s):
        if pd.isna(s) or s == "":
            return ""
        return ";".join(parse_date(x).strftime("%Y-%m-%d") for x in str(s).split("|"))

    def cut_amts(s):
        if pd.isna(s) or s == "":
            return ""
        return ";".join(str(int(parse_price(x))) for x in str(s).split("|"))

    df["price_cut_dates"] = df["price_cut_dates"].map(cut_dates)
    df["price_cut_amounts"] = df["price_cut_amounts"].map(cut_amts)
    df["n_price_cuts"] = df["price_cut_dates"].map(lambda s: 0 if s == "" else len(s.split(";")))

    df["status"] = df["status"].str.lower()
    df = dedupe(df, "stock_id", log)
    df = fix_years(df, "listed_date", log)
    df = fix_km(df, log)
    df = fix_rest(df, log)

    bad = (df["status"] == "sold") & (df["sold_date"].isna() | df["final_sale_price"].isna())
    if bad.any():
        log.add("Dropped: sold but missing sale date/price", bad.sum())
        df = df[~bad]
    df["days_to_sell"] = (df["sold_date"] - df["listed_date"]).dt.days
    df["transferred_from_hub"] = df["transferred_from_hub"].fillna("")

    cols = ["stock_id", "city", "hub", "brand", "model", "variant", "segment", "year", "age_years", "fuel",
            "transmission", "km_driven", "owners", "reg_state", "reg_code", "out_of_state", "colour",
            "stock_in_date", "purchase_price", "refurb_cost", "listed_date", "first_listed_price",
            "price_cut_dates", "price_cut_amounts", "n_price_cuts", "current_listed_price", "status",
            "sold_date", "final_sale_price", "days_to_sell", "transferred_from_hub",
            "km_imputed", "owners_imputed", "fuel_imputed"]
    df = df[cols].sort_values("stock_id").reset_index(drop=True)
    log.add("Rows out", len(df))
    return df


# ----------------------------------------------------------------------------
# Cars24
# ----------------------------------------------------------------------------
def clean_cars24(raw: pd.DataFrame, log: Log) -> pd.DataFrame:
    log.add("Rows in", len(raw))
    df = standardise_common(raw, log)
    for c in ["first_listed_price", "last_listed_price"]:
        df[c] = df[c].map(parse_price)
        neg = df[c] < 0
        if neg.any():
            log.add(f"Negative {c} (sign error) → made positive", neg.sum())
            df.loc[neg, c] = -df.loc[neg, c]
    log.add("Prices parsed from 'x Lakh' text to rupees", len(df))
    for c in ["first_seen_date", "last_seen_date"]:
        df[c] = df[c].map(parse_date)
    log.add("Dates parsed (ISO and Indian dd/mm/yyyy)", len(df))
    df["status"] = df["status"].str.lower()
    df = dedupe(df, "listing_id", log)
    df = fix_years(df, "first_seen_date", log)
    df = fix_km(df, log)
    df = fix_rest(df, log)
    df["days_on_site"] = (df["last_seen_date"] - df["first_seen_date"]).dt.days
    cols = ["listing_id", "city", "hub", "brand", "model", "variant", "segment", "year", "age_years", "fuel",
            "transmission", "km_driven", "owners", "reg_state", "reg_code", "out_of_state",
            "first_seen_date", "last_seen_date", "first_listed_price", "last_listed_price", "status",
            "days_on_site", "km_imputed", "owners_imputed", "fuel_imputed"]
    df = df[cols].sort_values("listing_id").reset_index(drop=True)
    log.add("Rows out", len(df))
    return df


# ----------------------------------------------------------------------------
def write_log(logs):
    lines = ["# Cleaning log", "",
             f"Generated by `data/clean.py` on the raw files in `data/raw/`. Snapshot date {SNAP}.",
             "Every rule that touched the data is listed with the number of rows it affected.", ""]
    for lg in logs:
        lines += [f"## {lg.name}", "", "| Step | Rows affected | Note |", "|---|---:|---|"]
        lines += [f"| {s} | {n:,} | {note} |" for s, n, note in lg.items]
        lines.append("")
    lines += ["## Rules in plain words", "",
              "- **Duplicates**: the same ID appearing twice (often with different formatting) keeps the first copy.",
              "- **Future model years** cannot be trusted, so those rows are dropped.",
              "- **0 km on a car 2+ years old** is treated as a missing reading and imputed.",
              "- **Missing values** are filled conservatively and flagged (`km_imputed`, `owners_imputed`, "
              "`fuel_imputed`) so the dashboard can exclude them if needed.",
              "- **Negative prices** are sign errors in the export; the absolute value is kept.",
              "- **Out-of-state** = registration state outside the hub city's home states "
              "(Delhi NCR: DL/HR/UP; Chandigarh Tricity: CH/PB/HR).", ""]
    (HERE / "cleaning_log.md").write_text("\n".join(lines))
    # machine-readable copy for the dashboard's Method tab
    import json
    (HERE / "clean" / "cleaning_log.json").write_text(json.dumps(
        [{"table": lg.name, "steps": [{"step": s, "rows": n, "note": note} for s, n, note in lg.items]}
         for lg in logs], ensure_ascii=False, indent=1))


def main():
    (HERE / "clean").mkdir(exist_ok=True)
    l1, l2 = Log("Spinny owned stock"), Log("Cars24")
    sp = clean_spinny(pd.read_csv(HERE / "raw" / "spinny_owned_raw.csv", dtype=str, keep_default_na=False), l1)
    c24 = clean_cars24(pd.read_csv(HERE / "raw" / "cars24_raw.csv", dtype=str, keep_default_na=False), l2)
    sp.to_parquet(HERE / "clean" / "spinny_owned.parquet", index=False)
    c24.to_parquet(HERE / "clean" / "cars24.parquet", index=False)
    write_log([l1, l2])
    print(f"Wrote {len(sp)} Spinny rows, {len(c24)} Cars24 rows, and cleaning_log.md")


if __name__ == "__main__":
    main()

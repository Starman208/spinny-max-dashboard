# Calibration notes

**Purpose:** set realistic ranges for the simulated data. This is *light* calibration only: 4 public listing pages, read once on **12 Dec 2026**, as any visitor would see them. No logins, no hidden APIs, no bulk scraping.
The 62 rows we kept are in `calibration_samples.csv`. `in_scope = 0` marks premium mass-market models we exclude (Fortuner, Gloster, Carnival, Compass and similar).

## Pages read

| # | Page | What it showed |
|---|---|---|
| 1 | cars24.com/buy-used-luxury-cars-delhi-ncr/ | **47 cars: 30 Verified Direct Seller, 17 Cars24 Owned Stock** (matches the brief's anchor) |
| 2 | cars24.com/buy-used-luxury-cars-bangalore/ | **31 cars: 25 Verified Direct Seller, 6 Cars24 Owned Stock** |
| 3 | spinny.com/used-luxury-cars-in-delhi-ncr/s/ | 47–53 luxury listings (the headline count and the body text disagree) |
| 4 | spinny.com/used-luxury-cars-in-bangalore/s/ | 41 luxury listings |

We didn't open Wayback Machine saves this round. The brief's earlier anchor (a June 2026 save showing 57 cars in Delhi NCR, of which only 7 were owned stock) is used as is.

## What the listing cards show

**Cars24:** year + model + variant (variant often in CAPS, e.g. `SDRIVE 18D M SPORT`), km as `27,720 km` (Indian grouping, e.g. `1,39,131 km`), fuel, `Auto`, reg code like `UP-32` / `HR-26` / `DL-1C` / `KA-51`, EMI, price as `₹48.81 lakh`. A struck-through older price appears **only on some direct-seller cards** (e.g. `₹54.00L` → `₹52.89 lakh`). Brand is spelled `Mercedes Benz` and `Landrover` (no hyphen or space).
- Cards marked "Includes RC transfer & more" sit at mall/hub-style locations: Wave One Mall Noida, Metro Walk Rohini, Gaur City Mall Greater Noida, Rajouri Garden, Sector 90 Gurgaon; Bellandur and Bellahalli in Bengaluru. Cards marked "Price Negotiable" show a seller's locality. We **infer** the first group is owned/hub stock: 12 of the 20 visible Delhi cards (page total 17) and 4 of 20 in Bengaluru (page total 6), which fits.
- The Cars24 "Luxe" filter includes Fortuner, Gloster, Carnival and Endeavour. **We exclude them.** Luxury is defined by brand.
- Owned-stock cards on this date had **no** struck price. Price cuts are not visible on the public card, so the simulator's price-cut history is an internal-view assumption.

**Spinny:** current price plus a struck-through price on almost every card (`34.98 Lakh` / `35.90 Lakh`), km rounded to 0.5k (`30K km`, `59.5K km`), reg without a dash (`HR98`), hub name (Sector 29 Gurgaon, Nehru Place, Sector 4 Greater Noida, Mantri Commercio Bellandur, Yelahanka). Many struck discounts are a token **₹10,000**; real ones are **1–7%** (e.g. ₹92k on a Q5, ₹1.5L on an A4).
- The Spinny Delhi NCR filter lists 14 hubs. For each platform we model only a handful of luxury hubs per city.

## Numbers we use in `data/config.yaml`

**Price retention vs age** (listed price ÷ today's approx. new ex-showroom price, 38 in-scope cars aged 1–10 years):

| Age (yrs) | n | Median retention |
|---|---|---|
| 1–2 | 6 | 0.72 |
| 3–4 | 8 | 0.67 |
| 5–6 | 10 | 0.48 |
| 7–8 | 7 | 0.39 |
| 9–10 | 7 | 0.28 |

Log-linear fit: **retention ≈ 0.95 × 0.878^age**. The config uses 0.93 × 0.88^age as the base curve, with brand adjustments on top (pattern 12).

**Other ranges observed**
- Owned-stock luxury cars are mostly **2019–2025** models (1–7 years old) with **15k–75k km**. That's about **11–13k km/year**.
- Direct-seller cars go much older (2010–2016, 1.1–2.4 lakh km, ₹5–14 lakh) and are mostly diesel. We don't sell these, but they show the bottom of the market.
- Price points: ₹19.75 L (2019 X1 petrol) up to ₹48.81 L (2024 6 Series GT) at Cars24 hubs; up to ₹64 L (2024 GLC 300) at Spinny.
- Fuel: petrol leads among younger cars; diesel dominates cars 7+ years old. A 2025 C-Class is listed as "Hybrid" (mild hybrid).
- Reg codes: Delhi NCR hubs show DL, HR and UP codes together, so we treat all three as **home states for Delhi NCR**, and CH/PB/HR as home states for Chandigarh Tricity. A KA hub showing a PY-01, MH-12 or HR-26 car is what "out-of-state" looks like.
- Spinny vs Cars24 on comparable young cars: 2023 X1 at ₹33.6 L (Spinny, 63k km) vs ₹35.2 L (Cars24, diesel, 54k km). 2021–2024 A4 at ₹30.4–34.9 L (Spinny) vs ₹23–26.8 L (Cars24, 2021–23). That's directionally consistent with "Spinny is pricier on young cars" (pattern 6). The sample is far too small to prove it.

## Approximate new ex-showroom prices

Stored per model in `config.yaml` (`new_price_lakh`). These are **rounded mid-variant Delhi ex-showroom estimates after the Sept 2025 GST change**, from general market knowledge, and are only meant to be about ±10% right. They anchor the depreciation engine only, so a small error shifts every car's price equally and leaves no pattern distorted.

## Assumptions (not observed, configurable)
- Annual volume: a placeholder of ~600 cars last year and a 1,000 target this year (**assumptions, not sourced figures**; editable on the dashboard) → `assumptions.annual_target`.
- Simulated volumes: ~800 Cars24 owned-stock sales in the 12-month window + ~70 live; ~1,100 Spinny luxury listings + ~90 live.
- Hub names: Delhi NCR uses the two names from the brief (M3M Urbana Golf Course Ext. Gurugram; DLF South Court Saket). Today's page showed other NCR locations too (Noida, Rohini, Greater Noida, Rajouri Garden). All other cities use generic "(simulated)" names.

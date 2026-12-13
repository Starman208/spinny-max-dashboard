# Calibration notes

**Purpose:** set realistic ranges for the simulated data. This is *light* calibration only: 4 public listing pages, read once on **12 Dec 2026**, as any visitor would see them. No logins, no hidden APIs, no bulk scraping.
The 62 rows we kept are in `calibration_samples.csv`. `in_scope = 0` marks premium mass-market models we exclude (Fortuner, Gloster, Carnival, Compass and similar).

**Point of view:** the dashboard takes the side of Spinny's luxury owned stock (Spinny Max). Spinny is the internal view (simulated purchase prices, refurb, margins). Cars24 is the competitor, seen only through its public pages.

## Pages read

| # | Page | What it showed |
|---|---|---|
| 1 | spinny.com/used-luxury-cars-in-delhi-ncr/s/ | 47–53 luxury listings (the headline count and the body text disagree). A re-check on 13 Dec 2026 showed 52 in the page title. |
| 2 | spinny.com/used-luxury-cars-in-bangalore/s/ | 41 luxury listings |
| 3 | cars24.com/buy-used-luxury-cars-delhi-ncr/ | **47 cars: 30 Verified Direct Seller, 17 Cars24 Owned Stock** |
| 4 | cars24.com/buy-used-luxury-cars-bangalore/ | **31 cars: 25 Verified Direct Seller, 6 Cars24 Owned Stock** |

So on public pages Spinny shows more luxury stock per city than Cars24's owned stock (roughly 41–53 vs 6–17). Every Spinny car is Spinny's own stock; most Cars24 luxury listings are direct sellers.

We didn't open Wayback Machine saves this round. [SPINNY DATA NEEDED] Older Spinny luxury counts (for a trend) have not been checked.

## What the listing cards show

**Spinny:** current price plus a struck-through price on almost every card (`34.98 Lakh` / `35.90 Lakh`), km rounded to 0.5k (`30K km`, `59.5K km`), reg without a dash (`HR98`), hub name (Sector 29 Gurgaon, Nehru Place, Sector 4 Greater Noida, Mantri Commercio Bellandur, Hunasamaranahalli Yelahanka). Many struck discounts are a token **₹10,000**; real ones are **1–7%** (e.g. ₹92k on a Q5, ₹1.5L on an A4).
- The Spinny Delhi NCR filter lists 14 hubs. We model only a handful of luxury hubs per city. Delhi NCR and Bengaluru use hub names seen on the cards; the other cities use generic "(simulated)" names.
- Spinny cars in the sample: 2014–2025 models (median 2020), 13.5k–89k km (median 44.5k).
- The simulator's internal price-cut history (pattern 8: 3–5% cuts around day 21) is an assumption. The struck prices suggest real cuts of 1–7%. [SPINNY DATA NEEDED] Spinny Max's actual repricing rules.

**Cars24 (competitor):** year + model + variant (variant often in CAPS, e.g. `SDRIVE 18D M SPORT`), km as `27,720 km` (Indian grouping, e.g. `1,39,131 km`), fuel, `Auto`, reg code like `UP-32` / `HR-26` / `DL-1C` / `KA-51`, EMI, price as `₹48.81 lakh`. A struck-through older price appears **only on some direct-seller cards** (e.g. `₹54.00L` → `₹52.89 lakh`). Brand is spelled `Mercedes Benz` and `Landrover` (no hyphen or space).
- Cards marked "Includes RC transfer & more" sit at mall/hub-style locations (Noida, Rohini, Greater Noida, Rajouri Garden, Gurgaon; Bellandur and Bellahalli in Bengaluru). Cards marked "Price Negotiable" show a seller's locality. We **infer** the first group is Cars24's owned/hub stock: 12 of the 20 visible Delhi cards (page total 17) and 4 of 20 in Bengaluru (page total 6), which fits.
- Cars24's "Luxe" filter includes Fortuner, Gloster, Carnival and Endeavour. **We exclude them.** Luxury is defined by brand.
- Its owned-stock cards on this date had **no** struck price.

## Numbers we use in `data/config.yaml`

**Price retention vs age** (listed price ÷ today's approx. new ex-showroom price, 38 in-scope cars aged 1–10 years, both sites):

| Age (yrs) | n | Median retention |
|---|---|---|
| 1–2 | 6 | 0.72 |
| 3–4 | 8 | 0.67 |
| 5–6 | 10 | 0.48 |
| 7–8 | 7 | 0.39 |
| 9–10 | 7 | 0.28 |

Log-linear fit: **retention ≈ 0.95 × 0.878^age**. The config uses 0.93 × 0.88^age as the base curve, with brand adjustments on top (pattern 12).

**Other ranges observed**
- Hub-stock luxury cars are mostly **2019–2025** models (1–7 years old) with **15k–75k km**. That's about **11–13k km/year**.
- Cars24's direct-seller cars go much older (2010–2016, 1.1–2.4 lakh km, ₹5–14 lakh) and are mostly diesel. They are outside an owned-stock luxury range but show the bottom of the market.
- Price points: up to ₹64 L (2024 GLC 300) at Spinny; ₹19.75 L (2019 X1 petrol) up to ₹48.81 L (2024 6 Series GT) at Cars24 hubs.
- Fuel: petrol leads among younger cars; diesel dominates cars 7+ years old. A 2025 C-Class is listed as "Hybrid" (mild hybrid).
- Reg codes: Delhi NCR hubs show DL, HR and UP codes together, so we treat all three as **home states for Delhi NCR**, and CH/PB/HR as home states for Chandigarh Tricity. A KA hub showing a PY-01, MH-12 or HR-26 car is what "out-of-state" looks like.
- Spinny vs Cars24 on comparable young cars: 2023 X1 at ₹33.6 L (Spinny, 63k km) vs ₹35.2 L (Cars24, diesel, 54k km). 2021–2024 A4 at ₹30.4–34.9 L (Spinny) vs ₹23–26.8 L (Cars24, 2021–23). That's directionally consistent with "Spinny is pricier on young cars, so Cars24 undercuts there" (pattern 6). The sample is far too small to prove it.

## Approximate new ex-showroom prices

Stored per model in `config.yaml` (`new_price_lakh`). These are **rounded mid-variant Delhi ex-showroom estimates after the Sept 2025 GST change**, from general market knowledge, and are only meant to be about ±10% right. They anchor the depreciation engine only, so a small error shifts every car's price equally and leaves no pattern distorted.

## Styling
The dashboard's colours come from Spinny's public site palette (red `#ED264F`, deep purple `#2E054E`), read from spinny.com on 13 Dec 2026. No Spinny logo or other brand assets are used. Cars24 is drawn in a neutral teal, not in its own brand colours.

## Assumptions (not observed, configurable)
- Annual volume and target: **[SPINNY DATA NEEDED]**. No Spinny Max sales figure or target is filled in. The dashboard leaves the target box empty until one is entered (`assumptions.annual_target`).
- Simulated volumes: ~1,100 Spinny luxury sales in the 12-month window + ~90 live; ~800 Cars24 luxury listings delisted + ~70 live. These are sized to the public stock counts above and are not real sales figures. [SPINNY DATA NEEDED] real Spinny Max volumes.
- Hub capacities: placeholders. [SPINNY DATA NEEDED] which hubs hold Spinny Max stock, and their capacity.

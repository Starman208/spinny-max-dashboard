# Planted patterns: the answer key

All data in this project is **simulated**. `generate.py` plants the 15 patterns below into the data, at the strengths set in `config.yaml` (`patterns:` block). The dashboard must **discover** them from the data, not hard-code them. `validate.py` proves they can be discovered: it reads only the *clean* tables, re-estimates each one with standard statistics and compares the answer with what was planted (results at the bottom).

## How a simulated car is built

| Step | Rule |
|---|---|
| Book value | new price × 0.93 × (0.88 + brand adj)^age × km adj (−1.2% per 10k km above ~11.5k km/yr, capped ±10%) × owner × fuel × city × pattern multipliers |
| Listing price | book × price index; index = 0.93 + Gamma(3, 0.02): mean 0.99, range ~0.93–1.13 |
| Purchase price | book × U(0.96, 1.04) condition noise × U(0.82, 0.90) (rare brands 3–4 pts lower) |
| Refurb | 1–2.5% of value (light) or 3.5–4.5% (heavy); heavy is likelier for cars ≥5 yrs and >80k km |
| Days to sell | segment base days × city × all planted multipliers × exp(8.7 × (index − 1)) ÷ month demand × log-normal noise (σ 0.35) |
| Sale price | last listed price × U(0.97, 1.00) negotiation |
| Spinny | same book value; its own price premium by car type, ±2% scatter, 35% get one repricing (no speed effect: fixed-price model). "Delisted" stands in for "sold" |

## The 15 patterns

| # | Pattern | Planted strength | Where it should show |
|---|---|---|---|
| 1 | **Odometer sweet spot**: days are U-shaped in km | days × <15k 1.15 · 15–30k 0.95 · 30–60k 0.75 · 60–100k 1.00 · >100k 1.50; extra × 0.85 for GLA/X1/Q3/XC40/Evoque/Discovery Sport aged 3–5 yrs in 30–60k | Demand heatmap |
| 2 | **1 lakh km price cliff** | price × 0.94 above 100,000 km | Depreciation |
| 3 | **Delhi NCR diesel age rule** | Delhi diesel aged 7–8: price × 0.88, days × 1.6; ≥9: price × 0.80, days × 2.5. Other cities unaffected. Supply side: Delhi diesels aged ≥7 are 1.6× likelier to reach dealers (owners offload before the 10-year limit) | Transfer tab |
| 4 | **Out-of-state registration** | days × 1.3, price × 0.97; Bengaluru days × 1.5, price × 0.95 | Demand, Transfer |
| 5 | **City taste** | large sedans (E-Class, 5/7 Series, A6, S90, XF, ES) in Chandigarh/Hyderabad days × 1.5; SUVs in Chandigarh × 0.85 | Overview, Demand |
| 6 | **Spinny vs Cars24 pricing** | vs a typical Cars24 listing: ≤3 yrs & <40k km +3 to +6% (and days × 0.9); ≥6 yrs or >80k km −1 to −3%; others −1 to +2% | Cars24 vs Spinny |
| 7 | **Overpricing penalty** | days × exp(8.7 × (price index − 1)): 8% over ≈ 2× days | Fair-price calculator |
| 8 | **Price cuts work** | 40% of cars unsold at ~day 21 get a 3–5% cut; remaining time × 0.5; follow-up cuts (price only) possible every 14 days; uncut cars past 45 days = ageing | Ageing alerts |
| 9 | **Seasonality** | demand × Oct–Nov 1.35 · Dec 0.80 · Mar 1.10 (applied to arrivals and to speed); December sales get an extra 2–3% year-end discount | Overview trend |
| 10 | **EVs lose value faster** | extra −8% value per year for the first 3 years; days × 1.4 | Depreciation |
| 11 | **Owner count** | 2nd owner price × 0.93, days × 1.1; 3rd+ price × 0.88, days × 1.25 | Pricing |
| 12 | **Rare brands: slow but high-margin** | Lexus/Volvo/JLR/Porsche days × 1.4, gross margin +3–4 pts; JLR retention −3 pts/yr; Porsche & Lexus +2 pts/yr | Procurement |
| 13 | **Refurb payback** | cars ≥5 yrs with refurb >3% of value: days × 0.8, gross margin −2 pts | Procurement |
| 14 | **Holding cost** | 0.035% of purchase price per day + ₹350/day: slow movers can lose money at a "good" price | Procurement, Transfer |
| 15 | **Mini in young-buyer cities** | Mini in Bengaluru/Mumbai days × 0.8; Chandigarh × 1.3 | Demand |

**Noise and oddities:** log-normal noise on days, ±4% condition noise on value, a Maybach S 580 at ~₹1.3 Cr, a 2013 E 250 CDI and a 2014 X5 diesel at the cheap end, plus the deliberate raw-data mess described in `cleaning_log.md`.

**How "out-of-state" is defined:** reg state outside the hub city's home states (Delhi NCR = DL/HR/UP, Chandigarh Tricity = CH/PB/HR).

## How validation works
- **Price patterns** (2, 3, 4, 6, 10, 11, 12): one regression of log(first listed price) on model, age, brand × age, EV × age, km, owners, city, Delhi-diesel bands, out-of-state and Spinny-vs-Cars24 groups. Its residual is each Cars24 car's **price index** (used for pattern 7).
- **Speed patterns** (1, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 15): a log-normal survival model of days-to-sell on listings from 1 Dec 2025. Live cars are "still unsold" (censored), not dropped. Cars24 cars are censored at their first price cut.
- **Pattern 8**: survival model of the time remaining after day ~21, cut vs not cut.
- **Margins** (12, 13): regression of gross margin % controlling for discount and price index.
- **Pass rule**: within 10% (multipliers) or a stated absolute tolerance, or the planted value inside the **99%** confidence interval, and the effect in the right direction. 99% rather than 95% because ~40 checks run together: at 95%, about two would "fail" by chance even on perfect data.
- **LOW-N**: a check resting on fewer than 15 cars is shown but not graded (e.g. Mini in Chandigarh, ~5–10 cars a year). That few cars cannot reliably show a 1.3× effect. The same applies in the dashboard, which should flag thin cells.
- **Robustness**: the full pipeline was re-run on several random seeds (see the end of this file).

<!-- VALIDATION:START -->
## Validation results (`validate.py`, run 2026-12-12)

**15 / 15 patterns recovered.**

| # | Check | Planted | Recovered | 99% CI | n | Result |
|---|---|---:|---:|---|---:|---|
| 2 | Price × above 1 lakh km | 0.94 | 0.94 | 0.93 – 0.95 | 216 | PASS |
| 3 | Delhi diesel 7–8 yrs: price × | 0.88 | 0.88 | 0.87 – 0.89 | 50 | PASS |
| 3 | Delhi diesel ≥9 yrs: price × | 0.80 | 0.80 | 0.79 – 0.81 | 26 | PASS |
| 4 | Out-of-state (not Bengaluru): price × | 0.97 | 0.97 | 0.96 – 0.98 | 186 | PASS |
| 4 | Out-of-state in Bengaluru: price × | 0.95 | 0.95 | 0.94 – 0.96 | 70 | PASS |
| 11 | 2nd owner: price × | 0.93 | 0.93 | 0.93 – 0.93 | 388 | PASS |
| 11 | 3rd+ owner: price × | 0.88 | 0.88 | 0.87 – 0.89 | 96 | PASS |
| 10 | EV extra value loss per year (first 3 yrs) | +0.080 | +0.075 | +0.065 – +0.086 | 121 | PASS |
| 12 | JLR yearly retention vs base (pts) | -0.030 | -0.028 | -0.031 – -0.026 | 248 | PASS |
| 12 | Porsche/Lexus yearly retention vs base (pts) | +0.020 | +0.023 | +0.020 – +0.026 | 130 | PASS |
| 6 | Spinny vs Cars24 price, ≤3 yrs & <40k km | +0.045 | +0.043 | +0.037 – +0.048 | 499 | PASS |
| 6 | Spinny vs Cars24 price, ≥6 yrs or >80k km | -0.020 | -0.014 | -0.020 – -0.008 | 383 | PASS |
| 1 | Days × <15k km (vs 60–100k) | 1.15 | 1.18 | 1.07 – 1.31 | 261 | PASS |
| 1 | Days × 15–30k km | 0.95 | 0.96 | 0.89 – 1.05 | 498 | PASS |
| 1 | Days × 30–60k km (sweet spot) | 0.75 | 0.75 | 0.69 – 0.80 | 715 | PASS |
| 1 | Days × >100k km | 1.50 | 1.46 | 1.32 – 1.61 | 191 | PASS |
| 1 | Extra × entry/mid SUV, 3–5 yrs, 30–60k | 0.85 | 0.95 | 0.83 – 1.09 | 86 | PASS |
| 3 | Delhi diesel 7–8 yrs: days × | 1.60 | 1.60 | 1.34 – 1.90 | 45 | PASS |
| 3 | Delhi diesel ≥9 yrs: days × | 2.50 | 2.50 | 1.95 – 3.21 | 22 | PASS |
| 4 | Out-of-state (not Bengaluru): days × | 1.30 | 1.32 | 1.21 – 1.45 | 172 | PASS |
| 4 | Out-of-state in Bengaluru: days × | 1.50 | 1.43 | 1.23 – 1.67 | 62 | PASS |
| 5 | Large sedans in Chandigarh/Hyderabad: days × | 1.50 | 1.36 | 1.15 – 1.60 | 71 | PASS |
| 5 | SUVs in Chandigarh: days × | 0.85 | 0.80 | 0.68 – 0.95 | 89 | PASS |
| 6 | Spinny young low-km: days × | 0.90 | 0.91 | 0.84 – 0.98 | 461 | PASS |
| 7 | Overpricing k in days × exp(k·(index−1)) | 8.70 | 8.16 | 6.98 – 9.35 | 871 | PASS |
| 9 | Demand × Oct–Nov (festive) | 1.35 | 1.35 | 1.27 – 1.43 | 464 | PASS |
| 9 | Demand × December | 0.80 | 0.76 | 0.68 – 0.86 | 227 | PASS |
| 9 | Demand × March | 1.10 | 1.13 | 1.04 – 1.23 | 160 | PASS |
| 10 | EV: days × (vs same-base non-EV) | 1.40 | 1.45 | 1.28 – 1.64 | 113 | PASS |
| 11 | 2nd owner: days × | 1.10 | 1.07 | 1.00 – 1.14 | 359 | PASS |
| 11 | 3rd+ owner: days × | 1.25 | 1.25 | 1.10 – 1.41 | 90 | PASS |
| 12 | Rare brands: days × | 1.40 | 1.43 | 1.34 – 1.54 | 441 | PASS |
| 13 | ≥5 yrs with refurb >3%: days × | 0.80 | 0.75 | 0.67 – 0.83 | 161 | PASS |
| 15 | Mini in Bengaluru/Mumbai: days × | 0.80 | 0.73 | 0.58 – 0.93 | 46 | PASS |
| 15 | Mini in Chandigarh: days × | 1.30 | 1.43 | 0.85 – 2.41 | 7 | LOW-N (not graded) |
| 8 | Remaining time after a cut × (vs no cut) | 0.50 | 0.50 | 0.38 – 0.64 | 553 | PASS |
| 8 | Share of cars unsold at ~day 21 that get a cut | +0.400 | +0.398 | +0.344 – +0.451 | 553 | PASS |
| 12 | Rare brands: gross margin vs others (pts) | +0.035 | +0.039 | +0.031 – +0.046 | 194 | PASS |
| 13 | ≥5 yrs with refurb >3%: gross margin (pts) | -0.020 | -0.021 | -0.032 – -0.010 | 156 | PASS |
| 9 | December year-end discount at sale (vs other months) | -0.025 | -0.025 | -0.027 – -0.022 | 81 | PASS |
| 14 | Holding cost turns 39 profitable cars into losses: 6% of profitable cars held >60 days vs 4% of those sold in ≤30 days; holding cost eats 30% vs 19% of gross margin | rule | – | – | 847 | PASS |

### Realism checks

- Cars24 sold in window: **811**; live/reserved at 2026-12-12: **86**
- Spinny delisted in window: **1121**; live: **116**
- Median Cars24 days-to-sell: **26** (target 25–35); over 90 days: **2.4%**
- Average gross margin: **8.1%** (target 6–9%); average net margin after holding cost: **6.3%** (cars sold in window)
- Price model R² (log price): **0.996**; days model concordance: **0.79**
<!-- VALIDATION:END -->

## Robustness across random seeds

The full pipeline (generate → clean → validate) was re-run with 10 different random seeds (42, 1–7, 101, 2024). **9 of 10 recovered all 15 patterns.** The one exception (seed 4) missed a single check: Mini in Bengaluru/Mumbai came out at 0.61× vs 0.80× planted, from only 27 cars. With ~40 checks per run at 99% confidence, an occasional miss like this is expected by chance. It is a reminder that small cells in the dashboard deserve a sample-size warning. The committed data uses seed 42.

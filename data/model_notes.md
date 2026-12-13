# Model notes (Stage 3)

Produced by `data/models.py`. The dashboard reads the exported coefficients from `web/public/data/sim/models.json`.
Accuracy is measured on a random 20% of cars the model did not see while fitting. The exported model is then refitted on all cars.

## 1. Fair-price model

**What it predicts:** the normal listing price for a car, given:
- model
- age, with a different yearly slope for each brand
- km compared with what is normal for the car's age
- whether it has passed 1 lakh km
- for EVs, the first 3 years of age
- owners
- fuel
- city
- Delhi NCR diesel age band
- out-of-state registration, with a separate effect per city
- listing month

**Method:** ordinary least squares on log(price). The 2 price outliers were removed before refitting.

| Hold-out metric | Value |
|---|---|
| R² (log price) | 0.995 |
| Median error vs listed price | 2.3% |
| 90th-percentile error vs listed price | 5.3% |
| Median error vs final sale price | 3.1% |

**Price index** = listed price ÷ fair price. Across Cars24 stock it runs from 0.96 (10th percentile) to 1.04 (90th percentile).

**Caveat:** a model fitted on real data would likely show errors of 6–10%. Real cars differ in condition, service history and options, and the simulation does not model those. This should be stated on the Method page.

## 2. Days-to-sell model

**What it predicts:** median days to sell at a given listing price, given:
- segment
- city
- km band
- compact SUV aged 3–5 years with 30–60k km
- body type × city
- brand
- owners
- Delhi NCR diesel age band
- out-of-state registration, with a separate effect per city
- likely sale month
- heavy refurb on an older car
- log(price index)

**Method:** log-normal survival model, so a car still on sale counts as "not sold yet" rather than being dropped.
- A car is counted only up to its first price cut, because the question is "how long at *this* price".
- σ = 0.36. This is the spread used by the Monte Carlo simulation.

| Hold-out metric | Value |
|---|---|
| Concordance (0.5 = coin toss, 1 = perfect ordering) | 0.80 |
| Median of predicted ÷ actual days | 0.99 |
| Cars predicted within 2× of actual | 94% |

## 3. Price elasticity

The coefficient on log(price index) is **8.2** (99% CI 7.0–9.3).
- Each 1% above fair price adds about **8.5%** to expected days.
- Each 1% below fair price takes off about **7.9%**.

The repricing slider, the ageing price-cut suggestions and the fair-price calculator all use this number.

## 4. Kaplan–Meier curves

These are "% still unsold after N days" curves for days 0–180.
- They are drawn by platform, by Cars24 segment, by Spinny segment and by km band.
- They use the full history, including price cuts.

| Platform | Median days |
|---|---|
| Cars24 | 26 |
| Spinny | 33 (time until delisting) |

## 5. Not using the answer key

`models.py` never reads the `patterns` block of `config.yaml`. It uses only general business groupings: segment, brand, city, km band, registration, fuel and age.

## Checks

`data/check_export.py` rebuilds the fair price and days predictions from the JSON alone, the same way the browser will. It compares them with 8 test cases; they match to within rounding.

To rebuild everything:

```bash
./data/run_all.sh
```

# Project brief: Luxe Owned-Stock Intelligence Dashboard

> Paste this whole file into Claude Code (or save it as `CLAUDE.md` / `BRIEF.md` in the project root and tell Claude Code to follow it).

---

## 0. Context (read first)

I'm a B.Com student pitching for an internship in **Cars24's luxury owned-stock division** (the team that buys, refurbishes and sells used luxury cars under "Cars24 Owned Stock" in the Luxe section). In my interview, the division head advised me to become "AI native" and described the dashboards his team uses. Example he gave: *a particular luxury model has more demand in a specific odometer range.*

**Goal:** build a proof-of-concept analytics dashboard, on **simulated data modelled on real public listings**, that shows:
1. I can build a serious, decision-grade analytics tool with AI (Claude Code).
2. I understand the business: procurement, pricing, inventory ageing, hub logistics, and the competitor (Spinny).

**Audience:** one senior person, opening a link from WhatsApp, probably **on his phone first**. He knows the real numbers, so the data must look realistic and every chart must answer a real business question.

**Non-negotiables**
- The data is **simulated**. Show it clearly in a header badge and on a Method page. Never present outputs as real Cars24 facts.
- **No Cars24 logo or brand assets.** Neutral title, e.g. "Luxe Owned-Stock Intelligence — concept build by Tushar Gupta". Its own premium styling (dark plus a warm gold accent) is fine; copying their branding is not.
- Real-data scraping is **light calibration only** (a handful of public pages, polite, no logins, no hidden APIs).
- Built so real data can be **swapped in later** without changing the dashboard.

---

## 1. Tech stack and structure

- **Data generation, cleaning and modelling:** Python 3 (pandas, numpy, scikit-learn or statsmodels).
- **Dashboard:** static single-page app: **Vite + React + TypeScript**, charts with **Plotly.js** (or ECharts), Tailwind for styling. No backend: all filtering and simulation run in the browser on precomputed JSON.
- **Hosting:** static deploy to **Vercel / Netlify / GitHub Pages** so I get a shareable link.
- **Must be mobile-responsive.** Each tab should work on a ~390px-wide phone screen (stack panels, collapsible filters).

```
luxe-dashboard/
  BRIEF.md
  calibration/
    calibration_notes.md        # what was observed on real public pages
    calibration_samples.csv     # small sample of real public listing fields
  data/
    config.yaml                 # all volumes, weights, pattern strengths
    generate.py                 # writes raw messy CSVs
    raw/cars24_owned_raw.csv
    raw/spinny_raw.csv
    clean.py                    # raw -> clean, logs every fix
    clean/cars24_owned.parquet
    clean/spinny.parquet
    cleaning_log.md
    models.py                   # fits fair-price + days-to-sell models, exports coefficients
    export.py                   # writes web/public/data/*.json
    planted_patterns.md         # the answer key
    validate.py                 # checks each planted pattern is recoverable
  scrapers/
    README.md                   # how a real data feed would plug in (stub, not run)
    adapter_template.py         # maps real fields -> clean schema
  web/                          # React app
  docs/
    one_pager.pdf               # exec summary for WhatsApp
    screenshots/
```

---

## 2. Step 0: calibration from real public pages (keep it small)

Before generating anything, look at a **small number** of real public pages to set realistic ranges:
- Cars24 Luxe city pages, e.g. `https://www.cars24.com/buy-used-luxury-cars-delhi-ncr/` (and the Mumbai, Bangalore, Hyderabad, Chandigarh-tricity equivalents).
- Spinny luxury city pages, e.g. `https://www.spinny.com/used-luxury-cars-in-delhi-ncr/s/` (and the other cities).
- Wayback Machine saves of the same pages, for older price points.

Record per model where visible: year, variant, km, fuel, transmission, registration code, listed price, struck-through earlier price, seller type, hub name.

**Observed so far (use as anchors, re-check):**
- Cars24 Luxe listings show year, model, variant, km, fuel, transmission, reg code (e.g. "HR-26", "UP-32"), EMI, listed price, sometimes a struck-through older price, and a hub location for owned stock (e.g. "M3M Urbana, Golf Course Ext., Gurugram", "DLF South Court Saket").
- On 12 Dec 2026 the Delhi NCR Luxe page showed **47 cars: 30 Verified Direct Seller, 17 Cars24 Owned Stock**. A June 2026 save showed 57 with only 7 owned stock. So **live owned-stock luxury inventory per city is small (roughly 10–25 in Delhi NCR)**.
- Cars24's Luxe filter includes premium mass-market models (Fortuner, Endeavour, Gloster). **We exclude these.** Luxury is defined by brand (section 3).
- Unconfirmed, from memory of the interview: the division sold roughly **600 cars last year with a target of ~1,000 this year**. Treat as a **configurable assumption** only.

Write findings into `calibration/calibration_notes.md`. Keep the sample to tens of rows, not thousands.

---

## 3. Scope

**Brands and models** (luxury brands only; weights are share of Cars24 rows):

| Brand | Weight | Models |
|---|---|---|
| Mercedes-Benz | 30% | A-Class Limousine, C-Class, E-Class, S-Class, GLA, GLC, GLE, GLS, EQA, EQB |
| BMW | 27% | 2 Series Gran Coupe, 3 Series, 3 Series Gran Limousine, 5 Series, 6 Series GT, 7 Series, X1, X3, X5, X7, i4, iX |
| Audi | 17% | A4, A6, Q3, Q5, Q7, Q8, e-tron |
| Land Rover | 8% | Discovery Sport, Range Rover Evoque, Range Rover Velar, Range Rover Sport, Defender |
| Volvo | 5% | S60, S90, XC40, XC60, XC90 |
| Mini | 4% | Cooper 3-door, Cooper Countryman |
| Jaguar | 3% | XE, XF, F-Pace |
| Porsche | 3% | Macan, Cayenne |
| Lexus | 3% | ES, NX, RX |

Tag each model with a **segment**: entry sedan, mid sedan, large sedan, entry SUV, mid SUV, large SUV, EV, hatch, performance. Look up **approximate current new ex-showroom prices** per model and store them in `config.yaml`. They anchor the depreciation engine.

**Cities and hubs** (owned stock sits at hubs):
- Delhi NCR: Gurugram (Golf Course Ext.), Saket. Real hub names observed on public listings.
- Mumbai: 2 hubs, Bengaluru: 2 hubs, Hyderabad: 1 hub, Chandigarh Tricity: 1 hub. Use **generic names** for these, e.g. "Mumbai Hub – West (simulated)".

**Time window:** 12 months, **1 Dec 2025 – 30 Nov 2026**, plus current live stock as of 12 Dec 2026.

**Volumes** (all in `config.yaml`):
- Cars24 owned stock: **~800 cars sold** in the window across the 5 cities, plus **~70 currently live**. The default annual target on the dashboard is 1,000, editable and labelled "assumption".
- Spinny (luxury brands only): **~1,100 listings** in the window plus ~90 live.
- City split (Cars24): Delhi NCR 35%, Mumbai 22%, Bengaluru 20%, Hyderabad 13%, Chandigarh 10%.

---

## 4. Data schema

### 4a. Cars24 owned stock (internal view; simulated)
| Field | Notes |
|---|---|
| stock_id | e.g. C24L-000123 |
| city, hub | |
| brand, model, variant, segment | |
| year, age_years | |
| fuel | Petrol / Diesel / Hybrid / Electric |
| transmission | almost all Auto |
| km_driven | |
| owners | 1 / 2 / 3+ |
| reg_state, reg_code | e.g. HR, "HR-26". Out-of-state = reg state ≠ hub state |
| colour | |
| stock_in_date | date procured |
| purchase_price | what Cars24 paid |
| refurb_cost | |
| listed_date, first_listed_price | |
| price_cut_dates, price_cut_amounts | 0–3 cuts |
| current_listed_price | |
| status | live / sold / reserved |
| sold_date, final_sale_price | blank if live |
| days_to_sell | sold_date − listed_date |
| transferred_from_hub | optional, for past transfers |

### 4b. Spinny (public view only, like a competitor would see it)
`listing_id, city, brand, model, variant, segment, year, fuel, transmission, km_driven, owners, reg_code, first_seen_date, last_seen_date, first_listed_price, last_listed_price, status (live/delisted), days_on_site`

No purchase prices or margins for Spinny. Keep this split explicit in the UI. "Delisted" is used as a **proxy for sold**, and the Method page must say so.

### 4c. Messy raw format (deliberate)
The **raw** CSVs should look like scraped data, so the cleaning step has real work to do:
- km as `"79,874 km"`, price as `"₹25.90 lakh"` / `"₹1.32 Crore"`, reg as `"HR-26"`.
- Brand spelling variants: `"Mercedes Benz"`, `"Mercedes-Benz"`, `"MERCEDES"`, `"Landrover"`, `"Land Rover"`.
- Variant strings in mixed case (`"320D LUXURYLINE"`, `"c 220d Progressive"`).
- ~2% missing values, ~1% duplicate rows, a few impossible values (km = 0 on a 6-year-old car, year in the future) for the cleaner to catch.

`clean.py` fixes all of it and writes `cleaning_log.md` (rows in, rows out, each rule, counts affected). The dashboard's Method tab shows a short summary of this.

---

## 5. Generation engine (how prices and days are produced)

1. **Fair value** per car = new price × brand/segment depreciation curve (age) × km adjustment × owner adjustment × fuel/city adjustment × noise (±4%).
2. **Purchase price** = fair value × U(0.82, 0.90).
3. **Refurb cost** = 1–5% of fair value, higher for older and higher-km cars.
4. **First listed price** = fair value × a markup chosen so that the **price index** (listed ÷ fair) spreads roughly 0.94–1.12.
5. **Days to sell** = base days for segment and city × product of all pattern multipliers (section 6) × log-normal noise (σ ≈ 0.35). Handle price cuts (pattern 8) by re-drawing the remaining time after the cut.
6. **Final sale price** = last listed price × U(0.97, 1.00) (small negotiation).
7. **Margins** (computed later, in the dashboard): gross margin = final sale − purchase − refurb; net margin = gross − holding cost (pattern 14) − any transfer cost.
8. **Spinny** uses the same fair-value engine with its own pricing and speed patterns (pattern 6).

Target realism checks: median Cars24 days-to-sell ~25–35; average gross margin ~6–9%; very few cars over 90 days.

---

## 6. Planted patterns (the answer key)

Put every pattern and its exact strength in `config.yaml` **and** document them in `data/planted_patterns.md`. The dashboard must surface each one **without hard-coding it**: it has to come out of the data.

| # | Pattern | Effect size (default) | Where it should show |
|---|---|---|---|
| 1 | **Odometer sweet spot.** Days-to-sell is U-shaped across km. Entry/mid luxury SUVs (GLA, X1, Q3, XC40, Evoque, Discovery Sport) aged 3–5 years with 30–60k km sell fastest | days × by km band: <15k 1.15 · 15–30k 0.95 · 30–60k 0.75 · 60–100k 1.00 · >100k 1.50; extra × 0.85 for entry/mid SUVs aged 3–5 yrs in 30–60k | Demand heatmap |
| 2 | **1 lakh km price cliff.** Extra drop once km passes 100,000 | price −6% above 100k km | Depreciation |
| 3 | **Delhi NCR diesel age rule.** Older diesels are hit in Delhi NCR (diesels over 10 years can't be driven there) but not elsewhere | Delhi NCR diesel: age 7–8 yrs → price −12%, days ×1.6; age ≥9 → price −20%, days ×2.5. Other cities unaffected | Transfer tab (main showcase) |
| 4 | **Out-of-state registration penalty** | days ×1.3, price −3%; in Bengaluru days ×1.5, price −5% | Demand, Transfer |
| 5 | **City taste.** Large sedans (E-Class, 5 Series, 7 Series, A6, S90, XF, ES) sell slowly in Chandigarh and Hyderabad; Chandigarh prefers SUVs | large sedans in Chandigarh/Hyderabad days ×1.5; SUVs in Chandigarh ×0.85 | Overview map, Demand |
| 6 | **Spinny vs Cars24 pricing.** Spinny charges more on young low-km cars and less on older high-km ones | age ≤3 & km <40k: Spinny +3 to +6% vs fair, days ×0.9; age ≥6 or km >80k: Spinny −1 to −3% | Cars24 vs Spinny |
| 7 | **Overpricing penalty** | days × exp(8.7 × (price_index − 1)), so 8% over fair ≈ 2× days; each 1% under fair ≈ 8% faster | Fair-price calculator, Procurement |
| 8 | **Price cuts work.** About 40% of cars still unsold at day ~21 get a 3–5% cut, and sell faster afterwards. Unsold, uncut cars past 45 days become ageing stock | post-cut remaining time × 0.5 | Ageing alerts |
| 9 | **Seasonality** | demand multiplier: Oct–Nov (Navratri/Diwali) 1.35 · Dec 0.80 · Mar 1.10 · others 1.00; in Dec, cars from the previous model year get an extra 2–3% price cut | Overview trend |
| 10 | **EVs lose value faster** | EVs: extra −8% value per year for the first 3 years; days ×1.4 | Depreciation |
| 11 | **Owner count** | 2nd owner: price −7%, days ×1.1; 3rd+: price −12%, days ×1.25 | Pricing |
| 12 | **Rare brands: slow but high-margin** | Lexus/Volvo/JLR/Porsche: days ×1.4, gross margin +3–4 pts. JLR depreciates fastest (extra −3%/yr); Porsche and Lexus hold value best (+2%/yr) | Procurement trade-off |
| 13 | **Refurb payback** | cars ≥5 yrs with refurb >3% of value: days ×0.8, margin −2 pts | Procurement |
| 14 | **Holding cost** | holding cost/day = 0.035% of purchase price + ₹350 fixed (editable sliders). Slow movers can lose money even at a "good" price | Procurement, Transfer |
| 15 | **Mini in young-buyer cities** | Mini in Bengaluru/Mumbai days ×0.8; in Chandigarh ×1.3 | Demand |

**Noise:** log-normal on days (σ 0.35), ±4% price noise, and a few outliers (a Maybach-style ₹1.3 Cr car, a very cheap 13-year-old diesel) so it doesn't look too tidy.

`validate.py` must re-estimate each pattern from the **clean** data and print a pass/fail table (planted strength vs recovered strength, within tolerance). Run it and include the output in `planted_patterns.md`.

---

## 7. Models (fit in Python, used in the browser)

1. **Fair-price model:** regression of log(price) on model, age, km band, fuel × city × age (diesel rule), owners, out-of-state flag, month. Export coefficients to JSON so the browser can compute a fair price for any combination. Report R² and median absolute % error on the Method page.
2. **Days-to-sell model:** regression of log(days) on the same features plus price index. Also compute **Kaplan–Meier "still unsold" curves** by segment and km band (survival analysis, which handles live cars correctly). Export the curves.
3. **Price elasticity:** from model 2, the % change in days per 1% change in price index. Used by sliders.

---

## 8. Dashboard specification

### Global elements (every tab)
- **Header:** title, **"SIMULATED DATA" badge**, data-source toggle **Simulated / Live** (Live disabled with tooltip "Plug in real feed via /scrapers"), last-updated date.
- **Global filter bar** (collapsible on mobile): city, hub, brand, model, segment, fuel, year range, km range (dual slider), price range (dual slider), owners, platform (Cars24 / Spinny / both), date range.
- Every chart has a short **"So what"** caption that updates with filters. Generate it from rules (e.g. "Fastest band: X1, 30–60k km, median 14 days"), not hard-coded text.
- Export: download current view as CSV and PNG.

### Tab 1: Overview (readable in 30 seconds)
- Top numbers: cars sold (period), **run-rate vs annual target** (editable target, default 1,000, marked "assumption"), median days-to-sell, average gross and net margin %, live stock count, ageing alerts (>45 days), average Cars24-vs-Spinny price gap.
- City/hub cards (or an India map) coloured by median days-to-sell.
- Monthly sales and median days-to-sell trend (shows seasonality).
- 3 automatically generated insight cards.

### Tab 2: Demand
- **Heatmap:** model (or segment) × km band. Metric switch: median days-to-sell / cars sold / sell-through % / gross margin. **Km band width slider** (10k/20k/25k). Click a cell to open a side panel with the cars behind it.
- **Kaplan–Meier curves:** "% still unsold after N days", comparing up to 4 selected segments or km bands.
- Age × km scatter, coloured by days-to-sell.

### Tab 3: Pricing and depreciation
- Price vs km scatter per model with a fitted curve. Headline: "₹X lakh lost per 10,000 km". Compare up to 3 models.
- Price vs age curves by brand (shows JLR falling fastest and Porsche/Lexus holding value).
- **Fair-price calculator:** pick model, variant, year, km, owners, fuel, city and registration state to get a fair-price range plus **expected days-to-sell at a chosen listing price** (slider). Shows a price tag like Cars24's (Great / Good / Fair / High).
- **Mispriced live stock:** live cars with price index >1.06 or <0.96, with a suggested price.

### Tab 4: Cars24 owned stock vs Spinny
- **Price-gap heatmap:** model × age band (or km band), the % gap between Spinny and Cars24 for comparable cars (matched on model, year ±1, km ±10k, city).
- Speed comparison: median days, Cars24 vs Spinny (delisting proxy), by segment.
- **Stock overlap:** model/city combinations where only one platform has stock (gaps to fill).
- **Repricing slider:** "match Spinny to within X%" shows how many live listings would change, the revenue impact, and the expected days saved (using the elasticity).

### Tab 5: Procurement simulator (the standout)
- Inputs: budget (₹ Cr), city/hub, brands, segments, km range, age range, target gross margin %, holding cost sliders, max acceptable days-to-sell, risk appetite (conservative / balanced / aggressive).
- Engine: score candidate car profiles by expected net margin per ₹ invested, choose a mix within budget (greedy or knapsack, with diversification limits), then run a **Monte Carlo** (≥500 runs) over days-to-sell and sale price.
- Output: recommended buy list (profile, count, purchase price band, expected days, expected net margin), a P10/P50/P90 net-profit distribution, and **capital tied up over time**.
- A "compare scenarios" panel: save up to 3 scenarios and view them side by side.

### Tab 6: Hub logistics and ageing
- **Transfer recommender:** for each live car older than N days (slider), compute expected net gain of moving it to each other hub = (expected price at the new hub − expected price here) + (holding cost saved from faster sale) − transport cost − transit-day holding cost. Recommend if gain > threshold (slider).
- **Transport cost matrix:** editable ₹ per city pair, with defaults based on distance.
- Output table: "Move 2 × 2018 A6 diesel from Gurugram → Bengaluru, net gain ₹X". This is where pattern 3 (Delhi diesel) should come out strongly.
- **Ageing stock** list with suggested price-cut size to clear within N days (using the elasticity).
- Hub capacity view: live stock vs capacity (editable) per hub.

### Tab 7: Method and limitations
- What's simulated, how it was calibrated (link to calibration notes), cleaning log summary, model accuracy, planted-pattern validation table, and limitations (delisted ≠ sold for Spinny; simulated margins; assumptions such as the annual target).
- "How this would run on real data": the adapter and schema plan.
- One line: "Built with Claude Code: data generation, cleaning, modelling and dashboard."

---

## 9. Design guidance
- Premium but readable: light card-based design (soft grey page, white rounded cards with soft shadows, a navy header band, spaced uppercase section titles) with coral and navy from the user's reference palettes, Cars24-inspired in feel but in our own shades (decided 12 Dec 2026; still no logos or exact brand colours). Consistent colours (Cars24 = coral, Spinny = navy blue) on every chart.
- Big readable numbers; nothing cramped on mobile; sensible defaults so the first screen already says something interesting.
- Indian number formats: ₹ lakh / Cr, km with Indian comma grouping (1,00,000).

---

## 10. Quality bar (check before calling it done)
- `validate.py` passes for all 15 patterns.
- Every slider and filter visibly changes something; no dead controls.
- Works on a phone-size viewport and on desktop; no console errors.
- Numbers agree across tabs (same filters → same totals).
- Simulated badge visible on every screen.
- Loads quickly (precompute in Python; keep JSON small).

---

## 11. Build order
1. Calibration (small) → `config.yaml`.
2. `generate.py` → raw CSVs → `clean.py` → `validate.py` passing.
3. `models.py` + `export.py` → JSON.
4. App shell, global filters, Overview, Demand.
5. Pricing, Cars24 vs Spinny.
6. Procurement simulator, Hub logistics.
7. Method tab, mobile pass, deploy, get link.
8. Screenshots + 1-page PDF summary (3 key insights phrased as "the tool flags…", plus the link).

---

## 12. Swapping in real data later
- `scrapers/adapter_template.py` maps any real source (a scraper, or an internal export) into the **clean schema** in section 4.
- The dashboard only reads `web/public/data/*.json` produced by `export.py`, so a real feed only needs the adapter, then `models.py` and `export.py` re-run.
- The Simulated/Live toggle switches between `data/sim/` and `data/live/`.

# Plugging in real data

The dashboard never reads raw data. It only reads the JSON files in `web/public/data/<source>/`, which
`data/export.py` writes. So switching from simulated to real data means producing the same files from a real
source. No dashboard code changes.

```
real source ──► scrapers/adapter_template.py ──► data/clean.py ──► data/models.py ──► data/export.py --source live
 (export,        rename columns, map statuses     same cleaning      refit the price    web/public/data/live/*.json
  feed, snapshot) and cities                      rules + log        and days models    → header toggle "Live"
```

## Steps

1. **Get the data.**
   - *Spinny Max owned stock:* an internal export ([SPINNY DATA NEEDED]: which system it comes from and its column names) (procurement, listing, price changes, sale) is the right source. It has purchase prices and refurb costs, which no public page shows.
   - *Cars24:* public listing pages only, captured as a daily snapshot. Each listing's first and last date seen give `first_seen_date` / `last_seen_date`. A listing that disappears is treated as "delisted" (a proxy for sold).
2. **Edit the maps** at the top of `adapter_template.py`: `SPINNY_FIELD_MAP`, `SPINNY_STATUS_MAP`, `CITY_MAP` (and the Cars24 maps). Values can stay messy. `clean.py` handles text prices ("₹25.90 lakh"), "79,874 km", brand spellings and dd/mm/yyyy dates, and logs every fix.
3. **Check it:** `.venv/bin/python scrapers/adapter_template.py --dry-run` shows a sample export going through the real cleaner.
4. **Run it:**
   ```bash
   .venv/bin/python scrapers/adapter_template.py --kind spinny --input export.xlsx --out data/live/raw/spinny_owned_raw.csv
   .venv/bin/python scrapers/adapter_template.py --kind cars24 --input snapshots.csv --out data/live/raw/cars24_raw.csv
   ```
   Then point `clean.py` at `data/live/raw/`, re-run `models.py`, and run `export.py --source live`.
5. **Enable the toggle:** the header's "Live" button (disabled for now, with a tooltip pointing here) switches the dashboard to `web/public/data/live/`.

## Rules for collecting public listing data
- Light and polite: a few pages a day, at human pace, honouring robots.txt and the site's terms.
- No logins, no hidden or private APIs, no personal data about sellers.
- Store only the listing fields in `CARS24_RAW_COLUMNS`.

Nothing in this folder fetches anything. It is a template to show the plug-in path.

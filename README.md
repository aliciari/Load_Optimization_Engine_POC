# Load Scenario Planner — demo (POC)

A dispatcher screen that ranks the best plans for each truck by the carrier's **true net profit per truck-day**, not by the posted rate per mile.

Every plan is simulated hour by hour against hours of service and costed with the carrier's real costs. The plan's value also includes what happens next: a strong reload market adds value, while a slow market or a missed home time costs money. The dispatcher sees three plans, a one-line reason for each, and what would flip the ranking.

All data is **simulated**, but built to behave like the real feeds. Swap any JSON file in `/data` and the plans re-rank.

## Run it

- **GitHub Pages:** Settings → Pages → Deploy from branch → `main` / root. Then open `https://<user>.github.io/Load_Optimization_Engine_POC/`.
- **Locally:** `python3 -m http.server` in the repo, then open http://localhost:8000. It must be served over HTTP; opening `index.html` as a file won't load the data.
- **Engine only (no browser):** `node tests/run.mjs` (or `node tests/run.mjs T-101`) prints every truck's top plans.

## What's on screen

| Area | What it shows |
|---|---|
| Fleet (left) | 10 trucks, trailer fill, best plan $/day, flags (team, Canadian carrier, low cycle, no passport, home time, booked) |
| Truck header | Location, freight on board, spare weight and feet, HOS clocks, border documents, ELD source |
| Funnel | "243 loads screened → N feasible plans → 3 to decide on". Click any reason to see which loads it removed and why. |
| Plan cards | Net per truck-day, route, one-line reason, gross $/mi vs. true net $/mi, badges, conflicts with other trucks, actions |
| Stops and timing | Every stop with arrival time, appointment window, wait, rate, board, broker credit and days to pay |
| The math | Revenue → each true cost → value of where the truck ends up → net ÷ truck-days. Includes IFTA fuel tax by state/province. |
| What would flip it | Rate drop, diesel change, delay, or forecast miss that would make plan 2 win |
| Add-ons tested | Extra loads the engine tried on each plan, and why they lost |
| Map + HOS chart | Loaded and empty legs, border crossings, and an hour-by-hour duty chart per driver |
| What-if | Diesel ±, load board rates ±, border wait × — re-plans the whole fleet |
| Book / Send | Booking takes the loads off every other truck's board and re-plans the fleet (kept in localStorage). "Agent: negotiate" is a placeholder for step 4. |

## Demo stories (one per truck)

| Truck | Situation | What it shows |
|---|---|---|
| **T-101 (hero)** | Empty in Jacksonville; driver due home in Tacoma by Mon 18:00 | Paid hop to Atlanta → Atlanta–Kent today, vs. **waiting a day** for a forecast Atlanta rate, vs. the **Dallas detour** (highest gross, lowest net: misses home time, needs a restart). The $3+/mi Kent → border loads are tested as add-ons and rejected: by Saturday the driver is out of hours. |
| T-102 | Chicago, partial on board for Toronto | Partials that fit by weight, feet **and unloading order** (Montreal partial rejected: LIFO). Toronto → Montreal blocked by cabotage. |
| T-103 | Canadian truck, Moncton → Boston | Cabotage blocks US domestic reloads (Boston → Newark). Canadian HOS while in Canada. |
| T-104 | Buffalo, driver without passport/FAST | The best-paying load (Buffalo → Toronto) fails the border check |
| T-105 | Memphis, 6.5 h left on the 70-h cycle | Restart vs. hours recaptured at midnight; short loads vs. long ones |
| T-106 | Reefer, Fresno | Different load pool, reefer-unit fuel, California diesel |
| T-107 | Flatbed, Houston | Weight is the limit (49,500 lb load rejected) |
| T-108 | Team, Harrisburg | HOS rarely binds; long runs |
| T-109 / T-110 | Dallas / Columbus → Atlanta | Baseline, and conflicts with T-101 over the same freight |

## Structure

```
index.html          dispatcher screen
css/app.css
js/engine.js        the engine (pure JS; runs in browser and Node)
js/app.js           UI, map, what-if, booking (localStorage)
data/*.json         simulated feeds (swappable)
tools/generate_data.py   rebuilds /data (seeded, reproducible)
tests/run.mjs       runs the engine headless
vendor/             Leaflet 1.9.4 (map)
```

### Data files (one per source)

| File | Stands in for | Contents |
|---|---|---|
| `fleet.json` | ELD / telematics (Motive, Samsara, Geotab) | trucks, trailer specs, freight on board, HOS clocks + 8-day on-duty history, credentials, home time, carrier divisions and cost profile |
| `loads.json` | DAT, Truckstop, 123Loadboard, Uber Freight | 243 loads: lanes, windows, weight, feet, partial, rate, broker credit / days-to-pay, customs, forecast loads |
| `routes.json` | PC*MILER | practical miles for every city pair, **miles by state/province**, border crossing, path |
| `jurisdictions.json` | EIA / NRCan diesel, IFTA matrix | diesel price, IFTA tax, truck tolls, weight-distance taxes (OR, KY, NM, NY) |
| `markets.json` | DAT RateView / Hot Market Maps | outbound $/mi by equipment, load-to-truck ratio, hours to next load, 7-day trend |
| `rules.json` | FMCSA, Canada SOR/2005-313, CBSA/CBP, IFTA | HOS rules, border and cabotage rules |
| `locations.json` / `meta.json` | — | 75 US/Canada locations, 9 border crossings, demo clock, feed list |

Regenerate with `pip install reverse_geocoder && python3 tools/generate_data.py`. Routes use real coordinates, sampled every ~8 mi and reverse-geocoded to a state/province. Cross-border routes go through a real crossing, and domestic routes are kept in-country and off the Great Lakes and the Gulf.

## Engine (js/engine.js)

1. **Screen** each load: equipment, size, border documents (driver passport/FAST, carrier eManifest codes and bond), cabotage.
2. **Generate plans:** chains of 1–3 loads inserted around the freight on board (beam search). Every insertion is checked for weight, linear feet and **last-on-first-off** unloading order.
3. **Simulate HOS** hour by hour:
   - US: 11 h driving, 14 h window, 30-min break (on-duty time counts), 70 h / 8 days, 34 h restart.
   - Canada: 13 h driving, 14 h on duty, 16 h window, 70 h / 7 days, 36 h reset.
   - Rules switch at the border. Old hours come back each midnight. Teams swap drivers.
   - Also modelled: appointment windows, waiting, dwell, fuel stops, border waits.
4. **Cost it:**
   - Fuel, bought where it's cheapest before tax, with mpg that depends on weight and reefer-unit burn.
   - IFTA fuel tax owed by miles in each jurisdiction, tolls and bridges, weight-distance taxes.
   - Driver pay (per mile, stops, border, detention, layover), maintenance and tires, breakdown reserve.
   - Truck time per day, factoring or the cost of waiting to be paid, customs filing.
5. **Value of the end point:** the next-load rate premium in the end market and the expected wait there. If the driver goes home, the end point is valued at zero. If home time is missed, the cost of getting the driver home is charged.
6. **Rank** by expected net ÷ truck-days (including the wait to reload). The top 3 must each use a different main load.

## Simplifications (on purpose, for now)

- Revenue from forecast loads = confidence × forecast rate + (1 − confidence) × fallback. The full Monte Carlo is step 3.
- Road miles = sampled path × 1.20 circuity (close to PC*MILER practical miles, but not exact).
- Rolling 70-h recapture uses each driver's 8-day on-duty history from `fleet.json`. Split sleeper berth isn't modelled.
- All amounts are in USD. Canadian fuel is entered in CAD/L and converted at the rate in `meta.json`.

## Build order

1. ✅ Cost engine, HOS, single-load ranking, dispatcher screen (this version also includes 1–3 load chains, partials, border and cabotage checks).
2. ◻ Multi-load chains refined: multi-day lookahead, rolling recapture tuning, more partial-load logic.
3. ◻ Risk: Monte Carlo over delays, breakdowns and rate forecasts; confidence bands; decision tree for waiting.
4. ◻ Booking and AI agent actions: rate negotiation, rate confirmations, driver messaging.

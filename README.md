# Load Scenario Planner — demo (POC)

A dispatcher screen that ranks the best plans for each truck by the carrier's **true net profit per truck-day**, not by the posted rate per mile.

Every plan is simulated hour by hour against hours of service and costed with the carrier's real costs. The plan's value also includes what happens next: a strong reload market adds value, while a slow market or a missed home time costs money. The dispatcher sees three plans, a one-line reason for each, and what would flip the ranking.

All data is **simulated**, but built to behave like the real feeds. Swap any JSON file in `/data` and the plans re-rank.

## Run it

- **GitHub Pages:** Settings → Pages → Deploy from branch → `main` / root. Then open `https://<user>.github.io/Load_Optimization_Engine_POC/`.
- **Locally:** `python3 -m http.server` in the repo, then open http://localhost:8000. It must be served over HTTP; opening `index.html` as a file won't load the data.
- **Engine only (no browser):** `node tests/run.mjs` (or `node tests/run.mjs T-101`) prints every truck's top plans.

## What's on screen

The screen is built around one question: **which of these three plans do I book for this truck?**

Every truck has a **trip end**: where it must finish and by when (home time, home terminal, or its next assignment; `trip_end` in `fleet.json`, editable in the Driver Profile). Every option starts where the truck is now and finishes at the trip end. Empty miles to get there are counted, so all options for a truck are directly comparable.

Every option is also shown against the truck's **current route**, meaning what it does if you book nothing. That is delivering what's on board and driving empty to the trip end, or, if the truck is already there, sitting idle until the deadline while truck costs keep running. Each option card reads:

- **Loads added to the current route.** Each load with its pickup time and pay.
- **Added loads pay.** The revenue from those loads.
- **Extra cost to haul them.** Fuel, driver, time and so on, compared with the current route.
- **Better than the current route by.** The difference in profit.
- **Whole trip.** Total profit and profit per truck-day, which is what the ranking uses so that short and long plans can be compared fairly.

| Area | What it shows |
|---|---|
| Fleet (left) | 48 trucks **sorted by decision priority** (same urgency as the Dashboard). **Needs a decision**: the 12 trucks with full planning screens, each showing its next deadline and why. **Handled**: booked or rescue assigned. **On schedule**: 36 trucks that are loaded and en route, loading, unloading, on a break, in the shop or on home time, with status and ETA only and no screen |
| Truck sentence | One line: where the truck is, what's on board, any home-time deadline, and how many loads were checked |
| 3 plan cards | A plain name ("Wait a day in Atlanta"), net $/day, **"You book"**: the exact loads with pickup time and pay, one reason, and a Book button |
| Book | A confirmation lists what is booked now (rate confirmation requested) and what is only watched (not posted yet). Booked loads leave every other truck's options and the fleet re-plans. |
| Detail tabs (selected plan) | **Route** (stops and times) · **Money** (revenue → cost groups → net, every line on demand) · **Driver hours** (hour-by-hour chart) · **What could change** (what flips the ranking, extra loads tried) · **Other loads** (why the other loads were rejected) |
| Map | Loaded and empty legs and border crossings for the selected plan |
| Top bar | Data feeds (where every number comes from), What-if (diesel, rates, border waits), Reset |

## Load boards (US routes)

The **Load boards** tab shows the four connected boards (DAT, Truckstop, 123Loadboard, Uber Freight; simulated APIs): loads per board, how many are US or cross-border, how many are in a truck's top plans, last post and sync time. The load table defaults to **US routes** (US domestic + cross-border) and can switch to cross-border only, Canada or all. Filters: equipment and search. Loads already in a truck's top plans come first, with a button that opens that truck; others show which trucks they would fit.

## Step logs

Every decision screen shows what the engine did, with real counts and timings from the current run:
- **Dashboard → Engine run:** read ELD and telematics (48 trucks), pulled load boards, loaded routes, fuel and markets, checked incidents, planned the trucks that need decisions (plans simulated / legal), tested rescues, raised tasks.
- **Planner:** a strip for each truck: ELD ping → load boards → screened → simulated → ranked.
- **Recovery → How this was decided:** fault alert → trailer located → every truck tested as rescuer → re-planned with the rescue → outside options priced → ranked by cost to the fleet.

## Dashboard and breakdown recovery

The app opens on the **Dashboard**: what needs the dispatcher's attention, grouped into **Act now / Today / Watch** and sorted against the demo clock. Every task says what's wrong, gives a **Recommended** action and a countdown, and has buttons that either make the decision right there or open the exact screen to make it.

| Task | Recommended action and buttons | Goes to |
|---|---|---|
| 🚨 Breakdown: load at risk | The cheapest on-time rescue · *Compare rescue options* | Recovery screen |
| 🛟 Rescue in progress (after assigning) | Send the ETA to the customer · *Open T-110's route*, *ETA sent ✓* | Planner → Route tab |
| 🚚 Running empty / idle truck | The best option and how much better it is than the current route · *Review 3 options*, *Book the best now* (confirmation) | Planner |
| 🔁 Backhaul after a rescue | Same, for the rescuing truck's new route | Planner |
| ⚖️ Same load in two trucks' plans | Give it to the truck that gains more · *Book for T-105 (+$1,538)* / *Book for T-109* | booking confirmation |
| ⏱️ Driver low on weekly hours | Agree the restart location · *See the hours chart* | Planner → Driver hours tab |
| 👀 Forecast load not posted yet | *What could change for T-101* | Planner → What could change tab |
| 🛂 eManifest for a booked border load | *Open route*, *Filed ✓* | Planner → Route tab |

Tasks close themselves when the decision is made: booking closes the "find loads" task, and assigning a rescue closes the breakdown and opens the rescue-tracking task.

**Recovery screen (T-111 broke down near Knoxville, load TN-4410 due in Charlotte by Tue 20:00):**
- **Every fleet truck is tested as the rescuer.** The engine re-plans it with the rescue built in: deliver what's on board → hook the trailer in Knoxville → deliver in Charlotte → optionally haul more loads → finish its trip on time, all within hours-of-service rules and the Driver Profile.
- **Cost to the fleet** = the truck's best profit without the rescue − its best profit with it (+ any late penalty). So a truck that can still pick up a backhaul after the rescue is cheap to use.
- **Outside options:** a power-only truck (quoted), waiting for the dealer repair, or a mobile mechanic (expected cost).
- **The answer shown:** T-110 after its Atlanta delivery costs **$646**, because it can still reload Charlotte → Columbus afterwards. A power-only truck costs $1,000. The nearest empty truck, T-101, costs $1,770. The dealer repair is a day late.

**Assigning a rescue updates the trucks:**
- **The rescuing truck gets the rescue as committed freight.** Its current route and every option now include it, with the customer's deadline enforced.
- **It is re-planned**, so its options become backhauls after the rescue, and any plan it had booked is released.
- **The broken-down truck shows who has its load.**
- **Undo** puts everything back.

## Driver Profile

**Dispatcher notes → constraints.** Every driver carries the free-text note dispatchers keep in the TMS driver record (for example "No Montreal deliveries. Posted loads only", "No passport. Max 2 days out this week", "Available from 09:00 today"), plus their operational group (Dedicated / P&D / S-LH-USA). In the Driver Profile, **✨ Read notes** turns the note into suggested constraints, each showing the words it came from. The dispatcher ticks the ones to apply, and the matching fields light up below. The reader is rule-based for the demo; in production a language model would read any wording. **Available from** delays the truck's start, so the first pickup can't be before that time.

Each truck header has a **Driver Profile** button. Everything set there is a hard limit: loads and plans that break it are removed before ranking. They appear under *Other loads → Excluded by the Driver Profile* with the exact reason. Constraints are saved in the browser and cleared by Reset demo.

| Group | Constraints |
|---|---|
| Home time | override home and deadline, or no deadline; "home time is a must" (otherwise a missed home time is only charged as a cost) |
| Trip limits | max days out, max loads per plan, max stops, max empty miles per leg, max wait at a stop, no 34-hour restart on the road |
| Documents & border | passport, FAST card, no border crossings |
| Freight | min $/mi per load, max load weight, no partials, posted loads only (no forecasts), commodities the driver won't haul |
| Brokers | min credit score, max days to pay |
| Geography | states/provinces to avoid (pickup, delivery or driving through) |

Demo tip: on T-101, tick *No 34-hour restart on the road*, *Home time is a must* and *Posted loads only*. The Dallas detour and the "wait a day" options disappear, leaving "Atlanta → Kent today".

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
| T-111 | Broken down near Knoxville | Breakdown recovery (see Dashboard) |
| T-112 | Empty in Indianapolis, home in Joliet by Wed | Short regional choice: a paid load straight home vs. detours via Columbus or St. Louis |

## Structure

```
index.html          dispatcher screen
css/app.css
js/engine.js        the engine (pure JS; runs in browser and Node)
js/app.js           UI, map, what-if, booking (localStorage)
data/*.json         simulated feeds (swappable)
tools/generate_data.py   rebuilds /data (seeded, reproducible); calls add_incident.py (T-111 breakdown) and add_extras.py (T-112 + 36 on-schedule trucks)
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

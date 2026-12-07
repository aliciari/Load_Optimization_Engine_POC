# Monifi Dispatch Control Tower — demo (POC)

One screen for the dispatcher: what to book next for each truck, whether every delivery will make its customer window, and what to do when a truck breaks down. Built for a **Maritime reefer carrier**.

It ranks the best plans for each truck by the carrier's **true net profit per truck-day**. Plans use the carrier's **own freight first**: freight bills docked at terminals and pickups waiting at shippers. **US load boards** fill the backhauls home.

All data is **simulated**, but it is shaped like the real feeds: a TruckMate-style TMS export, ELD/telematics, and four US load boards. Swap any JSON file in `/data` and the plans re-rank.

## The carrier

**Fundy Cold Freight (fictional)**, based in Kentville, NS. Terminals in **Kentville, Moncton, Mississauga and Montreal**. Demo clock: **Monday 30 Nov 2026, 07:00 Atlantic time**.

| | |
|---|---|
| Equipment | 53' reefers (one 2-zone multi-temp), 2 dry vans for P&D |
| Capacity | **26 pallet positions** + weight |
| Temperature classes | FROZEN-10, FROZEN-5, FRESH28, FRESH32, FRESH34, DRY. Each reefer zone holds one temperature group, so frozen and fresh can't share a single-temp trailer. Reefers can carry dry freight; dry vans carry DRY only. |
| Own freight | Customer freight bills (FB #, shipper, consignee, commodity, pallets, temperature), **rated per pallet in CAD + 27.5% fuel surcharge**. Docked freight is grouped into **terminal-to-terminal linehauls**. Customer pickups wait at shippers. |
| US load boards | DAT, Truckstop, 123Loadboard, Uber Freight. Rates are in **USD** and converted to CAD (1 USD = C$1.389). The target is backhauls **into Canada**. **US domestic** loads are shown but blocked by cabotage. |
| Currency | All profit is in **CAD**. US loads show US$ with the C$ value. US fuel, taxes and tolls are converted. |
| Operational groups (TMS driver record) | **S-LH-USA**: long haul, Canada + US. **LH-CAN**: long haul, Canada only. **P&D**: local, home the same day. Long-haul drivers don't take local freight (under 250 mi). P&D drivers take only local freight (300 mi or less). |

## Run it

- **GitHub Pages:** Settings → Pages → Deploy from branch → `main` / root.
- **Locally:** run `python3 -m http.server` in the repo, then open http://localhost:8000.
- **Engine only:** `node tests/run.mjs` (or `node tests/run.mjs T-201`).
- **Rebuild the data:** `pip install reverse_geocoder && python3 tools/generate_maritime.py` (also writes `deliveries.json`, the ETA-vs-SLA feed). `tools/generate_data.py` is the legacy US dataset; its routing, fuel and market code is reused.

## Screens

| Screen | What it shows |
|---|---|
| **Dashboard** | **TMS status codes** for the fleet: power units by AVAIL / ASSGN / DEPSHIP / ARRSHIP / ARRCONS / DEPCONS / UNAVAIL, and freight bills by DOCKED / AVAIL / PLANNED. Tasks are grouped into Act now, Today and Watch, each with the truck's status code. Also: the engine-run step log and the fleet map. |
| **Planner** | One truck: its current route, Driver Profile, and 3 options. Each option shows the loads it adds (own freight in C$, US board loads in US$), with temperature and pallets, and the gain vs. the current route. |
| **Freight & boards → Our freight (TMS)** | Linehauls and pickups with every freight bill, and which trucks' plans use them. |
| **Freight & boards → US load boards** | The four boards, filtered by backhauls into Canada, Canada → US, US domestic (cabotage) or all. Rates in USD and CAD, plus broker credit and days to pay. |
| **On time (SLA)** | Every delivery on the road (running trucks, freight on board, plans booked in the demo, rescued loads) against the customer's window from the TMS: ETA from ELD positions and hours of service, **hours to spare**, how the spare time moved over the last 3 hours, and the **cause** of any delay (border wait, weather, driver hours, shipper loading late, reefer temperature) with its source. **Early warnings**: deliveries still on time now that a forecast (weather, border wait forecast, driver hours vs. the trip plan, a falling ETA trend) says will slip, listed by the time the dispatcher must act. Every problem row has **Options to fix**: each option (relay, second driver, reroute, FAST lane, skip a meal stop, new appointment…) is shown with its new ETA, result vs. the window and cost or penalty, and the cheapest one that keeps a 2 h margin is recommended. Choosing one updates the row and is logged on the freight bill. Late and at-risk deliveries also appear as Dashboard tasks, and a **Deliveries on time** tile on the Dashboard opens the view. Last 7 days on-time % vs. the 98% target. |
| **Recovery** | A breakdown's rescue options, ranked by cost to the fleet, with a step log. |

## Demo stories

| Truck | Status | Situation | What it shows |
|---|---|---|---|
| **T-201** | AVAIL | Empty at Kentville, home Fri | **Hero.** Own frozen linehaul Kentville → Mississauga, then the **Buffalo → Kentville Truckstop backhaul** (US$) |
| T-202 | AVAIL | 2-zone multi-temp at Moncton, LH-CAN | Frozen and fresh share the trailer; no US (group and "No US" note) |
| T-203 | DEPCONS | Empty in Mississauga, no passport | Every US backhaul fails the border check; own eastbound freight wins |
| T-204 | DEPCONS | Team, empty in Montreal | US board backhauls into the Maritimes |
| T-205 | ARRSHIP | Loading 14 PLT FRESH34 for Belleville | 12 free positions: fresh partials fit, frozen don't |
| T-206 / T-212 | AVAIL / UNAVAIL | Dry vans, P&D | Local runs only; T-212 available from 10:00 (PTA) |
| T-207 | DEPCONS | Empty in Chelsea, MA | US domestic loads blocked by cabotage; Chelsea → Moncton (Truckstop) pays the way home |
| T-208 | AVAIL | 7 h left this week | A reset at home vs. loads that need hours |
| T-209 | AVAIL | Charlottetown | Island potato pickups and Buffalo backhauls |
| T-210 | DEPSHIP | Loaded to Montreal | Reload options, including Saco → Kentville (123Loadboard) |
| **T-211** | UNAVAIL | **Broken down near Edmundston**, 26 PLT FROZEN-10 due in Montreal | Rescue: power-only truck C$1,813 vs. T-201 C$2,750 vs. T-204 C$3,395 |

There are also **36 on-schedule trucks**, listed with their status code and shown on the map.

## Driver Profile

The header shows the TMS driver record:
- driver ID
- P/Unit
- status
- PTA (planned time available)
- home terminal
- **operational group**, which can be edited and changes the rules

**✨ Read notes** turns the dispatcher's free-text note into suggested constraints, each linked to the words it came from. The reader is rule-based in the demo; in production a language model would read any wording.

**Constraints:**
- trip end and deadline
- available from, max days, loads, stops and empty miles
- passport, FAST card, no border crossings
- minimum rate, max weight, commodities to refuse
- broker credit and days to pay
- regions to avoid

## Engine (js/engine.js)

1. **Screen** loads: equipment, size, temperature, border documents, cabotage, operational group, Driver Profile.
2. **Build** chains of 1–3 loads ending at the truck's trip end. Checks pallet positions, weight, temperature zones, and unloading order.
3. **Simulate** hours of service hour by hour: Canadian rules in Canada, US rules in the US.
4. **Cost in CAD:**
   - fuel and IFTA by jurisdiction
   - tolls
   - driver pay
   - maintenance and tires
   - breakdown reserve
   - reefer time
   - cost of capital
   - customs filing
5. **Rank** by expected net profit per truck-day, and compare each plan to the current route.
6. **Recovery:** re-plan every truck with the rescue built in. Cost to the fleet = lost profit + any late penalty.

## Simplifications

- Linehauls run terminal to terminal. P&D legs after the destination terminal aren't planned; the linehaul gets 72% of the freight-bill revenue.
- No Marine Atlantic ferry (Newfoundland) yet. Postal-code zones are simplified to cities.
- Road miles = sampled path × 1.20.

## Build order

1. ✅ Cost engine, HOS, ranking, Driver Profile, Dashboard, recovery, load boards
2. ✅ Maritime reefer model: pallets, temperatures, CAD + USD, TMS status codes
3. ◻ Live clock: trucks moving, scripted events, re-planning
4. ◻ Risk simulation (Monte Carlo), Marine Atlantic ferry
5. ◻ Integration: TMS read/write, live load board APIs, AI agent actions

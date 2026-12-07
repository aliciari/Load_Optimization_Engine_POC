#!/usr/bin/env python3
"""
Maritime reefer carrier dataset (replaces the original US demo data in /data).

Fundy Cold Freight (fictional) — Kentville, NS. Terminals: Kentville, Moncton, Mississauga, Montreal.
  - Own freight: customer freight bills in pallets and temperature classes, rated per pallet in CAD + fuel surcharge.
    Docked freight at a terminal is grouped into terminal-to-terminal linehauls; customer pickups wait at shippers.
  - US load boards (DAT, Truckstop, 123Loadboard, Uber Freight): US -> Canada backhauls in USD.
    US domestic loads are posted too, but a Canadian carrier can't haul them (cabotage).
  - TMS-style status codes (AVAIL, ASSGN, DEPSHIP, ARRSHIP, ARRCONS, DEPCONS, UNAVAIL; freight DOCKED / AVAIL).
  - Demo clock: Mon 30 Nov 2026, 07:00 Atlantic time.

Reuses routing, fuel/tax and market code from generate_data.py.
Run:  pip install reverse_geocoder  &&  python3 tools/generate_maritime.py
"""
import json, math, random, os, sys, datetime as dt
sys.path.insert(0, os.path.dirname(__file__))
import generate_data as gd

random.seed(11)
OUT = os.path.join(os.path.dirname(__file__), "..", "data")
NOW = dt.datetime(2026, 11, 30, 7, 0)
TZ = "-04:00"
def iso(h): return (NOW + dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:00") + TZ
FX = gd.FX_CAD_USD            # USD per CAD (0.72) -> CAD per USD = 1/FX

# ---------------------------------------------------------------- locations (Maritimes, QC/ON, US Northeast + Midwest)
NEW = [("KEN", "Kentville", "NS", 45.077, -64.496), ("TRU", "Truro", "NS", 45.365, -63.280), ("CHA", "Charlottetown", "PE", 46.238, -63.131),
       ("SYD", "Sydney", "NS", 46.136, -60.194), ("EDM", "Edmundston", "NB", 47.373, -68.325), ("SHY", "Saint-Hyacinthe", "QC", 45.630, -72.957),
       ("BEL", "Belleville", "ON", 44.163, -77.383), ("SAC", "Saco", "ME", 43.501, -70.443), ("TAU", "Taunton", "MA", 41.900, -71.090),
       ("MOO", "Moosic", "PA", 41.353, -75.738)]
for i, n, j, la, lo in NEW:
    gd.L[i] = dict(id=i, name=n, jur=j, lat=la, lon=lo, country=gd.country(j))
KEEP = ["KEN", "TRU", "CHA", "SYD", "EDM", "SHY", "BEL", "SAC", "TAU", "MOO",
        "YQM", "YSJ", "YHZ", "YFC", "YUL", "YQB", "YYZ", "YXU", "YQG",
        "BOS", "PWM", "BGR", "HFD", "ALB", "SYR", "BUF", "EWR", "PHL", "HAR", "PIT", "CLE", "CMH", "DET", "CHI", "IND", "CLT", "RDU", "ATL"]
gd.L = {k: gd.L[k] for k in KEEP}
gd.L["YYZ"]["name"] = "Mississauga"; gd.L["BOS"]["name"] = "Chelsea"
MK_NEW = {"KEN": (1.70, 2.0, 18), "TRU": (1.68, 1.9, 19), "CHA": (1.75, 2.2, 16), "SYD": (1.55, 1.4, 26), "EDM": (1.65, 1.7, 20),
          "SHY": (2.05, 3.6, 10), "BEL": (2.00, 3.2, 12), "SAC": (1.90, 2.8, 13), "TAU": (2.05, 3.4, 10), "MOO": (2.15, 4.0, 9)}
gd.MK.update(MK_NEW)
gd.REEFER_STRONG |= {"BOS", "PHL", "EWR", "TAU", "MOO", "SAC", "ATL"}

TERMINALS = {"KEN": "Kentville terminal (home)", "YQM": "Moncton terminal", "YYZ": "Mississauga terminal", "YUL": "Montreal terminal"}
TEMPS = ["FROZEN-10", "FROZEN-5", "FRESH28", "FRESH32", "FRESH34", "DRY"]
TEMP_GROUP = {"FROZEN-10": "FROZEN", "FROZEN-5": "FROZEN", "FRESH28": "CHILL", "FRESH32": "COOL", "FRESH34": "COOL", "DRY": "COOL"}

def key(a, b): return f"{a}|{b}" if a < b else f"{b}|{a}"

# ---------------------------------------------------------------- routes, fuel, markets
ids = list(gd.L.keys())
routes = {}
for i, a in enumerate(ids):
    for b in ids[i + 1:]:
        routes[key(a, b)] = gd.build_route(a, b)
gd.markets_cache = gd.markets()
markets = {k: v for k, v in gd.markets_cache.items() if k in gd.L}
for k in MK_NEW:
    markets[k]["source"] = "DAT RateView / Loadlink rate index (simulated)"
miles = lambda a, b: 0 if a == b else routes[key(a, b)]["miles"]

# ---------------------------------------------------------------- carrier
CARRIER = {
  "name": "Fundy Cold Freight (fictional)", "home": "KEN", "currency": "CAD",
  "divisions": {"CA": {"name": "Fundy Cold Freight Ltd. (Kentville, NS)", "domicile": "CA", "factoring": {"enabled": False, "cost_of_capital_apr": 8.5},
                       "ace_carrier_code": True, "cbsa_carrier_code": True, "bonded": True}},
  "terminals": TERMINALS,
  "cost_profile": {
    "currency": "CAD",
    "driver_pay_mi": {"solo": 0.92, "team": 1.18, "ca_solo": 0.92},
    "stop_pay": 45, "border_crossing_pay": 60, "detention_pay_h": 32, "detention_free_h": 2, "layover_pay_day": 160,
    "maintenance_tires_mi": 0.29, "breakdown_reserve_mi": 0.07,
    "truck_time_day": {"van": 360, "reefer": 420, "flatbed": 380},
    "mpg": {"van": [7.4, 6.2], "reefer": [7.0, 5.9], "flatbed": [7.3, 6.0]},
    "reefer_unit_gal_h": 0.8, "customs_filing": 45, "home_time_miss_penalty": 600,
    "fuel_strategy": "buy at the cheapest ex-tax jurisdiction on the route; IFTA tax still owed by miles in each state/province",
  },
}
EQUIP = {"reefer": dict(payload_lb=43500, pallets=26, trailer="53' reefer"), "van": dict(payload_lb=45000, pallets=26, trailer="53' dry van")}

def recap(cycle_left, days=7):
    used = 70 - cycle_left; w = [random.uniform(0.6, 1.4) for _ in range(days)]; t = sum(w)
    return [round(used * x / t, 1) for x in w]

def drv(did, name, group, note, cycle, passport=True, fast=True, drive_left=13, window_left=16, rules="CA", pta=None):
    return dict(id=did, name=name, operational_group=group, dispatch_note=note, status="AVAIL",
                planned_time_available=iso(pta) if pta else iso(0),
                hos=dict(drive_left_h=drive_left, window_left_h=window_left, cycle_left_h=cycle, drive_since_break_h=0, ruleset_now=rules,
                         onduty_by_day_h=recap(cycle)),
                credentials=dict(passport=passport, fast_card=fast, twic=False, hazmat=False), home="KEN", home_by=None)

# id, unit, equip, zones, at, tms_status, status text, drivers, onboard, trip_end(city,h,reason), story
FLEET = [
 dict(id="T-201", unit="Volvo VNL #201", equip="reefer", zones=1, at="KEN", tms="AVAIL", status="Empty at the Kentville terminal",
      drivers=[drv("SMACDO", "S. MacDonald", "S-LH-USA", "Home weekends in Kentville, back by Fri 18:00. Has passport and FAST card.", 62)],
      onboard=[], trip=("KEN", 24*4+11, "Home terminal, weekend home time"),
      story="Hero: Kentville → Mississauga with our own frozen freight, then a US backhaul from the load boards to bring the trailer home full."),
 dict(id="T-202", unit="Kenworth T680 #202 (multi-temp)", equip="reefer", zones=2, at="YQM", tms="AVAIL", status="Empty at the Moncton terminal",
      drivers=[drv("LGAUDE", "L. Gaudet", "LH-CAN", "Multi-temp unit. Prefers Quebec runs, back in Moncton Thu. No US.", 55, passport=False, fast=False)],
      onboard=[], trip=("YQM", 24*3+11, "Back at the Moncton terminal"),
      story="Two-zone reefer: frozen and fresh freight can share the trailer. LH-CAN group: Canadian lanes only."),
 dict(id="T-203", unit="Freightliner Cascadia #203", equip="reefer", zones=1, at="YYZ", tms="DEPCONS", status="Just delivered in Mississauga — empty",
      drivers=[drv("RBOUDR", "R. Boudreau", "S-LH-USA", "No passport. Home in Kentville by Thu.", 48, passport=False, fast=False)],
      onboard=[], trip=("KEN", 24*3+11, "Home terminal"),
      story="Needs freight back east. No passport, so every US backhaul fails the border check — our eastbound docked freight is the answer."),
 dict(id="T-204", unit="Volvo VNL #204 (team)", equip="reefer", zones=1, at="YUL", tms="DEPCONS", status="Team, just delivered in Montreal — empty",
      drivers=[drv("ACORMI", "A. Cormier", "S-LH-USA", "Team. Back in Kentville by Thu 18:00.", 60),
               drv("PCORMI", "P. Cormier", "S-LH-USA", "", 64)],
      onboard=[], trip=("KEN", 24*3+11, "Home terminal"),
      story="Team in Montreal: our Montreal → Maritimes freight vs. a quick US backhaul through Albany."),
 dict(id="T-205", unit="International LT #205", equip="reefer", zones=1, at="KEN", tms="ARRSHIP", status="Loading at Kentville — 14 pallets FRESH34 to Belleville",
      drivers=[drv("JLEBLA", "J. LeBlanc", "S-LH-USA", "Won't haul frozen seafood. Back in Kentville by Fri.", 58)],
      onboard=[dict(ref="1A0101734", to="BEL", pallets=14, weight_lb=17500, temp="FRESH34", deliver_open=24+2, deliver_close=24+20, revenue=3290, dwell_h=1.5,
                    note="Island potatoes for Belleville Fresh Market")],
      trip=("KEN", 24*4+11, "Home terminal"),
      story="12 pallet positions free on a FRESH34 trailer: fresh freight fits, frozen doesn't (single-temperature unit)."),
 dict(id="T-206", unit="Freightliner M2 #206", equip="van", zones=0, at="YHZ", tms="AVAIL", status="Empty dry van at Halifax",
      drivers=[drv("KMURPH", "K. Murphy", "P&D", "Working local 12/01-12/04, home nightly.", 40)],
      onboard=[], trip=("YHZ", 24*1+11, "Home nightly (Halifax)"),
      story="P&D driver: local customer pickups only. Dry van can't take reefer freight."),
 dict(id="T-207", unit="Kenworth T680 #207", equip="reefer", zones=1, at="BOS", tms="DEPCONS", status="Just delivered in Chelsea, MA — empty",
      drivers=[drv("TFRASE", "T. Fraser", "S-LH-USA", "Back in Moncton by Wed 18:00.", 50)],
      onboard=[], trip=("YQM", 24*2+11, "Back at the Moncton terminal"),
      story="Canadian truck in Boston: US domestic loads are blocked (cabotage); a US → Maritimes backhaul from the boards pays the way home."),
 dict(id="T-208", unit="Mack Anthem #208", equip="reefer", zones=1, at="YSJ", tms="AVAIL", status="Empty at Saint John — almost out of weekly hours",
      drivers=[drv("NPATEL", "N. Patel", "LH-CAN", "Low on hours, wants the 36-hour reset at home in Kentville.", 7)],
      onboard=[], trip=("KEN", 24*4+11, "Home terminal"),
      story="7 h left on the 70-hour cycle: the reset decides which loads work."),
 dict(id="T-209", unit="Volvo VNL #209", equip="reefer", zones=1, at="CHA", tms="AVAIL", status="Empty in Charlottetown",
      drivers=[drv("ESILVA", "E. Silva", "S-LH-USA", "Posted loads only. Back in Kentville by Fri.", 57)],
      onboard=[], trip=("KEN", 24*4+11, "Home terminal"),
      story="Island potato pickups (FRESH34) waiting at shippers: customer freight to Montreal and Mississauga."),
 dict(id="T-210", unit="Freightliner Cascadia #210", equip="reefer", zones=1, at="YQB", tms="DEPSHIP", status="Loaded — 24 pallets FROZEN-10 seafood to Montreal",
      drivers=[drv("DROY", "D. Roy", "S-LH-USA", "Back in Kentville by Fri.", 45)],
      onboard=[dict(ref="1A0101688", to="YUL", pallets=24, weight_lb=38400, temp="FROZEN-10", deliver_open=6, deliver_close=24+2, revenue=4560, dwell_h=1.5,
                    note="Frozen seafood for Montréal Épicerie DC")],
      trip=("KEN", 24*4+11, "Home terminal"),
      story="Reloads in Montreal: competes with T-204 for the same eastbound freight."),
 dict(id="T-211", unit="Freightliner Cascadia #211", equip="reefer", zones=1, at="EDM", tms="UNAVAIL", status="BROKEN DOWN — TCH 185 near Edmundston, NB", down=True,
      drivers=[drv("WBERGE", "W. Bergeron", "S-LH-USA", "Truck at the Edmundston dealer.", 41)],
      onboard=[dict(ref="1A0101702", to="YUL", pallets=26, weight_lb=41600, temp="FROZEN-10", deliver_open=24+0, deliver_close=24+12, revenue=4940, dwell_h=1.5,
                    note="Frozen seafood for Montréal Épicerie DC — must arrive by Tue 19:00")],
      trip=("KEN", 24*4+11, "Home terminal"),
      story="Broken down with a full frozen trailer: who can rescue it in time, and at what cost to the fleet?"),
 dict(id="T-212", unit="Freightliner M2 #212", equip="van", zones=0, at="SYD", tms="UNAVAIL", status="Driver off until 10:00 — dry van at Sydney",
      drivers=[drv("GMACNE", "G. MacNeil", "P&D", "Available from 10:00 today. Home in Sydney by Tue 20:00.", 52, pta=3)],
      onboard=[], trip=("SYD", 24*1+13, "Home (Sydney)"),
      story="Regional dry run with a late start: Sydney → Truro customer freight and back."),
]

def fleet_json():
    out = []
    for t in FLEET:
        e = EQUIP[t["equip"]]
        ob = [dict(o, linear_ft=o["pallets"] * 2, deliver_open=iso(o["deliver_open"]), deliver_close=iso(o["deliver_close"])) for o in t["onboard"]]
        rec = dict(id=t["id"], unit=t["unit"], equipment=t["equip"], temp_zones=t["zones"], trailer=e["trailer"] + (" · 2-zone" if t["zones"] == 2 else ""),
                   payload_lb=e["payload_lb"], pallet_positions=e["pallets"], linear_ft=e["pallets"] * 2, division="CA", location=t["at"],
                   heading=gd.L[t["trip"][0]]["name"] + ", " + gd.L[t["trip"][0]]["jur"], status=t["status"], tms_status=t["tms"],
                   team=len(t["drivers"]) > 1, drivers=t["drivers"], onboard=ob, demo_story=t["story"], home_terminal="KEN",
                   telematics=dict(provider=random.choice(["Samsara", "Geotab", "Motive"]), last_ping=iso(-random.uniform(0.02, 0.25)),
                                   fuel_level_pct=random.randint(35, 90), odometer_mi=random.randint(150000, 620000)),
                   trip_end=dict(city=t["trip"][0], by=iso(t["trip"][1]), reason=t["trip"][2]))
        for d in rec["drivers"]:
            d["power_unit"] = t["id"].replace("T-", "")
            d["status"] = "UNAVAIL" if t["tms"] == "UNAVAIL" else ("ASSGN" if t["onboard"] else "AVAIL")
        if t.get("down"):
            rec["down"] = True
            rec["telematics"]["fault_codes"] = ["SPN 3251 FMI 0 — DPF pressure high", "Engine derate active"]
        out.append(rec)
    return out

# ---------------------------------------------------------------- customers (fictional)
SHIPPERS = {
  "KEN": ["Annapolis Valley Poultry", "Valley Orchard Co-op", "Minas Basin Seafoods"],
  "TRU": ["Fundy Dairy Co-op", "Cobequid Meats"], "CHA": ["Island Potato Growers", "Red Soil Farms"], "SYD": ["Cape Breton Seafood Packers"],
  "YHZ": ["Harbourside Seafood", "Atlantic Bakery Supply"], "YQM": ["Acadian Blueberry Packers", "Petitcodiac Frozen Foods", "Maritime Bakery Co."],
  "YSJ": ["Fundy Shore Fish"], "YFC": ["Saint John River Farms"],
  "YYZ": ["GTA Produce Terminal", "Lakeshore Frozen Foods"], "YUL": ["Montréal Fromagerie", "Québec Volaille"], "SHY": ["Montérégie Produits Laitiers"],
}
CONSIGNEES = {"YYZ": ["GTA Food Distributors DC", "Lakeshore Grocery DC", "Peel Cold Storage"], "YUL": ["Montréal Épicerie DC", "Laval Cold Storage"],
              "BEL": ["Belleville Fresh Market"], "SHY": ["Montérégie Cold Storage"], "YQB": ["Capitale Alimentation DC"], "YXU": ["Forest City Foods"],
              "YQM": ["Moncton Grocery DC"], "KEN": ["Valley Food Service"], "YHZ": ["Halifax Grocery DC"], "TRU": ["Central NS Distribution"]}
COMMODITY = {"FROZEN-10": ["Frozen seafood", "Frozen blueberries", "Frozen fries"], "FROZEN-5": ["Ice cream", "Frozen dough"],
             "FRESH28": ["Fresh poultry", "Fresh meat"], "FRESH32": ["Dairy", "Cheese"], "FRESH34": ["Potatoes", "Apples", "Fresh produce"],
             "DRY": ["Bakery supplies", "Packaging", "Canned goods"]}
WT_PER_PLT = {"FROZEN-10": 1600, "FROZEN-5": 1200, "FRESH28": 1500, "FRESH32": 1450, "FRESH34": 1250, "DRY": 1100}

def per_pallet(mi):    # CAD per pallet by distance band (rate sheet "FCF REEFER LTL FAK")
    return 62 if mi < 150 else 95 if mi < 350 else 140 if mi < 700 else 175 if mi < 1100 else 205
FSC_PCT = 27.5          # fuel surcharge program, % of linehaul

FB_SEQ = [101800]
def fb_id():
    FB_SEQ[0] += 1
    return f"1A0{FB_SEQ[0]}"

freight_bills = []
def add_fb(origin, dest, temp, pallets, status, pickup_h, win, deliver_slack=24, at_terminal=None):
    mi = miles(origin, dest)
    ppl = per_pallet(mi)
    lh = pallets * ppl
    fsc = round(lh * FSC_PCT / 100, 2)
    transit = (mi / 500.0) * 24 + 4 if mi > 450 else mi / 45.0 + 3
    fb = dict(id=fb_id(), shipper=random.choice(SHIPPERS.get(origin, ["Maritime shipper"])), shipper_city=origin,
              consignee=random.choice(CONSIGNEES.get(dest, ["Consignee DC"])), consignee_city=dest, temp=temp,
              commodity=random.choice(COMMODITY[temp]), pallets=pallets, weight_lb=pallets * WT_PER_PLT[temp] + random.randint(-300, 300),
              status=status, at=at_terminal or origin,
              pickup_by=iso(pickup_h), pickup_by_end=iso(pickup_h + win),
              deliver_by=iso(pickup_h + win + transit + deliver_slack), currency="CAD",
              rating=dict(rate_sheet="FCF REEFER LTL FAK" if temp != "DRY" else "FCF DRY LTL FAK", basis="per pallet", rate_per_pallet=ppl,
                          linehaul=lh, fsc_program="FCF-FSC", fsc_pct=FSC_PCT, fsc=fsc, total=round(lh + fsc, 2)))
    freight_bills.append(fb)
    return fb

loads = []
LID = [2000]
BROKERS = [("Patriot Freight Brokerage", 92, 28), ("Keystone Reefer Logistics", 86, 33), ("Cape Ann Logistics", 90, 30),
           ("Garden State Freight", 81, 40), ("Hudson Valley Brokers", 88, 31), ("Liberty Cold Chain", 94, 25),
           ("Great Lakes Load Partners", 84, 36), ("Uber Freight", 96, 7)]

def add_load(**kw):
    loads.append(kw); return kw

def transit_h(mi): return (mi / 500.0) * 24 + 4 if mi > 450 else mi / 45.0 + 3

# --- 1) docked freight at terminals -> linehaul consolidations (terminal to terminal)
def docked(terminal, dest_term, final_dests, temps, n, pallet_range, pick_h):
    out = []
    for _ in range(n):
        dest = random.choice(final_dests)
        fb = add_fb(random.choice([c for c in SHIPPERS if c in ("KEN", "TRU", "CHA", "YHZ", "YQM", "YSJ", "SYD")] if terminal in ("KEN", "YQM") else [terminal]),
                    dest, random.choice(temps), random.randint(*pallet_range), "DOCKED", pick_h, 30, deliver_slack=random.choice([20, 30, 40]), at_terminal=terminal)
        fb["linehaul"] = f"{terminal}→{dest_term}"
        out.append(fb)
    return out

def consolidate(terminal, dest_term, fbs, pick_h, tag):
    # pack docked freight bills into trailers: same temperature group, <= 26 pallets, <= 43,500 lb
    by_group = {}
    for fb in fbs: by_group.setdefault(TEMP_GROUP[fb["temp"]], []).append(fb)
    n = 0
    for g, lst in by_group.items():
        lst.sort(key=lambda x: -x["pallets"])
        bins = []
        for fb in lst:
            for b in bins:
                if sum(x["pallets"] for x in b) + fb["pallets"] <= 26 and sum(x["weight_lb"] for x in b) + fb["weight_lb"] <= 43000:
                    b.append(fb); break
            else: bins.append([fb])
        for b in bins:
            n += 1
            mi = miles(terminal, dest_term)
            pal = sum(x["pallets"] for x in b); wt = sum(x["weight_lb"] for x in b)
            coldest = min((x["temp"] for x in b), key=lambda t: TEMPS.index(t))
            rev = round(sum(x["rating"]["total"] for x in b) * 0.72, 0)    # linehaul share of the freight bills (P&D legs earn the rest)
            due = min(dt.datetime.fromisoformat(x["deliver_by"]) for x in b)
            due_h = (due.replace(tzinfo=None) - NOW).total_seconds() / 3600 - 10   # must reach the destination terminal ~10 h before final delivery
            lid = f"LH-{terminal}-{dest_term}-{tag}{n}"
            for x in b: x["consolidation"] = lid
            add_load(id=lid, kind="linehaul", origin=terminal, destination=dest_term, equipment="reefer" if g != "COOL" or any(x["temp"] != "DRY" for x in b) else "van",
                     temp=coldest, temp_group=g, pallets=pal, linear_ft=pal * 2, weight_lb=wt, partial=pal < 22,
                     pickup_open=iso(pick_h), pickup_close=iso(pick_h + 30), deliver_open=iso(pick_h + transit_h(mi) * 0.6), deliver_close=iso(max(due_h, pick_h + transit_h(mi) + 6)),
                     rate=rev, currency="CAD", posted_miles=mi, commodity=f"{len(b)} freight bills · {', '.join(sorted({x['commodity'] for x in b}))[:60]}",
                     shipper_dwell_h=1.0, receiver_dwell_h=1.0, source="Own freight", status="DOCKED", fbs=[x["id"] for x in b],
                     broker=dict(name="Own customers", credit_score=100, days_to_pay=30), cross_border=False, posted_at=iso(-6),
                     rating_note=f"{pal} PLT · {len(b)} FBs · per-pallet rates + {FSC_PCT}% FSC · linehaul share 72%")

# Kentville -> Mississauga: frozen + fresh; Kentville -> Montreal; Moncton -> Montreal / Mississauga; Mississauga -> Moncton/Kentville (eastbound); Montreal -> Moncton/Kentville
consolidate("KEN", "YYZ", docked("KEN", "YYZ", ["YYZ", "YXU", "BEL"], ["FROZEN-10", "FROZEN-5"], 5, (3, 8), 1), 1, "F")
consolidate("KEN", "YYZ", docked("KEN", "YYZ", ["YYZ", "BEL"], ["FRESH34", "FRESH32"], 4, (3, 7), 2), 2, "C")
consolidate("KEN", "YUL", docked("KEN", "YUL", ["YUL", "SHY", "YQB"], ["FROZEN-10", "FRESH28"], 5, (2, 6), 3), 3, "M")
consolidate("YQM", "YUL", docked("YQM", "YUL", ["YUL", "SHY"], ["FROZEN-10", "FRESH34", "DRY"], 6, (2, 6), 1), 1, "X")
consolidate("YQM", "YYZ", docked("YQM", "YYZ", ["YYZ", "YXU"], ["FROZEN-5", "FROZEN-10"], 3, (4, 8), 4), 4, "F")
consolidate("YYZ", "YQM", docked("YYZ", "YQM", ["YQM", "YHZ", "KEN"], ["FRESH32", "FRESH34", "DRY"], 5, (3, 7), 2), 2, "E")
consolidate("YYZ", "KEN", docked("YYZ", "KEN", ["KEN", "YHZ"], ["FROZEN-10", "FROZEN-5"], 3, (4, 8), 6), 6, "E")
consolidate("YUL", "YQM", docked("YUL", "YQM", ["YQM", "YSJ"], ["FRESH32", "DRY"], 2, (3, 5), 8), 8, "E")

# --- 2) customer pickups waiting at shippers (AVAIL) — direct loads, rated per pallet
def pickup(o, d, temp, pallets, pick_h, win=6, slack=24):
    fb = add_fb(o, d, temp, pallets, "AVAIL", pick_h, win, deliver_slack=slack)
    mi = miles(o, d)
    add_load(id=fb["id"], kind="customer", origin=o, destination=d, equipment="van" if temp == "DRY" else "reefer", temp=temp, temp_group=TEMP_GROUP[temp],
             pallets=pallets, linear_ft=pallets * 2, weight_lb=fb["weight_lb"], partial=pallets < 22,
             pickup_open=fb["pickup_by"], pickup_close=fb["pickup_by_end"], deliver_open=iso(pick_h + transit_h(mi) * 0.6), deliver_close=fb["deliver_by"],
             rate=fb["rating"]["total"], currency="CAD", posted_miles=mi, commodity=fb["commodity"], shipper=fb["shipper"], consignee=fb["consignee"],
             shipper_dwell_h=1.0 if pallets < 22 else 1.5, receiver_dwell_h=1.0 if pallets < 22 else 1.5, source="Own freight", status="AVAIL", fbs=[fb["id"]],
             broker=dict(name=fb["shipper"], credit_score=95, days_to_pay=30), cross_border=False, posted_at=iso(-4),
             rating_note=f"{pallets} PLT × C${fb['rating']['rate_per_pallet']} + {FSC_PCT}% FSC")

pickup("CHA", "YUL", "FRESH34", 26, 1, 6)
pickup("CHA", "YYZ", "FRESH34", 22, 3, 6)
pickup("CHA", "YQM", "FRESH34", 12, 2, 6)
pickup("TRU", "KEN", "FRESH32", 8, 2, 6)
pickup("TRU", "YHZ", "DRY", 10, 1, 8)
pickup("SYD", "TRU", "DRY", 14, 4, 6)
pickup("SYD", "YHZ", "DRY", 10, 5, 6)
pickup("YHZ", "TRU", "DRY", 8, 2, 6)
pickup("YHZ", "KEN", "DRY", 6, 3, 6)
pickup("YSJ", "YUL", "FROZEN-10", 20, 3, 8)
pickup("YSJ", "YQM", "FROZEN-10", 8, 2, 6)
pickup("KEN", "BEL", "FRESH34", 10, 2, 8)
pickup("KEN", "YUL", "FROZEN-10", 6, 3, 8)
pickup("YQM", "SHY", "FRESH32", 9, 4, 8)
pickup("YFC", "YQM", "FRESH34", 10, 3, 6)

# --- 3) US load boards (USD): US -> Maritimes/Quebec/Ontario backhauls + US domestic (blocked by cabotage for this carrier)
def board(o, d, temp, pallets, pick_h, win, rpm_usd, board_name, note=None, status="POSTED", forecast=None, slack=20):
    LID[0] += 1
    mi = miles(o, d)
    br = random.choice([b for b in BROKERS if (b[0] == "Uber Freight") == (board_name == "Uber Freight")])
    wt = pallets * WT_PER_PLT[temp] + random.randint(-400, 400)
    rec = add_load(id=f"L-{LID[0]}", kind="board", origin=o, destination=d, equipment="van" if temp == "DRY" else "reefer", temp=temp, temp_group=TEMP_GROUP[temp],
                   pallets=pallets, linear_ft=pallets * 2, weight_lb=wt, partial=pallets < 22,
                   pickup_open=iso(pick_h), pickup_close=iso(pick_h + win), deliver_open=iso(pick_h + transit_h(mi) * 0.6),
                   deliver_close=iso(pick_h + win + transit_h(mi) + slack), rate=int(round(rpm_usd * mi / 5) * 5), currency="USD", posted_miles=mi,
                   commodity=random.choice(COMMODITY[temp]), shipper_dwell_h=1.5 if pallets >= 22 else 1.0, receiver_dwell_h=1.5 if pallets >= 22 else 1.0,
                   source=board_name, status=status, broker=dict(name=br[0], credit_score=br[1], days_to_pay=br[2]),
                   cross_border=gd.L[o]["country"] != gd.L[d]["country"], posted_at=iso(-random.uniform(0.2, 8)))
    if rec["cross_border"]:
        rec["customs"] = dict(direction="into Canada" if gd.L[d]["country"] == "CA" else "into US",
                              manifest="ACI eManifest (CBSA)" if gd.L[d]["country"] == "CA" else "ACE eManifest (CBP)",
                              shipper_customs_broker="PARS" if gd.L[d]["country"] == "CA" else "PAPS")
    if note: rec["note"] = note
    if forecast: rec["forecast"] = forecast
    return rec

# backhauls into Canada (the stars)
board("BUF", "YQM", "FRESH34", 26, 24+10, 10, 3.05, "DAT", "US produce to Moncton — classic Maritime backhaul")
board("BUF", "KEN", "FROZEN-10", 24, 24+8, 12, 3.15, "Truckstop")
board("PHL", "YQM", "FRESH34", 26, 24+4, 10, 2.95, "DAT", "Philadelphia produce terminal to Moncton")
board("MOO", "YHZ", "FROZEN-5", 22, 24+8, 10, 2.95, "123Loadboard")
board("EWR", "YUL", "FRESH32", 20, 24+6, 8, 2.65, "Uber Freight")
board("ALB", "YQM", "FRESH34", 26, 24+2, 10, 3.10, "DAT", "Albany to Moncton, on the way home from Montreal")
board("ALB", "KEN", "DRY", 18, 24+6, 10, 2.55, "Truckstop")
board("SYR", "YQM", "FROZEN-10", 24, 24+12, 10, 2.95, "123Loadboard")
board("BOS", "YHZ", "FROZEN-10", 26, 10, 8, 3.35, "DAT", "Chelsea, MA seafood to Halifax")
board("BOS", "YQM", "FRESH34", 24, 6, 8, 3.25, "Truckstop")
board("SAC", "KEN", "FROZEN-10", 20, 14, 10, 3.40, "123Loadboard", "Saco, ME frozen to Kentville")
board("TAU", "YQM", "FRESH32", 22, 24+2, 10, 3.20, "Uber Freight")
board("PWM", "YSJ", "FRESH34", 12, 24+4, 10, 3.10, "DAT")
board("MOO", "KEN", "FRESH34", 22, 48+2, 12, 3.05, "Truckstop", "Moosic, PA produce to Kentville")
board("HFD", "YQM", "FROZEN-5", 26, 24+3, 10, 3.05, "Truckstop")
board("DET", "YYZ", "FRESH34", 26, 24+2, 8, 2.95, "DAT")
board("CLE", "YYZ", "FROZEN-10", 22, 24+5, 8, 2.80, "123Loadboard")
board("PIT", "YUL", "FRESH32", 20, 24+10, 10, 2.55, "Truckstop")
board("CMH", "YYZ", "DRY", 24, 24+6, 8, 2.60, "Uber Freight")
board("PHL", "YQM", "FRESH34", 26, 48+4, 10, 2.95, "DAT", "Not posted yet — expected Wednesday", status="forecast",
      forecast=dict(confidence=0.6, basis="DAT 7-day forecast: Philadelphia reefer outbound firming", fallback_rpm=2.40))
# outbound to the US (from Canada) — some cross-border runs
board("YYZ", "BUF", "FRESH34", 26, 6, 8, 3.20, "DAT")
board("YUL", "ALB", "FROZEN-10", 22, 24+2, 8, 3.10, "Truckstop")
board("YQM", "BOS", "FROZEN-10", 26, 4, 8, 2.40, "DAT", "Moncton blueberries to Chelsea, MA")
# US domestic — posted on the boards, but cabotage blocks a Canadian carrier
for o, d, t, p, h, r, b in [("BOS", "EWR", "FRESH34", 26, 8, 2.60, "DAT"), ("BOS", "PHL", "FROZEN-10", 24, 10, 2.55, "Truckstop"),
                            ("BUF", "PHL", "FRESH32", 26, 24+4, 2.40, "DAT"), ("ALB", "BOS", "FRESH34", 20, 24+2, 2.90, "123Loadboard"),
                            ("PHL", "BOS", "FROZEN-10", 26, 24+2, 2.70, "Uber Freight"), ("TAU", "HFD", "FRESH34", 14, 12, 3.40, "DAT"),
                            ("CHI", "CMH", "FROZEN-10", 26, 6, 2.50, "Truckstop"), ("ATL", "CLT", "FRESH34", 24, 8, 2.80, "DAT"),
                            ("EWR", "BOS", "DRY", 22, 12, 2.70, "123Loadboard"), ("PWM", "BOS", "FROZEN-10", 18, 10, 3.00, "DAT")]:
    board(o, d, t, p, h, 8, r, b, "US domestic — cabotage for a Canadian carrier")
# background board traffic
US = [c for c in gd.L if gd.L[c]["country"] == "US"]; CA = [c for c in gd.L if gd.L[c]["country"] == "CA"]
for _ in range(70):
    if random.random() < 0.55: o = random.choice(US); d = random.choice(CA if random.random() < 0.6 else [c for c in US if c != o])
    else: o = random.choice(US); d = random.choice([c for c in US if c != o])
    if o == d or miles(o, d) < 120: continue
    t = random.choice(TEMPS); p = random.choice([10, 14, 18, 22, 24, 26, 26])
    board(o, d, t, p, random.choice([2, 6, 10, 24+2, 24+8, 48+4]), random.choice([6, 8, 10]), round(random.uniform(2.2, 3.1), 2),
          random.choice(["DAT", "DAT", "Truckstop", "123Loadboard", "Uber Freight"]))

# ---------------------------------------------------------------- incident (T-211)
INCIDENT = {"incidents": [{
  "id": "INC-2026-1130-01", "type": "breakdown", "truck": "T-211", "city": "EDM", "reported_at": iso(-0.4), "source": "Samsara fault alert + driver call",
  "summary": "Engine derate, tractor towed to the dealer — reefer trailer running fine",
  "detail": "DPF failure (SPN 3251). The Edmundston dealer can't start the repair until Wednesday. The loaded reefer trailer is at the Irving truck stop on TCH 185, reefer unit holding -10°F.",
  "load": {"ref": "1A0101702", "origin": "EDM", "destination": "YUL", "pallets": 26, "weight_lb": 41600, "temp": "FROZEN-10", "commodity": "Frozen seafood",
           "deliver_open": iso(24+0), "deliver_close": iso(24+12), "revenue": 4940, "currency": "CAD", "customer": "Montréal Épicerie DC",
           "late_penalty": 900, "missed_penalty": 3500, "note": "Retail replenishment — chargeback if late, lane at risk if missed"},
  "trailer_swap_h": 0.75,
  "outside_options": [
    {"id": "POWER_ONLY", "name": "Hire a power-only truck", "provider": "Loadlink power-only partner (simulated quote)", "rate_mi": 4.40, "min": 950, "dispatch_fee": 150, "eta_h": 6.0, "reliability": 0.9},
    {"id": "DEALER", "name": "Wait for the dealer repair", "provider": "Edmundston truck dealer (simulated)", "repair_ready_h": 24*2+8, "cost": 4200, "tow": 900, "reliability": 0.75},
    {"id": "MOBILE", "name": "Mobile mechanic on site", "provider": "Roadside network (simulated)", "eta_h": 5.0, "repair_h": 6.0, "success_prob": 0.3, "cost": 1600, "reliability": 0.3}]}]}

# ---------------------------------------------------------------- on-schedule trucks (fleet list only)
def on_schedule():
    rnd = random.Random(7)
    cities = [c for c in gd.L if gd.L[c]["country"] == "CA"] + ["BOS", "BUF", "ALB", "PHL", "EWR", "PWM", "HFD", "SYR", "SAC", "TAU", "MOO"]
    nm = lambda c: f"{gd.L[c]['name'].split(' (')[0]}, {gd.L[c]['jur']}"
    kinds = [("DEPSHIP", "Loaded, en route", 13), ("ARRSHIP", "At shipper, loading", 5), ("ARRCONS", "At consignee, unloading", 5),
             ("DEPCONS", "Departed consignee", 3), ("ASSGN", "Assigned — next trip planned", 4), ("UNAVAIL", "In the shop — PM service", 2), ("UNAVAIL", "Home time", 4)]
    names = ["J. Arsenault", "P. Comeau", "D. Chiasson", "A. Doucet", "K. Hebert", "L. Martin", "S. Gagnon", "R. Singh", "T. Brown", "M. Landry", "E. Wilson",
             "F. Dubois", "G. Murphy", "H. Kim", "I. Petrov", "J. Fraser", "K. Ali", "L. Bergeron", "M. Clark", "N. Poirier", "O. Reyes", "P. Leblanc", "Q. Hughes",
             "R. Adams", "S. Cormier", "T. Garcia", "U. Okoro", "V. Silva", "W. Scott", "X. Tran", "Y. Roy", "Z. Evans", "A. Boudreau", "B. Fischer", "C. MacLean", "D. Theriault"]
    out, i = [], 0
    for code, label, n in kinds:
        for _ in range(n):
            i += 1
            o = rnd.choice(cities)
            near = [c for c in cities if c != o and 150 <= miles(o, c) <= 900 and "CA" in (gd.L[o]["country"], gd.L[c]["country"])]  # no US domestic (cabotage)
            d = rnd.choice(near)
            mi = miles(o, d)
            if code == "DEPSHIP": eta = mi / 48.0 * rnd.uniform(0.25, 0.9) + (10 if mi > 550 else 0); st = f"{label} · {nm(o)} → {nm(d)}"; det = f"ETA {iso(eta)} · on time"
            elif code in ("ARRSHIP", "ARRCONS"): eta = rnd.uniform(0.5, 3); st = f"{label} · {nm(o)}"; det = f"Ready about {iso(eta)}"; d = o
            elif code == "DEPCONS": eta = rnd.uniform(2, 8); st = f"{label} · {nm(o)} → {nm(d)}"; det = f"Next pickup {iso(eta)}"
            elif code == "ASSGN": eta = rnd.uniform(3, 20); st = f"{label} · {nm(o)} → {nm(d)}"; det = f"Departs {iso(eta)}"
            else: eta = rnd.uniform(8, 50); st = f"{label} · {nm(o)}"; det = f"Available {iso(eta)}"; d = o
            out.append(dict(id=f"T-{212 + i}", equipment=rnd.choice(["reefer", "reefer", "reefer", "van"]), location=o, destination=d, kind=code.lower(),
                            tms_status=code, status=st, detail=det, next_event=iso(eta), driver=names[(i - 1) % len(names)], division="CA"))
    return out


# ---------------------------------------------------------------- deliveries in progress vs. customer SLA (ELD ETA pings + seeded delays)
CUSTOMERS = ["Valley Fresh Packers", "Northumberland Seafoods", "Acadian Bakeries", "Tidewater Produce", "Harbour Ice Cream Co.", "Maritime Meats",
             "Ridgeline Grocers DC", "Bay Lobster Co.", "Great Lakes Foodservice", "Atlantic Grocery DC", "Riverview Dairy", "Glooscap Orchards",
             "Saint-Laurent Distribution", "Lakeshore Cold Storage", "Fundy Farms Co-op", "Seaside Frozen Foods"]
COMMOD = {"FROZEN-10": ["Frozen seafood", "Frozen fries", "Frozen blueberries"], "FROZEN-5": ["Ice cream"], "FRESH34": ["Potatoes", "Apples", "Fresh produce"],
          "FRESH32": ["Fresh meat", "Dairy"], "FRESH28": ["Fresh fish"], "DRY": ["Dry groceries", "Packaging"]}
def deliveries(sched, routes=None):
    XN = {'HOULTON': 'Houlton–Woodstock', 'PEACE': 'the Peace Bridge', 'BLUEWATER': 'the Blue Water Bridge', 'CALAIS': 'St. Stephen–Calais', 'AMBASSADOR': 'the Ambassador Bridge', 'CHAMPLAIN': 'Lacolle–Champlain'}
    def xing(o, d):
        rt = (routes or {}).get(f'{o}|{d}') or (routes or {}).get(f'{d}|{o}') or {}
        return XN.get(rt.get('crossing'), None)
    rnd = random.Random(23)
    H = lambda s: (dt.datetime.fromisoformat(s[:19]) - NOW).total_seconds() / 3600
    ca = lambda c: gd.L[c]["country"] == "CA"
    jur = lambda c: gd.L[c]["jur"]
    rows, fbn = [], [1501]
    def fb():
        fbn[0] += rnd.randint(1, 4); return f"1A010{fbn[0]}"
    def base(x, o, d, eta, slack, width=None, temp=None):
        temp = temp or (rnd.choice(["FROZEN-10", "FROZEN-10", "FRESH34", "FRESH32", "FROZEN-5"]) if x["equipment"] == "reefer" else "DRY")
        close = eta + slack; opn = close - (width or rnd.choice([2, 4, 6, 8]))
        shipper, consignee = rnd.sample(CUSTOMERS, 2)
        return dict(fb=fb(), truck=x["id"], driver=x["driver"], tms_status=x["tms_status"], equipment=x["equipment"], origin=o, destination=d,
                    shipper=shipper, consignee=consignee, commodity=rnd.choice(COMMOD[temp]), temp=temp, pallets=rnd.choice([18, 22, 24, 26]),
                    sla=dict(type="appointment" if close - opn <= 2 else "delivery window", open=iso(opn), close=iso(close)),
                    eta=iso(eta), pings=[], cause=None)
    def pings(r, etas):  # ETA as computed at earlier ELD pings (hours offsets -3..0)
        r["pings"] = [dict(at=iso(t), eta=iso(e)) for t, e in zip([-3, -2, -1, 0], etas)]
    dep = [x for x in sched if x["tms_status"] == "DEPSHIP"]
    used = set()
    def pick(f):
        for x in dep:
            if x["id"] not in used and f(x): used.add(x["id"]); return x
    seeded = []
    x = pick(lambda x: ca(x["location"]) != ca(x["destination"]))
    if x:  # border backup
        e0 = max(2.5, H(x["next_event"])); d = 2.3
        r = base(x, x["location"], x["destination"], e0 + d, 0.8); pings(r, [e0, e0 + 0.2, e0 + 1.4, e0 + d])
        cr = xing(x["location"], x["destination"]) or "St. Stephen–Calais"
        r["cause"] = dict(type="border", text=f"Commercial wait at {cr}: 2 h 40 min (normally 25 min), lanes reduced", source="CBSA border wait times", since=iso(-1.3))
        seeded.append(r)
    x = pick(lambda x: (jur(x["location"]) == "NS") != (jur(x["destination"]) == "NS"))
    if x:  # snow on the Cobequid Pass
        e0 = max(2.0, H(x["next_event"])); d = 1.7
        r = base(x, x["location"], x["destination"], e0 + d, -0.6, width=2); pings(r, [e0, e0 + 0.1, e0 + 0.9, e0 + d])
        r["cause"] = dict(type="weather", text="Snow squall warning on the Cobequid Pass (Hwy 104): traffic at 60 km/h", source="Environment Canada alert + 511 Nova Scotia", since=iso(-1.6))
        seeded.append(r)
    x = pick(lambda x: H(x["next_event"]) > 9)
    if x:  # driver out of hours before the delivery
        e0 = H(x["next_event"]); d = 9.2
        r = base(x, x["location"], x["destination"], e0 + d, -3.4, width=2); pings(r, [e0, e0, e0 + 0.3, e0 + d])
        r["cause"] = dict(type="hours", text="Driver runs out of driving hours 50 min short of the consignee: 10 h off duty first", source="ELD hours of service (Samsara)", since=iso(-0.5))
        seeded.append(r)
    x = pick(lambda x: x["equipment"] == "reefer")
    if x:  # reefer temperature drifting
        e0 = max(1.5, H(x["next_event"]))
        r = base(x, x["location"], x["destination"], e0, 5.5, temp="FROZEN-10"); pings(r, [e0] * 4)
        r["cause"] = dict(type="temperature", text="Return air −4 °F vs. set point −10 °F for 35 min", source="Reefer telematics (Samsara)", since=iso(-0.6))
        seeded.append(r)
    for x in dep:
        if x["id"] in used: continue
        e = max(0.8, H(x["next_event"]))
        r = base(x, x["location"], x["destination"], e, rnd.uniform(2.5, 12)); pings(r, [e + rnd.choice([0, 0, -0.1, 0.1]) for _ in range(3)] + [e]); rows.append(r)
    for x in sched:
        if x["tms_status"] == "ARRSHIP":  # loading now, delivery later
            near = [c for c in gd.L if c != x["location"] and 150 <= miles(x["location"], c) <= 700 and gd.L[c]["country"] == "CA"]
            d = rnd.choice(near); ready = H(x["next_event"])
            e = ready + miles(x["location"], d) / 48 + (10 if miles(x["location"], d) > 550 else 0)
            if not any(s["cause"] and s["cause"]["type"] == "shipper" for s in seeded):
                r = base(x, x["location"], d, e + 2.25, 1.1); pings(r, [e, e + 0.75, e + 1.5, e + 2.25])
                r["cause"] = dict(type="shipper", text="Shipper loading 2 h 15 min late: dock door not ready; detention from 09:00", source="Driver check-in + ELD geofence dwell", since=iso(-2))
                seeded.append(r); continue
            r = base(x, x["location"], d, e, rnd.uniform(3, 10)); pings(r, [e] * 4); rows.append(r)
        elif x["tms_status"] == "ASSGN":
            dep_h = H(x["next_event"]); mi = miles(x["location"], x["destination"])
            e = dep_h + mi / 48 + (10 if mi > 550 else 0)
            r = base(x, x["location"], x["destination"], e, rnd.uniform(4, 12)); pings(r, [e] * 4); r["planned"] = True; rows.append(r)
        elif x["tms_status"] == "ARRCONS":
            arr = -rnd.uniform(0.3, 1.5)
            r = base(x, None, x["location"], arr, rnd.uniform(1, 4)); r["origin"] = None; r["arrived"] = iso(arr); pings(r, [arr] * 4); rows.append(r)

    # ---- early warnings: deliveries still on time now, but a forecast says they will slip (seen hours ahead)
    def setwin(r, eta, slack, width=4):
        close = eta + slack; r["sla"] = dict(type="appointment" if width <= 2 else "delivery window", open=iso(close - width), close=iso(close))
    uses = set()
    def cand(f):
        for r in rows:
            if r["fb"] in uses or r.get("arrived") or not r["origin"]: continue
            if f(r): uses.add(r["fb"]); return r
    J = lambda r: {jur(r["origin"]), jur(r["destination"])}
    xb = lambda r: ca(r["origin"]) != ca(r["destination"])
    r = cand(lambda r: not xb(r) and J(r) & {"NB", "QC"} and H(r["eta"]) > 7)
    if r:
        e = H(r["eta"]); setwin(r, e, 2.6, 2); hit = min(e - 2, 8.5)
        r["forecast"] = dict(type="weather", text=f"Freezing rain forecast on the TransCanada (Hwy 2) north of Fredericton from {iso(hit)[11:16]}: expect 50–60 km/h for about 3 h",
                             source="Environment Canada forecast, issued 05:30", hits_at=iso(hit), eta_if=iso(e + 3.3), act_by=iso(hit - 1.5), confidence=0.8)
        r["options"] = [
            dict(id="none", label="Do nothing", detail="Drive through the freezing rain", eta=iso(e + 3.3), cost=350, cost_note="late chargeback"),
            dict(id="early", label="Skip the planned 1 h meal stop (the required 30-min break stays)", detail="Gets through Fredericton before the worst of it", eta=iso(e + 1.6), cost=0),
            dict(id="appt", label="Move the appointment 3 h later — ask now, with 7 h notice", detail="Consignee usually accepts with same-day notice", eta=iso(e + 3.3), close=iso(e + 2.6 + 3), cost=0, needs="consignee agrees"),
        ]
    r = cand(lambda r: xb(r) and H(r["eta"]) > 4)
    if r:
        e = H(r["eta"]); setwin(r, e, 1.9 + 0.6, 4); hit = max(1.5, e - 3)
        cr = xing(r["origin"], r["destination"]) or "the border"
        r["forecast"] = dict(type="border", text=f"Commercial wait at {cr} forecast 2 h 10 min when the truck gets there ({iso(hit)[11:16]})",
                             source="CBSA wait times: live trend + same hour on the last 8 Mondays", hits_at=iso(hit), eta_if=iso(e + 1.9), act_by=iso(hit - 0.5), confidence=0.7)
        r["options"] = [
            dict(id="none", label="Do nothing", detail="Wait in the regular commercial lane", eta=iso(e + 1.9), cost=0, cost_note="arrives with 36 min to spare — little margin"),
            dict(id="fast", label="Use the FAST lane — driver has a FAST card, carrier is FAST-approved", detail="FAST lane wait forecast 20 min", eta=iso(e + 0.35), cost=0),
            dict(id="pars", label="Re-file ACI eManifest now with PARS pre-clearance", detail="Cuts the chance of a secondary inspection", eta=iso(e + 1.5), cost=45),
        ]
    r = cand(lambda r: r.get("planned") and H(r["eta"]) > 14)
    if r:
        e = H(r["eta"]); setwin(r, e, 3.2, 2); hit = e - 1.2
        r["forecast"] = dict(type="hours", text="Planned trip needs 14 h 40 min of driving; the driver has 13 h left — he must stop for 10 h about 1 h 10 min short",
                             source="ELD hours of service vs. the trip plan", hits_at=iso(hit), eta_if=iso(e + 10.0), act_by=iso(max(1.0, H(r["pings"][0]["at"]) + 4)), confidence=0.95)
        r["options"] = [
            dict(id="none", label="Do nothing", detail="Driver stops 10 h before the consignee", eta=iso(e + 10.0), cost=600, cost_note="missed appointment + re-delivery"),
            dict(id="team", label="Pick up a second driver at the Mississauga terminal, on the way (team the trip)", detail="Drives straight through", eta=iso(e - 0.8), cost=380),
            dict(id="relay", label="Relay at the Mississauga terminal: a rested driver takes over", detail="Adds a 30-min swap", eta=iso(e + 0.5), cost=290),
            dict(id="appt", label="Ask now for a next-morning appointment", detail="Consignee receives from 06:00", eta=iso(e + 10.0), close=iso(e + 3.2 + 10), cost=0, needs="consignee agrees"),
        ]
    r = cand(lambda r: "ON" in J(r) and not xb(r) and not r.get("planned") and H(r["eta"]) > 3) or cand(lambda r: not r.get("planned") and H(r["eta"]) > 3)
    if r:
        e = H(r["eta"]); setwin(r, e + 1.1, 2.4, 4)
        r["eta"] = iso(e + 1.1); r["pings"] = [dict(at=iso(t), eta=iso(e + x)) for t, x in zip([-3, -2, -1, 0], [0, 0.35, 0.7, 1.1])]
        r["forecast"] = dict(type="traffic", text="Spare time falling about 22 min every hour (slow traffic on the 401 through Toronto); at this pace it runs out before delivery" if "ON" in J(r) and not xb(r) else "Spare time falling about 22 min every hour (slow traffic and roadwork on the route); at this pace it runs out before delivery",
                             source="ELD positions: trend of the last 3 hourly ETAs", hits_at=iso(1.0), eta_if=iso(e + 1.1 + 2.9), act_by=iso(1.5), confidence=0.6)
        r["options"] = [
            dict(id="none", label="Do nothing", detail="If the slowdown continues", eta=iso(e + 1.1 + 2.9), cost=350, cost_note="late chargeback"),
            dict(id="407", label="Take Hwy 407 ETR around the slowdown" if "ON" in J(r) and not xb(r) else "Reroute around the slowdown (dispatch-suggested detour)", detail="Toll on the truck's transponder" if "ON" in J(r) and not xb(r) else "+18 mi", eta=iso(e + 1.1 + 0.4), cost=96 if "ON" in J(r) and not xb(r) else 45),
            dict(id="notify", label="Tell the customer now: ETA may slip about 1 h", detail="No change to the trip", eta=iso(e + 1.1 + 2.9), cost=0, cost_note="customer warned early"),
        ]
    # ---- fix options for the delays already showing
    for r in seeded:
        e, c = H(r["eta"]), H(r["sla"]["close"]); t = r["cause"]["type"]
        if t == "border":
            r["options"] = [dict(id="none", label="Do nothing", detail="Stay in line at St. Stephen", eta=iso(e), cost=0, cost_note="48 min of margin, wait still growing"),
                            dict(id="reroute", label="Divert to the Houlton–Woodstock crossing (wait 20 min)", detail="+42 mi", eta=iso(e - 1.5), cost=96),
                            dict(id="appt", label="Ask for a 2 h later appointment", detail="", eta=iso(e), close=iso(c + 2), cost=0, needs="consignee agrees")]
        elif t == "weather":
            r["options"] = [dict(id="none", label="Do nothing", detail="Arrive 36 min after the window closes", eta=iso(e), cost=350, cost_note="late chargeback; may be refused"),
                            dict(id="appt", label="Move the appointment to the 12:00–14:00 slot", detail="Slot is open on the consignee's dock schedule", eta=iso(e), close=iso(c + 2), cost=0, needs="consignee agrees")]
        elif t == "hours":
            r["options"] = [dict(id="none", label="Do nothing", detail="Driver takes 10 h off 50 min short", eta=iso(e), cost=600, cost_note="missed appointment + re-delivery"),
                            dict(id="relay", label="Relay at the Montreal terminal: a rested driver finishes the run", detail="Swap at 21:30", eta=iso(c - 3.5), cost=290),
                            dict(id="appt", label="Ask for a 08:00–10:00 appointment instead", detail="", eta=iso(e), close=iso(e + 1.7), cost=0, needs="consignee agrees")]
        elif t == "shipper":
            r["options"] = [dict(id="none", label="Do nothing", detail="Load when the shipper is ready", eta=iso(e), cost=-150, cost_note="detention billed to the shipper"),
                            dict(id="partial", label="Leave with 14 of 18 pallets now; T-209 brings the other 4 tomorrow", detail="Consignee gets most of it in the window", eta=iso(e - 1.6), cost=180)]
        elif t == "temperature":
            r["options"] = [dict(id="none", label="Keep going and watch it", detail="Unit may recover after a defrost cycle", eta=iso(e), cost=0, cost_note="risk: C$18,000 load claim if it reaches −2 °F"),
                            dict(id="check", label="Stop at the Moncton terminal: mechanic checks the unit", detail="+45 min", eta=iso(e + 0.75), cost=60),
                            dict(id="swap", label="Swap to the spare reefer at Moncton (pre-cooled to −10 °F)", detail="+1 h 20 min", eta=iso(e + 1.33), cost=220)]
    out = seeded + rows
    return dict(as_of=iso(0), source="ETA from ELD positions + hours of service, re-computed every hour; SLA windows from the TMS freight bills",
                deliveries=out,
                last_7_days=dict(delivered=214, on_time=209, target_pct=98.0,
                                 late_by_cause=[dict(cause="Border wait", n=2), dict(cause="Weather", n=1), dict(cause="Shipper loading late", n=1), dict(cause="Breakdown", n=1)]))

# ---------------------------------------------------------------- write
if __name__ == "__main__":
    fleet = dict(carrier=CARRIER, trucks=fleet_json(), on_schedule=on_schedule())
    meta = dict(
        dataset="Fundy Cold Freight — Monday morning, 30 Nov 2026", demo_now=iso(0), timezone="America/Halifax", timezone_note="All times Atlantic (AT)",
        fx_cad_usd=FX, base_currency="CAD", generated_by="tools/generate_maritime.py (seed 11)",
        sources=[
          dict(feed="TMS", provider="Trimble TruckMate-style export (simulated)", file="freight_bills.json", what="customer freight bills: pallets, temperature, rating, status", as_of=iso(-0.2)),
          dict(feed="Deliveries & SLA", provider="ELD ETA pings vs. TMS appointment windows (simulated)", file="deliveries.json", what="freight on the road: ETA, customer window, cause of any delay", as_of=iso(0)),
          dict(feed="Incidents", provider="Telematics fault alerts + driver calls (simulated)", file="incidents.json", what="breakdowns, load at risk, repair and power-only quotes", as_of=iso(-0.4)),
          dict(feed="ELD / telematics", provider="Samsara · Geotab · Motive (simulated)", file="fleet.json", what="positions, HOS clocks, reefer status, freight on board", as_of=iso(-0.1)),
          dict(feed="Load boards", provider="DAT · Truckstop · 123Loadboard · Uber Freight (simulated)", file="loads.json", what="US loads in USD: backhauls into Canada, US domestic", as_of=iso(-0.05)),
          dict(feed="Routing", provider="PC*MILER-style practical miles (simulated)", file="routes.json", what="miles by state/province, border crossing, path", as_of=iso(-24)),
          dict(feed="Fuel & taxes", provider="NRCan / EIA diesel, IFTA rate matrix (simulated)", file="jurisdictions.json", what="diesel price, IFTA fuel tax, tolls", as_of=iso(-1)),
          dict(feed="Market rates", provider="DAT RateView / Loadlink index (simulated)", file="markets.json", what="outbound rates, load-to-truck ratio, hours to next load", as_of=iso(-0.5)),
        ])
    rules = json.load(open(os.path.join(OUT, "rules.json")))
    rules["speed_mph"] = 52
    rules["temperature"] = dict(classes=TEMPS, groups=TEMP_GROUP, setpoint_f={"FROZEN-10": -10, "FROZEN-5": -5, "FRESH28": 28, "FRESH32": 32, "FRESH34": 34, "DRY": None},
                                note="One temperature group per reefer zone. Frozen classes share a zone at the colder setpoint; DRY rides with cool freight. Dry vans carry DRY only.")
    rules["tms_status_codes"] = {
        "AVAIL": "Available", "ASSGN": "Assigned to a trip", "PLANNED": "Planned, not dispatched", "DEPSHIP": "Departed shipper — loaded, en route",
        "ARRSHIP": "Arrived at shipper — loading", "ARRCONS": "Arrived at consignee — unloading", "DEPCONS": "Departed consignee — empty",
        "UNAVAIL": "Unavailable (shop, home time, breakdown)", "DOCKED": "Freight docked at a terminal", "COMPLETE": "Delivered", "POSTED": "Posted on a load board"}
    rules["operational_groups"] = {"S-LH-USA": "Long haul, Canada and US", "LH-CAN": "Long haul, Canada only (no border)", "P&D": "Pickup & delivery — local, home nightly", "Dedicated": "Dedicated customer lanes"}
    def dump(name, obj, compact=False):
        with open(os.path.join(OUT, name), "w") as f: json.dump(obj, f, separators=(",", ":") if compact else None, indent=None if compact else 1)
    dump("meta.json", meta); dump("rules.json", rules)
    dump("locations.json", dict(locations=gd.L, crossings=gd.CROSSINGS, terminals=TERMINALS))
    dump("jurisdictions.json", gd.jurisdictions()); dump("markets.json", markets)
    dump("fleet.json", fleet); dump("loads.json", dict(loads=loads)); dump("routes.json", routes, compact=True)
    dump("freight_bills.json", dict(freight_bills=freight_bills, fsc=dict(program="FCF-FSC", pct=FSC_PCT, basis="% of linehaul, weekly NRCan diesel index")))
    dump("incidents.json", INCIDENT)
    dump("deliveries.json", deliveries(fleet["on_schedule"], routes))
    print("trucks", len(fleet["trucks"]), "on schedule", len(fleet["on_schedule"]), "loads", len(loads),
          "freight bills", len(freight_bills), "routes", len(routes),
          "| linehauls", sum(1 for l in loads if l["kind"] == "linehaul"), "pickups", sum(1 for l in loads if l["kind"] == "customer"),
          "board", sum(1 for l in loads if l["kind"] == "board"))

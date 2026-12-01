#!/usr/bin/env python3
"""Adds truck T-112 (a 12th truck with real decisions) and ~36 'on schedule' trucks shown in the fleet list only.
Idempotent; called at the end of generate_data.py."""
import json, os, random, datetime as dt
D = os.path.join(os.path.dirname(__file__), "..", "data")
now = dt.datetime(2026, 11, 30, 7, 0)
iso = lambda h: (now + dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:00") + "-05:00"

def key(a, b): return f"{a}|{b}" if a < b else f"{b}|{a}"

def main():
    rnd = random.Random(7)
    fleet = json.load(open(os.path.join(D, "fleet.json")))
    loads = json.load(open(os.path.join(D, "loads.json")))
    routes = json.load(open(os.path.join(D, "routes.json")))
    locs = json.load(open(os.path.join(D, "locations.json")))["locations"]

    # ---- T-112: empty in Indianapolis, must be home in Chicago (Joliet) by Wed 18:00
    fleet["trucks"] = [t for t in fleet["trucks"] if t["id"] != "T-112"]
    t112 = {
      "id": "T-112", "unit": "Freightliner Cascadia #112", "equipment": "van", "trailer": "53' dry van", "payload_lb": 45000, "linear_ft": 53,
      "division": "US", "location": "IND", "heading": "Chicago, IL", "status": "Empty — just delivered in Indianapolis", "team": False,
      "drivers": [{"name": "M. Haddad", "hos": {"drive_left_h": 8.5, "window_left_h": 11, "cycle_left_h": 38, "drive_since_break_h": 2, "ruleset_now": "US",
                   "onduty_by_day_h": [5, 6, 4, 4, 3, 4, 3, 3]}, "credentials": {"passport": True, "fast_card": False, "twic": False, "hazmat": False}, "home": "CHI", "home_by": None}],
      "onboard": [], "demo_story": "Short regional decision: go straight home to Joliet with a paid load, or take a detour via St. Louis.",
      "telematics": {"provider": "Motive", "last_ping": iso(-0.1), "fuel_level_pct": 44, "odometer_mi": 288410},
      "trip_end": {"city": "CHI", "by": iso(24*2+11), "reason": "Home time (driver lives near Joliet)"}}
    fleet["trucks"].insert(11, t112) if len(fleet["trucks"]) >= 11 else fleet["trucks"].append(t112)

    # loads for T-112 (appended with their own ID range)
    loads["loads"] = [l for l in loads["loads"] if not l["id"].startswith("L-19")]
    extra = [("IND", "CHI", 1.0, 4, 36000, 46, False, 2.65, "DAT", "Lakeshore Logistics", 88, 32),
             ("IND", "STL", 1.5, 5, 40000, 52, False, 2.35, "Truckstop", "Heartland Shipping Co.", 80, 41),
             ("STL", "CHI", 24+4, 10, 38000, 48, False, 2.45, "DAT", "Lakeshore Logistics", 88, 32),
             ("IND", "CMH", 0.5, 3, 15000, 18, True, 2.80, "123Loadboard", "BlueRiver Freight", 93, 25),
             ("CMH", "CHI", 10, 8, 37000, 46, False, 2.30, "DAT", "Keystone Load Partners", 85, 34)]
    for n, (o, d, po, win, w, lf, part, rpm, board, br, cs, dtp) in enumerate(extra):
        mi = routes[key(o, d)]["miles"]
        transit = (mi / 500.0) * 24 + 4 if mi > 450 else mi / 45.0 + 2
        loads["loads"].append({"id": f"L-19{n + 1:02d}", "origin": o, "destination": d, "equipment": "van", "weight_lb": w, "linear_ft": lf, "partial": part,
          "pickup_open": iso(po), "pickup_close": iso(po + win), "deliver_open": iso(po + transit * 0.75), "deliver_close": iso(po + win + transit + 14),
          "rate_usd": int(round(rpm * mi / 5) * 5), "posted_miles": mi, "commodity": "Packaging" if part else "Auto parts",
          "shipper_dwell_h": 1.0 if part else 1.5, "receiver_dwell_h": 1.0 if part else 1.5, "source": board,
          "broker": {"name": br, "credit_score": cs, "days_to_pay": dtp}, "cross_border": False, "status": "posted", "posted_at": iso(-1.5)})

    # ---- on-schedule trucks: shown in the fleet list and on the map, no decision needed right now
    cities = [c for c in locs if c not in ("BLI",)]
    kinds = [("enroute", "Loaded, en route", 14), ("loading", "At shipper, loading", 5), ("unloading", "At receiver, unloading", 5),
             ("break", "10-hour break", 4), ("shop", "In the shop — PM service", 2), ("home", "Home time", 3), ("booked", "Next load already booked", 3)]
    names = ["J. Ortiz", "P. Nowak", "D. Chen", "A. Rossi", "K. Johnson", "L. Martin", "S. Gagnon", "R. Singh", "T. Brown", "M. Lopez", "E. Wilson", "F. Dubois",
             "G. Murphy", "H. Kim", "I. Petrov", "J. Fraser", "K. Ali", "L. Bergeron", "M. Clark", "N. Patel", "O. Reyes", "P. Leblanc", "Q. Hughes", "R. Adams",
             "S. Cormier", "T. Garcia", "U. Okoro", "V. Silva", "W. Scott", "X. Tran", "Y. Roy", "Z. Evans", "A. Boudreau", "B. Fischer", "C. Price", "D. Moreau"]
    nm = lambda c: f"{locs[c]['name'].split(' (')[0]}, {locs[c]['jur']}"
    bg, i = [], 0
    for kind, label, count in kinds:
        for _ in range(count):
            i += 1
            o = rnd.choice(cities)
            near = [c for c in cities if c != o and 200 <= routes[key(o, c)]["miles"] <= 900 and (locs[c]["country"] == locs[o]["country"] or routes[key(o, c)]["miles"] <= 600)]
            d = rnd.choice(near or [c for c in cities if c != o])
            equip = rnd.choices(["van", "reefer", "flatbed"], [0.65, 0.22, 0.13])[0]
            mi = routes[key(o, d)]["miles"] if o != d else 0
            if kind == "enroute":
                eta = mi / 48.0 * rnd.uniform(0.25, 0.9) + (10 if mi > 550 else 0); status = f"{label} · {nm(o)} → {nm(d)}"
                detail = f"ETA {iso(eta)} · on time" if rnd.random() < 0.85 else f"ETA {iso(eta)} · 40 min buffer"
            elif kind in ("loading", "unloading"):
                eta = rnd.uniform(0.5, 3); status = f"{label} · {nm(o)}"; detail = f"Ready about {iso(eta)}"; d = o
            elif kind == "break":
                eta = rnd.uniform(2, 9); status = f"{label} · {nm(o)}"; detail = f"Back on duty {iso(eta)}"; d = o
            elif kind == "shop":
                eta = rnd.uniform(6, 30); status = f"{label} · {nm(o)}"; detail = f"Ready {iso(eta)}"; d = o
            elif kind == "home":
                eta = rnd.uniform(24, 60); status = f"{label} · {nm(o)}"; detail = f"Available {iso(eta)}"; d = o
            else:
                eta = rnd.uniform(4, 30); status = f"{label} · {nm(o)} → {nm(d)}"; detail = f"Pickup {iso(eta)}"
            bg.append({"id": f"T-{112 + i}", "equipment": equip, "location": o, "destination": d, "kind": kind, "status": status, "detail": detail,
                       "next_event": iso(eta), "driver": names[(i - 1) % len(names)], "division": "CA" if locs[o]["country"] == "CA" else "US"})
    fleet["on_schedule"] = bg
    # dispatcher notes and operational groups, as they appear in the TMS driver screen
    DRIVER_NOTES = {
      "T-101": ("S-LH-USA", "Going home to Tacoma, needs to be home Mon 7th by 18:00. Has passport."),
      "T-102": ("S-LH-USA", "No Montreal deliveries. Posted loads only, doesn't like waiting on forecasts."),
      "T-103": ("Dedicated", "Home in Moncton Thu. No restarts on the road."),
      "T-104": ("S-LH-USA", "No passport. Max 2 days out this week."),
      "T-105": ("Dedicated", "Low on hours, wants the restart at home in Memphis."),
      "T-106": ("S-LH-USA", "Won't haul frozen poultry."),
      "T-107": ("Dedicated", "No tarping over 45,000 lb."),
      "T-108": ("S-LH-USA", "Team. Must be in Ontario CA Fri for the dedicated pickup."),
      "T-109": ("P&D", "Working local 12/01-12/04, home nightly."),
      "T-110": ("Dedicated", "Back in Columbus by Fri."),
      "T-111": ("Dedicated", "Truck at Knoxville dealer."),
      "T-112": ("P&D", "Home in Joliet Wed by 18:00. Available from 09:00 today."),
    }
    for t in fleet["trucks"]:
        g, n = DRIVER_NOTES.get(t["id"], ("S-LH-USA", ""))
        for d in t["drivers"]:
            d["operational_group"] = g; d["dispatch_note"] = n
    json.dump(fleet, open(os.path.join(D, "fleet.json"), "w"), indent=1)
    json.dump(loads, open(os.path.join(D, "loads.json"), "w"), indent=1)
    print("trucks with decisions:", len(fleet["trucks"]), "on schedule:", len(bg))

if __name__ == "__main__":
    main()

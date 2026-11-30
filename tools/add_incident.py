#!/usr/bin/env python3
"""Adds the breakdown demo (truck T-111 + data/incidents.json). Idempotent; run after generate_data.py (it calls this)."""
import json, os, datetime as dt
D = os.path.join(os.path.dirname(__file__), "..", "data")
now = dt.datetime(2026, 11, 30, 7, 0)
iso = lambda h: (now + dt.timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M:00") + "-05:00"

def main():
    fp = os.path.join(D, "fleet.json"); f = json.load(open(fp))
    f["trucks"] = [t for t in f["trucks"] if t["id"] != "T-111"]
    f["trucks"].append({
      "id": "T-111", "unit": "Freightliner Cascadia #111", "equipment": "van", "trailer": "53' dry van", "payload_lb": 45000, "linear_ft": 53,
      "division": "US", "location": "KNX", "heading": "Charlotte, NC", "status": "BROKEN DOWN — I-40 near Knoxville, TN", "down": True, "team": False,
      "drivers": [{"name": "T. Walker", "hos": {"drive_left_h": 7.5, "window_left_h": 10.5, "cycle_left_h": 41, "drive_since_break_h": 3.5, "ruleset_now": "US",
                   "onduty_by_day_h": [4, 3, 4, 3, 4, 3, 4, 4]}, "credentials": {"passport": True, "fast_card": False, "twic": False, "hazmat": False}, "home": "CMH", "home_by": None}],
      "onboard": [{"ref": "TN-4410", "to": "CLT", "weight_lb": 38000, "linear_ft": 46, "deliver_open": iso(24+1), "deliver_close": iso(24+13), "revenue_usd": 1480, "dwell_h": 1.5,
                   "note": "Customer: Piedmont Home Centers DC — retail replenishment, must arrive by Tue 20:00"}],
      "demo_story": "Broken down with a loaded trailer: who can rescue the load in time, and what does it cost the fleet?",
      "telematics": {"provider": "Samsara", "last_ping": iso(-0.3), "fuel_level_pct": 61, "odometer_mi": 512340,
                     "fault_codes": ["SPN 157 FMI 1 — fuel rail pressure low", "Engine derate active"]},
      "trip_end": {"city": "CMH", "by": iso(24*4+11), "reason": "Back at the Columbus terminal"}})
    json.dump(f, open(fp, "w"), indent=1)
    inc = {"incidents": [{
      "id": "INC-2026-1130-01", "type": "breakdown", "truck": "T-111", "city": "KNX", "reported_at": iso(-0.33), "source": "Samsara fault alert + driver call",
      "summary": "Engine failure — tractor towed to dealer, trailer is fine",
      "detail": "Fuel system failure (SPN 157). Knoxville dealer can't start the repair until Wednesday. The loaded trailer is at the TA truck stop, I-40 exit 398.",
      "load": {"ref": "TN-4410", "origin": "KNX", "destination": "CLT", "weight_lb": 38000, "linear_ft": 46, "commodity": "Home improvement goods",
               "deliver_open": iso(24+1), "deliver_close": iso(24+13), "revenue_usd": 1480, "customer": "Piedmont Home Centers DC",
               "late_penalty_usd": 750, "missed_penalty_usd": 2500, "note": "Retail replenishment — chargeback if late, lane at risk if missed"},
      "trailer_swap_h": 0.75,
      "outside_options": [
        {"id": "POWER_ONLY", "name": "Hire a power-only truck", "provider": "Uber Freight Power / DAT power-only (simulated quotes)", "rate_usd_mi": 3.10, "min_usd": 850, "dispatch_fee_usd": 150, "eta_h": 5.0, "reliability": 0.9},
        {"id": "DEALER", "name": "Wait for the dealer repair", "provider": "Knoxville Freightliner (simulated)", "repair_ready_h": 24*2+8, "cost_usd": 3400, "tow_usd": 650, "reliability": 0.75},
        {"id": "MOBILE", "name": "Mobile mechanic on site", "provider": "Roadside network (simulated)", "eta_h": 4.0, "repair_h": 5.0, "success_prob": 0.35, "cost_usd": 1250, "reliability": 0.35}]}]}
    json.dump(inc, open(os.path.join(D, "incidents.json"), "w"), indent=1)
    mp = os.path.join(D, "meta.json"); m = json.load(open(mp))
    if not any(s["file"] == "incidents.json" for s in m["sources"]):
        m["sources"].insert(1, {"feed": "Incidents", "provider": "Telematics fault alerts + driver calls (simulated)", "file": "incidents.json",
                                "what": "breakdowns, load at risk, repair and power-only quotes", "as_of": iso(-0.3)})
    json.dump(m, open(mp, "w"), indent=1)

if __name__ == "__main__":
    main()

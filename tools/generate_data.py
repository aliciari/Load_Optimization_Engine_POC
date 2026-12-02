#!/usr/bin/env python3
"""
LEGACY: the original US demo dataset. The current demo uses tools/generate_maritime.py (Maritime reefer carrier).
Running this file overwrites /data with the old US data. Its routing/fuel/market functions are reused by generate_maritime.py.

Generates the demo dataset in /data.

Everything here is SIMULATED but built to behave like the real feeds:
  - locations / routes   -> stands in for PC*MILER (practical miles, miles by state/province)
  - fleet                -> stands in for ELD/telematics (Motive, Samsara, Geotab)
  - loads                -> stands in for load boards (DAT, Truckstop, 123Loadboard, Uber Freight)
  - jurisdictions        -> fuel prices (EIA / NRCan style), IFTA fuel tax, tolls, weight-distance taxes
  - markets              -> DAT-style lane rates and load-to-truck ratios

Routes: real coordinates, sampled every ~8 miles along the path, each sample reverse-geocoded
to a state/province (offline, via the reverse_geocoder package). Cross-border routes are forced
through a real border crossing; domestic routes are kept inside their country and off the
Great Lakes / Gulf with corridor waypoints. Road miles = path miles x circuity factor.

Run:  pip install reverse_geocoder  &&  python3 tools/generate_data.py
"""
import json, math, random, os, datetime as dt
import reverse_geocoder as rg

random.seed(42)
OUT = os.path.join(os.path.dirname(__file__), "..", "data")
DEMO_NOW = dt.datetime(2026, 11, 30, 7, 0)          # Mon 30 Nov 2026, 07:00 Eastern
TZ = "-05:00"
CIRCUITY = 1.20

def iso(h):  # hours from DEMO_NOW -> ISO string (Eastern)
    t = DEMO_NOW + dt.timedelta(hours=h)
    return t.strftime("%Y-%m-%dT%H:%M:00") + TZ

def rnd(x, n=0):
    return round(x, n) if n else int(round(x))

# ---------------------------------------------------------------- locations
# id, name, jurisdiction, lat, lon
LOC = [
 ("JAX","Jacksonville","FL",30.332,-81.656),("ORL","Orlando","FL",28.538,-81.379),("MIA","Miami","FL",25.762,-80.192),
 ("TPA","Tampa","FL",27.951,-82.457),("SAV","Savannah","GA",32.081,-81.091),("ATL","Atlanta (Forest Park)","GA",33.622,-84.369),
 ("CLT","Charlotte","NC",35.227,-80.843),("RDU","Raleigh","NC",35.780,-78.639),("BNA","Nashville","TN",36.163,-86.781),
 ("MEM","Memphis","TN",35.150,-90.049),("KNX","Knoxville","TN",35.961,-83.921),("BHM","Birmingham","AL",33.519,-86.810),
 ("MSY","New Orleans","LA",29.951,-90.072),("HOU","Houston","TX",29.760,-95.370),("DFW","Dallas","TX",32.777,-96.797),
 ("SAT","San Antonio","TX",29.424,-98.494),("ELP","El Paso","TX",31.762,-106.485),("LRD","Laredo","TX",27.531,-99.480),
 ("LIT","Little Rock","AR",34.746,-92.290),("OKC","Oklahoma City","OK",35.468,-97.516),("MKC","Kansas City","MO",39.100,-94.579),
 ("STL","St. Louis","MO",38.627,-90.199),("CHI","Chicago (Joliet)","IL",41.525,-88.082),("IND","Indianapolis","IN",39.768,-86.158),
 ("CMH","Columbus","OH",39.961,-82.999),("CLE","Cleveland","OH",41.499,-81.694),("DET","Detroit","MI",42.331,-83.046),
 ("PIT","Pittsburgh","PA",40.441,-79.996),("HAR","Harrisburg","PA",40.274,-76.884),("PHL","Philadelphia","PA",39.953,-75.165),
 ("EWR","Newark","NJ",40.736,-74.172),("BOS","Boston (Chelsea)","MA",42.392,-71.033),("HFD","Hartford","CT",41.764,-72.685),
 ("ALB","Albany","NY",42.653,-73.756),("BUF","Buffalo","NY",42.886,-78.878),("SYR","Syracuse","NY",43.049,-76.147),
 ("PWM","Portland","ME",43.661,-70.255),("BGR","Bangor","ME",44.801,-68.778),("MSP","Minneapolis","MN",44.978,-93.265),
 ("MKE","Milwaukee","WI",43.039,-87.906),("OMA","Omaha","NE",41.257,-95.935),("DEN","Denver","CO",39.739,-104.990),
 ("SLC","Salt Lake City","UT",40.761,-111.891),("BOI","Boise","ID",43.615,-116.202),("PHX","Phoenix","AZ",33.448,-112.074),
 ("LAS","Las Vegas","NV",36.170,-115.140),("LAX","Los Angeles","CA",34.052,-118.244),("ONT","Ontario","CA",34.063,-117.651),
 ("FAT","Fresno","CA",36.738,-119.787),("SCK","Stockton","CA",37.958,-121.291),("PDX","Portland","OR",45.505,-122.675),
 ("SEA","Seattle","WA",47.606,-122.332),("KNT","Kent","WA",47.381,-122.235),("TAC","Tacoma","WA",47.253,-122.444),
 ("GEG","Spokane","WA",47.659,-117.426),("BLI","Blaine","WA",48.994,-122.747),("BIL","Billings","MT",45.783,-108.501),
 ("FAR","Fargo","ND",46.877,-96.790),
 ("YVR","Surrey","BC",49.104,-122.801),("YYC","Calgary","AB",51.045,-114.072),("YEG","Edmonton","AB",53.546,-113.494),
 ("YWG","Winnipeg","MB",49.895,-97.138),("YYZ","Toronto (Mississauga)","ON",43.589,-79.644),("YXU","London","ON",42.984,-81.246),
 ("YQG","Windsor","ON",42.315,-83.036),("YUL","Montreal","QC",45.501,-73.567),("YQB","Quebec City","QC",46.813,-71.208),
 ("YQM","Moncton","NB",46.087,-64.778),("YSJ","Saint John","NB",45.273,-66.063),("YHZ","Halifax","NS",44.649,-63.575),
 ("YFC","Fredericton","NB",45.964,-66.643),
]
CA_PROV = {"BC","AB","SK","MB","ON","QC","NB","NS","PE","NL"}
country = lambda j: "CA" if j in CA_PROV else "US"
L = {l[0]: dict(id=l[0], name=l[1], jur=l[2], lat=l[3], lon=l[4], country=country(l[2])) for l in LOC}

CROSSINGS = {
 "BLAINE":     dict(name="Blaine WA / Pacific Hwy BC", lat=49.002, lon=-122.757, wait_h=1.2, toll_usd=0),
 "SWEETGRASS": dict(name="Sweetgrass MT / Coutts AB",  lat=49.000, lon=-111.960, wait_h=0.5, toll_usd=0),
 "PEMBINA":    dict(name="Pembina ND / Emerson MB",    lat=49.000, lon=-97.240,  wait_h=0.5, toll_usd=0),
 "AMBASSADOR": dict(name="Detroit MI / Windsor ON (Ambassador Bridge)", lat=42.312, lon=-83.074, wait_h=1.0, toll_usd=38),
 "BLUEWATER":  dict(name="Port Huron MI / Sarnia ON (Blue Water Bridge)", lat=42.999, lon=-82.423, wait_h=0.8, toll_usd=30),
 "PEACE":      dict(name="Buffalo NY / Fort Erie ON (Peace Bridge)", lat=42.906, lon=-78.905, wait_h=1.5, toll_usd=32),
 "CHAMPLAIN":  dict(name="Champlain NY / Lacolle QC", lat=45.010, lon=-73.450, wait_h=0.8, toll_usd=0),
 "HOULTON":    dict(name="Houlton ME / Woodstock NB", lat=46.140, lon=-67.780, wait_h=0.5, toll_usd=0),
 "CALAIS":     dict(name="Calais ME / St. Stephen NB", lat=45.190, lon=-67.280, wait_h=0.6, toll_usd=0),
}
# corridor anchors used to keep a path on the road network
ANCHORS = {
 "US": [("Gary IN",41.593,-87.346),("Toledo OH",41.654,-83.537),("Erie PA",42.129,-80.085),("Lake City FL",30.190,-82.639),
        ("Tallahassee FL",30.438,-84.281),("Spokane WA",47.659,-117.426),("Bangor ME",44.801,-68.778),("Fargo ND",46.877,-96.790),
        ("Mobile AL",30.695,-88.040),("Duluth MN",46.787,-92.100)],
 "CA": [("Thunder Bay ON",48.380,-89.247),("Wawa ON",47.993,-84.770),("Sudbury ON",46.490,-80.990),("Kenora ON",49.767,-94.489),
        ("Riviere-du-Loup QC",47.835,-69.536),("Edmundston NB",47.373,-68.325),("Hope BC",49.380,-121.441),("Revelstoke BC",50.998,-118.196)],
}
FORBIDDEN = [  # water boxes (lat_min, lat_max, lon_min, lon_max)
 (41.75, 46.0, -87.85, -85.6),   # Lake Michigan
 (24.0, 29.6, -97.0, -82.9),     # Gulf of Mexico
 (42.2, 44.3, -70.3, -66.0),     # Gulf of Maine
]
ADMIN = {"Alabama":"AL","Arizona":"AZ","Arkansas":"AR","California":"CA","Colorado":"CO","Connecticut":"CT","Delaware":"DE",
 "Florida":"FL","Georgia":"GA","Idaho":"ID","Illinois":"IL","Indiana":"IN","Iowa":"IA","Kansas":"KS","Kentucky":"KY",
 "Louisiana":"LA","Maine":"ME","Maryland":"MD","Massachusetts":"MA","Michigan":"MI","Minnesota":"MN","Mississippi":"MS",
 "Missouri":"MO","Montana":"MT","Nebraska":"NE","Nevada":"NV","New Hampshire":"NH","New Jersey":"NJ","New Mexico":"NM",
 "New York":"NY","North Carolina":"NC","North Dakota":"ND","Ohio":"OH","Oklahoma":"OK","Oregon":"OR","Pennsylvania":"PA",
 "Rhode Island":"RI","South Carolina":"SC","South Dakota":"SD","Tennessee":"TN","Texas":"TX","Utah":"UT","Vermont":"VT",
 "Virginia":"VA","Washington":"WA","West Virginia":"WV","Wisconsin":"WI","Wyoming":"WY","Washington, D.C.":"MD",
 "District of Columbia":"MD",
 "British Columbia":"BC","Alberta":"AB","Saskatchewan":"SK","Manitoba":"MB","Ontario":"ON","Quebec":"QC",
 "New Brunswick":"NB","Nova Scotia":"NS","Prince Edward Island":"PE","Newfoundland and Labrador":"NL"}

def gc(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2-la1)/2)**2 + math.cos(la1)*math.cos(la2)*math.sin((lo2-lo1)/2)**2
    return 3958.8 * 2 * math.asin(math.sqrt(h))

def samples(pts, step=8.0):
    out = []
    for a, b in zip(pts, pts[1:]):
        d = gc(a, b); n = max(1, int(d/step))
        for i in range(n):
            f = (i+0.5)/n
            out.append(((a[0]+(b[0]-a[0])*f, a[1]+(b[1]-a[1])*f), d/n))
    return out

def jur_of(points):
    res = rg.search([p for p, _ in points], mode=1, verbose=False)
    js = []
    for r in res:
        j = ADMIN.get(r["admin1"])
        if j is None:
            j = "MX" if r["cc"] == "MX" else ("ON" if r["cc"] == "CA" else "US?")
        js.append(j)
    return js

def in_forbidden(p):
    return any(a <= p[0] <= b and c <= p[1] <= d for a, b, c, d in FORBIDDEN)

def path_for(a, b, expect):  # expect = country code the path must stay in
    pts = [(a["lat"], a["lon"]), (b["lat"], b["lon"])]
    wps = []
    for _ in range(4):
        smp = samples(pts); js = jur_of(smp)
        wrong = [country(j) != expect or j in ("MX", "US?") or in_forbidden(p) for (p, _), j in zip(smp, js)]
        # find runs of wrong samples; only runs longer than 25 mi are real violations (border slivers are noise)
        bad = None; i = 0
        while i < len(smp):
            if wrong[i]:
                k = i; run = 0.0
                while k < len(smp) and wrong[k]: run += smp[k][1]; k += 1
                if run > 25 and bad is None: bad = smp[(i + k - 1)//2][0]
                i = k
            else: i += 1
        if bad is None:
            # relabel short slivers with the neighbouring valid jurisdiction
            last = next((j for j, w in zip(js, wrong) if not w), expect)
            fixed = []
            for j, w in zip(js, wrong):
                if w: fixed.append(last)
                else: fixed.append(j); last = j
            return pts, smp, fixed, wps
        cands = [x for x in ANCHORS[expect] if x[0] not in wps and gc((x[1], x[2]), bad) <= 320]
        if not cands: break
        best = None
        for x in cands:
            for ins in range(1, len(pts)):
                cand = pts[:ins] + [(x[1], x[2])] + pts[ins:]
                ln = sum(gc(u, v) for u, v in zip(cand, cand[1:]))
                if best is None or ln < best[0]: best = (ln, cand, x[0])
        pts = best[1]; wps.append(best[2])
    smp = samples(pts); js = jur_of(smp)
    last = expect if expect != "US" else js[0]
    fixed = []
    for j in js:
        if country(j) != expect or j in ("MX", "US?"): fixed.append(last)
        else: fixed.append(j); last = j
    return pts, smp, fixed, wps

def segs_from(smp, js):
    segs = []
    for (_, d), j in zip(smp, js):
        if segs and segs[-1][0] == j: segs[-1][1] += d
        else: segs.append([j, d])
    return segs

def build_route(a, b):
    A, B = L[a], L[b]
    if A["country"] == B["country"]:
        pts, smp, js, wps = path_for(A, B, A["country"])
        segs = segs_from(smp, js); crossing = None
    else:
        best = None
        for cid, c in CROSSINGS.items():
            d = gc((A["lat"],A["lon"]), (c["lat"],c["lon"])) + gc((c["lat"],c["lon"]), (B["lat"],B["lon"]))
            if best is None or d < best[0]: best = (d, cid)
        cid = best[1]; c = CROSSINGS[cid]
        X = dict(lat=c["lat"], lon=c["lon"])
        p1, s1, j1, w1 = path_for(A, X, A["country"])
        p2, s2, j2, w2 = path_for(X, B, B["country"])
        pts = p1 + p2[1:]; segs = segs_from(s1, j1) + segs_from(s2, j2); wps = w1 + w2; crossing = cid
        # merge adjacent same-jur segments
        m = []
        for s in segs:
            if m and m[-1][0] == s[0]: m[-1][1] += s[1]
            else: m.append(list(s))
        segs = m
    changed = True
    while changed:
        changed = False
        for i in range(1, len(segs)-1):
            if segs[i][1] < 12 and segs[i-1][0] == segs[i+1][0]:
                segs[i-1][1] += segs[i][1] + segs[i+1][1]; del segs[i:i+2]; changed = True; break
    segs = [[j, round(d*CIRCUITY, 1)] for j, d in segs if d*CIRCUITY >= 0.5]
    miles = round(sum(d for _, d in segs))
    # path points for the map (endpoints excluded; they are in locations)
    via = [[round(p[0], 3), round(p[1], 3)] for p in pts[1:-1]]
    return dict(miles=miles, segs=segs, crossing=crossing, via=via)

# ---------------------------------------------------------------- jurisdictions (simulated, Nov 2026)
# US: pump $/gal diesel incl. tax, IFTA diesel tax $/gal, truck toll $/mi, weight-distance tax $/mi
US_J = {
 "AL":(3.52,.32,0,0),"AZ":(4.02,.26,0,0),"AR":(3.42,.285,0,0),"CA":(5.62,.98,0,0),"CO":(3.72,.335,0,0),"CT":(4.32,.49,0,0),
 "DE":(3.92,.22,.05,0),"FL":(3.76,.38,.05,0),"GA":(3.61,.365,0,0),"ID":(3.92,.32,0,0),"IL":(4.06,.67,.07,0),"IN":(3.92,.61,.09,0),
 "IA":(3.52,.325,0,0),"KS":(3.46,.26,.05,0),"KY":(3.66,.28,0,.0285),"LA":(3.41,.20,0,0),"ME":(4.21,.312,.04,0),"MD":(3.96,.43,.03,0),
 "MA":(4.26,.26,.06,0),"MI":(3.86,.48,0,0),"MN":(3.71,.30,0,0),"MS":(3.36,.18,0,0),"MO":(3.36,.27,0,0),"MT":(3.71,.2975,0,0),
 "NE":(3.56,.30,0,0),"NV":(4.31,.27,0,0),"NH":(4.06,.222,.03,0),"NJ":(4.11,.53,.22,0),"NM":(3.56,.21,0,.0438),"NY":(4.36,.43,.09,.0626),
 "NC":(3.71,.405,0,0),"ND":(3.66,.23,0,0),"OH":(3.81,.47,.07,0),"OK":(3.31,.19,.08,0),"OR":(4.56,0.0,0,.212),"PA":(4.26,.785,.16,0),
 "RI":(4.21,.40,0,0),"SC":(3.56,.28,0,0),"SD":(3.61,.30,0,0),"TN":(3.51,.27,0,0),"TX":(3.31,.20,.02,0),"UT":(3.86,.37,0,0),
 "VT":(4.21,.32,0,0),"VA":(3.81,.40,0,0),"WA":(4.81,.494,0,0),"WV":(3.91,.357,.03,0),"WI":(3.71,.329,0,0),"WY":(3.56,.24,0,0),
}
# Canada: pump CAD/L incl. tax, provincial diesel tax CAD/L (IFTA), federal excise CAD/L is in the pump price
CA_J = {"BC":(1.79,.21),"AB":(1.53,.13),"SK":(1.58,.15),"MB":(1.56,.14),"ON":(1.63,.143),"QC":(1.76,.202),
        "NB":(1.69,.155),"NS":(1.67,.154),"PE":(1.70,.202),"NL":(1.78,.165)}
FX_CAD_USD = 0.72
L_PER_GAL = 3.78541

def jurisdictions():
    out = {}
    for j, (p, t, toll, wd) in US_J.items():
        out[j] = dict(country="US", diesel_usd_gal=p, ifta_tax_usd_gal=t, toll_usd_mi=toll, weight_distance_usd_mi=wd,
                      price_source="EIA-style retail survey (simulated)")
    for j, (p, t) in CA_J.items():
        out[j] = dict(country="CA", diesel_cad_l=p, ifta_tax_cad_l=t,
                      diesel_usd_gal=round(p*L_PER_GAL*FX_CAD_USD, 3), ifta_tax_usd_gal=round(t*L_PER_GAL*FX_CAD_USD, 3),
                      toll_usd_mi=0, weight_distance_usd_mi=0, price_source="NRCan-style retail survey (simulated)")
    return out

# ---------------------------------------------------------------- markets (DAT-style, simulated)
# outbound van $/mi, load-to-truck ratio, typical hours to next load
MK = {
 "JAX":(1.62,1.9,20),"ORL":(1.55,1.6,24),"MIA":(1.45,1.3,30),"TPA":(1.55,1.7,24),"SAV":(1.95,3.4,10),"ATL":(2.18,4.6,7),
 "CLT":(2.10,4.0,9),"RDU":(2.00,3.2,12),"BNA":(2.12,4.2,8),"MEM":(2.15,4.4,8),"KNX":(2.02,3.3,11),"BHM":(2.05,3.5,10),
 "MSY":(1.85,2.6,16),"HOU":(2.02,3.6,10),"DFW":(2.10,4.1,8),"SAT":(1.90,2.9,14),"ELP":(1.95,3.0,12),"LRD":(2.15,4.5,8),
 "LIT":(1.98,3.1,12),"OKC":(1.88,2.7,15),"MKC":(2.06,3.7,10),"STL":(2.08,3.8,9),"CHI":(2.30,5.2,6),"IND":(2.16,4.3,8),
 "CMH":(2.18,4.5,8),"CLE":(2.12,4.0,9),"DET":(2.14,4.1,9),"PIT":(2.08,3.6,10),"HAR":(2.22,4.8,7),"PHL":(2.10,3.9,9),
 "EWR":(2.05,3.5,10),"BOS":(1.72,2.0,20),"HFD":(1.80,2.3,17),"ALB":(1.95,2.9,13),"BUF":(1.98,3.0,12),"SYR":(1.92,2.8,14),
 "PWM":(1.60,1.6,26),"BGR":(1.50,1.3,32),"MSP":(2.05,3.5,10),"MKE":(2.10,3.8,9),"OMA":(2.00,3.2,12),"DEN":(1.70,1.9,20),
 "SLC":(2.00,3.1,12),"BOI":(1.85,2.5,16),"PHX":(1.80,2.4,16),"LAS":(1.65,1.7,22),"LAX":(2.35,5.0,6),"ONT":(2.40,5.4,6),
 "FAT":(2.10,3.9,9),"SCK":(2.05,3.6,10),"PDX":(1.80,2.4,17),"SEA":(1.58,1.5,28),"KNT":(1.60,1.6,27),"TAC":(1.58,1.5,28),
 "GEG":(1.75,2.1,18),"BLI":(1.65,1.6,24),"BIL":(1.70,1.8,22),"FAR":(1.85,2.4,16),
 "YVR":(1.85,2.6,15),"YYC":(2.00,3.2,12),"YEG":(1.90,2.7,14),"YWG":(1.95,3.0,13),"YYZ":(2.20,4.6,7),"YXU":(2.05,3.5,10),
 "YQG":(2.05,3.4,10),"YUL":(2.10,4.0,8),"YQB":(1.90,2.7,14),"YQM":(1.78,2.3,16),"YSJ":(1.70,2.0,19),"YHZ":(1.65,1.8,21),
 "YFC":(1.65,1.8,21),
}
EQUIP_MULT = {"van": 1.0, "reefer": 1.22, "flatbed": 1.30}
REEFER_STRONG = {"FAT","SCK","LAX","ONT","PHX","LRD","MIA","ORL","TPA","SAV"}
FLAT_STRONG = {"HOU","DFW","PIT","CLE","CHI","BHM","MEM","YEG","YYC"}

RATE_LEVEL = 1.08   # late-2026 market a little firmer than 2025

def markets():
    out = {}
    for c, (rpm, ltr, wait) in MK.items():
        rpm = round(rpm * RATE_LEVEL, 2)
        r = dict(van_out_rpm=rpm, reefer_out_rpm=round(rpm*EQUIP_MULT["reefer"]*(1.08 if c in REEFER_STRONG else 0.97), 2),
                 flatbed_out_rpm=round(rpm*EQUIP_MULT["flatbed"]*(1.08 if c in FLAT_STRONG else 0.95), 2),
                 load_to_truck=ltr, hours_to_next_load=wait,
                 trend_7d=round(random.uniform(-0.06, 0.08), 3), source="DAT RateView / Hot Market Maps (simulated)")
        out[c] = r
    out["ATL"]["trend_7d"] = 0.09   # Atlanta rates firming into Tuesday (used by the 'wait a day' story)
    out["SEA"]["trend_7d"] = -0.03
    return out

# ---------------------------------------------------------------- fleet (ELD/telematics style)
CARRIER = {
 "name": "Northway Freight Lines (fictional)",
 "divisions": {
   "US": {"name": "Northway Freight Lines Inc.", "domicile": "US", "usdot": "3XXXXXX", "factoring": {"enabled": True, "fee_pct": 2.5, "type": "non-recourse"},
          "ace_carrier_code": True, "cbsa_carrier_code": True, "bonded": True},
   "CA": {"name": "Northway Freight Lines Canada Ltd. (Moncton, NB)", "domicile": "CA", "factoring": {"enabled": False, "cost_of_capital_apr": 9.0},
          "ace_carrier_code": True, "cbsa_carrier_code": True, "bonded": True},
 },
 "cost_profile": {
   "driver_pay_usd_mi": {"solo": 0.62, "team": 0.82, "ca_solo": 0.56},
   "stop_pay_usd": 40, "border_crossing_pay_usd": 50, "detention_pay_usd_h": 25, "detention_free_h": 2, "layover_pay_usd_day": 125,
   "maintenance_tires_usd_mi": 0.20, "breakdown_reserve_usd_mi": 0.05,
   "truck_time_usd_day": {"van": 265, "reefer": 300, "flatbed": 280},
   "mpg": {"van": [7.4, 6.2], "reefer": [7.0, 5.9], "flatbed": [7.3, 6.0]},
   "reefer_unit_gal_h": 0.8,
   "customs_filing_usd": 35,
   "home_time_miss_penalty_usd": 450,
   "fuel_strategy": "buy at the cheapest ex-tax jurisdiction on the route (fuel optimizer); IFTA tax is still owed by miles in each jurisdiction",
 },
}

EQUIP_SPEC = {"van": dict(payload_lb=45000, linear_ft=53, trailer="53' dry van"),
              "reefer": dict(payload_lb=43500, linear_ft=53, trailer="53' reefer"),
              "flatbed": dict(payload_lb=48000, linear_ft=48, trailer="48' flatbed")}

def recap_history(cycle_left, days=8, oldest_light=False):
    """On-duty hours by day for the last `days` days (oldest first) that add up to the hours used.
    Those hours come back ('recapture') one day at a time as each day drops out of the rolling window."""
    used = 70 - cycle_left
    w = [random.uniform(0.6, 1.4) for _ in range(days)]
    if oldest_light: w[0] *= 0.15; w[1] *= 0.3
    tot = sum(w)
    return [round(used * x / tot, 1) for x in w]

def driver(name, cycle_left, passport=True, fast=False, home=None, home_by=None, drive_left=11, window_left=14, since_break=0, rules="US", oldest_light=False):
    return dict(name=name, hos=dict(drive_left_h=drive_left, window_left_h=window_left, cycle_left_h=cycle_left, drive_since_break_h=since_break,
                ruleset_now=rules, onduty_by_day_h=recap_history(cycle_left, 7 if rules == "CA" else 8, oldest_light)), credentials=dict(passport=passport, fast_card=fast, twic=False, hazmat=False),
                home=home, home_by=iso(home_by) if home_by is not None else None)

FLEET = [
 dict(id="T-101", unit="Freightliner Cascadia #101", equip="van", division="US", at="JAX", heading="Home to Tacoma, WA",
      status="Empty — just delivered in Jacksonville", drivers=[driver("R. Alvarez", 68, passport=True, fast=False, home="TAC", home_by=24*7+11)],
      onboard=[], story="Hero: Florida to Washington. Paid run via Atlanta + short border load vs. Dallas detour vs. waiting a day in Atlanta."),
 dict(id="T-102", unit="Volvo VNL #102", equip="van", division="US", at="CHI", heading="Toronto, ON",
      status="Partial on board — 22,000 lb / 24 ft to Mississauga", drivers=[driver("M. Okafor", 44, passport=True, fast=True)],
      onboard=[dict(ref="ON-5521", to="YYZ", weight_lb=22000, linear_ft=24, deliver_open=24+1, deliver_close=24+9, revenue_usd=1180,
                    dwell_h=1.0, note="Booked partial; revenue earned on delivery")],
      story="Spare capacity: partials that fit by weight, length AND unloading order (last on, first off)."),
 dict(id="T-103", unit="Kenworth T680 #103", equip="van", division="CA", at="YQM", heading="Boston, MA",
      status="Loaded — 40,000 lb paper to Chelsea, MA", drivers=[driver("J. LeBlanc", 52, passport=True, fast=True, home="YQM", rules="CA", drive_left=13, window_left=16)],
      onboard=[dict(ref="NB-2290", to="BOS", weight_lb=40000, linear_ft=50, deliver_open=12, deliver_close=27, revenue_usd=1690, dwell_h=1.5, note="Booked; revenue earned on delivery")],
      story="Canadian-domiciled truck in the US: cabotage blocks US domestic reloads; Canadian HOS while in Canada."),
 dict(id="T-104", unit="Freightliner Cascadia #104", equip="van", division="US", at="BUF", heading="Open",
      status="Empty — Buffalo yard", drivers=[driver("D. Kowalski", 61, passport=False, fast=False)], onboard=[],
      story="Driver has no passport or FAST card: every Canada load fails the border check."),
 dict(id="T-105", unit="International LT #105", equip="van", division="US", at="MEM", heading="Open",
      status="Empty — 70-hour cycle almost used", drivers=[driver("S. Patel", 6.5, oldest_light=True)], onboard=[],
      story="Low on the 70-hour cycle: a 34-hour restart is part of every plan; short loads compete with long ones."),
 dict(id="T-106", unit="Peterbilt 579 #106", equip="reefer", division="US", at="FAT", heading="Open",
      status="Empty reefer — Fresno", drivers=[driver("L. Nguyen", 50)], onboard=[],
      story="Reefer: different load pool, reefer-unit fuel burn, California diesel prices."),
 dict(id="T-107", unit="Kenworth W990 #107", equip="flatbed", division="US", at="HOU", heading="Open",
      status="Empty flatbed — Houston", drivers=[driver("B. Thompson", 55)], onboard=[],
      story="Flatbed: weight is the binding limit (48,000 lb payload); overweight loads need permits."),
 dict(id="T-108", unit="Volvo VNL #108 (team)", equip="van", division="US", at="HAR", heading="Open",
      status="Empty — team drivers, Harrisburg", drivers=[driver("A. Moreau", 62), driver("K. Moreau", 64, drive_left=11, window_left=14)], onboard=[],
      story="Team: hours of service rarely bind, so long coast-to-coast runs win."),
 dict(id="T-109", unit="Freightliner Cascadia #109", equip="van", division="US", at="DFW", heading="Open",
      status="Empty — Dallas", drivers=[driver("C. Ramirez", 48)], onboard=[],
      story="Domestic baseline. Competes with T-101's Dallas detour for the same freight."),
 dict(id="T-110", unit="Mack Anthem #110", equip="van", division="US", at="CMH", heading="Atlanta, GA",
      status="Loaded — 42,000 lb to Forest Park, GA", drivers=[driver("E. Brooks", 40)],
      onboard=[dict(ref="OH-7781", to="ATL", weight_lb=42000, linear_ft=52, deliver_open=24+0, deliver_close=24+6, revenue_usd=1520, dwell_h=1.5, note="Booked; revenue earned on delivery")],
      story="Reloads in Atlanta on Tuesday — competes with T-101 for the Tuesday Atlanta freight."),
]

TRIP_END = {  # where each truck must finish, and by when (hours from demo start)
 "T-101": ("TAC", 179, "Home time (driver lives in Tacoma)"),
 "T-102": ("CHI", 83, "Back at the Joliet terminal"),
 "T-103": ("YQM", 83, "Home terminal (Moncton)"),
 "T-104": ("BUF", 107, "Back at the Buffalo yard"),
 "T-105": ("MEM", 131, "Home time (Memphis)"),
 "T-106": ("FAT", 107, "Back at the Fresno terminal"),
 "T-107": ("HOU", 107, "Back at the Houston yard"),
 "T-108": ("ONT", 107, "Next assignment: dedicated pickup in Ontario, CA"),
 "T-109": ("DFW", 83, "Back at the Dallas terminal"),
 "T-110": ("CMH", 107, "Back at the Columbus terminal"),
}

def fleet_json():
    out = []
    for t in FLEET:
        spec = EQUIP_SPEC[t["equip"]]
        ob = []
        for o in t["onboard"]:
            o2 = dict(o); o2["deliver_open"] = iso(o["deliver_open"]); o2["deliver_close"] = iso(o["deliver_close"]); ob.append(o2)
        out.append(dict(id=t["id"], unit=t["unit"], equipment=t["equip"], trailer=spec["trailer"], payload_lb=spec["payload_lb"],
                        linear_ft=spec["linear_ft"], division=t["division"], location=t["at"], heading=t["heading"], status=t["status"],
                        team=len(t["drivers"]) > 1, drivers=t["drivers"], onboard=ob, demo_story=t["story"],
                        trip_end=dict(city=TRIP_END[t["id"]][0], by=iso(TRIP_END[t["id"]][1]), reason=TRIP_END[t["id"]][2]),
                        telematics=dict(provider=random.choice(["Motive", "Samsara", "Geotab"]), last_ping=iso(-random.uniform(0.02, 0.2)),
                                        fuel_level_pct=random.randint(35, 90), odometer_mi=random.randint(180000, 640000))))
    return out

# ---------------------------------------------------------------- loads
BROKERS = [("Peachtree Freight Brokerage", 94, 28), ("Lakeshore Logistics", 88, 32), ("Cascade Freight Partners", 91, 30),
           ("Lone Star Brokerage", 82, 38), ("Maple Leaf Transport Brokers", 90, 31), ("Atlantic Gateway Logistics", 86, 35),
           ("Summit Cargo Solutions", 77, 45), ("BlueRiver Freight", 93, 25), ("Keystone Load Partners", 85, 34),
           ("Pacific Crest Logistics", 89, 29), ("Heartland Shipping Co.", 80, 41), ("Uber Freight", 96, 7)]
BOARDS = ["DAT", "Truckstop", "123Loadboard", "Uber Freight"]
COMMOD = {"van": ["Paper products", "Canned goods", "Retail store fixtures", "Auto parts", "Beverages", "Consumer electronics", "Household goods", "Packaging"],
          "reefer": ["Fresh produce", "Frozen poultry", "Dairy", "Frozen vegetables", "Meat (chilled)"],
          "flatbed": ["Steel coils", "Rebar", "Lumber", "Pipe", "Construction equipment"]}

routes_needed = set()
LOADS = []
_lid = [1000]

def add_load(o, d, equip, pu_open, pu_win, weight, lf, partial, rpm=None, board=None, broker=None, deliver_slack=None,
             status="posted", forecast=None, note=None, commodity=None):
    _lid[0] += 1
    lid = f"L-{_lid[0]}"
    routes_needed.add(tuple(sorted((o, d))))
    LOADS.append(dict(_o=o, _d=d, id=lid, equip=equip, pu_open=pu_open, pu_win=pu_win, weight=weight, lf=lf, partial=partial,
                      rpm=rpm, board=board, broker=broker, slack=deliver_slack, status=status, forecast=forecast, note=note, commodity=commodity))
    return lid

def lane_rpm(o, d, equip, miles):
    key = f"{equip}_out_rpm"
    mk = markets_cache
    base = 0.62*mk[o][key] + 0.38*(2*2.0*RATE_LEVEL*EQUIP_MULT[equip] - mk[d][key])
    short = 1.35*math.exp(-miles/180.0)
    return base + short

def finalize_loads(routes):
    out = []
    for l in LOADS:
        o, d = l["_o"], l["_d"]
        miles = routes[key(o, d)]["miles"] if o != d else 25
        rpm = l["rpm"] if l["rpm"] else lane_rpm(o, d, l["equip"], miles) * random.uniform(0.93, 1.07)
        if l["partial"] and not l["rpm"]:
            rpm *= 0.55 + 0.45*(l["weight"]/40000)   # partials pay a share of a full truck
        rate = max(250, rnd(rpm*miles/5)*5)
        transit_h = (miles/500.0)*24 + 4 if miles > 450 else miles/45.0 + 2   # shipper-standard transit (~500 mi/day solo)
        slack = l["slack"] if l["slack"] is not None else random.choice([6, 10, 14, 20, 30])
        d_open = l["pu_open"] + transit_h*0.75
        d_close = l["pu_open"] + l["pu_win"] + transit_h + slack
        br = l["broker"] or random.choice(BROKERS)
        if isinstance(br, str): br = next(b for b in BROKERS if b[0] == br)
        board = l["board"] or ("Uber Freight" if br[0] == "Uber Freight" else random.choice(BOARDS[:3]))
        cb = L[o]["country"] != L[d]["country"]
        rec = dict(id=l["id"], origin=o, destination=d, equipment=l["equip"],
                   weight_lb=l["weight"], linear_ft=l["lf"], partial=l["partial"],
                   pickup_open=iso(l["pu_open"]), pickup_close=iso(l["pu_open"]+l["pu_win"]),
                   deliver_open=iso(d_open), deliver_close=iso(d_close),
                   rate_usd=rate, posted_miles=miles, commodity=l["commodity"] or random.choice(COMMOD[l["equip"]]),
                   shipper_dwell_h=round(random.choice([1.0, 1.5, 1.5, 2.0, 2.5, 3.0]) if not l["partial"] else random.choice([0.75, 1.0, 1.25]), 2),
                   receiver_dwell_h=round(random.choice([1.0, 1.5, 2.0, 2.5]) if not l["partial"] else random.choice([0.75, 1.0]), 2),
                   source=board, broker=dict(name=br[0], credit_score=br[1], days_to_pay=br[2]),
                   cross_border=cb, status=l["status"], posted_at=iso(-random.uniform(0.2, 9)))
        if cb:
            rec["customs"] = dict(direction="into Canada" if L[d]["country"] == "CA" else "into US",
                                  manifest="ACI eManifest (CBSA)" if L[d]["country"] == "CA" else "ACE eManifest (CBP)",
                                  shipper_customs_broker="PARS" if L[d]["country"] == "CA" else "PAPS")
        if l["forecast"]: rec["forecast"] = l["forecast"]
        if l["note"]: rec["note"] = l["note"]
        out.append(rec)
    return out

def key(a, b): return f"{a}|{b}" if a < b else f"{b}|{a}"

def near(cid, maxmi, country_filter=None):
    a = L[cid]
    res = [c for c in L if c != cid and gc((a["lat"],a["lon"]), (L[c]["lat"],L[c]["lon"])) <= maxmi]
    if country_filter: res = [c for c in res if L[c]["country"] == country_filter]
    return res

def rand_full(equip):
    if equip == "flatbed":
        return random.choice([38000, 42000, 44000, 45500, 46500, 47500, 49500]), random.choice([40, 44, 48])
    w = random.choice([34000, 37000, 39500, 41000, 42500, 43800, 44500])
    if equip == "reefer": w = min(w, 43000)
    return w, random.choice([48, 50, 52, 53])

def rand_partial():
    return random.choice([4500, 6000, 8000, 10000, 12000, 14500, 17000, 19500]), random.choice([6, 8, 10, 12, 14, 16, 20, 24])

def gen_loads():
    # ---------- HERO (T-101, Jacksonville -> Tacoma) : hand-built so the story is reproducible
    add_load("JAX", "ATL", "van", 0.5, 2.5, 18500, 20, True, rpm=2.05, board="Truckstop", broker="BlueRiver Freight", deliver_slack=4,
             note="Short paid repositioning: turns the Jacksonville -> Atlanta deadhead into revenue", commodity="Packaging")
    add_load("ATL", "KNT", "van", 7.0, 5.0, 41500, 52, False, rpm=2.31, board="DAT", broker="Peachtree Freight Brokerage", deliver_slack=18,
             commodity="Retail store fixtures")
    add_load("KNT", "BLI", "van", 24*5+5, 26, 16000, 18, True, rpm=3.10, board="123Loadboard", broker="Cascade Freight Partners", deliver_slack=12,
             note="Short $3/mi run to the border (US side, no crossing)", commodity="Consumer electronics")
    add_load("KNT", "YVR", "van", 24*5+5, 26, 21000, 22, True, rpm=3.30, board="DAT", broker="Pacific Crest Logistics", deliver_slack=12,
             note="Short $3+/mi run across the border at Blaine (ACI eManifest)", commodity="Beverages")
    add_load("YVR", "TAC", "van", 24*5+10, 30, 30000, 40, False, rpm=2.55, board="Truckstop", broker="Maple Leaf Transport Brokers", deliver_slack=16,
             note="Backhaul into the US: ends the trip at the driver's home terminal", commodity="Lumber products (boxed)")
    add_load("JAX", "DFW", "van", 1.0, 4.0, 38000, 48, False, rpm=2.08, board="DAT", broker="Lone Star Brokerage", deliver_slack=14, commodity="Canned goods")
    add_load("DFW", "PDX", "van", 24+20, 30, 42000, 52, False, rpm=2.58, board="Uber Freight", broker="Uber Freight", deliver_slack=24, commodity="Household goods")
    add_load("ATL", "KNT", "van", 24+2, 8, 40000, 50, False, rpm=2.62, board="DAT", broker="Peachtree Freight Brokerage", deliver_slack=18,
             status="forecast", forecast=dict(confidence=0.65, basis="DAT 7-day lane forecast: Atlanta outbound firming +9%", fallback_rpm=2.24),
             note="Not posted yet — expected Tuesday", commodity="Retail store fixtures")
    add_load("JAX", "CLT", "van", 2, 6, 40000, 52, False, board="DAT")
    add_load("JAX", "CHI", "van", 3, 6, 42000, 52, False, board="Truckstop")
    add_load("JAX", "MIA", "van", 1, 5, 36000, 48, False)
    add_load("ATL", "DEN", "van", 8, 8, 39000, 50, False)
    add_load("ATL", "SLC", "van", 24+4, 8, 41000, 52, False)
    # ---------- T-102 (Chicago, partial to Toronto)
    add_load("CHI", "DET", "van", 0.5, 4, 12000, 14, True, board="DAT", note="Partial — delivers before Toronto: fits LIFO")
    add_load("CHI", "YXU", "van", 1.0, 4, 9000, 12, True, board="Truckstop", note="Partial into London, ON — on the way, before Toronto")
    add_load("CHI", "YUL", "van", 0.5, 4, 14000, 16, True, rpm=2.05, board="DAT", note="Partial to Montreal — would be unloaded AFTER Toronto freight that sits in front of it")
    add_load("CHI", "YYZ", "van", 1.5, 4, 18000, 20, True, board="123Loadboard", note="Second consignee in Mississauga")
    add_load("CHI", "YYZ", "van", 1.0, 4, 26000, 28, True, board="DAT", note="Too heavy to add to the 22,000 lb already on board")
    add_load("YYZ", "YUL", "van", 24+6, 8, 30000, 40, False, board="DAT", note="Canadian domestic — cabotage for a US carrier")
    add_load("YYZ", "CMH", "van", 24+8, 8, 40000, 52, False, board="Truckstop")
    add_load("YYZ", "CHI", "van", 24+9, 8, 41000, 52, False, board="DAT")
    add_load("YYZ", "PIT", "van", 24+10, 8, 15000, 18, True)
    # ---------- T-103 (Moncton -> Boston, Canadian carrier)
    add_load("BOS", "EWR", "van", 24+2, 8, 38000, 48, False, board="DAT", note="US domestic — cabotage for a Canadian truck")
    add_load("BOS", "PHL", "van", 24+3, 8, 41000, 52, False, board="Truckstop", note="US domestic — cabotage for a Canadian truck")
    add_load("BOS", "YQM", "van", 24+1, 8, 36000, 46, False, rpm=2.05, board="DAT", broker="Atlantic Gateway Logistics")
    add_load("BOS", "YHZ", "van", 24+3, 8, 40000, 52, False, rpm=2.12, board="123Loadboard", broker="Atlantic Gateway Logistics")
    add_load("BOS", "YUL", "van", 24+2, 8, 39000, 50, False, board="DAT", broker="Maple Leaf Transport Brokers")
    add_load("PWM", "YSJ", "van", 24+5, 8, 20000, 24, True, board="Truckstop")
    add_load("HFD", "YQM", "van", 24+4, 8, 42000, 52, False, rpm=2.18, board="DAT", broker="Atlantic Gateway Logistics")
    # ---------- T-104 (Buffalo, no passport)
    add_load("BUF", "YYZ", "van", 1, 5, 38000, 48, False, rpm=3.40, board="DAT", note="Pays well — but needs a passport or FAST card")
    add_load("BUF", "YUL", "van", 2, 6, 40000, 52, False, board="Truckstop")
    add_load("BUF", "CHI", "van", 2, 6, 41000, 52, False, board="DAT")
    add_load("BUF", "PHL", "van", 1.5, 6, 37000, 48, False, board="123Loadboard")
    add_load("BUF", "CMH", "van", 3, 6, 35000, 44, False)
    add_load("SYR", "ATL", "van", 4, 6, 42000, 52, False)
    # ---------- T-105 (Memphis, cycle nearly out)
    add_load("MEM", "CHI", "van", 1, 4, 42000, 52, False, rpm=2.45, board="DAT", note="Best rate today — but needs ~11 h on duty")
    add_load("MEM", "LIT", "van", 0.5, 4, 30000, 40, False, rpm=2.95, board="Truckstop", note="Short run that fits in the hours left")
    add_load("MEM", "DFW", "van", 36, 10, 41000, 52, False, board="DAT")
    add_load("MEM", "ATL", "van", 38, 10, 39000, 50, False, board="Uber Freight", broker="Uber Freight")
    add_load("LIT", "DFW", "van", 40, 10, 40000, 52, False, board="DAT")
    add_load("LIT", "MKC", "van", 42, 10, 38000, 48, False)
    # ---------- T-106 reefer Fresno
    for d, w in [("DEN", 0), ("CHI", 0), ("SEA", 0), ("PHX", 0), ("LAX", 0), ("DFW", 0), ("SLC", 0)]:
        add_load("FAT", d, "reefer", random.choice([1, 2, 4, 6]), 5, *rand_full("reefer"), False)
    add_load("SCK", "PDX", "reefer", 3, 6, *rand_full("reefer"), False)
    add_load("FAT", "LAX", "reefer", 1, 4, 9000, 10, True)
    # ---------- T-107 flatbed Houston
    add_load("HOU", "CHI", "flatbed", 1, 5, 47000, 44, False, board="DAT", commodity="Steel coils")
    add_load("HOU", "DEN", "flatbed", 2, 6, 49500, 44, False, board="Truckstop", commodity="Steel coils", note="49,500 lb — over the 48,000 lb payload without a permit")
    add_load("HOU", "OKC", "flatbed", 1, 4, 44000, 40, False, commodity="Pipe")
    add_load("HOU", "ATL", "flatbed", 3, 6, 45500, 48, False, commodity="Rebar")
    add_load("HOU", "SAT", "flatbed", 0.5, 3, 30000, 30, False, commodity="Construction equipment")
    add_load("DFW", "PHX", "flatbed", 8, 8, 46000, 48, False, commodity="Lumber")
    # ---------- T-108 team Harrisburg
    add_load("HAR", "ONT", "van", 1, 5, 42000, 52, False, board="DAT")
    add_load("HAR", "DFW", "van", 2, 5, 40000, 50, False, board="Truckstop")
    add_load("HAR", "ATL", "van", 1, 6, 41000, 52, False)
    add_load("HAR", "CHI", "van", 3, 6, 38000, 48, False)
    add_load("PHL", "PHX", "van", 4, 6, 43000, 52, False, board="Uber Freight", broker="Uber Freight")
    add_load("HAR", "BOS", "van", 2, 5, 36000, 46, False)
    # ---------- T-109 Dallas
    add_load("DFW", "ATL", "van", 1, 5, 40000, 50, False)
    add_load("DFW", "LAX", "van", 2, 6, 42000, 52, False, board="DAT")
    add_load("DFW", "CHI", "van", 1.5, 5, 41000, 52, False)
    add_load("DFW", "HOU", "van", 0.5, 4, 30000, 40, False)
    add_load("DFW", "MEM", "van", 3, 5, 38000, 48, False)
    add_load("DFW", "DEN", "van", 24+2, 8, 39000, 50, False)
    # ---------- T-110 Columbus -> Atlanta, reloads Tuesday
    add_load("ATL", "CHI", "van", 24+6, 8, 40000, 50, False, board="DAT")
    add_load("ATL", "DFW", "van", 24+7, 8, 41000, 52, False)
    add_load("ATL", "EWR", "van", 24+8, 8, 39000, 48, False, board="Truckstop")
    add_load("ATL", "MIA", "van", 24+6, 8, 36000, 46, False)
    add_load("BHM", "CMH", "van", 24+8, 8, 37000, 48, False)
    # ---------- return loads toward each truck's home terminal (so round trips can pay both ways)
    add_load("CMH", "BUF", "van", 24+4, 8, 38000, 48, False, rpm=2.40, board="DAT")
    add_load("PHL", "BUF", "van", 24+2, 8, 36000, 46, False, rpm=2.45, board="Truckstop")
    add_load("CHI", "BUF", "van", 24+8, 8, 40000, 50, False, rpm=2.30, board="DAT")
    add_load("ATL", "MEM", "van", 48+10, 10, 39000, 50, False, rpm=2.55, board="DAT")
    add_load("DFW", "MEM", "van", 48+12, 10, 41000, 52, False, rpm=2.40, board="123Loadboard")
    add_load("LIT", "MEM", "van", 48+6, 10, 22000, 26, True, rpm=2.90, board="Truckstop")
    add_load("PHX", "FAT", "reefer", 24+10, 8, 40000, 50, False, rpm=2.95, board="DAT")
    add_load("SLC", "FAT", "reefer", 24+14, 8, 38000, 48, False, rpm=2.70, board="Truckstop")
    add_load("DEN", "FAT", "reefer", 48+6, 8, 41000, 52, False, rpm=2.65, board="DAT")
    add_load("LAX", "FAT", "reefer", 12, 6, 30000, 40, False, rpm=3.40, board="123Loadboard")
    add_load("OKC", "HOU", "flatbed", 24+2, 8, 42000, 44, False, rpm=2.95, board="DAT", commodity="Pipe")
    add_load("SAT", "HOU", "flatbed", 14, 6, 38000, 40, False, rpm=3.60, board="Truckstop", commodity="Construction equipment")
    add_load("ATL", "HOU", "flatbed", 48+4, 8, 44000, 48, False, rpm=2.85, board="DAT", commodity="Lumber")
    add_load("CHI", "HOU", "flatbed", 48+2, 8, 45000, 48, False, rpm=2.75, board="DAT", commodity="Steel coils")
    add_load("ATL", "CMH", "van", 24+9, 8, 39000, 50, False, rpm=2.35, board="Truckstop")
    add_load("CLT", "CMH", "van", 24+11, 16, 39000, 50, False, rpm=2.45, board="DAT", note="Charlotte backhaul to Columbus, Tue evening")
    add_load("CLT", "CLE", "van", 24+12, 14, 17000, 20, True, rpm=2.70, board="Truckstop", note="Charlotte partial to Cleveland")
    add_load("PIT", "ONT", "van", 2, 6, 40000, 52, False, rpm=2.55, board="DAT", note="Team-friendly: Pittsburgh to the Inland Empire")
    # ---------- background market: loads around every market so the board looks like a real board
    cities = list(L.keys())
    for _ in range(170):
        o = random.choice(cities)
        cand = [c for c in cities if c != o and 120 <= gc((L[o]["lat"],L[o]["lon"]), (L[c]["lat"],L[c]["lon"])) <= 1900]
        # keep most background freight domestic, some cross-border
        same = [c for c in cand if L[c]["country"] == L[o]["country"]]
        d = random.choice(cand if random.random() < 0.18 else (same or cand))
        equip = random.choices(["van", "reefer", "flatbed"], [0.62, 0.24, 0.14])[0]
        partial = random.random() < 0.18 and equip != "flatbed"
        w, lf = rand_partial() if partial else rand_full(equip)
        add_load(o, d, equip, random.choice([0.5, 1, 2, 3, 5, 8, 24+1, 24+4, 24+8, 48+2]), random.choice([3, 4, 6, 8]), w, lf, partial)

if __name__ == "__main__":
    markets_cache = markets()
    gen_loads()
    # routes: every pair among locations (engine needs deadhead between any two points)
    ids = list(L.keys())
    routes = {}
    pairs = [(a, b) for i, a in enumerate(ids) for b in ids[i+1:]]
    print(f"computing {len(pairs)} routes ...")
    for n, (a, b) in enumerate(pairs):
        routes[key(a, b)] = build_route(a, b)
        if n % 300 == 0: print(n)
    loads = finalize_loads(routes)
    meta = dict(
        dataset="Northway Freight Lines — Monday morning, 30 Nov 2026",
        demo_now=iso(0), timezone_note="All times Eastern (ET)", fx_cad_usd=FX_CAD_USD, generated_by="tools/generate_data.py (seed 42)",
        sources=[
          dict(feed="ELD / telematics", provider="Motive · Samsara · Geotab (simulated)", file="fleet.json", what="truck position, freight on board, HOS clocks, credentials", as_of=iso(-0.1)),
          dict(feed="Load boards", provider="DAT · Truckstop · 123Loadboard · Uber Freight (simulated)", file="loads.json", what="posted loads, rates, windows, broker credit & days-to-pay", as_of=iso(-0.05)),
          dict(feed="Routing", provider="PC*MILER-style practical miles (simulated)", file="routes.json", what="miles by state/province, border crossing, path", as_of=iso(-24)),
          dict(feed="Fuel & taxes", provider="EIA / NRCan retail diesel, IFTA rate matrix (simulated)", file="jurisdictions.json", what="diesel price, IFTA fuel tax, tolls, weight-distance taxes", as_of=iso(-1)),
          dict(feed="Market rates", provider="DAT RateView / Hot Market Maps (simulated)", file="markets.json", what="outbound rates, load-to-truck ratio, hours to next load, 7-day trend", as_of=iso(-0.5)),
          dict(feed="Rules", provider="FMCSA HOS · Canada SOR/2005-313 · CBSA/CBP · IFTA", file="rules.json", what="hours of service, border, cabotage", as_of="static"),
        ])
    rules = dict(
        hos=dict(
            US=dict(drive_h=11, window_h=14, break_after_drive_h=8, break_h=0.5, daily_off_h=10, cycle_h=70, cycle_days=8, restart_h=34,
                    label="FMCSA property-carrying: 11 h driving, 14 h window, 30-min break after 8 h driving, 70 h / 8 days, 34 h restart"),
            CA=dict(drive_h=13, window_h=16, onduty_h=14, break_after_drive_h=None, break_h=0, daily_off_h=10, cycle_h=70, cycle_days=7, restart_h=36,
                    label="Canada (south of 60°N): 13 h driving, 14 h on duty, 16 h window, 70 h / 7 days, 36 h reset")),
        speed_mph=52, fuel_stop_every_mi=550, fuel_stop_h=0.5,
        border=dict(require_any_of=["passport", "fast_card"], require_carrier=["ace_carrier_code", "cbsa_carrier_code", "bonded"],
                    manifest_lead_h=1, note="ACI eManifest into Canada / ACE eManifest into the US, at least 1 h before arrival at the port (highway)"),
        cabotage=dict(rule="A truck may not move freight between two points inside a country other than its domicile.",
                      checks="US carrier: no Canada->Canada loads. Canadian carrier: no US->US loads."),
        partials=dict(unload_order="LIFO", note="Freight loaded last is at the doors and must come off first"),
        ifta=dict(note="Fuel tax is owed to each jurisdiction by miles driven there, not by where fuel is bought."),
    )
    os.makedirs(OUT, exist_ok=True)
    def dump(name, obj):
        with open(os.path.join(OUT, name), "w") as f: json.dump(obj, f, separators=(",", ":") if name == "routes.json" else None, indent=None if name == "routes.json" else 1)
    dump("meta.json", meta); dump("rules.json", rules)
    dump("locations.json", dict(locations=L, crossings=CROSSINGS))
    dump("jurisdictions.json", jurisdictions()); dump("markets.json", markets_cache)
    dump("fleet.json", dict(carrier=CARRIER, trucks=fleet_json()))
    dump("loads.json", dict(loads=loads)); dump("routes.json", routes)
    print("loads:", len(loads), "routes:", len(routes))
    import add_incident; add_incident.main()   # breakdown demo (T-111 + incidents.json)
    import add_extras; add_extras.main()     # T-112 + on-schedule trucks for the fleet list

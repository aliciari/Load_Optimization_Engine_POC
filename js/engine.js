// Dispatch Control Tower — engine
// Pure functions, no DOM. Runs in the browser (ES module) and in Node (tests).
//
// Pipeline per truck:
//   1. screen every posted load (equipment, size, border credentials, cabotage)
//   2. build plans: chains of 1–3 loads inserted around the freight already on board
//      (partials can ride together if they fit by weight, linear feet and unloading order)
//   3. simulate every plan minute-by-minute against hours of service (US or Canadian rules by location)
//   4. cost it with the carrier's true costs, add the value of where it leaves the truck
//   5. rank by expected net profit per truck-day

export const H = 3600 * 1000;

export function buildContext(raw, overrides = {}) {
  const o = { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, constraints: {}, ...overrides };
  const now = Date.parse(raw.meta.demo_now);
  const hrs = (iso) => (Date.parse(iso) - now) / H;
  const fx = 1 / (raw.meta.fx_cad_usd || 0.72);           // CAD per USD
  const loads = raw.loads.loads.map((l) => ({
    ...l,
    rate_cad: l.rate_cad ?? (l.currency === 'USD' ? l.rate * fx : l.rate),
    _po: hrs(l.pickup_open), _pc: hrs(l.pickup_close), _do: hrs(l.deliver_open), _dc: hrs(l.deliver_close),
  }));
  const trucks = raw.fleet.trucks.map((t0) => {
    const c = (o.constraints || {})[t0.id] || {};
    const drivers = t0.drivers.map((d) => ({
      ...d,
      credentials: { ...d.credentials, ...(c.passport !== undefined ? { passport: c.passport } : {}), ...(c.fast !== undefined ? { fast_card: c.fast } : {}) },
    }));
    const t = { ...t0, drivers, rules: c, group: c.group || (drivers[0] && drivers[0].operational_group) || null };
    t.onboard = t0.onboard.map((x) => ({ ...x, _do: hrs(x.deliver_open), _dc: hrs(x.deliver_close) }));
    // trip end: where the truck must finish and by when (Driver Profile can override or remove it)
    const te = t0.trip_end;
    if (c.homeMode === 'none') t.tripEnd = null;
    else if (c.homeMode === 'set') t.tripEnd = { city: c.home, by: c.homeBy ? hrs(c.homeBy) : null, reason: 'Set in the Driver Profile' };
    else t.tripEnd = te ? { city: te.city, by: te.by ? hrs(te.by) : null, reason: te.reason } : null;
    t._homeBy = t.tripEnd ? t.tripEnd.by : null;
    return t;
  });
  const ctx = {
    raw, o, now, loads, trucks, fx,
    loadById: Object.fromEntries(loads.map((l) => [l.id, l])),
    loc: raw.locations.locations, crossings: raw.locations.crossings,
    jur: raw.jurisdictions, mk: raw.markets, rules: raw.rules, carrier: raw.fleet.carrier,
    routes: raw.routes,
  };
  // rescues already assigned to a fleet truck become committed freight on that truck
  for (const inc of (raw.incidents ? raw.incidents.incidents : [])) {
    const a = (o.recovery || {})[inc.id];
    if (!a || a.kind !== 'truck') continue;
    const t = trucks.find((x) => x.id === a.id);
    if (!t) continue;
    const rs = makeRescue(ctx, inc);
    // committed: the rescue must still reach the customer by the deadline (or by the ETA promised at assignment, if later)
    const dueBy = Math.max(rs.dClose, (a.delivered || 0) + 0.5);
    t.committed = { incId: inc.id, pos: a.pos || 0, P: { ...rs.P, committed: true }, D: { ...rs.D, committed: true, close: dueBy }, ref: inc.load.ref, from: inc.truck, dueBy };
    const broken = trucks.find((x) => x.id === inc.truck);
    if (broken) broken.rescuedBy = a.id;
  }
  for (const inc of (raw.incidents ? raw.incidents.incidents : [])) {
    const a = (o.recovery || {})[inc.id];
    if (a && a.kind !== 'truck') { const broken = trucks.find((x) => x.id === inc.truck); if (broken) broken.rescuedBy = a.label || 'outside carrier'; }
  }
  return ctx;
}

// the broken-down truck's load as a pickup/delivery any rescuer can take (revenue stays with the original load)
export function makeRescue(ctx, inc) {
  const L = inc.load, hrs = (iso) => (Date.parse(iso) - ctx.now) / H;
  const dOpen = hrs(L.deliver_open), dClose = hrs(L.deliver_close);
  const lane = route(ctx, inc.city, L.destination);
  const id = `RESCUE-${L.ref}`;
  if (!ctx.loadById[id]) ctx.loadById[id] = {
    id, origin: inc.city, destination: L.destination, equipment: 'reefer', weight_lb: L.weight_lb, linear_ft: L.linear_ft || L.pallets * 2, pallets: L.pallets, temp: L.temp, currency: 'CAD', rate: 0,
    partial: false, rate_cad: 0, posted_miles: lane.miles, commodity: L.commodity, status: 'posted', cross_border: false, rescue: true,
    broker: { name: 'Own freight (rescue)', credit_score: 100, days_to_pay: 0 }, shipper_dwell_h: inc.trailer_swap_h, receiver_dwell_h: 1.5,
    _po: 0, _pc: 1e9, _do: dOpen, _dc: 1e9, rescueFor: inc.truck, deadline: dClose,
  };
  const P = { kind: 'P', id, city: inc.city, dcity: L.destination, open: 0, close: 1e9, dwell: inc.trailer_swap_h, w: L.weight_lb, lf: L.linear_ft || L.pallets * 2, partial: false, temp: L.temp };
  const D = { kind: 'D', id, city: L.destination, open: dOpen, close: 1e9, dwell: 1.5, w: L.weight_lb, lf: L.linear_ft || L.pallets * 2, partial: false };
  return { id, P, D, lane, dOpen, dClose };
}

// ---------------------------------------------------------------- geography
export function route(ctx, a, b) {
  if (a === b) return { miles: 0, segs: [], crossing: null, via: [] };
  const k = a < b ? `${a}|${b}` : `${b}|${a}`;
  const r = ctx.routes[k];
  if (a < b) return r;
  return { miles: r.miles, segs: [...r.segs].reverse(), crossing: r.crossing, via: [...r.via].reverse() };
}
const countryOf = (ctx, j) => (ctx.jur[j] ? ctx.jur[j].country : 'US');
function gcMiles(ctx, a, b) {
  const A = ctx.loc[a], B = ctx.loc[b];
  const r = Math.PI / 180, dLa = (B.lat - A.lat) * r, dLo = (B.lon - A.lon) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(A.lat * r) * Math.cos(B.lat * r) * Math.sin(dLo / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

// ---------------------------------------------------------------- screening
export const REASONS = {
  equipment: 'Wrong equipment',
  size: 'Too heavy or too long for the trailer',
  border_driver: 'Border: driver has no passport or FAST card',
  border_carrier: 'Border: carrier not set up for eManifest/bond',
  cabotage: 'Cabotage: domestic move in a foreign country',
  booked: 'Already booked by another truck',
  driver_rule: 'Excluded by the Driver Profile',
  range: 'Too far away to reach',
  timing: 'Can’t make the time windows under hours of service',
  capacity: 'No room alongside the freight on board',
  lifo: 'Unloading order conflict (last on, first off)',
  temp: 'Temperature can’t share the trailer',
  weak: 'Feasible, but ranked below the top plans',
  used: 'In a ranked plan',
};

export function screenLoad(ctx, truck, l) {
  const booked = ctx.o.booked[l.id];
  if (booked && booked !== truck.id) return 'booked';
  if (l.equipment !== truck.equipment && !(l.equipment === 'van' && truck.equipment === 'reefer')) return 'equipment';
  if (l.weight_lb > truck.payload_lb || l.linear_ft > truck.linear_ft) return 'size';
  const div = ctx.carrier.divisions[truck.division];
  const oc = ctx.loc[l.origin].country, dc = ctx.loc[l.destination].country;
  if (oc !== dc) {
    const anyOk = truck.drivers.every((d) => ctx.rules.border.require_any_of.some((c) => d.credentials[c]));
    if (!anyOk) return 'border_driver';
    if (!ctx.rules.border.require_carrier.every((c) => div[c])) return 'border_carrier';
  }
  if (oc === dc && oc !== div.domicile) return 'cabotage';
  const why = ruleBreak(ctx, truck, l);
  if (why) return 'driver_rule';
  return null;
}

// load-level driver constraints; returns a short reason or null
export function ruleBreak(ctx, truck, l) {
  const c = truck.rules || {};
  const oc = ctx.loc[l.origin].country, dc = ctx.loc[l.destination].country;
  // operational group (TMS driver record): long-haul drivers run linehauls, P&D drivers run local freight
  if (truck.group === 'P&D') {
    if (l.posted_miles > 300) return 'P&D driver: local freight only';
    if (oc !== dc) return 'P&D driver: no border';
  }
  if ((truck.group === 'S-LH-USA' || truck.group === 'LH-CAN') && l.posted_miles < 250) return 'local freight — goes to P&D drivers';
  if (truck.group === 'LH-CAN' && oc !== dc) return 'LH-CAN group: Canada only';
  if (c.onlyPosted && l.status === 'forecast') return 'not posted yet';
  if (c.noPartials && l.partial) return 'partial load';
  if (c.noBorder && oc !== dc) return 'crosses the border';
  if (c.minRpm && l.rate_cad / l.posted_miles < c.minRpm) return `under C$${(+c.minRpm).toFixed(2)}/mi`;
  if (c.maxWeight && l.weight_lb > c.maxWeight) return `over ${c.maxWeight.toLocaleString('en-US')} lb`;
  if (c.excludeCommodities && c.excludeCommodities.includes(l.commodity)) return `commodity: ${l.commodity}`;
  if (c.minCredit && l.broker.credit_score < c.minCredit) return `broker credit ${l.broker.credit_score}`;
  if (c.maxDaysToPay && l.broker.days_to_pay > c.maxDaysToPay) return `broker pays in ${l.broker.days_to_pay} d`;
  if (c.avoid && c.avoid.length) {
    const js = new Set([ctx.loc[l.origin].jur, ctx.loc[l.destination].jur, ...route(ctx, l.origin, l.destination).segs.map((x) => x[0])]);
    const hit = c.avoid.find((j) => js.has(j));
    if (hit) return `goes through ${hit}`;
  }
  return null;
}

// ---------------------------------------------------------------- hours of service simulator
function newDriverState(d, R) {
  const h = d.hos;
  return {
    recap: [...(h.onduty_by_day_h || [])], nextMidnight: 17,
    drive: R.drive_h - h.drive_left_h,
    wstart: h.window_left_h < R.window_h ? -(R.window_h - h.window_left_h) : null,
    onduty: 0, sinceBreak: h.drive_since_break_h || 0, cycleLeft: h.cycle_left_h, offSince: -10,
  };
}

class HosSim {
  constructor(ctx, truck, startCountry) {
    this.ctx = ctx; this.t = 0; this.blocks = []; this.events = []; this.team = truck.drivers.length > 1;
    this.country = startCountry;
    const R = this.R();
    this.ds = truck.drivers.map((d) => newDriverState(d, R));
    this.a = 0; this.restarts = 0; this.layoverH = 0; this.milesSinceFuel = 0;
  }
  R() { return this.ctx.rules.hos[this.country]; }
  tick() {                           // rolling 70-hour cycle: at each midnight the oldest day's hours come back
    for (const d of this.ds) {
      while (this.t >= d.nextMidnight) {
        const back = d.recap.length ? d.recap.shift() : 0;
        d.cycleLeft = Math.min(70, d.cycleLeft + back);
        d.nextMidnight += 24;
      }
    }
  }
  log(s, dt, label, jur) {
    if (dt <= 1e-6) return;
    const last = this.blocks[this.blocks.length - 1];
    if (last && last.s === s && last.d === this.a && last.label === label && Math.abs(last.t1 - this.t) < 1e-6) last.t1 = this.t + dt;
    else this.blocks.push({ d: this.a, s, t0: this.t, t1: this.t + dt, label, jur });
  }
  driveLeft() {
    const R = this.R(), d = this.ds[this.a];
    let m = Math.min(R.drive_h - d.drive, d.cycleLeft);
    if (d.wstart !== null) m = Math.min(m, d.wstart + R.window_h - this.t);
    if (R.onduty_h) m = Math.min(m, R.onduty_h - d.onduty);
    if (R.break_after_drive_h) m = Math.min(m, R.break_after_drive_h - d.sinceBreak);
    return m;
  }
  applyOff(d, hours) {
    const R = this.R();
    if (hours >= R.break_h - 1e-9) d.sinceBreak = 0;
    if (hours >= R.daily_off_h - 1e-9) { d.drive = 0; d.onduty = 0; d.wstart = null; d.sinceBreak = 0; }
    if (hours >= R.restart_h - 1e-9) { d.cycleLeft = R.cycle_h; d.recap = []; }
  }
  offDuty(hours, label) {           // whole crew off (truck parked)
    this.log('OFF', hours, label);
    this.t += hours; this.tick();
    for (const d of this.ds) this.applyOff(d, hours);
  }
  rest(reason) {                     // called when the active driver cannot drive
    const R = this.R(), d = this.ds[this.a];
    if (this.team) {
      const b = 1 - this.a, other = this.ds[b];
      const offFor = this.t - other.offSince;
      const canSwap = other.cycleLeft > 0.25;
      if (canSwap && (offFor >= R.daily_off_h || other.drive < R.drive_h - 0.5 && (other.wstart === null || other.wstart + R.window_h - this.t > 0.5))) {
        if (offFor >= R.daily_off_h) this.applyOff(other, offFor);
        d.offSince = this.t; this.a = b;
        if (this.ds[b].wstart === null) this.ds[b].wstart = this.t;
        return;
      }
    }
    if (d.cycleLeft <= 0.25) {
      this.restarts += 1; this.offDuty(R.restart_h, `${R.restart_h}-hour restart`);
      return;
    }
    const needDaily = (R.drive_h - d.drive) <= 0.01 || (d.wstart !== null && d.wstart + R.window_h - this.t <= 0.01) || (R.onduty_h && R.onduty_h - d.onduty <= 0.01);
    if (needDaily) this.offDuty(R.daily_off_h, `${R.daily_off_h}-hour break`);
    else this.offDuty(R.break_h, '30-min break');
  }
  work(hours, label, jur) {          // on duty, not driving
    const R = this.R(); let d = this.ds[this.a];
    if (d.cycleLeft < hours) { this.restarts += 1; this.offDuty(R.restart_h, `${R.restart_h}-hour restart`); d = this.ds[this.a]; }
    if (R.onduty_h && R.onduty_h - d.onduty < hours) { this.offDuty(R.daily_off_h, `${R.daily_off_h}-hour break`); d = this.ds[this.a]; }
    if (d.wstart === null) d.wstart = this.t;
    this.log('ON', hours, label, jur);
    this.t += hours; d.onduty += hours; d.cycleLeft -= hours; this.tick();
    if (hours >= 0.5) d.sinceBreak = 0;   // FMCSA: the 30-min break may be on-duty, not driving
  }
  waitUntil(t, label) {
    if (t <= this.t + 1e-6) return 0;
    const w = t - this.t;
    this.offDuty(w, label);
    if (w >= 12) this.layoverH += w;
    return w;
  }
  drive(segs, crossing, crossLabel) {
    const speed = this.ctx.rules.speed_mph, fuelEvery = this.ctx.rules.fuel_stop_every_mi;
    let prevCountry = this.country, crossed = false;
    for (const [jur, miles] of segs) {
      const c = countryOf(this.ctx, jur);
      if (c !== prevCountry && crossing && !crossed) {
        const cr = this.ctx.crossings[crossing];
        this.work(cr.wait_h * this.ctx.o.borderWaitMult, `Border: ${cr.name}`, jur);
        crossed = true;
      }
      this.country = c; prevCountry = c;
      let left = miles;
      let guard = 0;
      while (left > 0.01 && guard++ < 200) {
        let avail = this.driveLeft();
        if (avail <= 0.01) { this.rest(); continue; }
        const d = this.ds[this.a];
        if (d.wstart === null) d.wstart = this.t;
        const toFuel = (fuelEvery - this.milesSinceFuel) / speed;
        const dt = Math.min(avail, left / speed, Math.max(0.01, toFuel), Math.max(0.01, Math.min(...this.ds.map((x) => x.nextMidnight)) - this.t));
        this.log('D', dt, 'Driving', jur);
        this.t += dt; d.drive += dt; d.onduty += dt; d.cycleLeft -= dt; d.sinceBreak += dt; this.tick();
        left -= dt * speed; this.milesSinceFuel += dt * speed;
        if (this.milesSinceFuel >= fuelEvery - 0.5) { this.milesSinceFuel = 0; this.work(this.ctx.rules.fuel_stop_h, 'Fuel stop', jur); }
      }
    }
  }
}

// ---------------------------------------------------------------- plan evaluation
// stops: [{kind:'P'|'D', id, city, open, close, dwell, w, lf, onboard?}]
const TEMP_GROUP = { 'FROZEN-10': 'FROZEN', 'FROZEN-5': 'FROZEN', FRESH28: 'CHILL', FRESH32: 'COOL', FRESH34: 'COOL', DRY: 'COOL' };
function capacityCheck(truck, stops) {
  const zones = Math.max(1, truck.temp_zones || 1);
  const grp = {};
  for (const x of truck.onboard) grp[x.ref] = TEMP_GROUP[x.temp] || 'COOL';
  for (const s of stops) if (s.kind === 'P') grp[s.id] = TEMP_GROUP[s.temp] || 'COOL';
  const tempOk = (stack) => new Set(stack.map((id) => grp[id])).size <= zones;
  // stack top = trailer doors. Freight on board: first-to-deliver sits at the doors.
  const stack = [];
  let w = 0, lf = 0;
  const ob = truck.onboard.map((x) => x.ref);
  for (let i = truck.onboard.length - 1; i >= 0; i--) { stack.push(truck.onboard[i].ref); w += truck.onboard[i].weight_lb; lf += truck.onboard[i].linear_ft; }
  const meta = Object.fromEntries(truck.onboard.map((x) => [x.ref, { city: x.to, w: x.weight_lb, lf: x.linear_ft }]));
  for (const s of stops) if (s.kind === 'P') meta[s.id] = { city: s.dcity, w: s.w, lf: s.lf };
  for (const s of stops) {
    if (s.kind === 'H') continue;
    if (s.kind === 'P') {
      w += s.w; lf += s.lf;
      if (w > truck.payload_lb || lf > truck.linear_ft) return 'capacity';
      stack.push(s.id);
      if (!tempOk(stack)) return 'temp';
    } else {
      const top = stack[stack.length - 1];
      if (top !== s.id) {
        // allowed if everything above it delivers in the same city at this stop group (multi-consignee)
        const idx = stack.lastIndexOf(s.id);
        if (idx < 0) return 'lifo';
        const above = stack.slice(idx + 1);
        if (!above.every((x) => meta[x].city === s.city)) return 'lifo';
      }
      stack.splice(stack.lastIndexOf(s.id), 1);
      w -= meta[s.id].w; lf -= meta[s.id].lf;
    }
  }
  void ob;
  return null;
}

function mpgFor(ctx, truck, weight) {
  const [e, f] = ctx.carrier.cost_profile.mpg[truck.equipment];
  return e - (e - f) * Math.min(1, weight / truck.payload_lb);
}

export function evaluatePlan(ctx, truck, stops, opts = {}) {
  if (truck.tripEnd && !stops.some((x) => x.kind === 'H')) stops = [...stops, { kind: 'H', id: 'END', city: truck.tripEnd.city, open: 0, close: 1e9, dwell: 0, w: 0, lf: 0 }];
  const cap = capacityCheck(truck, stops);
  if (cap) return { ok: false, reason: cap };
  const cp = ctx.carrier.cost_profile;
  const startCountry = ctx.loc[truck.location].country;
  const sim = new HosSim(ctx, truck, startCountry);
  // driver not available yet (Driver Profile "available from"): the truck can't start before then
  if (truck.rules && truck.rules.availableFrom > 0) sim.offDuty(truck.rules.availableFrom, 'Driver not available yet');
  let at = truck.location;
  let weight = truck.onboard.reduce((s, x) => s + x.weight_lb, 0);
  const jurMiles = {}, jurGal = {};
  let loadedMi = 0, emptyMi = 0, gallons = 0, reeferH = 0, tolls = 0, crossings = [], detentionH = 0;
  const legs = [];
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    const r = route(ctx, at, s.city);
    const t0 = sim.t;
    const mpg = mpgFor(ctx, truck, weight);
    sim.drive(r.segs, r.crossing);
    for (const [j, m] of r.segs) { jurMiles[j] = (jurMiles[j] || 0) + m; jurGal[j] = (jurGal[j] || 0) + m / mpg; }
    gallons += r.miles / mpg;
    if (weight > 0) { loadedMi += r.miles; if (truck.equipment === 'reefer') reeferH += sim.t - t0; } else emptyMi += r.miles;
    if (r.crossing) { crossings.push(r.crossing); tolls += ctx.crossings[r.crossing].toll_usd * ctx.fx; }
    if (!opts.ignoreRules && truck.rules) {
      const c = truck.rules;
      if (weight === 0 && c.maxDeadhead && r.miles > c.maxDeadhead) return { ok: false, reason: 'driver_rule', detail: `empty leg of ${Math.round(r.miles)} mi` };
      if (c.avoid && c.avoid.length) { const hit = r.segs.find((x) => c.avoid.includes(x[0])); if (hit) return { ok: false, reason: 'driver_rule', detail: `drives through ${hit[0]}` }; }
      if (c.noBorder && r.crossing) return { ok: false, reason: 'driver_rule', detail: 'border crossing' };
    }
    legs.push({ from: at, to: s.city, miles: r.miles, loaded: weight > 0, crossing: r.crossing, via: r.via });
    const arrive = sim.t;
    if (arrive > s.close + 1e-6) return { ok: false, reason: 'timing', detail: `${s.kind === 'P' ? 'pickup' : 'delivery'} ${s.id} late by ${(arrive - s.close).toFixed(1)} h` };
    if (s.kind === 'H') {
      if (s.holdUntil && s.holdUntil > sim.t) sim.offDuty(s.holdUntil - sim.t, 'Idle at the yard');   // truck time still runs
      s._arrive = arrive; s._depart = sim.t; s._waited = 0; at = s.city; continue;
    }
    const waited = sim.waitUntil(s.open, s.kind === 'P' ? 'Waiting for pickup appointment' : 'Waiting for delivery appointment');
    sim.work(s.dwell, s.kind === 'P' ? `Loading ${s.id}` : `Unloading ${s.id}`, ctx.loc[s.city].jur);
    detentionH += Math.max(0, s.dwell - cp.detention_free_h);
    s._arrive = arrive; s._depart = sim.t; s._waited = waited;
    weight += s.kind === 'P' ? s.w : -s.w;
    at = s.city;
  }
  const elapsedH = sim.t;
  if (!opts.ignoreRules && (truck.rules || truck.group)) {
    const c = truck.rules || {};
    if (c.maxDays && elapsedH / 24 > c.maxDays) return { ok: false, reason: 'driver_rule', detail: `${(elapsedH / 24).toFixed(1)} days out` };
    if (truck.group === 'P&D' && elapsedH > 16) return { ok: false, reason: 'driver_rule', detail: 'P&D driver: home the same day' };
    if (c.noRestart && sim.restarts > 0) return { ok: false, reason: 'driver_rule', detail: 'needs a restart on the road' };
    if (c.maxWait && stops.some((x) => (x._waited || 0) > c.maxWait)) return { ok: false, reason: 'driver_rule', detail: 'waits too long at a stop' };
    if (c.maxStops && stops.filter((x) => x.kind !== 'H').length > c.maxStops) return { ok: false, reason: 'driver_rule', detail: 'too many stops' };
  }
  const days = Math.max(elapsedH, 6) / 24;
  const miles = loadedMi + emptyMi;

  // ---------- revenue
  const newIds = stops.filter((s) => s.kind === 'P').map((s) => s.id);
  let revenue = 0, forecastPart = null;
  const lines = [];
  for (const s of stops) if (s.kind === 'D' && s.onboard) revenue += s.revenue;
  for (const id of newIds) {
    const l = ctx.loadById[id];
    let rev = l.rate_cad;
    if (l.status === 'forecast') {
      const fb = l.forecast.fallback_rpm * l.posted_miles;
      rev = l.forecast.confidence * l.rate_cad + (1 - l.forecast.confidence) * fb;
      forecastPart = { id, conf: l.forecast.confidence, posted: l.rate_cad, fallback: fb };
    }
    revenue += rev * (1 + ctx.o.ratePct / 100);
  }

  // ---------- fuel (buy where cheapest ex-tax on the route; IFTA tax owed by miles in each jurisdiction)
  let best = null;
  for (const [j, m] of Object.entries(jurMiles)) {
    if (m < 100 && Object.keys(jurMiles).length > 1) continue;
    const J = ctx.jur[j]; const ex = (J.diesel_usd_gal - J.ifta_tax_usd_gal) * ctx.fx;
    if (!best || ex < best.ex) best = { j, ex };
  }
  if (!best) best = { j: ctx.loc[truck.location].jur, ex: 3.4 * ctx.fx };
  const fuelMult = 1 + ctx.o.fuelPct / 100;
  const reeferGal = reeferH * cp.reefer_unit_gal_h;
  const fuelExTax = (gallons + reeferGal) * best.ex * fuelMult;
  let ifta = 0, wdTax = 0; const iftaBy = [];
  for (const [j, g] of Object.entries(jurGal)) {
    const J = ctx.jur[j]; const tax = g * J.ifta_tax_usd_gal * ctx.fx; ifta += tax;
    const wd = jurMiles[j] * J.weight_distance_usd_mi * ctx.fx; wdTax += wd;
    tolls += jurMiles[j] * J.toll_usd_mi * ctx.fx;
    iftaBy.push({ j, miles: jurMiles[j], gal: g, tax, wd });
  }
  iftaBy.sort((a, b) => b.miles - a.miles);

  // ---------- driver, equipment, time
  const division = ctx.carrier.divisions[truck.division];
  const cpm = truck.team ? cp.driver_pay_mi.team : truck.division === 'CA' ? cp.driver_pay_mi.ca_solo : cp.driver_pay_mi.solo;
  const partialStops = stops.filter((s) => s.partial).length;
  const driverPay = miles * cpm + partialStops * cp.stop_pay + crossings.length * cp.border_crossing_pay + detentionH * cp.detention_pay_h +
    Math.floor(sim.layoverH / 24 + (sim.layoverH >= 12 ? 1 : 0)) * cp.layover_pay_day;
  const maint = miles * cp.maintenance_tires_mi;
  const breakdown = miles * cp.breakdown_reserve_mi;
  const truckTime = days * cp.truck_time_day[truck.equipment];
  let factoring = 0;
  for (const id of newIds) {
    const l = ctx.loadById[id];
    factoring += division.factoring.enabled ? l.rate_cad * division.factoring.fee_pct / 100
      : l.rate_cad * (division.factoring.cost_of_capital_apr / 100) * l.broker.days_to_pay / 365;
  }
  const customs = newIds.filter((id) => ctx.loadById[id].cross_border).length * cp.customs_filing;

  // ---------- where the plan leaves the truck
  const endCity = at;
  const M = ctx.mk[endCity];
  const baseline = { van: 2.16, reefer: 2.6, flatbed: 2.78 }[truck.equipment];   // national averages
  const outRpm = M[`${truck.equipment}_out_rpm`] * (1 + (M.trend_7d || 0));
  // value of where the plan leaves the truck: rate premium on the next ~600 mi load, and the idle time until it comes
  const endValue = (outRpm - baseline) * 600 * ctx.fx;   // market rates are in USD
  let idleH = M.hours_to_next_load;
  let home = null, homePenalty = 0, endValueApplied = endValue;
  if (truck.tripEnd) {
    // every plan finishes at the same place, so the end market is the same for all: no end value, no idle time
    endValueApplied = 0; idleH = 0;
    const by = truck.tripEnd.by;
    const late = by !== null ? Math.max(0, elapsedH - by) : 0;
    home = { met: late <= 0, late, by, city: truck.tripEnd.city, reason: truck.tripEnd.reason };
    if (late > 0) {
      if (truck.rules && truck.rules.homeHard && !opts.ignoreRules) return { ok: false, reason: 'driver_rule', detail: 'misses the trip-end deadline' };
      homePenalty = cp.home_time_miss_penalty + late * 35;   // policy penalty + C$35 per hour late
    }
  }
  const costs = [
    { k: 'fuel', label: `Fuel (bought in ${best.j} at C$${best.ex.toFixed(2)}/gal before tax)`, v: fuelExTax },
    { k: 'ifta', label: 'Fuel tax owed by miles per state/province (IFTA)', v: ifta },
    { k: 'tolls', label: 'Tolls and bridges', v: tolls },
    { k: 'wd', label: 'Weight-distance taxes (OR, KY, NM, NY)', v: wdTax },
    { k: 'driver', label: `Driver pay (${truck.team ? 'team' : 'solo'} C$${cpm.toFixed(2)}/mi + stops, border, detention, layover)`, v: driverPay },
    { k: 'maint', label: 'Maintenance & tires', v: maint },
    { k: 'breakdown', label: 'Breakdown reserve', v: breakdown },
    { k: 'truck', label: `Truck time (${days.toFixed(1)} days × C$${cp.truck_time_day[truck.equipment]})`, v: truckTime },
    { k: 'factoring', label: division.factoring.enabled ? `Factoring (${division.factoring.fee_pct}%)` : 'Cost of waiting to be paid', v: factoring },
    { k: 'customs', label: 'Customs / eManifest filing', v: customs },
  ];
  const totalCost = costs.reduce((s, c) => s + c.v, 0);
  const idleCost = idleH / 24 * cp.truck_time_day[truck.equipment];
  const net = revenue - totalCost + endValueApplied - homePenalty - idleCost;
  const scoreDays = days + idleH / 24;
  return {
    ok: true, stops, legs, newIds, revenue, costs, totalCost, endValue: endValueApplied, marketValue: endValue, endCity, homePenalty, home,
    net, days, elapsedH, idleH, idleCost, scoreDays, score: net / scoreDays, miles, loadedMi, emptyMi, gallons: gallons + reeferGal,
    fuelBuy: best, iftaBy, crossings, restarts: sim.restarts, layoverH: sim.layoverH,
    blocks: sim.blocks, drivers: truck.drivers.length, forecastPart, outRpm,
  };
}

// ---------------------------------------------------------------- plan generation
function loadStops(l) {
  return [
    { kind: 'P', id: l.id, city: l.origin, dcity: l.destination, open: l._po, close: l._pc, dwell: l.shipper_dwell_h, w: l.weight_lb, lf: l.linear_ft, partial: l.partial, temp: l.temp },
    { kind: 'D', id: l.id, city: l.destination, open: l._do, close: l._dc, dwell: l.receiver_dwell_h, w: l.weight_lb, lf: l.linear_ft, partial: l.partial },
  ];
}
const cloneStops = (st) => st.map((s) => ({ ...s }));

const now_ = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
export function planTruck(ctx, truck, opts = {}) {
  const T0 = now_();
  const rules = truck.rules || {};
  const maxLoads = Math.min(opts.maxLoads || 3, rules.maxLoads || 3), beam = opts.beam || 18;
  const maxDeadhead = Math.min(opts.maxDeadhead || 700, rules.maxDeadhead ? rules.maxDeadhead * 1.05 : 700);
  const reasons = {};       // loadId -> reason
  const setReason = (id, r) => {
    const rank = ['range', 'timing', 'driver_rule', 'capacity', 'temp', 'lifo', 'weak', 'used'];
    if (!reasons[id] || rank.indexOf(r) > rank.indexOf(reasons[id])) reasons[id] = r;
  };
  const cands = [];
  const ruleDetail = {};
  for (const l of ctx.loads) {
    const r = screenLoad(ctx, truck, l);
    if (r === 'driver_rule') ruleDetail[l.id] = ruleBreak(ctx, truck, l);
    if (r) reasons[l.id] = r; else { cands.push(l); reasons[l.id] = 'range'; }
  }
  const T1 = now_();
  const base = truck.onboard.map((x) => ({ kind: 'D', id: x.ref, city: x.to, open: x._do, close: x._dc, dwell: x.dwell_h || 1.5, w: x.weight_lb, lf: x.linear_ft, onboard: true, revenue: x.revenue }));
  if (truck.committed) base.splice(Math.min(truck.committed.pos, base.length), 0, { ...truck.committed.P }, { ...truck.committed.D });
  // the current route: what the truck does if the dispatcher books nothing
  // if the truck is already where it must finish, the current route is to sit idle until the deadline
  const baseIn = cloneStops(base);
  if (!base.length && truck.tripEnd && truck.tripEnd.city === truck.location && truck.tripEnd.by)
    baseIn.push({ kind: 'H', id: 'END', city: truck.location, open: 0, close: 1e9, dwell: 0, w: 0, lf: 0, holdUntil: truck.tripEnd.by });
  const baseEval = evaluatePlan(ctx, truck, baseIn, { ignoreRules: true });
  const all = new Map();
  let frontier = [{ stops: base, ids: [] }];
  let evals = 0;
  for (let depth = 1; depth <= maxLoads; depth++) {
    const next = [];
    for (const P of frontier) {
      const cities = [truck.location, ...P.stops.map((s) => s.city)];
      for (const l of cands) {
        if (P.ids.includes(l.id)) continue;
        const near = Math.min(...cities.map((c) => (c === l.origin ? 0 : gcMiles(ctx, c, l.origin) * 1.2)));
        if (near > maxDeadhead) continue;
        const isBase = depth === 1;
        if (isBase) setReason(l.id, 'timing');
        const [p, d] = loadStops(l);
        const n = P.stops.length;
        let bestHere = null;
        for (let i = 0; i <= n; i++) {
          for (let j = i + 1; j <= n + 1; j++) {
            // full truckloads only make sense appended (nothing else fits beside them)
            if (!l.partial && !(i === n && j === n + 1) && truck.onboard.length === 0 && P.stops.every((s) => !s.partial)) continue;
            const st = cloneStops(P.stops);
            st.splice(i, 0, { ...p }); st.splice(j, 0, { ...d });
            evals++;
            const ev = evaluatePlan(ctx, truck, st);
            if (!ev.ok) { if (isBase) { setReason(l.id, ev.reason); if (ev.reason === 'driver_rule' && reasons[l.id] === 'driver_rule') ruleDetail[l.id] = ev.detail; } continue; }
            if (!bestHere || ev.score > bestHere.ev.score) bestHere = { ev, st };
          }
        }
        if (bestHere) {
          const ids = [...P.ids, l.id];
          const key = [...ids].sort().join('+');
          const prev = all.get(key);
          if (!prev || bestHere.ev.score > prev.ev.score) {
            const rec = { key, ids, stops: bestHere.st, ev: bestHere.ev };
            all.set(key, rec); next.push(rec);
          }
          setReason(l.id, 'weak');
        }
      }
    }
    next.sort((a, b) => b.ev.score - a.ev.score);
    frontier = next.slice(0, beam).map((r) => ({ stops: r.stops, ids: r.ids }));
    if (!frontier.length) break;
  }
  const T2 = now_();
  const plans = [...all.values()].sort((a, b) => b.ev.score - a.ev.score);
  // top 3 with distinct strategies: each must have a different main (highest-revenue) load
  const mainOf = (pl) => pl.ids.reduce((m, id) => (ctx.loadById[id].rate_cad > ctx.loadById[m].rate_cad ? id : m), pl.ids[0]);
  const top = [], seen = new Set();
  for (const pl of plans) {
    const m = mainOf(pl);
    if (seen.has(m)) continue;
    seen.add(m); pl.main = m; top.push(pl);
    if (top.length === 3) break;
  }
  for (const pl of top) for (const id of pl.ids) reasons[id] = 'used';
  const funnel = {};
  for (const r of Object.values(reasons)) funnel[r] = (funnel[r] || 0) + 1;
  const result = { truck, top, plans, reasons, ruleDetail, funnel, screened: ctx.loads.length, feasiblePlans: plans.length, evals, baseEval,
    candidates: cands.length, timing: { screen: T1 - T0, simulate: T2 - T1, rank: now_() - T2 } };
  for (const pl of top) {
    pl.why = explain(ctx, truck, pl, top);
    // compare with the current route
    const addedRevenue = pl.ev.revenue - baseEval.revenue;
    const gain = pl.ev.net - baseEval.net;
    pl.vsBase = { addedRevenue, extraCost: addedRevenue - gain, gain };
    // add-ons tested on this plan: same loads + one more
    pl.addOns = plans.filter((q) => q.ids.length === pl.ids.length + 1 && pl.ids.every((id) => q.ids.includes(id)))
      .map((q) => {
        const extra = q.ids.find((id) => !pl.ids.includes(id));
        const why = [];
        if (q.ev.restarts > pl.ev.restarts) why.push('needs a 34-hour restart');
        if (pl.ev.home && pl.ev.home.met && q.ev.home && !q.ev.home.met) why.push('misses the trip-end deadline');
        if (q.ev.days - pl.ev.days > 0.6) why.push(`+${(q.ev.days - pl.ev.days).toFixed(1)} days`);
        return { id: extra, delta: q.ev.score - pl.ev.score, why };
      })
      .sort((a, b) => b.delta - a.delta).slice(0, 3);
  }
  result.flip = top.length >= 2 ? flipAnalysis(ctx, truck, top[0], top[1]) : [];
  return result;
}

// ---------------------------------------------------------------- explanations
const money = (v) => (v < 0 ? '−C$' : 'C$') + Math.abs(Math.round(v)).toLocaleString('en-US');
export { money };

function explain(ctx, truck, pl, top) {
  const ev = pl.ev, bits = [];
  const name = (c) => ctx.loc[c].name.replace(/ \(.*\)/, '');
  const firstLoad = ctx.loadById[pl.ids[0]];
  const dhShare = ev.emptyMi / Math.max(1, ev.miles);
  if (ev.home) bits.push(ev.home.met ? `back in ${name(ev.home.city)} on time` : `${Math.round(ev.home.late)} h late back to ${name(ev.home.city)}`);
  if (ev.forecastPart) bits.push(`depends on tomorrow’s ${name(firstLoad.origin) === name(ctx.loadById[ev.forecastPart.id].origin) ? '' : ''}${name(ctx.loadById[ev.forecastPart.id].origin)} rate holding (${Math.round(ev.forecastPart.conf * 100)}% confidence)`);
  if (ev.layoverH >= 12) bits.push(`waits ${Math.round(ev.layoverH)} h for the load`);
  if (ev.restarts) bits.push(`includes a ${ctx.rules.hos[ctx.loc[truck.location].country].restart_h}-hour restart`);
  if (pl.stops.some((s) => s.partial && s.kind === 'P') && truck.onboard.length) bits.push('fills spare space with a partial');
  else {
    const dh = dhShare < 0.01 ? 'no empty miles' : `${Math.round(dhShare * 100)}% empty miles`;
    bits.push(pl.ids.length > 1 ? `${pl.ids.length} loads, ${dh}` : dh);
  }
  const kinds = pl.ids.map((id) => ctx.loadById[id].kind);
  if (kinds.includes('board') && kinds.some((k) => k !== 'board')) bits.unshift('own freight out, US backhaul home');
  else if (kinds.length && kinds.every((k) => k !== 'board')) bits.unshift('all own freight');
  if (ev.crossings.length) bits.push(`crosses at ${ctx.crossings[ev.crossings[0]].name.split(' / ')[0]}`);
  if (ev.endValue > 120) bits.push(`ends in ${name(ev.endCity)}, a strong reload market`);
  else if (ev.endValue < -120 || ev.idleH > 20) bits.push(`leaves the truck in ${name(ev.endCity)}, a slow market`);
  const lead = `${money(ev.score)}/day net`;
  return `${lead} — ${bits.slice(0, 3).join(', ')}.`;
}

function flipAnalysis(ctx, truck, p1, p2) {
  const a = p1.ev, b = p2.ev, out = [];
  const gap = a.score - b.score;
  if (gap < 15) return [{ lever: 'tie', text: `Plans 1 and 2 are within ${money(gap)}/day — effectively tied. Pick on service or driver preference.`, size: 0 }];
  const main = ctx.loadById[p1.main];
  // 1) rate on #1's main load
  const dRate = (gap * a.scoreDays) / main.posted_miles;
  out.push({ lever: 'rate', text: `If ${main.id}'s rate drops by C$${dRate.toFixed(2)}/mi (to C$${(main.rate_cad / main.posted_miles - dRate).toFixed(2)}/mi), plan 2 wins.`, size: dRate / (main.rate_cad / main.posted_miles) });
  // 2) diesel price
  const gA = a.gallons / a.scoreDays, gB = b.gallons / b.scoreDays;
  if (Math.abs(gA - gB) > 1) {
    const dp = gap / (gA - gB);
    if (Math.abs(dp) < 2.5) out.push({ lever: 'fuel', text: `If diesel ${dp > 0 ? 'rises' : 'falls'} by C$${Math.abs(dp).toFixed(2)}/gal, plan 2 wins.`, size: Math.abs(dp) / 3.8 });
  }
  // 3) delay on #1
  const c = ctx.carrier.cost_profile.truck_time_day[truck.equipment];
  const h = (24 * (a.net - b.score * a.scoreDays)) / (b.score + c);
  if (h > 0 && h < 96) out.push({ lever: 'delay', text: `A ${h.toFixed(0)}-hour delay on plan 1 (breakdown, weather, dwell) makes plan 2 better.`, size: h / 48 });
  // 4) forecast load in plan 1
  if (a.forecastPart) {
    const l = ctx.loadById[a.forecastPart.id];
    const expRev = a.forecastPart.conf * l.rate_cad + (1 - a.forecastPart.conf) * a.forecastPart.fallback;
    const needed = (expRev - gap * a.scoreDays) / l.posted_miles;
    out.push({ lever: 'forecast', text: `Plan 1 waits for ${l.id}, which isn’t posted yet. If it posts below C$${needed.toFixed(2)}/mi (forecast C$${(l.rate_cad / l.posted_miles).toFixed(2)}), plan 2 wins.`, size: 0.05 });
  }
  // 5) forecast load in plan 2
  if (b.forecastPart) {
    const l = ctx.loadById[b.forecastPart.id];
    const needed = l.rate_cad / l.posted_miles + (gap * b.scoreDays) / l.posted_miles / b.forecastPart.conf;
    out.push({ lever: 'forecast', text: `Waiting wins only if ${l.id} actually posts at C$${needed.toFixed(2)}/mi or more (forecast C$${(l.rate_cad / l.posted_miles).toFixed(2)}).`, size: 0.1 });
  }
  return out.sort((x, y) => x.size - y.size).slice(0, 3);
}

export function planFleet(ctx, opts) {
  const res = {};
  for (const t of ctx.trucks) {
    if (t.down) { res[t.id] = { truck: t, down: true, top: [], plans: [], reasons: {}, ruleDetail: {}, funnel: {}, screened: 0, feasiblePlans: 0, evals: 0, baseEval: null, flip: [] }; continue; }
    res[t.id] = planTruck(ctx, t, opts);
  }
  // conflicts: the same load in two trucks' top plans
  const claim = {};
  for (const [tid, r] of Object.entries(res)) for (const pl of r.top) for (const id of pl.ids) (claim[id] ||= new Set()).add(tid);
  for (const [tid, r] of Object.entries(res)) for (const pl of r.top) {
    pl.conflicts = [];
    for (const id of pl.ids) for (const other of claim[id]) if (other !== tid) pl.conflicts.push({ id, truck: other });
  }
  return res;
}

// ---------------------------------------------------------------- breakdown recovery
// For a broken-down truck with a loaded trailer: who can get the load delivered on time, and at what cost to the fleet?
// Each fleet truck is simulated as a rescuer (drive to the trailer, drop its own trailer, hook, deliver, then finish its trip),
// with hours of service, its Driver Profile and its trip end. Cost to the fleet = extra cost of its route + the best option it gives up
// + late penalty. Outside options (power-only truck, dealer repair, mobile mechanic) are costed from the incident quotes.
export function planRecovery(ctx, res, inc) {
  const L = inc.load;
  const rs = makeRescue(ctx, inc);
  const rescue = ctx.loadById[rs.id], lane = rs.lane, dOpen = rs.dOpen, dClose = rs.dClose, P = rs.P, D = rs.D;
  const options = [];
  const late = (h) => (h <= 0 ? 0 : h > 12 ? L.missed_penalty : L.late_penalty);
  for (const t of ctx.trucks) {
    if (t.down) continue;
    const r = res[t.id];
    if (t.committed) { if (t.committed.incId !== inc.id) options.push({ kind: 'truck', id: t.id, truck: t, feasible: false, why: `already assigned to rescue ${t.committed.ref}`, dist: Math.round(route(ctx, t.location, inc.city).miles) }); continue; }
    const base = t.onboard.map((x) => ({ kind: 'D', id: x.ref, city: x.to, open: x._do, close: x._dc, dwell: x.dwell_h || 1.5, w: x.weight_lb, lf: x.linear_ft, onboard: true, revenue: x.revenue }));
    let best = null, fail = null;
    for (let i = 0; i <= base.length; i++) {
      const st = cloneStops(base); st.splice(i, 0, { ...P }, { ...D });
      const ev = evaluatePlan(ctx, t, st);
      if (!ev.ok) { fail = ev.reason === 'capacity' ? 'trailer is loaded — no room to take the freight' : ev.reason === 'driver_rule' ? `Driver Profile: ${ev.detail}` : ev.detail || REASONS[ev.reason] || ev.reason; continue; }
      const p = ev.stops.find((x) => x.kind === 'P' && x.id === rescue.id), d = ev.stops.find((x) => x.kind === 'D' && x.id === rescue.id);
      const lateH = Math.max(0, d._arrive - dClose);
      const extra = r.baseEval.net - ev.net;
      const opp = r.top[0] ? Math.max(0, r.top[0].vsBase.gain) : 0;
      const total = extra + opp + late(lateH);
      if (!best || total < best.total) best = { ev, p, d, lateH, extra, opp, total, pos: i };
    }
    const dist = Math.round(route(ctx, t.location, inc.city).miles);
    if (!best) { options.push({ kind: 'truck', id: t.id, truck: t, feasible: false, why: fail, dist }); continue; }
    const giveUp = r.top[0] ? r.top[0] : null;
    options.push({
      kind: 'truck', id: t.id, truck: t, feasible: true, dist, onTime: best.lateH <= 0, lateH: best.lateH,
      atTrailer: best.p._arrive, delivered: best.d._arrive, extraCost: best.extra, opportunity: best.opp, latePenalty: late(best.lateH),
      total: best.total, ev: best.ev, givesUp: giveUp, pos: best.pos, restarts: best.ev.restarts, tripLate: best.ev.home && !best.ev.home.met ? best.ev.home.late : 0,
    });
  }
  // refine each fleet option: re-plan the truck WITH the rescue committed, so loads it can still do after the rescue count.
  // cost to the fleet = its best profit without the rescue − its best profit with it (+ late penalty)
  const bestNet = (r) => {
    let b = { net: r.baseEval.net, pl: null };
    for (const p of r.plans) if (p.ev.net > b.net) b = { net: p.ev.net, pl: p };
    return b;
  };
  for (const o of options) {
    if (o.kind !== 'truck' || !o.feasible) continue;
    const t = o.truck;
    const tc = { ...t, committed: { incId: inc.id, pos: o.pos, P: { ...P, committed: true }, D: { ...D, committed: true, close: Math.max(dClose, o.delivered + 0.5) }, ref: L.ref, from: inc.truck } };
    const pr = planTruck(ctx, tc, { beam: 10, maxLoads: 2 });
    const without = bestNet(res[t.id]), withR = bestNet(pr);
    o.before = { net: without.net, ev: without.pl ? without.pl.ev : res[t.id].baseEval, ids: without.pl ? without.pl.ids : [] };
    o.after = { net: withR.net, ev: withR.pl ? withR.pl.ev : pr.baseEval, ids: withR.pl ? withR.pl.ids : [] };
    o.extraCost = res[t.id].baseEval.net - pr.baseEval.net;              // route change alone
    o.opportunity = (without.net - withR.net) - o.extraCost;               // change in the loads it can haul
    o.total = without.net - withR.net + o.latePenalty;
  }
  // outside options
  const driveH = lane.miles / ctx.rules.speed_mph;
  for (const o of inc.outside_options) {
    if (o.id === 'POWER_ONLY') {
      const cost = Math.max(o.min, o.rate_mi * lane.miles) + o.dispatch_fee;
      const arr = Math.max(o.eta_h + inc.trailer_swap_h + driveH, 0);
      const lh = Math.max(0, arr - dClose);
      options.push({ kind: 'outside', id: o.id, name: o.name, provider: o.provider, feasible: true, onTime: lh <= 0, lateH: lh, atTrailer: o.eta_h,
        delivered: arr, extraCost: cost, opportunity: 0, latePenalty: late(lh), total: cost + late(lh), reliability: o.reliability,
        note: `C$${o.rate_mi.toFixed(2)}/mi × ${lane.miles} mi (min C$${o.min}) + C$${o.dispatch_fee} fee` });
    } else if (o.id === 'DEALER') {
      const arr = o.repair_ready_h + driveH;
      const lh = Math.max(0, arr - dClose);
      options.push({ kind: 'outside', id: o.id, name: o.name, provider: o.provider, feasible: true, onTime: lh <= 0, lateH: lh, atTrailer: o.repair_ready_h,
        delivered: arr, extraCost: 0, opportunity: 0, latePenalty: late(lh), total: late(lh), reliability: o.reliability,
        note: `Repair (C$${o.cost.toLocaleString('en-US')}) and tow are needed in every option, so only the delay counts here` });
    } else if (o.id === 'MOBILE') {
      const fix = o.eta_h + o.repair_h;
      const po = inc.outside_options.find((x) => x.id === 'POWER_ONLY');
      const poCost = Math.max(po.min, po.rate_mi * lane.miles) + po.dispatch_fee;
      const arrOk = fix + driveH, arrFail = fix + po.eta_h + inc.trailer_swap_h + driveH;
      const lOk = Math.max(0, arrOk - dClose), lFail = Math.max(0, arrFail - dClose);
      const exp = o.cost + o.success_prob * late(lOk) + (1 - o.success_prob) * (poCost + late(lFail));
      options.push({ kind: 'outside', id: o.id, name: o.name, provider: o.provider, feasible: true, onTime: lFail <= 0, lateH: lFail, atTrailer: o.eta_h,
        delivered: o.success_prob >= 0.5 ? arrOk : arrFail, extraCost: exp, opportunity: 0, latePenalty: 0, total: exp, reliability: o.success_prob,
        note: `${Math.round(o.success_prob * 100)}% chance the roadside fix works; otherwise a power-only truck is hired ${fix} h later (expected cost)` });
    }
  }
  const ok = options.filter((o) => o.feasible).sort((a, b) => (a.onTime === b.onTime ? a.total - b.total : a.onTime ? -1 : 1));
  const no = options.filter((o) => !o.feasible).sort((a, b) => a.dist - b.dist);
  const assignedTruck = ctx.trucks.find((t) => t.committed && t.committed.incId === inc.id);
  return { inc, rescue, lane, dOpen, dClose, options: ok, infeasible: no, best: ok[0], assignedTruck: assignedTruck ? assignedTruck.id : null };
}

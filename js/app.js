// Load Scenario Planner — dispatcher screen
import { buildContext, planFleet, money, REASONS, route } from './engine.js';

const FILES = ['meta', 'rules', 'locations', 'jurisdictions', 'markets', 'fleet', 'loads', 'routes'];
const LS_KEY = 'lsp-demo-state-v1';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  raw: null, ctx: null, res: null, truckId: 'T-101', planIdx: 0, openReason: null, tab: 'route',
  saved: { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, bookedPlans: {}, constraints: {} },
};
try { Object.assign(state.saved, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* storage unavailable */ }
state.saved.constraints ||= {};
const persist = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(state.saved)); } catch (e) { /* ignore */ } };

// ---------------------------------------------------------------- time & formatting
const fmtD = (h) => new Date(state.ctx.now + h * 3600e3).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const fmtT = (h) => {
  const d = new Date(state.ctx.now + h * 3600e3);
  return d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
};
const cityName = (c) => state.ctx.loc[c].name;
const short = (c) => state.ctx.loc[c].name.replace(/ \(.*\)/, '');
const cityJ = (c) => `${short(c)}, ${state.ctx.loc[c].jur}`;
const num = (v) => Math.round(v).toLocaleString('en-US');
const REASON_COLORS = { driver_rule: '#0ea5e9', used: '#0b7285', weak: '#67b7c4', timing: '#f59e0b', capacity: '#fb923c', lifo: '#ea580c', range: '#cbd5e1', equipment: '#e2e8f0',
  size: '#fca5a5', border_driver: '#db2777', border_carrier: '#be185d', cabotage: '#a855f7', booked: '#64748b' };

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3200); }
function busy(on, text) { $('#busy').classList.toggle('on', on); if (text) $('#busyText').textContent = text; }

// ---------------------------------------------------------------- load + run
async function loadData() {
  const parts = await Promise.all(FILES.map((f) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(f); return r.json(); })));
  state.raw = Object.fromEntries(FILES.map((f, i) => [f, parts[i]]));
}
function run() {
  state.ctx = buildContext(state.raw, state.saved);
  const t0 = performance.now();
  state.res = planFleet(state.ctx);
  state.ms = Math.round(performance.now() - t0);
}
async function rerun(text) {
  busy(true, text || 'Re-running the engine…');
  await new Promise((r) => setTimeout(r, 30));
  run(); busy(false); render();
}

// ---------------------------------------------------------------- render
function render() {
  const { ctx } = state;
  $('#carrierName').textContent = `${ctx.carrier.name} · ${ctx.raw.meta.dataset.split('—')[1].trim()}`;
  $('#clock').textContent = `${fmtT(0)} ET · demo clock`;
  $('#feedCount').textContent = `${ctx.raw.meta.sources.length} data feeds`;
  renderFleet(); renderTruck();
}

function bestOf(tid) { const r = state.res[tid]; return r.top[0]; }

function renderFleet() {
  const { ctx } = state;
  $('#fleetList').innerHTML = ctx.trucks.map((t) => {
    const b = state.res[t.id].top[0];
    const booked = state.saved.bookedPlans[t.id];
    const nr = activeRules(state.saved.constraints[t.id]).length;
    const flag = booked ? '<span class="tag booked">booked</span>' : nr ? `<span class="tag rules">${nr} rule${nr > 1 ? 's' : ''}</span>` : flagOf(t);
    const dest = t.tripEnd ? (t.tripEnd.city === t.location ? '· round trip' : `→ ${short(t.tripEnd.city)}`) : (t.onboard.length ? `→ ${short(t.onboard[0].to)}` : 'empty');
    return `<button class="tcard ${t.id === state.truckId ? 'sel' : ''}" data-t="${t.id}">
      <div class="row"><span class="tid">${t.id}</span><span class="tbest ${b && b.ev.score < 0 ? 'neg' : ''}">${b ? money(b.ev.score) + '/day' : '—'}</span></div>
      <div class="row"><span class="tloc">${esc(short(t.location))} ${dest}</span>${flag}</div></button>`;
  }).join('');
  $('#fleetSummary').textContent = `${ctx.trucks.length} trucks`;
  const nb = Object.keys(state.saved.bookedPlans).length, nl = Object.keys(state.saved.booked).length;
  const wi = state.saved.fuelPct || state.saved.ratePct || state.saved.borderWaitMult !== 1;
  $('#bookedCount').textContent = nb ? `${nb} truck${nb > 1 ? 's' : ''} booked · ${nl} load${nl === 1 ? '' : 's'}${wi ? ' · what-if on' : ''}` : (wi ? 'What-if settings on' : 'Nothing booked yet');
  $('#btnReset2').classList.toggle('primary', !!(nb || wi));
  document.querySelectorAll('.tcard').forEach((el) => el.onclick = () => { state.truckId = el.dataset.t; state.planIdx = 0; state.tab = 'route'; renderFleet(); renderTruck(); });
}
function flagOf(t) {
  if (t.team) return '<span class="tag info">team</span>';
  if (t.division === 'CA') return '<span class="tag info">Canadian</span>';
  if (t.drivers[0].hos.cycle_left_h < 12) return '<span class="tag warn">low hours</span>';
  if (!t.drivers.every((x) => x.credentials.passport || x.credentials.fast_card)) return '<span class="tag bad">no passport</span>';
  if (t.equipment !== 'van') return `<span class="tag">${t.equipment}</span>`;

  return '';
}

// the truck, and its current route (what happens if nothing is booked)
function currentRoute(r) {
  const t = r.truck, b = r.baseEval, te = t.tripEnd;
  const cities = [t.location, ...b.stops.map((x) => x.city)].filter((c, i, a) => i === 0 || c !== a[i - 1]);
  if (cities.length === 1) {
    if (te) return { route: `Stays in ${short(t.location)} until ${fmtD(te.by)}`, detail: `idle at the yard — truck costs keep running`, b };
    return { route: `Waits in ${short(t.location)} for the next load`, detail: '', b };
  }
  const parts = [];
  if (t.onboard.length) parts.push(`delivers ${t.onboard.map((o) => `${o.ref} (${num(o.weight_lb)} lb)`).join(', ')}`);
  if (te && cities[cities.length - 1] === te.city && (!t.onboard.length || t.onboard[t.onboard.length - 1].to !== te.city)) parts.push(`${parts.length ? 'then ' : ''}drives empty to ${short(te.city)}`);
  return { route: cities.map(short).join(' → '), detail: `${parts.join(', ')} · ${num(b.miles)} mi · ${b.days.toFixed(1)} days`, b };
}
function renderTruck() {
  const { ctx } = state;
  const r = state.res[state.truckId]; const t = r.truck; const d = t.drivers[0];
  const lf = t.onboard.reduce((s, x) => s + x.linear_ft, 0), w = t.onboard.reduce((s, x) => s + x.weight_lb, 0);
  const load = t.onboard.length ? `carrying ${num(w)} lb, ${t.linear_ft - lf} ft of trailer free` : `empty ${esc(t.trailer)}`;
  const te = t.tripEnd;
  const home = te ? ` Must finish in <b>${esc(cityJ(te.city))}</b> by <b>${fmtD(te.by)}</b> <span class="muted">(${esc(te.reason)})</span>.` : ' No fixed trip end.';
  const cr = currentRoute(r);
  $('#truckHeader').innerHTML = `<div class="th-main"><span class="big">${t.id}</span> is in <b>${esc(cityJ(t.location))}</b>, ${load}.${home}</div>
    <div class="current">
      <div><div class="p-label">Current route — if you book nothing</div><div class="cr-route">${esc(cr.route)}</div><div class="muted">${esc(cr.detail)}</div></div>
      <div class="cr-money"><div><span class="muted">Revenue</span><b>${money(cr.b.revenue)}</b></div><div><span class="muted">Costs</span><b>−${money(cr.b.revenue - cr.b.net)}</b></div><div><span class="muted">Profit</span><b class="${cr.b.net < 0 ? 'neg' : ''}">${money(cr.b.net)}</b></div></div>
    </div>
    <div class="rules-bar"><button class="btn profile-btn" id="btnRules"><span class="pi">👤</span> Driver Profile${activeRules(state.saved.constraints[t.id]).length ? ` <span class="pc">${activeRules(state.saved.constraints[t.id]).length}</span>` : ''}</button>${rulesChips(t.id)}</div>
    <div class="th-sub muted">${t.team ? 'Team drivers' : esc(d.name)} · ${d.hos.drive_left_h} h driving left today · ${d.hos.cycle_left_h} h left this week · checked ${r.screened} loads → ${r.top.length} option${r.top.length === 1 ? "" : "s"} below, each <b>adding loads to the current route</b>${te ? ` and finishing in ${esc(short(te.city))}` : ''}</div>`;
  $('#btnRules').onclick = () => openRules(t.id);
  renderPlans(r); renderDetail(r);
}

// ---------------------------------------------------------------- plan naming
function baseName(pl) {
  const ctx = state.ctx, t = state.res[state.truckId].truck;
  const loads = pl.ids.map((id) => ctx.loadById[id]).sort((a, b) => a._po - b._po);
  const main = ctx.loadById[pl.main];
  const fc = loads.find((l) => l.status === 'forecast');
  if (fc) return `Wait a day in ${short(fc.origin)}`;
  const rivalWaits = state.res[state.truckId].top.some((q) => q !== pl && q.ids.some((id) => ctx.loadById[id].status === 'forecast' && ctx.loadById[id].origin === main.origin));
  if (rivalWaits) return `Go now via ${short(main.origin)}`;
  const partials = t.onboard.length ? loads.filter((l) => l.partial) : [];
  // the cities the truck drives through, in order (start → stops → trip end)
  const seq = [t.location, ...pl.ev.stops.map((x) => x.city)].filter((c, k, arr) => k === 0 || c !== arr[k - 1]).map(short).join(' → ');
  if (partials.length) return `Partial to ${partials.map((l) => short(l.destination)).join(' & ')}: ${seq}`;
  return seq;
}
function planName(pl) {
  const top = state.res[state.truckId].top;
  const name = baseName(pl);
  const twins = top.filter((q) => baseName(q) === name);
  if (twins.length < 2) return name;
  const ctx = state.ctx, t = state.res[state.truckId].truck;
  const first = ctx.loadById[pl.ids.slice().sort((a, b) => ctx.loadById[a]._po - ctx.loadById[b]._po)[0]];
  const firstOthers = twins.filter((q) => q !== pl).map((q) => ctx.loadById[q.ids.slice().sort((a, b) => ctx.loadById[a]._po - ctx.loadById[b]._po)[0]]);
  if (firstOthers.every((o) => o.origin !== first.origin) && first.origin !== t.location) return `${name} (from ${short(first.origin)})`;
  if (firstOthers.every((o) => o.partial !== first.partial)) return `${name} (${first.partial ? 'partial' : 'full load'})`;
  if (pl.ids.length !== twins.find((q) => q !== pl).ids.length) return `${name} (${pl.ids.length} loads)`;
  return `${name} (${fmtT(first._po).split(' ')[0]} pickup)`;
}
function bookLabel(loads) {
  const p = loads.filter((l) => l.status !== 'forecast').length, w = loads.length - p;
  const n = (k) => (k === 1 ? '1 load' : `${k} loads`);
  return w ? `Book ${n(p)} + watch ${w}` : `Book ${n(p)}`;
}
const loadLine = (l) => `${esc(short(l.origin))} → ${esc(short(l.destination))}`;

function renderPlans(r) {
  if (!r.top.length) { $('#plans').innerHTML = '<div class="card">No legal plan for this truck with the current data.</div>'; return; }
  const booked = state.saved.bookedPlans[r.truck.id];
  $('#plans').innerHTML = r.top.map((pl, i) => {
    const ev = pl.ev, ctx = state.ctx, v = pl.vsBase;
    const loads = pl.ids.map((id) => ctx.loadById[id]).sort((a, b) => a._po - b._po);
    const rows = loads.map((l) => `<li><span>${loadLine(l)}</span><span class="when">${fmtT(l._po)}</span><span class="amt">${l.status === 'forecast' ? `<span class="tag warn" title="Not posted yet. Expected ${money(l.rate_usd)}; counted at ${Math.round(l.forecast.confidence * 100)}% confidence">~${money(l.rate_usd)}</span>` : money(l.rate_usd)}</span></li>`).join('');
    const why = (pl.why.split(' — ')[1] || '').replace(/\.$/, '').split(', ').slice(0, 2).join(', ');
    const tag = ev.home ? (ev.home.met ? `<span class="tag good">in ${esc(short(ev.home.city))} on time</span>` : `<span class="tag bad">${Math.round(ev.home.late)} h late to ${esc(short(ev.home.city))}</span>`) : '';
    const isBooked = booked && booked.key === pl.key;
    return `<div class="plan ${i === state.planIdx ? 'sel' : ''}" data-i="${i}">
      <div class="p-top"><span class="p-rank">${i === 0 ? 'Best option' : 'Option ' + (i + 1)}</span>${tag}</div>
      <div class="p-name">${esc(planName(pl))}</div>
      <div class="p-label">Loads added to the current route</div>
      <ul class="p-loads">${rows}</ul>
      <table class="p-money">
        <tr><td>Added loads pay${ev.forecastPart ? ' (expected)' : ''}</td><td>+${money(v.addedRevenue)}</td></tr>
        ${v.extraCost >= 0 ? `<tr><td>Extra cost to haul them <span class="muted">(fuel, driver, time…)</span></td><td>−${money(v.extraCost)}</td></tr>` : `<tr><td>Costs less to run than the current route</td><td>+${money(-v.extraCost)}</td></tr>`}
        <tr class="gain ${v.gain < 0 ? 'neg' : ''}"><td>Better than the current route by</td><td>${v.gain >= 0 ? '+' : ''}${money(v.gain)}</td></tr>
      </table>
      <div class="p-trip">Whole trip: <b>${money(ev.net)}</b> profit over ${ev.days.toFixed(1)} days = <b>${money(ev.score)}/day</b> <span class="muted">(ranking)</span></div>
      <div class="p-why">${esc(why.charAt(0).toUpperCase() + why.slice(1))}</div>
      <div class="actions">${isBooked ? '<span class="tag booked">Booked ✓</span>' : `<button class="btn primary" data-act="book" data-i="${i}">${bookLabel(loads)}</button>`}
        <button class="btn link" data-act="view" data-i="${i}">${i === state.planIdx ? 'Showing below ↓' : 'See details'}</button></div>
    </div>`;
  }).join('');
  document.querySelectorAll('.plan').forEach((el) => el.onclick = (e) => {
    const act = e.target.closest('[data-act]'); const i = +el.dataset.i;
    if (act && act.dataset.act === 'book') { e.stopPropagation(); return confirmBook(r, r.top[i]); }
    state.planIdx = i; renderPlans(r); renderDetail(r);
  });
}

// ---------------------------------------------------------------- booking: say exactly what is booked
function confirmBook(r, pl) {
  const ctx = state.ctx, t = r.truck;
  const loads = pl.ids.map((id) => ctx.loadById[id]).sort((a, b) => a._po - b._po);
  const posted = loads.filter((l) => l.status !== 'forecast'), watch = loads.filter((l) => l.status === 'forecast');
  const row = (l) => `<tr><td class="mono">${l.id}</td><td><b>${loadLine(l)}</b><div class="muted">${esc(l.commodity)} · ${num(l.weight_lb)} lb · pickup ${fmtT(l._po)}–${fmtT(l._pc)}</div></td><td>${esc(l.broker.name)}<div class="muted">via ${esc(l.source)}</div></td><td class="amt">${money(l.rate_usd)}</td></tr>`;
  $('#modalBox').innerHTML = `<h3>Book for ${t.id} (${esc(t.drivers.map((d) => d.name).join(' & '))})?</h3>
    <p class="muted">Plan: <b>${esc(planName(pl))}</b> — expected ${money(pl.ev.net)} net, ${money(pl.ev.score)}/day</p>
    ${posted.length ? `<div class="p-label">Book now — rate confirmation requested from the broker</div><table class="btable">${posted.map(row).join('')}</table>` : ''}
    ${watch.length ? `<div class="p-label" style="margin-top:12px">Not posted yet — we’ll alert you when it posts</div><table class="btable">${watch.map(row).join('')}</table>` : ''}
    <p class="muted" style="font-size:12px">Booked loads are removed from every other truck’s options and the fleet is re-planned.</p>
    <div class="actions"><button class="btn primary" id="mOk">Confirm booking</button><button class="btn" id="mCancel">Cancel</button></div>`;
  $('#modal').classList.add('open');
  $('#mCancel').onclick = () => $('#modal').classList.remove('open');
  $('#mOk').onclick = async () => {
    $('#modal').classList.remove('open');
    for (const l of posted) state.saved.booked[l.id] = t.id;
    state.saved.bookedPlans[t.id] = { key: pl.key, ids: pl.ids, name: planName(pl), at: Date.now() };
    persist();
    await rerun('Booking and re-planning the fleet…');
    toast(`Booked ${posted.map((l) => l.id).join(' + ') || 'nothing yet'} for ${t.id}${watch.length ? ` · alert set for ${watch.map((l) => l.id).join(', ')}` : ''}`);
  };
}
$('#modal').onclick = (e) => { if (e.target.id === 'modal') $('#modal').classList.remove('open'); };

// ---------------------------------------------------------------- detail with tabs
const TABS = [['route', 'Route'], ['money', 'Money'], ['hours', 'Driver hours'], ['change', 'What could change'], ['rejected', 'Other loads']];
function renderDetail(r) {
  const pl = r.top[state.planIdx];
  state.tab ||= 'route';
  if (!pl) { $('#detailHead').innerHTML = ''; $('#tabs').innerHTML = ''; $('#tabBody').innerHTML = ''; drawMap(r, null); return; }
  const booked = state.saved.bookedPlans[r.truck.id];
  $('#detailHead').innerHTML = `${booked ? `<div class="booked-banner"><span>Booked for ${r.truck.id}: <b>${esc(booked.name || '')}</b> (${booked.ids.join(' + ')})</span><button class="btn" id="unbook">Undo</button></div>` : ''}
    <h3>${state.planIdx === 0 ? 'Best plan' : 'Plan #' + (state.planIdx + 1)}: ${esc(planName(pl))}</h3>`;
  $('#tabs').innerHTML = TABS.map(([k, v]) => `<button class="tab ${state.tab === k ? 'on' : ''}" data-k="${k}">${v}</button>`).join('');
  document.querySelectorAll('.tab').forEach((el) => el.onclick = () => { state.tab = el.dataset.k; renderDetail(r); });
  const ub = $('#unbook');
  if (ub) ub.onclick = async () => { for (const id of booked.ids) delete state.saved.booked[id]; delete state.saved.bookedPlans[r.truck.id]; persist(); await rerun('Releasing loads…'); };
  const body = { route: tabRoute, money: tabMoney, hours: tabHours, change: tabChange, rejected: tabRejected }[state.tab](r, pl);
  $('#tabBody').innerHTML = body;
  if (state.tab === 'rejected') document.querySelectorAll('.freason').forEach((el) => el.onclick = () => { state.openReason = state.openReason === el.dataset.k ? null : el.dataset.k; renderDetail(r); });
  drawMap(r, pl);
}

function tabRoute(r, pl) {
  const ev = pl.ev, ctx = state.ctx;
  let html = '<ul class="stops">', n = 0;
  ev.stops.forEach((s, i) => {
    const leg = ev.legs[i];
    if (leg && leg.miles > 0) html += `<div class="leg">${leg.loaded ? 'Drive loaded' : 'Drive empty'} ${num(leg.miles)} mi${leg.crossing ? ` · <b style="color:var(--border)">cross border at ${esc(ctx.crossings[leg.crossing].name.split(' / ')[0])}</b>` : ''}</div>`;
    n++;
    const l = ctx.loadById[s.id];
    const what = s.kind === 'H' ? `Trip end — ${esc(r.truck.tripEnd ? r.truck.tripEnd.reason : 'home')}` : s.onboard ? 'Deliver freight already on board (current route)' : `<b class="added">${s.kind === 'P' ? 'Pick up' : 'Deliver'} ${s.id}</b> — added load${s.partial ? ' (partial)' : ''}`;
    const wait = s._waited > 0.5 ? ` · waits ${s._waited.toFixed(0)} h` : '';
    html += `<li><span class="n ${s.kind === 'D' || s.kind === 'H' ? 'd' : ''}">${n}</span><div><b>${esc(cityJ(s.city))}</b><div class="s">${what}${!s.onboard && s.kind === 'P' && l.status === 'forecast' ? ' — <b style="color:var(--warn)">not posted yet</b>' : ''}</div></div>
      <div class="t">${fmtT(s._arrive)}${wait}</div></li>`;
  });
  return html + '</ul>';
}

function tabMoney(r, pl) {
  const ev = pl.ev, ctx = state.ctx;
  const g = (keys) => ev.costs.filter((c) => keys.includes(c.k)).reduce((s, c) => s + c.v, 0);
  const groups = [['Fuel and fuel tax', g(['fuel', 'ifta', 'wd'])], ['Driver pay', g(['driver'])], ['Truck time (lease, insurance)', g(['truck'])],
    ['Maintenance, tires, breakdowns', g(['maint', 'breakdown'])], ['Tolls, customs, factoring', g(['tolls', 'customs', 'factoring'])]];
  let after = 0, afterLabel = '';
  if (ev.home) { after = ev.home.met ? 0 : -ev.homePenalty; afterLabel = ev.home.met ? `Finishes in ${short(ev.home.city)} on time` : `${Math.round(ev.home.late)} h late to ${short(ev.home.city)} (penalty)`; }
  else { after = ev.endValue - ev.idleCost; afterLabel = `Where it leaves the truck (${short(ev.endCity)})`; }
  const max = ev.revenue;
  const bar = (v, c) => `<div class="mbar"><i style="width:${Math.min(100, Math.abs(v) / max * 100)}%;background:${c}"></i></div>`;
  const rows = [`<tr><td>Revenue</td><td>${bar(ev.revenue, 'var(--good)')}</td><td class="v">${money(ev.revenue)}</td></tr>`,
    ...groups.filter(([, v]) => v > 1).map(([k, v]) => `<tr><td>${k}</td><td>${bar(v, '#94a3b8')}</td><td class="v">−${money(v)}</td></tr>`),
    `<tr><td>${esc(afterLabel)}</td><td>${bar(after, after >= 0 ? '#4ade80' : '#f87171')}</td><td class="v">${after >= 0 ? '+' : ''}${money(after)}</td></tr>`,
    `<tr class="total"><td>Net profit</td><td></td><td class="v">${money(ev.net)}</td></tr>`].join('');
  const full = ev.costs.filter((c) => c.v > 0.5).map((c) => `<tr><td>${esc(c.label)}</td><td class="v">−${money(c.v)}</td></tr>`).join('')
    + ev.iftaBy.map((x) => `<tr class="sub"><td>IFTA ${x.j}: ${num(x.miles)} mi</td><td class="v">${money(x.tax + x.wd)}</td></tr>`).join('');
  const v = pl.vsBase;
  const cmp = `<table class="cmp"><tr><th></th><th>Current route</th><th>This option</th><th>Difference</th></tr>
    <tr><td>Revenue</td><td>${money(r.baseEval.revenue)}</td><td>${money(ev.revenue)}</td><td>+${money(v.addedRevenue)}</td></tr>
    <tr><td>All costs</td><td>−${money(r.baseEval.revenue - r.baseEval.net)}</td><td>−${money(ev.revenue - ev.net)}</td><td>−${money(v.extraCost)}</td></tr>
    <tr class="total"><td>Profit</td><td>${money(r.baseEval.net)}</td><td>${money(ev.net)}</td><td>${v.gain >= 0 ? '+' : ''}${money(v.gain)}</td></tr></table>`;
  return `<div class="math"><p class="lead"><b>Compared with the current route</b></p>${cmp}<p class="lead" style="margin-top:16px"><b>This option, cost by cost.</b> The loads pay <b>$${(ev.revenue / ev.miles).toFixed(2)}/mi</b>. After every cost, the carrier keeps <b>$${(ev.net / ev.miles).toFixed(2)}/mi</b>.</p>
    <table>${rows}</table><details><summary>Every cost line</summary><table>${full}</table></details></div>`;
}

function tabChange(r, pl) {
  const levers = state.planIdx === 0 && r.flip ? r.flip.map((f) => `<div class="lever">${esc(f.text)}</div>`).join('') : '<div class="muted">Shown for the best plan.</div>';
  const addons = (pl.addOns || []).map((a) => { const l = state.ctx.loadById[a.id];
    return `<div><span>+ ${loadLine(l)} ($${(l.rate_usd / l.posted_miles).toFixed(2)}/mi)</span><span class="muted">${money(a.delta)}/day${a.why.length ? ' · ' + esc(a.why.join(', ')) : ''}</span></div>`; }).join('') || '<div class="muted">None improved this plan.</div>';
  return `<div class="two"><div><div class="p-label">This plan stops being best if…</div><div class="levers">${levers}</div></div>
    <div class="addons"><div class="p-label">Extra loads tried on this plan</div>${addons}</div></div>`;
}

function tabRejected(r) {
  const order = ['driver_rule', 'weak', 'timing', 'capacity', 'lifo', 'border_driver', 'border_carrier', 'cabotage', 'size', 'booked', 'range', 'equipment'];
  const chips = order.filter((k) => r.funnel[k]).map((k) => `<button class="freason ${state.openReason === k ? 'on' : ''}" data-k="${k}"><i style="background:${REASON_COLORS[k]}"></i>${REASONS[k]} <b>${r.funnel[k]}</b></button>`).join('');
  let list = '';
  if (state.openReason) {
    const ids = Object.entries(r.reasons).filter(([, v]) => v === state.openReason).map(([id]) => id).slice(0, 40);
    list = `<div class="rejects"><table>${ids.map((id) => { const l = state.ctx.loadById[id];
      return `<tr><td class="mono">${id}</td><td>${loadLine(l)}</td><td>${l.equipment}${l.partial ? ' · partial' : ''}</td><td>$${(l.rate_usd / l.posted_miles).toFixed(2)}/mi</td><td class="muted">${state.openReason === 'driver_rule' && r.ruleDetail[id] ? '<b>' + esc(r.ruleDetail[id]) + '</b>' : l.note ? esc(l.note) : ''}</td></tr>`; }).join('')}</table></div>`;
  }
  return `<p class="lead">${r.screened} loads checked. Click a reason to see the loads.${r.funnel.driver_rule ? ` <b>${r.funnel.driver_rule}</b> were removed by the Driver Profile.` : ''}</p><div class="freasons">${chips}</div>${list}`;
}

function tabHours(r, pl) {
  const ev = pl.ev;
  const W = 760, rowH = 24, top = 20, drivers = ev.drivers;
  const end = Math.max(24, Math.ceil(ev.elapsedH / 24) * 24);
  const x = (h) => 44 + (h / end) * (W - 54);
  const H = top + drivers * (rowH + 6) + 24;
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="Inter,sans-serif" font-size="11">`;
  for (let d = 0; d <= end; d += 24) { const m = d + 17; if (m <= end) svg += `<line x1="${x(m)}" x2="${x(m)}" y1="10" y2="${H - 16}" stroke="#e5e7eb"/><text x="${x(m) + 3}" y="11" fill="#6b7280">${fmtT(m + 0.01).split(' ')[0]}</text>`; }
  const col = (b) => (b.s === 'D' ? 'var(--drive)' : b.s === 'ON' ? (b.label.startsWith('Border') ? 'var(--border)' : 'var(--onduty)') : b.label.includes('restart') ? 'var(--restart)' : '#e5e7eb');
  for (let d = 0; d < drivers; d++) {
    const y = top + d * (rowH + 6);
    svg += `<text x="0" y="${y + 16}" fill="#374151" font-weight="600">${drivers > 1 ? 'Drv ' + (d + 1) : 'Driver'}</text>`;
    for (const b of ev.blocks) {
      if (drivers > 1 && b.d !== d && b.s !== 'OFF') continue;
      svg += `<rect x="${x(b.t0)}" y="${y}" width="${Math.max(0.6, x(b.t1) - x(b.t0))}" height="${rowH}" fill="${col(b)}"><title>${esc(b.label)} · ${fmtT(b.t0)}–${fmtT(b.t1)}</title></rect>`;
    }
  }
  ev.stops.forEach((s, i) => { svg += `<circle cx="${x(s._arrive)}" cy="${H - 8}" r="6" fill="${s.kind === 'P' ? 'var(--brand2)' : '#475569'}"/><text x="${x(s._arrive)}" y="${H - 5}" fill="#fff" text-anchor="middle" font-size="8" font-weight="700">${i + 1}</text>`; });
  svg += '</svg>';
  const drive = ev.blocks.filter((b) => b.s === 'D').reduce((s, b) => s + b.t1 - b.t0, 0);
  const note = ev.restarts ? `Needs a ${state.ctx.rules.hos.US.restart_h}-hour restart: the driver runs out of weekly hours.` : 'Fits within the driver’s legal hours — no restart needed.';
  return `<p class="lead">${note} ${drive.toFixed(0)} h of driving over ${ev.days.toFixed(1)} days.</p><div class="hos">${svg}</div>
    <div class="hos-legend"><span><i style="background:var(--drive)"></i>Driving</span><span><i style="background:var(--onduty)"></i>Loading / fuel</span><span><i style="background:var(--border)"></i>Border</span><span><i style="background:#e5e7eb"></i>Rest</span><span><i style="background:var(--restart)"></i>Weekly restart</span></div>`;
}

// ---------------------------------------------------------------- map
let map, layer;
function drawMap(r, pl) {
  const ctx = state.ctx;
  if (!window.L) return;
  if (!map) {
    map = L.map('map', { zoomControl: true, attributionControl: true }).setView([42, -95], 4);
    // OpenStreetMap standard tiles: no API key; softened with a CSS filter (.leaflet-tile-pane) to keep the routes readable
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 12 }).addTo(map);
  }
  if (layer) layer.remove();
  layer = L.layerGroup().addTo(map);
  const P = (c) => [ctx.loc[c].lat, ctx.loc[c].lon];
  for (const t of ctx.trucks) {
    const sel = t.id === r.truck.id;
    L.circleMarker(P(t.location), { radius: sel ? 8 : 5, color: '#fff', weight: 2, fillColor: sel ? '#0b7285' : '#64748b', fillOpacity: 1 })
      .bindTooltip(`${t.id} · ${short(t.location)}`, { direction: 'top' }).addTo(layer);
  }
  const pts = [P(r.truck.location)];
  // current route (book nothing): faint grey underneath
  for (const leg of r.baseEval.legs || []) {
    if (leg.from === leg.to) continue;
    const path = [P(leg.from), ...leg.via, P(leg.to)];
    L.polyline(path, { color: '#9ca3af', weight: 7, opacity: 0.35 }).bindTooltip('Current route (book nothing)').addTo(layer);
    pts.push(...path);
  }
  if (pl) {
    for (const leg of pl.ev.legs) {
      if (leg.from === leg.to) continue;
      const path = [P(leg.from), ...leg.via, P(leg.to)];
      L.polyline(path, { color: leg.loaded ? '#0b7285' : '#94a3b8', weight: leg.loaded ? 4 : 3, dashArray: leg.loaded ? null : '6 6', opacity: 0.9 }).addTo(layer);
      if (leg.crossing) { const c = ctx.crossings[leg.crossing]; L.circleMarker([c.lat, c.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#db2777', fillOpacity: 1 }).bindTooltip(c.name).addTo(layer); pts.push([c.lat, c.lon]); }
      pts.push(...path);
    }
    pl.ev.stops.forEach((s, i) => {
      L.marker(P(s.city), { icon: L.divIcon({ className: '', html: `<div style="width:20px;height:20px;border-radius:50%;background:${s.kind === 'P' ? '#0b7285' : '#475569'};color:#fff;font:700 11px Inter,sans-serif;display:grid;place-items:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transform:translate(${i * 3}px,${-i * 3}px)">${i + 1}</div>`, iconSize: [20, 20], iconAnchor: [10, 10] }) })
        .bindTooltip(`${i + 1}. ${s.kind === 'P' ? 'Pick up' : 'Deliver'} ${s.id} · ${cityName(s.city)}`).addTo(layer);
    });
  }
  map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 7 });
  $('#mapLegend').innerHTML = '<span><i style="background:#9ca3af;opacity:.5;height:6px"></i>current route</span><span><i style="background:#0b7285"></i>loaded</span><span><i style="background:repeating-linear-gradient(90deg,#94a3b8 0 5px,transparent 5px 9px)"></i>empty</span><span><i style="background:#db2777;height:8px;width:8px;border-radius:50%"></i>border</span>';
  setTimeout(() => map.invalidateSize(), 50);
}

// ---------------------------------------------------------------- drawers
function openDrawer(html) { $('#drawerBody').innerHTML = html; $('#drawer').classList.add('open'); }
$('#drawerClose').onclick = () => $('#drawer').classList.remove('open');
$('#drawer').onclick = (e) => { if (e.target.id === 'drawer') $('#drawer').classList.remove('open'); };

$('#btnSources').onclick = () => {
  const m = state.ctx.raw.meta;
  openDrawer(`<h3>Where every number comes from</h3><p class="muted">In the demo these feeds are simulated JSON files in <span class="mono">/data</span>. Swap a file and the plans re-rank. In production each one is a live API.</p>
    ${m.sources.map((s) => `<div class="src"><b>${esc(s.feed)}</b><div>${esc(s.provider)}</div><div class="muted">${esc(s.what)}</div><div class="mono muted">${esc(s.file)} · as of ${s.as_of === 'static' ? 'static' : fmtT((Date.parse(s.as_of) - state.ctx.now) / 3600e3) + ' ET'}</div></div>`).join('')}
    <p class="muted" style="font-size:12px">${esc(m.generated_by)} · FX ${m.fx_cad_usd} USD per CAD · ${esc(m.timezone_note)}</p>`);
};

$('#btnWhatIf').onclick = () => {
  const s = state.saved;
  openDrawer(`<h3>What-if</h3><p class="muted">Change the inputs and the whole fleet is re-planned.</p>
    <div class="slider"><label>Diesel price <span id="vf">${s.fuelPct > 0 ? '+' : ''}${s.fuelPct}%</span></label><input type="range" id="sf" min="-30" max="40" step="5" value="${s.fuelPct}"></div>
    <div class="slider"><label>Load board rates <span id="vr">${s.ratePct > 0 ? '+' : ''}${s.ratePct}%</span></label><input type="range" id="sr" min="-20" max="20" step="2" value="${s.ratePct}"></div>
    <div class="slider"><label>Border wait times <span id="vb">×${s.borderWaitMult}</span></label><input type="range" id="sb" min="0.5" max="4" step="0.5" value="${s.borderWaitMult}"></div>
    <button class="btn primary" id="applyWhatIf">Re-plan the fleet</button>`);
  const upd = () => { $('#vf').textContent = `${+$('#sf').value > 0 ? '+' : ''}${$('#sf').value}%`; $('#vr').textContent = `${+$('#sr').value > 0 ? '+' : ''}${$('#sr').value}%`; $('#vb').textContent = `×${$('#sb').value}`; };
  ['#sf', '#sr', '#sb'].forEach((id) => $(id).oninput = upd);
  $('#applyWhatIf').onclick = async () => {
    s.fuelPct = +$('#sf').value; s.ratePct = +$('#sr').value; s.borderWaitMult = +$('#sb').value; persist();
    $('#drawer').classList.remove('open'); await rerun('Re-planning with the new inputs…');
    toast(`Diesel ${s.fuelPct >= 0 ? '+' : ''}${s.fuelPct}% · rates ${s.ratePct >= 0 ? '+' : ''}${s.ratePct}% · border ×${s.borderWaitMult}`);
  };
};

async function resetDemo() {
  state.saved = { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, bookedPlans: {}, constraints: {} }; persist();
  state.truckId = 'T-101'; state.planIdx = 0; state.tab = 'route'; state.openReason = null;
  await rerun('Resetting the demo…'); toast('Demo reset — all bookings cleared');
}
$('#btnReset').onclick = resetDemo;
$('#btnReset2').onclick = resetDemo;

// ---------------------------------------------------------------- driver constraints
const RULE_LABELS = {
  homeMode: (v, c) => (v === 'none' ? 'Open trip end' : v === 'set' ? `Finish in ${short(c.home)} by ${fmtD((Date.parse(c.homeBy) - state.ctx.now) / 3600e3)}` : null),
  homeHard: () => 'Trip-end deadline is a must',
  maxDays: (v) => `Max ${v} days out`,
  noRestart: () => 'No restart on the road',
  maxLoads: (v) => `Max ${v} load${v > 1 ? 's' : ''} per plan`,
  maxStops: (v) => `Max ${v} stops`,
  maxDeadhead: (v) => `Empty legs ≤ ${v} mi`,
  maxWait: (v) => `Waits ≤ ${v} h`,
  noPartials: () => 'No partials',
  onlyPosted: () => 'Posted loads only',
  noBorder: () => 'No border crossings',
  passport: (v) => (v ? 'Has passport' : 'No passport'),
  fast: (v) => (v ? 'Has FAST card' : 'No FAST card'),
  avoid: (v) => `Avoid ${v.join(', ')}`,
  minRpm: (v) => `Loads ≥ $${(+v).toFixed(2)}/mi`,
  maxWeight: (v) => `Loads ≤ ${num(v)} lb`,
  excludeCommodities: (v) => `No ${v.join(', ').toLowerCase()}`,
  minCredit: (v) => `Broker credit ≥ ${v}`,
  maxDaysToPay: (v) => `Paid within ${v} days`,
};
function activeRules(c) {
  if (!c) return [];
  return Object.entries(c).filter(([k, v]) => RULE_LABELS[k] && v !== undefined && v !== null && v !== false && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => RULE_LABELS[k](v, c)).filter(Boolean);
}
function rulesChips(tid) {
  const rs = activeRules(state.saved.constraints[tid]);
  return rs.length ? rs.map((x) => `<span class="tag rules">${esc(x)}</span>`).join(' ') : '<span class="muted" style="font-size:12px">No limits set in the Driver Profile — all legal plans are considered.</span>';
}

function openRules(tid) {
  const ctx = state.ctx, t = ctx.trucks.find((x) => x.id === tid);
  const raw = ctx.raw.fleet.trucks.find((x) => x.id === tid);
  const c = state.saved.constraints[tid] || {};
  const d0 = raw.drivers[0];
  const jurs = Object.keys(ctx.jur).sort((a, b) => (ctx.jur[a].country === ctx.jur[b].country ? a.localeCompare(b) : ctx.jur[a].country === 'US' ? -1 : 1));
  const comms = [...new Set(ctx.loads.filter((l) => l.equipment === t.equipment).map((l) => l.commodity))].sort();
  const homeBy = c.homeBy || (raw.trip_end && raw.trip_end.by);
  const toLocal = (iso) => { if (!iso) return ''; const dt = new Date(Date.parse(iso) - 5 * 3600e3); return dt.toISOString().slice(0, 16); };
  const cities = Object.values(ctx.loc).sort((a, b) => a.name.localeCompare(b.name));
  const num_ = (id, label, val, hint, step = 1) => `<label class="f"><span>${label}</span><input type="number" id="${id}" value="${val ?? ''}" step="${step}" placeholder="no limit"><em>${hint}</em></label>`;
  const chk = (id, label, val, hint) => `<label class="c"><input type="checkbox" id="${id}" ${val ? 'checked' : ''}><span>${label}${hint ? `<em>${hint}</em>` : ''}</span></label>`;
  $('#modalBox').classList.add('wide');
  $('#modalBox').innerHTML = `<h3>Driver Profile — ${t.id} · ${esc(raw.drivers.map((x) => x.name).join(' & '))}</h3>
    <p class="muted">Anything set here is a hard limit: loads and plans that break it are removed before ranking.</p>
    <div class="rules-grid">
      <section><h4>Trip end</h4>
        <label class="f"><span>Where the truck must finish</span><select id="rHomeMode">
          <option value="" ${!c.homeMode ? 'selected' : ''}>From dispatch: ${raw.trip_end ? esc(short(raw.trip_end.city)) + ' — ' + esc(raw.trip_end.reason) : 'none'}</option>
          <option value="set" ${c.homeMode === 'set' ? 'selected' : ''}>Set a different place and deadline</option>
          <option value="none" ${c.homeMode === 'none' ? 'selected' : ''}>Open — no fixed trip end</option></select></label>
        <div id="rHomeSet" style="display:${c.homeMode === 'set' ? 'block' : 'none'}">
          <label class="f"><span>Finish in</span><select id="rHome">${cities.map((x) => `<option value="${x.id}" ${(c.home || (raw.trip_end && raw.trip_end.city)) === x.id ? 'selected' : ''}>${esc(x.name)}, ${x.jur}</option>`).join('')}</select></label>
          <label class="f"><span>By (ET)</span><input type="datetime-local" id="rHomeBy" value="${toLocal(homeBy)}"></label>
        </div>
        ${chk('rHomeHard', 'Deadline is a must', c.homeHard, 'Otherwise being late is charged as a penalty')}
      </section>
      <section><h4>Trip limits</h4>
        ${num_('rMaxDays', 'Max days out', c.maxDays, 'From now to the last delivery', 0.5)}
        ${num_('rMaxLoads', 'Max loads per plan', c.maxLoads, '1 to 3')}
        ${num_('rMaxStops', 'Max stops', c.maxStops, 'Pickups + deliveries')}
        ${num_('rMaxDeadhead', 'Max empty miles per leg', c.maxDeadhead, 'Deadhead between loads')}
        ${num_('rMaxWait', 'Max wait at a stop (h)', c.maxWait, 'Early arrival / waiting for a load', 1)}
        ${chk('rNoRestart', 'No 34-hour restart on the road', c.noRestart)}
      </section>
      <section><h4>Documents & border</h4>
        ${chk('rPassport', 'Passport', c.passport !== undefined ? c.passport : d0.credentials.passport)}
        ${chk('rFast', 'FAST card', c.fast !== undefined ? c.fast : d0.credentials.fast_card)}
        ${chk('rNoBorder', 'No border crossings', c.noBorder, 'Even with documents')}
      </section>
      <section><h4>Freight</h4>
        ${num_('rMinRpm', 'Min rate ($/mi)', c.minRpm, 'Each load', 0.05)}
        ${num_('rMaxWeight', 'Max load weight (lb)', c.maxWeight, `Trailer limit ${num(t.payload_lb)} lb`, 500)}
        ${chk('rNoPartials', 'No partial / multi-stop loads', c.noPartials)}
        ${chk('rOnlyPosted', 'Posted loads only (no forecasts)', c.onlyPosted)}
        <div class="f"><span>Won’t haul</span><div class="chips">${comms.map((x) => `<label class="chipbox"><input type="checkbox" class="rComm" value="${esc(x)}" ${(c.excludeCommodities || []).includes(x) ? 'checked' : ''}>${esc(x)}</label>`).join('')}</div></div>
      </section>
      <section><h4>Brokers & payment</h4>
        ${num_('rMinCredit', 'Min broker credit score', c.minCredit, '0–100')}
        ${num_('rMaxDtp', 'Paid within (days)', c.maxDaysToPay, 'Broker days to pay')}
      </section>
      <section class="span2"><h4>Avoid states / provinces</h4><p class="muted" style="margin:0 0 6px;font-size:12px">The plan can’t pick up, deliver or drive through these.</p>
        <div class="chips">${jurs.map((j) => `<label class="chipbox ${ctx.jur[j].country === 'CA' ? 'ca' : ''}"><input type="checkbox" class="rAvoid" value="${j}" ${(c.avoid || []).includes(j) ? 'checked' : ''}>${j}</label>`).join('')}</div>
      </section>
    </div>
    <div class="actions" style="margin-top:14px"><button class="btn primary" id="rSave">Save & re-plan</button><button class="btn" id="rClear">Clear all constraints</button><button class="btn" id="rCancel">Cancel</button></div>`;
  $('#modal').classList.add('open');
  $('#rHomeMode').onchange = () => { $('#rHomeSet').style.display = $('#rHomeMode').value === 'set' ? 'block' : 'none'; };
  const close = () => { $('#modal').classList.remove('open'); $('#modalBox').classList.remove('wide'); };
  $('#rCancel').onclick = close;
  const apply = async (nc) => {
    const before = state.res[tid];
    const was = { n: before.top.length, best: before.top[0] ? before.top[0].ev.score : null };
    if (Object.keys(nc).length) state.saved.constraints[tid] = nc; else delete state.saved.constraints[tid];
    persist(); close(); state.truckId = tid; state.planIdx = 0;
    await rerun('Applying the Driver Profile and re-planning…');
    const r = state.res[tid];
    toast(`${tid}: ${r.funnel.driver_rule || 0} loads removed by the Driver Profile · ${r.top.length} option${r.top.length === 1 ? '' : 's'}${r.top[0] ? ` · best ${money(r.top[0].ev.score)}/day` : ''}${was.best !== null ? ` (was ${money(was.best)}/day)` : ''}`);
  };
  $('#rClear').onclick = () => apply({});
  $('#rSave').onclick = () => {
    const n = (id) => { const v = $(id).value; return v === '' ? undefined : +v; };
    const nc = {
      homeMode: $('#rHomeMode').value || undefined,
      homeHard: $('#rHomeHard').checked || undefined,
      maxDays: n('#rMaxDays'), maxLoads: n('#rMaxLoads'), maxStops: n('#rMaxStops'), maxDeadhead: n('#rMaxDeadhead'), maxWait: n('#rMaxWait'),
      noRestart: $('#rNoRestart').checked || undefined, noBorder: $('#rNoBorder').checked || undefined,
      minRpm: n('#rMinRpm'), maxWeight: n('#rMaxWeight'), noPartials: $('#rNoPartials').checked || undefined, onlyPosted: $('#rOnlyPosted').checked || undefined,
      minCredit: n('#rMinCredit'), maxDaysToPay: n('#rMaxDtp'),
      excludeCommodities: [...document.querySelectorAll('.rComm:checked')].map((x) => x.value),
      avoid: [...document.querySelectorAll('.rAvoid:checked')].map((x) => x.value),
    };
    if (nc.homeMode === 'set') { nc.home = $('#rHome').value; nc.homeBy = $('#rHomeBy').value ? $('#rHomeBy').value + ':00-05:00' : null; }
    if ($('#rPassport').checked !== !!d0.credentials.passport) nc.passport = $('#rPassport').checked;
    if ($('#rFast').checked !== !!d0.credentials.fast_card) nc.fast = $('#rFast').checked;
    if (nc.maxLoads) nc.maxLoads = Math.max(1, Math.min(3, nc.maxLoads));
    for (const k of Object.keys(nc)) if (nc[k] === undefined || (Array.isArray(nc[k]) && !nc[k].length)) delete nc[k];
    apply(nc);
  };
}

// ---------------------------------------------------------------- boot
(async function boot() {
  busy(true, 'Loading feeds…');
  try { await loadData(); } catch (e) {
    busy(false);
    document.querySelector('.work').innerHTML = `<div class="card">Could not load the data files (${esc(e.message)}). Open the demo through a web server (GitHub Pages, or <span class="mono">python3 -m http.server</span>), not as a local file.</div>`;
    return;
  }
  busy(true, 'Running the engine on every truck…');
  await new Promise((r) => setTimeout(r, 30));
  run(); busy(false); render();
})();

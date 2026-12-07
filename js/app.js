// Dispatch Control Tower — dispatcher screen
import { buildContext, planFleet, planRecovery, money, REASONS, route } from './engine.js';

const FILES = ['meta', 'rules', 'locations', 'jurisdictions', 'markets', 'fleet', 'loads', 'routes', 'incidents', 'freight_bills', 'deliveries'];
const LS_KEY = 'lsp-demo-state-v1';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  raw: null, ctx: null, res: null, truckId: 'T-201', planIdx: 0, openReason: null, tab: 'route', view: 'dashboard', incId: null,
  saved: { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, bookedPlans: {}, constraints: {}, tasksDone: {}, recovery: {}, sla: {} },
};
try { Object.assign(state.saved, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* storage unavailable */ }
state.saved.constraints ||= {}; state.saved.tasksDone ||= {}; state.saved.recovery ||= {}; state.saved.sla ||= {};
const persist = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(state.saved)); } catch (e) { /* ignore */ } };

// ---------------------------------------------------------------- time & formatting
const fmtD = (h) => new Date(state.ctx.now + h * 3600e3).toLocaleString('en-US', { timeZone: 'America/Halifax', weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const fmtT = (h) => {
  const d = new Date(state.ctx.now + h * 3600e3);
  return d.toLocaleString('en-US', { timeZone: 'America/Halifax', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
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
  state.fetchMs = {};
  const parts = await Promise.all(FILES.map((f) => { const t = performance.now(); return fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(f); return r.json(); }).then((j) => { state.fetchMs[f] = performance.now() - t; return j; }); }));
  state.raw = Object.fromEntries(FILES.map((f, i) => [f, parts[i]]));
}
function run() {
  const t0 = performance.now();
  state.ctx = buildContext(state.raw, state.saved);
  const t1 = performance.now();
  state.res = planFleet(state.ctx);
  const t2 = performance.now();
  state.recovery = (state.raw.incidents ? state.raw.incidents.incidents : []).map((inc) => { const a = performance.now(); const r = planRecovery(state.ctx, state.res, inc); r.ms = performance.now() - a; return r; });
  const t3 = performance.now();
  state.ms = Math.round(t3 - t0);
  state.runMs = { context: t1 - t0, plan: t2 - t1, recovery: t3 - t2 };
}
async function rerun(text) {
  busy(true, text || 'Re-running the engine…');
  await new Promise((r) => setTimeout(r, 30));
  run(); busy(false); render();
}
const fmtIn = (h) => {
  if (h <= 0.05) return 'now';
  const d = Math.floor(h / 24), hh = Math.floor(h % 24), m = Math.round((h % 1) * 60);
  return d ? `in ${d} d ${hh} h` : hh ? `in ${hh} h ${m ? m + ' min' : ''}`.trim() : `in ${m} min`;
};

// ---------------------------------------------------------------- render
function render() {
  const { ctx } = state;
  $('#clock').textContent = `🕖 ${fmtT(0)} AT`; $('#clock').title = 'Demo clock — the demo is frozen at Monday 07:00 Atlantic time';
  $('#feedCount').textContent = `${ctx.raw.meta.sources.length} data feeds`;
  renderFleet(); renderView();
}
function renderView() {
  for (const v of ['dashboard', 'planner', 'recovery', 'boards', 'sla']) $(`#view${v[0].toUpperCase() + v.slice(1)}`).style.display = state.view === v ? '' : 'none';
  document.querySelectorAll('.view').forEach((b) => b.classList.toggle('on', b.dataset.v === state.view || (state.view === 'recovery' && b.dataset.v === 'dashboard')));
  const open = buildTasks().filter((t) => !t.done && (t.sev === 'critical' || t.sev === 'high')).length;
  $('#taskBadge').textContent = open || '';
  $('#slaBadge').textContent = slaCounts().open || '';
  if (state.view === 'dashboard') renderDashboard();
  else if (state.view === 'recovery') renderRecovery();
  else if (state.view === 'boards') renderBoards();
  else if (state.view === 'sla') renderSla();
  else renderTruck();
  window.scrollTo(0, 0);
}
function go(view, opts = {}) {
  if (opts.truck) { state.truckId = opts.truck; state.planIdx = opts.planIdx || 0; state.tab = opts.tab || 'route'; }
  if (opts.inc) state.incId = opts.inc;
  state.view = view; renderFleet(); renderView();
}
document.querySelectorAll('.view').forEach((b) => b.onclick = () => { if (b.dataset.v === 'sla') { state.slaFilter = 'attn'; state.slaOpts = null; } go(b.dataset.v); });

function bestOf(tid) { const r = state.res[tid]; return r.top[0]; }

function tmsStatus(t) {
  if (t.down) return 'UNAVAIL';
  if (t.committed || state.saved.bookedPlans[t.id]) return 'ASSGN';
  return t.tms_status || 'AVAIL';
}
const statusPill = (code) => `<span class="tms ${code.toLowerCase()}" title="${esc((state.ctx.rules.tms_status_codes || {})[code] || code)}">${code}</span>`;
function truckPriority(tasks) {
  // most urgent open task per truck: severity first, then how soon it must be decided
  const pr = {};
  for (const t of tasks) {
    if (t.done) continue;
    const score = SEV[t.sev].rank * 1000 + Math.min(999, t.due ?? 999);
    for (const id of t.trucks || []) if (!(id in pr) || score < pr[id].score) pr[id] = { score, task: t };
  }
  return pr;
}
function renderFleet() {
  const { ctx } = state;
  const tasks = buildTasks(), pr = truckPriority(tasks);
  const act = ctx.trucks.map((t) => ({ t, p: pr[t.id] })).sort((a, b) => (a.p ? a.p.score : 9000) - (b.p ? b.p.score : 9000) || a.t.id.localeCompare(b.t.id));
  const need = act.filter((x) => x.p), handled = act.filter((x) => !x.p);
  const card = ({ t, p }) => {
    const b = state.res[t.id].top[0];
    const booked = state.saved.bookedPlans[t.id];
    const nr = activeRules(state.saved.constraints[t.id]).length;
    const flag = t.down ? (t.rescuedBy ? `<span class="tag good">load → ${esc(String(t.rescuedBy).split(' ')[0])}</span>` : '<span class="tag bad">broken down</span>') : t.committed ? '<span class="tag rescue">rescue</span>' : booked ? '<span class="tag booked">booked</span>' : nr ? `<span class="tag rules">${nr} rule${nr > 1 ? 's' : ''}</span>` : flagOf(t);
    const dest = t.tripEnd ? (t.tripEnd.city === t.location ? '· round trip' : `→ ${short(t.tripEnd.city)}`) : (t.onboard.length ? `→ ${short(t.onboard[0].to)}` : 'empty');
    const why = p ? `<div class="tnext ${p.task.sev}">${p.task.sev === 'critical' ? '⏰ act now' : p.task.due !== null && p.task.due !== undefined ? `⏰ ${fmtIn(p.task.due).replace('in ', '')}` : '•'} · ${esc(p.task.kind)}</div>` : '';
    return `<button class="tcard ${t.id === state.truckId && state.view !== 'dashboard' ? 'sel' : ''} ${t.down ? 'down' : ''}" data-t="${t.id}">
      <div class="row"><span class="tid">${t.id} ${statusPill(tmsStatus(t))}</span><span class="tbest ${b && b.ev.score < 0 ? 'neg' : ''}">${b ? money(b.ev.score) + '/day' : '—'}</span></div>
      <div class="row"><span class="tloc">${esc(short(t.location))} ${dest}</span>${flag}</div>${why}</button>`;
  };
  const sched = (ctx.raw.fleet.on_schedule || []).slice().sort((a, b) => Date.parse(a.next_event) - Date.parse(b.next_event));
  const kindDot = { depship: '#16a34a', arrship: '#0ea5e9', arrcons: '#0ea5e9', depcons: '#16a34a', assgn: '#0e5e6f', unavail: '#94a3b8', enroute: '#16a34a', loading: '#0ea5e9', unloading: '#0ea5e9', break: '#94a3b8', shop: '#f59e0b', home: '#94a3b8', booked: '#0e5e6f' };
  const SR = { late: 0, risk: 1, warn: 2, ok: 3, arrived: 4 };
  const slaBy = {}; for (const d of buildSla()) if (!slaBy[d.truck] || SR[d.state] < SR[slaBy[d.truck].state]) slaBy[d.truck] = d;
  const srank = (x) => ({ late: 0, risk: 1, warn: 2 }[(slaBy[x.id] || {}).state] ?? 3);
  sched.sort((a, b) => srank(a) - srank(b));
  const srow = (x) => {
    const h = (Date.parse(x.next_event) - ctx.now) / 3600e3, d = slaBy[x.id];
    let det = x.detail.replace(/\d{4}-\d\d-\d\dT[\d:]+[+-]\d\d:\d\d/, fmtT(h));
    if (d && ['late', 'risk', 'warn'].includes(d.state)) det = `ETA ${fmtT(d.eta)} · window closes ${fmtT(d.close)}`;
    const flagS = d && ['late', 'risk', 'warn'].includes(d.state) ? `<span class="dl ${d.state} sflag" data-sla="${esc(d.fb)}" title="${esc(d.cause ? d.cause.text : '')}">${{ late: 'late', risk: 'at risk', warn: 'delay ahead' }[d.state]}</span>` : '';
    return `<div class="srow" title="On schedule — no decision needed. ${esc(x.driver)} · ${x.equipment}"><i style="background:${kindDot[x.kind] || '#94a3b8'}"></i><span class="tid">${x.id}<br>${statusPill(x.tms_status || 'AVAIL')}</span><span class="sst">${esc(x.status.split(' · ')[1] || x.status)} ${flagS}<em>${esc(x.status.split(' · ')[0])} · ${esc(det)}</em></span></div>`;
  };
  $('#fleetList').innerHTML = `
    <div class="fsec">Needs a decision <span>${need.length}</span></div>${need.map(card).join('')}
    ${handled.length ? `<div class="fsec">Handled <span>${handled.length}</span></div>${handled.map(card).join('')}` : ''}
    <div class="fsec">Running — no planning needed <span>${sched.length}</span></div><div class="slist">${sched.map(srow).join('')}</div>`;
  $('#fleetSummary').textContent = `${ctx.trucks.length + sched.length} trucks`;
  const nb = Object.keys(state.saved.bookedPlans).length, nl = Object.keys(state.saved.booked).length;
  const wi = state.saved.fuelPct || state.saved.ratePct || state.saved.borderWaitMult !== 1;
  $('#bookedCount').textContent = nb ? `${nb} truck${nb > 1 ? 's' : ''} booked · ${nl} load${nl === 1 ? '' : 's'}${wi ? ' · what-if on' : ''}` : (wi ? 'What-if settings on' : 'Nothing booked yet');
  $('#btnReset2').classList.toggle('primary', !!(nb || wi || Object.keys(state.saved.recovery).length));
  document.querySelectorAll('.sflag').forEach((el) => el.onclick = () => { state.slaOpen = el.dataset.sla; state.slaFilter = 'attn'; go('sla'); });
  document.querySelectorAll('.tcard').forEach((el) => el.onclick = () => {
    const t = state.ctx.trucks.find((x) => x.id === el.dataset.t);
    if (t.down) { const inc = state.recovery.find((r) => r.inc.truck === t.id); state.truckId = t.id; return go('recovery', { inc: inc && inc.inc.id }); }
    go('planner', { truck: t.id });
  });
}
function flagOf(t) {
  if (t.team) return '<span class="tag info">team</span>';
  if (t.drivers[0].hos.cycle_left_h < 12) return '<span class="tag warn">low hours</span>';
  if (!t.drivers.every((x) => x.credentials.passport || x.credentials.fast_card)) return '<span class="tag bad">no passport</span>';
  if (t.temp_zones === 2) return '<span class="tag info">multi-temp</span>';
  if (t.equipment === 'van') return '<span class="tag">dry van</span>';
  if (t.group === 'P&D' || t.group === 'LH-CAN') return `<span class="tag">${t.group}</span>`;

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
  if (t.onboard.length) parts.push(`delivers ${t.onboard.map((o) => `${o.ref} (${o.pallets || o.linear_ft / 2} PLT ${o.temp || ''})`).join(', ')}`);
  if (t.committed) parts.push(`${parts.length ? 'then ' : ''}rescues ${t.committed.ref} for ${t.committed.from} (${short(t.committed.P.city)} → ${short(t.committed.D.city)})`);
  if (te && cities[cities.length - 1] === te.city && (t.committed || !t.onboard.length || t.onboard[t.onboard.length - 1].to !== te.city)) parts.push(`${parts.length ? 'then ' : ''}drives empty to ${short(te.city)}`);
  return { route: cities.map(short).join(' → '), detail: `${parts.join(', ')} · ${num(b.miles)} mi · ${b.days.toFixed(1)} days`, b };
}
function renderTruck() {
  const { ctx } = state;
  if (!state.res[state.truckId] || state.res[state.truckId].down) state.truckId = ctx.trucks.find((x) => !x.down).id;
  const r = state.res[state.truckId]; const t = r.truck; const d = t.drivers[0];
  const lf = t.onboard.reduce((s, x) => s + x.linear_ft, 0), w = t.onboard.reduce((s, x) => s + x.weight_lb, 0);
  const load = t.onboard.length ? `carrying ${lf / 2} pallets ${t.onboard[0].temp || ''} (${num(w)} lb), ${(t.linear_ft - lf) / 2} pallet positions free` : `empty ${esc(t.trailer)}`;
  const te = t.tripEnd;
  const home = te ? ` Must finish in <b>${esc(cityJ(te.city))}</b> by <b>${fmtD(te.by)}</b> <span class="muted">· ${esc(te.reason)}</span>` : ' No fixed trip end.';
  const cr = currentRoute(r);
  $('#truckHeader').innerHTML = `<div class="th-main"><span class="big">${t.id}</span> is in <b>${esc(cityJ(t.location))}</b>, ${load}.${home}</div>
    <div class="current">
      <div><div class="p-label">Current route — if you book nothing</div><div class="cr-route">${esc(cr.route)}</div><div class="muted">${esc(cr.detail)}</div></div>
      <div class="cr-money"><div><span class="muted">Revenue</span><b>${money(cr.b.revenue)}</b></div><div><span class="muted">Costs</span><b>−${money(cr.b.revenue - cr.b.net)}</b></div><div><span class="muted">Profit</span><b class="${cr.b.net < 0 ? 'neg' : ''}">${money(cr.b.net)}</b></div></div>
    </div>
    ${t.committed ? `<div class="committed">🛟 <b>Committed rescue:</b> pick up ${esc(t.committed.ref)} for ${t.committed.from} in ${esc(cityJ(t.committed.P.city))}, deliver in ${esc(cityJ(t.committed.D.city))} by ${fmtD(t.committed.dueBy)}. It's part of the current route and every option below. <span class="muted">The load's revenue stays with ${t.committed.from}'s original trip, so this truck's own profit looks lower.</span></div>` : ''}
    ${(state.saved.constraints[t.id] || {}).notes ?? d.dispatch_note ? `<div class="dnote">📝 <b>${esc(d.operational_group || '')}</b> · ${esc((state.saved.constraints[t.id] || {}).notes ?? d.dispatch_note)}</div>` : ''}
    <div class="rules-bar"><button class="btn profile-btn" id="btnRules"><span class="pi">👤</span> Driver Profile${activeRules(state.saved.constraints[t.id]).length ? ` <span class="pc">${activeRules(state.saved.constraints[t.id]).length}</span>` : ''}</button>${rulesChips(t.id)}</div>
    ${plannerStrip(r)}
    <div class="th-sub muted">${t.team ? 'Team drivers' : esc(d.name)} · ${d.hos.drive_left_h} h driving left today · ${d.hos.cycle_left_h} h left this week · options below add loads to the current route${te ? ` and finish in ${esc(short(te.city))}` : ''}</div>`;
  $('#btnRules').onclick = () => openRules(t.id);
  renderPlans(r); renderDetail(r);
}

function plannerStrip(r) {
  const t = r.truck, tm = r.timing || {};
  const ping = fmtT((Date.parse(t.telematics.last_ping) - state.ctx.now) / 3600e3);
  const steps = [
    ['ELD', `${t.telematics.provider} · ${ping}`],
    ['Freight', `${r.screened} loads · own + US boards`],
    ['Screened', `${r.candidates} fit · ${fmtMs(tm.screen || 0)}`],
    ['Simulated', `${num(r.evals)} plans · ${fmtMs(tm.simulate || 0)}`],
    ['Ranked', `${r.top.length} options · ${fmtMs(tm.rank || 0)}`],
  ];
  return `<div class="strip">${steps.map(([k, v], i) => `<div class="st"><i>✓</i><span><b>${k}</b><em>${esc(v)}</em></span></div>${i < steps.length - 1 ? '<span class="st-arr">›</span>' : ''}`).join('')}</div>`;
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
  if (t.committed) return `After the rescue: ${loads.map((l) => `${short(l.origin)} → ${short(l.destination)}${l.partial ? ' (partial)' : ''}`).join(', then ')}`;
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
const price = (l) => (l.currency === 'USD' ? `<span title="≈ ${money(l.rate_cad)}">US$${num(l.rate)}</span>` : money(l.rate_cad));
const sgn = (v) => (Math.round(v) > 0 ? '+' : '') + money(v); // never '+−'
const rpm = (l) => (l.currency === 'USD' ? `US$${(l.rate / l.posted_miles).toFixed(2)}/mi` : `C$${(l.rate_cad / l.posted_miles).toFixed(2)}/mi`);
const TEMP_CLS = { 'FROZEN-10': 'fz', 'FROZEN-5': 'fz', FRESH28: 'ch', FRESH32: 'cl', FRESH34: 'cl', DRY: 'dr' };
const tempTag = (t) => (t ? `<span class="tt ${TEMP_CLS[t] || ''}">${t.startsWith('FROZEN') ? '❄ ' : ''}${t}</span>` : '');
const srcTag = (l) => (l.kind === 'board' ? `<span class="src-b">${esc(l.source)}</span>` : l.kind === 'linehaul' ? '<span class="src-o">Own · linehaul</span>' : l.kind === 'customer' ? '<span class="src-o">Own · pickup</span>' : '');
const loadLine = (l) => `${esc(short(l.origin))} → ${esc(short(l.destination))}`;

function renderPlans(r) {
  if (!r.top.length) { $('#plans').innerHTML = '<div class="card">No legal plan for this truck with the current data.</div>'; return; }
  const booked = state.saved.bookedPlans[r.truck.id];
  $('#plans').innerHTML = r.top.map((pl, i) => {
    const ev = pl.ev, ctx = state.ctx, v = pl.vsBase;
    const loads = pl.ids.map((id) => ctx.loadById[id]).sort((a, b) => a._po - b._po);
    const rows = loads.map((l) => `<li><span>${loadLine(l)}<em class="lsub">${srcTag(l)} ${tempTag(l.temp)} ${l.pallets} PLT</em></span><span class="when">${fmtT(l._po)}</span><span class="amt">${l.status === 'forecast' ? `<span class="tag warn" title="Not posted yet; counted at ${Math.round(l.forecast.confidence * 100)}% confidence">~${price(l)}</span>` : price(l)}</span></li>`).join('');
    const why = (pl.why.split(' — ')[1] || '').replace(/\.$/, '').split(', ').slice(0, 2).join(', ');
    const tag = ev.home ? (ev.home.met ? `<span class="tag good">in ${esc(short(ev.home.city))} on time</span>` : `<span class="tag bad">${Math.round(ev.home.late)} h late to ${esc(short(ev.home.city))}</span>`) : '';
    const isBooked = booked && booked.key === pl.key;
    return `<div class="plan ${i === state.planIdx ? 'sel' : ''}" data-i="${i}">
      <div class="p-top"><span class="p-rank">${i === 0 ? 'Best option' : 'Option ' + (i + 1)}</span>${tag}</div>
      <div class="p-name">${esc(planName(pl))}</div>
      <div class="p-label">Loads added to the current route</div>
      <ul class="p-loads">${rows}</ul>
      <table class="p-money">
        <tr><td>Added loads pay${ev.forecastPart ? ' (expected)' : ''}</td><td>${sgn(v.addedRevenue)}</td></tr>
        ${v.extraCost >= 0 ? `<tr><td>Extra cost to haul them <span class="muted">(fuel, driver, time…)</span></td><td>−${money(v.extraCost)}</td></tr>` : `<tr><td>Costs less to run than the current route</td><td>${sgn(-v.extraCost)}</td></tr>`}
        <tr class="gain ${v.gain < 0 ? 'neg' : ''}"><td>Better than the current route by</td><td>${sgn(v.gain)}</td></tr>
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

// ---------------------------------------------------------------- TMS write-back preview: the exact records booking changes
function tmsChanges(t, posted) {
  const unit = (t.drivers[0] && t.drivers[0].power_unit) || t.id.replace('T-', '');
  const nBooked = Object.keys(state.saved.bookedPlans).length;
  const trip = String(48211 + nBooked * 7 + (+unit % 97));
  const own = posted.filter((l) => l.kind !== 'board'), board = posted.filter((l) => l.kind === 'board');
  const fbs = own.flatMap((l) => (Array.isArray(l.fbs) ? l.fbs : [l.id]).map((fb) => ({ fb, from: l.status || 'DOCKED', load: l })));
  const before = tmsStatus(t);
  let seq = 2051 + Object.keys(state.saved.booked).length;
  const brokered = board.map((l) => ({ fb: `1A010${seq++}`, l }));
  const li = [];
  li.push(`<li><b>Trip ${trip} created</b> <span class="muted">· P/Unit ${esc(unit)} · ${esc(t.drivers.map((d) => d.name).join(' & '))} · ${posted.length} leg${posted.length === 1 ? '' : 's'}</span></li>`);
  if (fbs.length) li.push(`<li><b>${fbs.length} freight bill${fbs.length === 1 ? '' : 's'} → PLANNED</b> on trip ${trip}<div class="tms-fbs">${fbs.map((f) => `<span class="mono">${esc(f.fb)}</span> ${statusPill(f.from)} → ${statusPill('PLANNED')}`).join('<br>')}</div></li>`);
  li.push(`<li><b>Power unit ${esc(unit)}</b> ${statusPill(before)} → ${statusPill('ASSGN')}</li>`);
  for (const b of brokered) li.push(`<li><b>Brokered freight bill ${b.fb} added</b> <span class="muted">· ${esc(b.l.source)} load ${esc(b.l.id)} · bill-to ${esc(b.l.broker.name)} · US$${num(b.l.rate)} (≈ ${money(b.l.rate_cad)})${b.l.cross_border ? ' · ACI eManifest due' : ''}</span> ${statusPill('PLANNED')}</li>`);
  const summary = [`trip ${trip}`, fbs.length ? `${fbs.length} FB → PLANNED` : '', `unit ${unit} → ASSGN`, brokered.length ? `${brokered.length} brokered FB added` : ''].filter(Boolean).join(' · ');
  return {
    summary,
    html: `<div class="tms-box"><div class="p-label">Changes written to the TMS on confirm</div><ol>${li.join('')}</ol></div>`,
  };
}

// ---------------------------------------------------------------- booking: say exactly what is booked
function confirmBook(r, pl) {
  const ctx = state.ctx, t = r.truck;
  const loads = pl.ids.map((id) => ctx.loadById[id]).sort((a, b) => a._po - b._po);
  const posted = loads.filter((l) => l.status !== 'forecast'), watch = loads.filter((l) => l.status === 'forecast');
  const row = (l) => `<tr><td class="mono">${l.id}</td><td><b>${loadLine(l)}</b><div class="muted">${esc(l.commodity)} · ${l.pallets} PLT ${esc(l.temp)} · ${num(l.weight_lb)} lb · pickup ${fmtT(l._po)}–${fmtT(l._pc)}</div></td><td>${esc(l.broker.name)}<div class="muted">${l.kind === 'board' ? 'via ' + esc(l.source) : 'own freight · ' + esc(l.status)}</div></td><td class="amt">${price(l)}</td></tr>`;
  const tms = tmsChanges(t, posted);
  $('#modalBox').innerHTML = `<h3>Book for ${t.id} (${esc(t.drivers.map((d) => d.name).join(' & '))})?</h3>
    <p class="muted">Plan: <b>${esc(planName(pl))}</b> — expected ${money(pl.ev.net)} net, ${money(pl.ev.score)}/day</p>
    ${posted.filter((l) => l.kind !== 'board').length ? `<div class="p-label">Our freight — added to the trip in the TMS (freight bills → PLANNED)</div><table class="btable">${posted.filter((l) => l.kind !== 'board').map(row).join('')}</table>` : ''}
    ${posted.filter((l) => l.kind === 'board').length ? `<div class="p-label" style="margin-top:12px">US load boards — book now, rate confirmation requested from the broker</div><table class="btable">${posted.filter((l) => l.kind === 'board').map(row).join('')}</table>` : ''}
    ${watch.length ? `<div class="p-label" style="margin-top:12px">Not posted yet — we’ll alert you when it posts</div><table class="btable">${watch.map(row).join('')}</table>` : ''}
    ${tms.html}
    <p class="muted" style="font-size:12px">Booked loads are removed from every other truck’s options and the fleet is re-planned.</p>
    <div class="actions"><button class="btn primary" id="mOk">Confirm booking</button><button class="btn" id="mCancel">Cancel</button></div>`;
  $('#modal').classList.add('open');
  $('#mCancel').onclick = () => $('#modal').classList.remove('open');
  $('#mOk').onclick = async () => {
    $('#modal').classList.remove('open');
    for (const l of posted) state.saved.booked[l.id] = t.id;
    state.saved.bookedPlans[t.id] = { key: pl.key, ids: pl.ids, name: planName(pl), at: Date.now(), tms: tms.summary };
    persist();
    await rerun('Booking and re-planning the fleet…');
    toast(`TMS updated · ${tms.summary} · booked ${posted.map((l) => l.id).join(' + ') || 'nothing yet'} for ${t.id}${watch.length ? ` · alert set for ${watch.map((l) => l.id).join(', ')}` : ''}`);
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
  $('#detailHead').innerHTML = `${booked ? `<div class="booked-banner"><span>Booked for ${r.truck.id}: <b>${esc(booked.name || '')}</b> (${booked.ids.join(' + ')})${booked.tms ? `<br><small>TMS: ${esc(booked.tms)}</small>` : ''}</span><button class="btn" id="unbook">Undo</button></div>` : ''}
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
    const what = s.committed ? `<b class="rescue-t">${s.kind === 'P' ? 'Hook the loaded trailer' : 'Deliver'} ${esc(r.truck.committed.ref)}</b> — rescue for ${r.truck.committed.from} (committed)` : s.kind === 'H' ? `Trip end — ${esc(r.truck.tripEnd ? r.truck.tripEnd.reason : 'home')}` : s.onboard ? 'Deliver freight already on board (current route)' : `<b class="added">${s.kind === 'P' ? 'Pick up' : 'Deliver'} ${s.id}</b> — added load${s.partial ? ' (partial)' : ''}`;
    const wait = s._waited > 0.5 ? ` · waits ${s._waited.toFixed(0)} h` : '';
    const info = l && !s.onboard && !s.committed && s.kind === 'P' ? `<div class="s">${srcTag(l)} ${tempTag(l.temp)} ${l.pallets} PLT · ${num(l.weight_lb)} lb · ${price(l)}${l.currency === 'USD' ? ` (≈ ${money(l.rate_cad)})` : ''}${l.rating_note ? ' · ' + esc(l.rating_note) : ''}${l.kind === 'board' ? ` · ${esc(l.broker.name)}` : ''}</div>` : '';
    html += `<li><span class="n ${s.kind === 'D' || s.kind === 'H' ? 'd' : ''}">${n}</span><div><b>${esc(cityJ(s.city))}</b>${''}<div class="s">${what}${!s.onboard && s.kind === 'P' && l.status === 'forecast' ? ' — <b style="color:var(--warn)">not posted yet</b>' : ''}</div></div>
      ${info}<div class="t">${fmtT(s._arrive)}${wait}</div></li>`;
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
    `<tr><td>${esc(afterLabel)}</td><td>${bar(after, after >= 0 ? '#4ade80' : '#f87171')}</td><td class="v">${sgn(after)}</td></tr>`,
    `<tr class="total"><td>Net profit</td><td></td><td class="v">${money(ev.net)}</td></tr>`].join('');
  const full = ev.costs.filter((c) => c.v > 0.5).map((c) => `<tr><td>${esc(c.label)}</td><td class="v">−${money(c.v)}</td></tr>`).join('')
    + ev.iftaBy.map((x) => `<tr class="sub"><td>IFTA ${x.j}: ${num(x.miles)} mi</td><td class="v">${money(x.tax + x.wd)}</td></tr>`).join('');
  const v = pl.vsBase;
  const cmp = `<table class="cmp"><tr><th></th><th>Current route</th><th>This option</th><th>Difference</th></tr>
    <tr><td>Revenue</td><td>${money(r.baseEval.revenue)}</td><td>${money(ev.revenue)}</td><td>${sgn(v.addedRevenue)}</td></tr>
    <tr><td>All costs</td><td>−${money(r.baseEval.revenue - r.baseEval.net)}</td><td>−${money(ev.revenue - ev.net)}</td><td>−${money(v.extraCost)}</td></tr>
    <tr class="total"><td>Profit</td><td>${money(r.baseEval.net)}</td><td>${money(ev.net)}</td><td>${sgn(v.gain)}</td></tr></table>`;
  return `<div class="math"><p class="lead"><b>Compared with the current route</b></p>${cmp}<p class="lead" style="margin-top:16px"><b>This option, cost by cost.</b> The loads pay <b>$${(ev.revenue / ev.miles).toFixed(2)}/mi</b>. After every cost, the carrier keeps <b>$${(ev.net / ev.miles).toFixed(2)}/mi</b>.</p>
    <table>${rows}</table><details><summary>Every cost line</summary><table>${full}</table></details></div>`;
}

function tabChange(r, pl) {
  const levers = state.planIdx === 0 && r.flip ? r.flip.map((f) => `<div class="lever">${esc(f.text)}</div>`).join('') : '<div class="muted">Shown for the best plan.</div>';
  const addons = (pl.addOns || []).map((a) => { const l = state.ctx.loadById[a.id];
    return `<div><span>+ ${loadLine(l)} (${rpm(l)})</span><span class="muted">${money(a.delta)}/day${a.why.length ? ' · ' + esc(a.why.join(', ')) : ''}</span></div>`; }).join('') || '<div class="muted">None improved this plan.</div>';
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
      return `<tr><td class="mono">${id}</td><td>${loadLine(l)}</td><td>${l.equipment}${l.partial ? ' · partial' : ''}</td><td>${rpm(l)}</td><td class="muted">${state.openReason === 'driver_rule' && r.ruleDetail[id] ? '<b>' + esc(r.ruleDetail[id]) + '</b>' : l.note ? esc(l.note) : ''}</td></tr>`; }).join('')}</table></div>`;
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
    <p class="muted" style="font-size:12px">${esc(m.generated_by)} · FX 1 USD = C$${(1 / m.fx_cad_usd).toFixed(3)} · ${esc(m.timezone_note)}</p>`);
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
  state.saved = { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, bookedPlans: {}, constraints: {}, tasksDone: {}, recovery: {}, sla: {} }; persist();
  state.truckId = 'T-201'; state.planIdx = 0; state.tab = 'route'; state.openReason = null; state.view = 'dashboard';
  await rerun('Resetting the demo…'); toast('Demo reset — all bookings cleared');
}
$('#btnReset2').onclick = resetDemo;

// ---------------------------------------------------------------- freight: our freight (TMS) + US load boards
state.ff = { tab: 'boards', origin: null };
function freightInPlans() {
  const used = {}, fits = {};
  for (const [tid, r] of Object.entries(state.res)) {
    for (const pl of r.top) for (const id of pl.ids) (used[id] ||= new Set()).add(tid);
    for (const [id, why] of Object.entries(r.reasons || {})) if (why === 'weak') (fits[id] ||= new Set()).add(tid);
  }
  return { used, fits };
}
function renderBoards() {
  const tabs = `<div class="ftabs"><button class="seg ${state.ff.tab === 'own' ? 'on' : ''}" data-ft="own">Our freight (TMS)</button><button class="seg ${state.ff.tab === 'boards' ? 'on' : ''}" data-ft="boards">US load boards</button></div>`;
  $('#viewBoards').innerHTML = tabs + `<div id="fbody"></div>`;
  document.querySelectorAll('[data-ft]').forEach((b) => b.onclick = () => { state.ff.tab = b.dataset.ft; renderBoards(); });
  if (state.ff.tab === 'own') renderOwnFreight(); else renderLoadBoards();
}
function truckButtons(id, used, fits) {
  return used[id] ? [...used[id]].map((t) => `<button class="btn sm primary" data-tr="${t}">${t}</button>`).join(' ')
    : fits[id] ? `<span class="muted small">fits ${[...fits[id]].slice(0, 3).join(', ')}</span>` : '<span class="muted small">—</span>';
}
function renderOwnFreight() {
  const ctx = state.ctx, { used, fits } = freightInPlans();
  const fbs = (ctx.raw.freight_bills || {}).freight_bills || [];
  const fbById = Object.fromEntries(fbs.map((f) => [f.id, f]));
  const bookedIds = new Set(Object.values(state.saved.bookedPlans).flatMap((b) => b.ids));
  const own = ctx.loads.filter((l) => l.kind === 'linehaul' || l.kind === 'customer');
  const terms = ctx.raw.locations.terminals || {};
  const origins = [...new Set(own.map((l) => l.origin))].sort((a, b) => (terms[b] ? 1 : 0) - (terms[a] ? 1 : 0));
  const sel = state.ff.origin;
  const list = own.filter((l) => !sel || l.origin === sel).sort((a, b) => a._pc - b._pc);
  const card = (l) => {
    const fbl = (l.fbs || []).map((id) => fbById[id]).filter(Boolean);
    const st = bookedIds.has(l.id) ? 'PLANNED' : l.status;
    return `<div class="fcard ${bookedIds.has(l.id) ? 'planned' : ''}">
      <div class="fc-h"><span class="mono">${l.id}</span>${statusPill(st)}${tempTag(l.temp)}<b>${esc(short(l.origin))} → ${esc(short(l.destination))}</b><span class="muted small">${num(l.posted_miles)} mi</span>
        <span class="fc-r"><b>${l.pallets} PLT</b> · ${num(l.weight_lb)} lb · ${money(l.rate_cad)}</span></div>
      <div class="muted small">${l.kind === 'linehaul' ? 'Linehaul to the destination terminal' : 'Customer pickup'} · pickup by ${fmtT(l._pc)} · deliver by ${fmtT(l._dc)} · ${esc(l.rating_note || '')}</div>
      ${fbl.length ? `<table class="fbt"><tr><th>FB #</th><th>Shipper</th><th>Consignee</th><th>Commodity</th><th>Temp</th><th class="r">PLT</th><th class="r">Rating</th><th class="r">Total</th></tr>
        ${fbl.map((f) => `<tr><td class="mono">${f.id}</td><td>${esc(f.shipper)}<div class="muted small">${esc(cityJ(f.shipper_city))}</div></td><td>${esc(f.consignee)}<div class="muted small">${esc(cityJ(f.consignee_city))}</div></td>
          <td>${esc(f.commodity)}</td><td>${tempTag(f.temp)}</td><td class="r">${f.pallets}</td><td class="r small">${f.pallets} × C$${f.rating.rate_per_pallet} + ${f.rating.fsc_pct}% FSC</td><td class="r">${money(f.rating.total)}</td></tr>`).join('')}</table>` : ''}
      <div class="fc-t">${st === 'PLANNED' ? 'On a booked trip' : 'In top plans of'} ${truckButtons(l.id, used, fits)}</div></div>`;
  };
  const totalPal = list.reduce((x, l) => x + l.pallets, 0);
  $('#fbody').innerHTML = `<div class="card"><div class="card-h"><h3>Our freight</h3><span class="muted">${list.length} linehauls and pickups · ${totalPal} pallets · freight bills from the TMS, rated per pallet in CAD + fuel surcharge</span></div>
    <div class="bfilters"><button class="seg ${!sel ? 'on' : ''}" data-org="">All</button>${origins.map((o) => `<button class="seg ${sel === o ? 'on' : ''}" data-org="${o}">${esc(terms[o] ? short(o) + ' terminal' : short(o))}</button>`).join('')}</div>
    ${list.map(card).join('') || '<p class="muted">Nothing waiting.</p>'}</div>`;
  document.querySelectorAll('[data-org]').forEach((b) => b.onclick = () => { state.ff.origin = b.dataset.org || null; renderOwnFreight(); });
  document.querySelectorAll('[data-tr]').forEach((b) => b.onclick = () => go('planner', { truck: b.dataset.tr }));
}
const BOARD_INFO = {
  DAT: { api: 'DAT One API', color: '#1d4ed8' }, Truckstop: { api: 'Truckstop Load Board API', color: '#ea580c' },
  '123Loadboard': { api: '123Loadboard API', color: '#16a34a' }, 'Uber Freight': { api: 'Uber Freight Carrier Bidding API', color: '#111827' },
};
state.bf = { region: 'into', equip: 'all', q: '' };
function regionOf(l) {
  const oc = state.ctx.loc[l.origin].country, dc = state.ctx.loc[l.destination].country;
  return oc !== dc ? (dc === 'CA' ? 'into' : 'out') : oc === 'US' ? 'us' : 'ca';
}
function renderLoadBoards() {
  const ctx = state.ctx, bf = state.bf, { used, fits } = freightInPlans();
  const posted = ctx.loads.filter((l) => l.kind === 'board' && l.status !== 'forecast');
  const boards = Object.keys(BOARD_INFO).map((b) => {
    const ls = posted.filter((l) => l.source === b);
    const last = ls.reduce((m, l) => Math.max(m, Date.parse(l.posted_at)), 0);
    return { b, n: ls.length, into: ls.filter((l) => regionOf(l) === 'into').length, used: ls.filter((l) => used[l.id]).length, last: (last - ctx.now) / 3600e3, ms: (state.fetchMs.loads || 0) * (ls.length / Math.max(1, posted.length)) };
  });
  const rows = posted.filter((l) => (bf.region === 'all' || regionOf(l) === bf.region) && (bf.equip === 'all' || l.equipment === bf.equip)
      && (!bf.q || `${l.id} ${cityJ(l.origin)} ${cityJ(l.destination)} ${l.broker.name} ${l.commodity}`.toLowerCase().includes(bf.q.toLowerCase())))
    .sort((a, b) => (used[b.id] ? 1 : 0) - (used[a.id] ? 1 : 0) || (fits[b.id] ? 1 : 0) - (fits[a.id] ? 1 : 0) || a._po - b._po);
  const tag = (l) => ({ into: '<span class="pill ok">US → CA</span>', out: '<span class="pill soon">CA → US</span>', us: '<span class="pill late" title="Cabotage: a Canadian carrier can’t haul US domestic freight">US domestic</span>', ca: '<span class="pill">CA</span>' })[regionOf(l)];
  $('#fbody').innerHTML = `
    <div class="boards">${boards.map((x) => `<div class="card board"><div class="bd-h"><i style="background:${BOARD_INFO[x.b].color}"></i><b>${x.b}</b><span class="pill ok">connected</span></div>
      <div class="muted small">${BOARD_INFO[x.b].api} (simulated) · USD</div>
      <div class="bd-n"><div><b>${x.n}</b><span>loads</span></div><div><b>${x.into}</b><span>backhauls into Canada</span></div><div><b>${x.used}</b><span>in plans</span></div></div>
      <div class="muted small">last post ${fmtT(x.last)} · synced ${fmtMs(x.ms)}</div></div>`).join('')}</div>
    <div class="card">
      <div class="card-h"><h3>US loads</h3><span class="muted">${rows.length} shown · rates in USD, converted at 1 USD = C$${ctx.fx.toFixed(3)} · loads in a truck's top plans first</span></div>
      <div class="bfilters">
        ${[['into', 'Backhauls into Canada'], ['out', 'Canada → US'], ['us', 'US domestic (cabotage)'], ['all', 'All']].map(([k, v]) => `<button class="seg ${bf.region === k ? 'on' : ''}" data-reg="${k}">${v}</button>`).join('')}
        <select id="bEquip">${['all', 'reefer', 'van'].map((e) => `<option ${bf.equip === e ? 'selected' : ''} value="${e}">${e === 'all' ? 'All equipment' : e}</option>`).join('')}</select>
        <input id="bQ" placeholder="Search city, broker, load…" value="${esc(bf.q)}">
      </div>
      <div class="btable2"><table>
        <tr><th>Load</th><th>Board</th><th>Lane</th><th></th><th>Pickup</th><th>Temp</th><th class="r">PLT</th><th class="r">USD</th><th class="r">CAD</th><th class="r">US$/mi</th><th>Broker</th><th>Truck</th></tr>
        ${rows.slice(0, 150).map((l) => `<tr class="${used[l.id] ? 'inplan' : ''}"><td class="mono">${l.id}</td><td><i class="bdot" style="background:${BOARD_INFO[l.source].color}"></i>${esc(l.source)}</td>
          <td>${esc(cityJ(l.origin))} → ${esc(cityJ(l.destination))}<div class="muted small">${num(l.posted_miles)} mi${l.note ? ' · ' + esc(l.note) : ''}</div></td><td>${tag(l)}</td>
          <td>${fmtT(l._po)}</td><td>${tempTag(l.temp)}</td><td class="r">${l.pallets}</td><td class="r">US$${num(l.rate)}</td><td class="r muted">${money(l.rate_cad)}</td><td class="r">${(l.rate / l.posted_miles).toFixed(2)}</td>
          <td>${esc(l.broker.name)}<div class="muted small">credit ${l.broker.credit_score} · pays ${l.broker.days_to_pay} d</div></td><td>${regionOf(l) === 'us' ? '<span class="muted small">cabotage</span>' : truckButtons(l.id, used, fits)}</td></tr>`).join('')}
      </table></div>
    </div>`;
  document.querySelectorAll('[data-reg]').forEach((b) => b.onclick = () => { bf.region = b.dataset.reg; renderLoadBoards(); });
  $('#bEquip').onchange = (e) => { bf.equip = e.target.value; renderLoadBoards(); };
  $('#bQ').onchange = (e) => { bf.q = e.target.value; renderLoadBoards(); };
  document.querySelectorAll('[data-tr]').forEach((b) => b.onclick = () => go('planner', { truck: b.dataset.tr }));
}

// ---------------------------------------------------------------- driver constraints
const RULE_LABELS = {
  homeMode: (v, c) => (v === 'none' ? 'Open trip end' : v === 'set' ? `Finish in ${short(c.home)} by ${fmtD((Date.parse(c.homeBy) - state.ctx.now) / 3600e3)}` : null),
  homeHard: () => 'Trip-end deadline is a must',
  maxDays: (v) => `Max ${v} days out`,
  group: (v) => `Group ${v}`,
  availableFrom: (v) => `Available from ${fmtT(v)}`,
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
  minRpm: (v) => `Loads ≥ C$${(+v).toFixed(2)}/mi`,
  maxWeight: (v) => `Loads ≤ ${num(v)} lb`,
  excludeCommodities: (v) => `No ${v.join(', ').toLowerCase()}`,
  minCredit: (v) => `Broker credit ≥ ${v}`,
  notes: () => null,
  maxDaysToPay: (v) => `Paid within ${v} days`,
};
// reads TMS-style dispatcher notes and suggests Driver Profile constraints
// (rule-based for the demo; in production a language model would read any wording)
function readNotes(text, t) {
  const ctx = state.ctx, out = [];
  const set = (id, v) => () => { const el = $(id); if (el.type === 'checkbox') el.checked = v; else el.value = v; (el.closest('label') || el).classList.add('flash'); };
  const add = (label, from, fn) => out.push({ label, from, apply: fn });
  const T = text || '';
  let m;
  if (/no passport/i.test(T)) add('No passport → no border loads', 'no passport', () => { set('#rPassport', false)(); set('#rFast', false)(); });
  else if (/has (a )?passport/i.test(T)) add('Has passport', 'has passport', set('#rPassport', true));
  if (/no restarts?( on the road)?/i.test(T)) add('No 34-hour restart on the road', T.match(/no restarts?( on the road)?/i)[0], set('#rNoRestart', true));
  if ((m = T.match(/wants the (36-hour )?(restart|reset) at home/i))) add('No reset on the road (at home)', m[0], set('#rNoRestart', true));
  if ((m = T.match(/\bno us\b|no border|canada only/i))) add('No border crossings', m[0], set('#rNoBorder', true));
  if ((m = T.match(/posted loads only|doesn'?t like waiting on forecasts/i))) add('Posted loads only (no forecasts)', m[0], set('#rOnlyPosted', true));
  if ((m = T.match(/max (\d+(?:\.\d+)?) days? out/i))) add(`Max ${m[1]} days out`, m[0], set('#rMaxDays', m[1]));
  if ((m = T.match(/working local|home nightly|no overnights?/i))) add('Max 1 day out (home nightly)', m[0], set('#rMaxDays', 1));
  if ((m = T.match(/\bno ([a-z .'-]+?) deliveries/i))) {
    const city = Object.values(ctx.loc).find((l) => l.name.toLowerCase().startsWith(m[1].toLowerCase()));
    if (city) add(`Avoid ${city.jur} (${m[1]})`, m[0], () => { const cb = [...document.querySelectorAll('.rAvoid')].find((x) => x.value === city.jur); if (cb) { cb.checked = true; cb.closest('label').classList.add('flash'); } });
  }
  if ((m = T.match(/won'?t haul ([a-z ]+)/i))) {
    const want = m[1].trim().toLowerCase();
    const boxes = [...document.querySelectorAll('.rComm')].filter((x) => x.value.toLowerCase().includes(want) || want.includes(x.value.toLowerCase()));
    if (boxes.length) add(`Won't haul ${boxes.map((b) => b.value).join(', ')}`, m[0], () => boxes.forEach((b) => { b.checked = true; b.closest('label').classList.add('flash'); }));
  }
  if ((m = T.match(/no tarping over ([\d,]+) ?lb/i))) add(`Loads ≤ ${m[1]} lb`, m[0], set('#rMaxWeight', m[1].replace(/,/g, '')));
  if ((m = T.match(/available from (\d{1,2}):(\d{2})/i))) add(`Available from ${m[1].padStart(2, '0')}:${m[2]} today`, m[0], set('#rAvail', `${m[1].padStart(2, '0')}:${m[2]}`));
  if ((m = T.match(/home .*?by|back in .*? by|must be in .*? (by|fri|thu|wed|mon|tue)/i)) && t.tripEnd)
    add(`Trip end already set: ${short(t.tripEnd.city)} by ${fmtT(t.tripEnd.by)}`, m[0].slice(0, 40), () => {});
  return out;
}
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
  const toLocal = (iso) => { if (!iso) return ''; const dt = new Date(Date.parse(iso) - 4 * 3600e3); return dt.toISOString().slice(0, 16); };
  const cities = Object.values(ctx.loc).sort((a, b) => a.name.localeCompare(b.name));
  const num_ = (id, label, val, hint, step = 1) => `<label class="f"><span>${label}</span><input type="number" id="${id}" value="${val ?? ''}" step="${step}" placeholder="no limit"><em>${hint}</em></label>`;
  const chk = (id, label, val, hint) => `<label class="c"><input type="checkbox" id="${id}" ${val ? 'checked' : ''}><span>${label}${hint ? `<em>${hint}</em>` : ''}</span></label>`;
  $('#modalBox').classList.add('wide');
  $('#modalBox').innerHTML = `<h3>Driver Profile — ${t.id} · ${esc(raw.drivers.map((x) => x.name).join(' & '))}</h3>
    <p class="muted">Anything set here is a hard limit: loads and plans that break it are removed before ranking.</p>
    <div class="drec">
      <div><span>Driver ID</span><b class="mono">${esc(d0.id || '—')}</b></div>
      <div><span>P/Unit</span><b>${esc(d0.power_unit || t.id.replace('T-', ''))}</b></div>
      <div><span>Status</span><b>${statusPill(tmsStatus(t))}</b></div>
      <div><span>PTA (planned time avail.)</span><b>${d0.planned_time_available ? fmtT((Date.parse(d0.planned_time_available) - state.ctx.now) / 3600e3) : '—'}</b></div>
      <div><span>Home terminal</span><b>${esc(short(raw.home_terminal || 'KEN'))}</b></div>
      <div><span>Operational group</span><select id="rGroup">${Object.entries(state.ctx.rules.operational_groups || {}).map(([k, v]) => `<option value="${k}" ${(c.group || d0.operational_group) === k ? 'selected' : ''}>${k} — ${esc(v)}</option>`).join('')}</select></div>
    </div>
    <div class="notes-box">
      <div class="nb-head"><div><div class="p-label">Dispatcher notes · from the TMS driver record</div>
        <span class="muted small">${esc(raw.drivers.map((x) => x.name).join(' & '))} · ${esc(d0.operational_group || '')}</span></div>
        <button class="btn sm primary" id="rRead">✨ Read notes</button></div>
      <textarea id="rNotes" rows="2">${esc(c.notes !== undefined ? c.notes : d0.dispatch_note || '')}</textarea>
      <div id="rSuggest"></div>
    </div>
    <div class="rules-grid">
      <section><h4>Trip end</h4>
        <label class="f"><span>Where the truck must finish</span><select id="rHomeMode">
          <option value="" ${!c.homeMode ? 'selected' : ''}>From dispatch: ${raw.trip_end ? esc(short(raw.trip_end.city)) + ' — ' + esc(raw.trip_end.reason) : 'none'}</option>
          <option value="set" ${c.homeMode === 'set' ? 'selected' : ''}>Set a different place and deadline</option>
          <option value="none" ${c.homeMode === 'none' ? 'selected' : ''}>Open — no fixed trip end</option></select></label>
        <div id="rHomeSet" style="display:${c.homeMode === 'set' ? 'block' : 'none'}">
          <label class="f"><span>Finish in</span><select id="rHome">${cities.map((x) => `<option value="${x.id}" ${(c.home || (raw.trip_end && raw.trip_end.city)) === x.id ? 'selected' : ''}>${esc(x.name)}, ${x.jur}</option>`).join('')}</select></label>
          <label class="f"><span>By (AT)</span><input type="datetime-local" id="rHomeBy" value="${toLocal(homeBy)}"></label>
        </div>
        ${chk('rHomeHard', 'Deadline is a must', c.homeHard, 'Otherwise being late is charged as a penalty')}
      </section>
      <section><h4>Trip limits</h4>
        <label class="f"><span>Driver available from (today, AT)</span><input type="time" id="rAvail" value="${c.availableFrom ? new Date(state.ctx.now + c.availableFrom * 3600e3 - 4 * 3600e3).toISOString().slice(11, 16) : ''}"><em>Leave empty if available now (${fmtT(0)})</em></label>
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
  $('#rRead').onclick = () => {
    const sug = readNotes($('#rNotes').value, t);
    if (!sug.length) { $('#rSuggest').innerHTML = '<div class="muted small" style="margin-top:6px">No constraints found in the notes.</div>'; return; }
    $('#rSuggest').innerHTML = `<div class="sug">${sug.map((x, i) => `<label class="chipbox sugc"><input type="checkbox" class="rSug" data-i="${i}" checked>${esc(x.label)}<em>“${esc(x.from)}”</em></label>`).join('')}</div>
      <button class="btn sm primary" id="rApplySug">Apply ${sug.length} to the profile</button>`;
    $('#rApplySug').onclick = () => {
      let n = 0;
      document.querySelectorAll('.rSug:checked').forEach((cb) => { sug[+cb.dataset.i].apply(); n++; });
      $('#rSuggest').innerHTML = `<div class="sug-ok">✓ ${n} constraint${n === 1 ? '' : 's'} filled in below — review, then Save & re-plan.</div>`;
      document.querySelectorAll('.flash').forEach((e) => setTimeout(() => e.classList.remove('flash'), 2500));
    };
  };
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
    const av = $('#rAvail').value;
    const avH = av ? (+av.slice(0, 2) + +av.slice(3, 5) / 60) - 7 : undefined;   // demo day starts 07:00 AT
    const grp = $('#rGroup') ? $('#rGroup').value : undefined;
    const nc = {
      group: grp && grp !== d0.operational_group ? grp : undefined,
      notes: $('#rNotes').value !== (d0.dispatch_note || '') ? $('#rNotes').value : undefined,
      availableFrom: avH && avH > 0 ? Math.round(avH * 100) / 100 : undefined,
      homeMode: $('#rHomeMode').value || undefined,
      homeHard: $('#rHomeHard').checked || undefined,
      maxDays: n('#rMaxDays'), maxLoads: n('#rMaxLoads'), maxStops: n('#rMaxStops'), maxDeadhead: n('#rMaxDeadhead'), maxWait: n('#rMaxWait'),
      noRestart: $('#rNoRestart').checked || undefined, noBorder: $('#rNoBorder').checked || undefined,
      minRpm: n('#rMinRpm'), maxWeight: n('#rMaxWeight'), noPartials: $('#rNoPartials').checked || undefined, onlyPosted: $('#rOnlyPosted').checked || undefined,
      minCredit: n('#rMinCredit'), maxDaysToPay: n('#rMaxDtp'),
      excludeCommodities: [...document.querySelectorAll('.rComm:checked')].map((x) => x.value),
      avoid: [...document.querySelectorAll('.rAvoid:checked')].map((x) => x.value),
    };
    if (nc.homeMode === 'set') { nc.home = $('#rHome').value; nc.homeBy = $('#rHomeBy').value ? $('#rHomeBy').value + ':00-04:00' : null; }
    if ($('#rPassport').checked !== !!d0.credentials.passport) nc.passport = $('#rPassport').checked;
    if ($('#rFast').checked !== !!d0.credentials.fast_card) nc.fast = $('#rFast').checked;
    if (nc.maxLoads) nc.maxLoads = Math.max(1, Math.min(3, nc.maxLoads));
    for (const k of Object.keys(nc)) if (nc[k] === undefined || (Array.isArray(nc[k]) && !nc[k].length)) delete nc[k];
    apply(nc);
  };
}

// ---------------------------------------------------------------- step log (what the engine did, with real timings)
const fmtMs = (ms) => (ms < 1 ? '<1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
function stepLog(title, steps, status = 'Done') {
  return `<div class="steplog"><div class="sl-head"><span>${esc(title)}</span><span class="sl-status"><i>✓</i>${esc(status)}</span></div>
    ${steps.map((s) => `<div class="sl-row"><i class="sl-ok">✓</i><div><b>${esc(s.label)}</b>${s.detail ? `<span>${esc(s.detail)}</span>` : ''}</div><em>${esc(s.ms)}</em></div>`).join('')}</div>`;
}
function fleetSteps() {
  const ctx = state.ctx, f = state.fetchMs || {}, sched = (ctx.raw.fleet.on_schedule || []).length;
  const evals = Object.values(state.res).reduce((s, r) => s + (r.evals || 0), 0);
  const plans = Object.values(state.res).reduce((s, r) => s + (r.feasiblePlans || 0), 0);
  const tasks = buildTasks().filter((t) => !t.done).length;
  return [
    { label: 'Read ELD & telematics', detail: `${ctx.trucks.length + sched} trucks · Motive, Samsara, Geotab`, ms: fmtMs(f.fleet || 0) },
    { label: 'Read TMS freight bills', detail: `${((ctx.raw.freight_bills || {}).freight_bills || []).length} FBs · ${ctx.loads.filter((l) => l.kind !== 'board').length} linehauls & pickups · pallets, temps, CAD rating`, ms: fmtMs(f.freight_bills || 0) },
    { label: 'Pulled US load boards', detail: `${ctx.loads.filter((l) => l.kind === 'board').length} loads in USD · DAT, Truckstop, 123Loadboard, Uber Freight`, ms: fmtMs(f.loads || 0) },
    { label: 'Loaded routes, fuel & market rates', detail: `${Object.keys(ctx.routes).length.toLocaleString()} lanes · ${Object.keys(ctx.jur).length} states/provinces`, ms: fmtMs(Math.max(f.routes || 0, f.jurisdictions || 0, f.markets || 0)) },
    { label: 'Checked incidents', detail: `${state.recovery.length} breakdown`, ms: fmtMs(f.incidents || 0) },
    { label: 'Planned the trucks that need decisions', detail: `${ctx.trucks.filter((t) => !t.down).length} trucks · ${num(evals)} plans simulated · ${num(plans)} legal`, ms: fmtMs(state.runMs.plan) },
    { label: 'Tested rescue options', detail: state.recovery.map((r) => `${r.options.length + r.infeasible.length} options for ${r.inc.truck}`).join(', '), ms: fmtMs(state.runMs.recovery) },
    { label: 'Checked deliveries vs. customer windows', detail: (() => { const c = slaCounts(); return `${c.road} on the road · ${c.late} late · ${c.risk} at risk · ${c.warn} delays ahead`; })(), ms: fmtMs(f.deliveries || 0) },
    { label: 'Raised tasks', detail: `${tasks} open`, ms: '' },
  ];
}

// ---------------------------------------------------------------- dashboard tasks (short: truck · headline · one number · countdown · one action)
const SEV = { critical: { label: 'Act now', rank: 0 }, high: { label: 'Urgent', rank: 1 }, medium: { label: 'Today', rank: 2 }, low: { label: 'Watch', rank: 3 } };
function slackOf(pl) {
  let s = Infinity;
  for (const st of pl.ev.stops) {
    if (st.kind !== 'P') continue;
    const l = state.ctx.loadById[st.id];
    if (!l || l.status === 'forecast' || l.rescue) continue;
    s = Math.min(s, st.close - st._arrive);
  }
  return s === Infinity ? 24 : Math.max(0, s);
}
function buildTasks() {
  const ctx = state.ctx, res = state.res, T = [];
  for (const rc of state.recovery || []) {
    const inc = rc.inc, a = state.saved.recovery[inc.id];
    if (!a) {
      const b = rc.options[0];
      T.push({ id: `inc-${inc.id}`, trucks: [inc.truck], truck: inc.truck, sev: 'critical', icon: '🚨', kind: 'Breakdown', due: 0,
        head: `Broken down — load at risk`, fact: `${short(inc.city)} · ${inc.load.ref} due ${short(inc.load.destination)} ${fmtT(rc.dClose)}`,
        good: b ? `Best rescue ${money(b.total)}` : '',
        why: `${inc.summary}. ${inc.load.pallets} PLT ${inc.load.temp} for ${inc.load.customer}. ${rc.options.filter((o) => o.onTime).length} on-time rescue options.`,
        buttons: [{ label: 'Compare rescues', primary: true, fn: () => go('recovery', { inc: inc.id }) }] });
    } else {
      const fleet = a.kind === 'truck';
      T.push({ id: `trk-${inc.id}`, trucks: fleet ? [a.id] : [inc.truck], truck: fleet ? a.id : inc.truck, sev: a.atTrailer < 6 ? 'high' : 'medium', icon: '🛟', kind: 'Rescue', due: Math.max(0, a.atTrailer), dueLabel: 'at trailer', done: !!state.saved.tasksDone[`trk-${inc.id}`],
        head: `Rescuing ${inc.load.ref} for ${inc.truck}`, fact: `Arrives ${short(inc.load.destination)} ${fmtT(a.delivered)}`, good: '',
        why: `Send the new ETA to ${inc.load.customer}. Deadline ${fmtD(rc.dClose)}.`,
        buttons: [{ label: 'ETA sent ✓', primary: true, fn: () => markDone(`trk-${inc.id}`) }, fleet ? { label: 'Route', fn: () => go('planner', { truck: a.id, tab: 'route' }) } : { label: 'Details', fn: () => go('recovery', { inc: inc.id }) }] });
      T.push({ id: `inc-${inc.id}`, trucks: [inc.truck], truck: inc.truck, sev: 'critical', icon: '🚨', kind: 'Breakdown', due: null, done: true,
        head: 'Rescue assigned', fact: a.label, good: '', why: a.label, buttons: [{ label: 'View', fn: () => go('recovery', { inc: inc.id }) }] });
    }
  }
  for (const t of ctx.trucks) {
    if (t.down) continue;
    const r = res[t.id], b = r.baseEval, best = r.top[0];
    const idle = b && b.miles < 1 && t.tripEnd;
    if (!b || (!idle && b.emptyMi < 150)) continue;
    const booked = state.saved.bookedPlans[t.id];
    const slack = best ? slackOf(best) : 24;
    const good = best && best.vsBase.gain > 0;
    const sev = booked ? 'low' : !good ? 'low' : slack < 3 ? 'high' : slack < 12 ? 'medium' : 'low';
    const head = idle ? `Idle in ${short(t.location)} until ${fmtT(t.tripEnd.by).split(' ')[0]}` : t.committed ? 'Empty after the rescue' : t.onboard.length ? `Empty back to ${short(t.tripEnd ? t.tripEnd.city : b.endCity)}` : `Empty to ${short(t.tripEnd.city)}`;
    T.push({ id: `find-${t.id}`, trucks: [t.id], truck: t.id, sev, icon: t.committed ? '🔁' : '🚚', kind: 'Find loads', due: booked || !good ? null : slack, done: !!booked, loss: -b.net,
      head: booked ? `Booked: ${booked.name || booked.ids.join(' + ')}` : head, fact: idle ? `${money(-b.net)} idle cost` : `${num(b.emptyMi)} empty mi`, good: good && !booked ? `${sgn(best.vsBase.gain)}` : '',
      why: booked ? '' : `If nothing is booked the current route ${b.net < 0 ? 'loses' : 'makes'} ${money(Math.abs(b.net))}.${good ? ` Best option: ${planName0(t.id, best)}.` : ' No option beats it yet.'}`,
      buttons: booked ? [{ label: 'View', fn: () => go('planner', { truck: t.id }) }]
        : [{ label: good ? 'Review' : 'Options', primary: true, fn: () => go('planner', { truck: t.id }) }, ...(good ? [{ label: 'Book best', fn: () => quickBook(t.id, 0) }] : [])] });
  }
  // own freight at terminals / shippers that isn't on a booked trip yet
  const bookedIds = new Set(Object.values(state.saved.bookedPlans).flatMap((b) => b.ids));
  const inPlans = {};
  for (const [tid, r] of Object.entries(res)) for (const pl of r.top) for (const id of pl.ids) (inPlans[id] ||= new Set()).add(tid);
  const own = ctx.loads.filter((l) => (l.kind === 'linehaul' || l.kind === 'customer') && !bookedIds.has(l.id));
  const terms = ctx.raw.locations.terminals || {};
  const buckets = {};
  for (const l of own) { const k = l.status === 'DOCKED' ? l.origin : 'PICKUPS'; (buckets[k] ||= []).push(l); }
  for (const [k, ls] of Object.entries(buckets)) {
    const pal = ls.reduce((x, l) => x + l.pallets, 0);
    const due = Math.min(...ls.map((l) => l._pc));
    const trucks = [...new Set(ls.flatMap((l) => [...(inPlans[l.id] || [])]))];
    const groups = [...new Set(ls.map((l) => l.temp_group))].join(', ');
    const dockedK = k !== 'PICKUPS';
    T.push({ id: `dock-${k}`, trucks, truck: dockedK ? short(k) : 'Shippers', sev: due < 6 ? 'high' : due < 24 ? 'medium' : 'low', icon: '📦', kind: dockedK ? 'Docked freight' : 'Pickups waiting', due: Math.max(0, due),
      dueLabel: 'first pickup closes', done: false,
      head: dockedK ? `${pal} PLT docked at ${short(k)} — not on a trip` : `${ls.length} customer pickups (${pal} PLT) — not on a trip`,
      fact: dockedK ? `${ls.length} linehauls · ${groups} · to ${[...new Set(ls.map((l) => short(l.destination)))].join(', ')}` : [...new Set(ls.map((l) => short(l.origin)))].join(', '),
      good: trucks.length ? `fits ${trucks.slice(0, 3).join(', ')}` : 'no truck fits',
      why: ls.map((l) => `${l.id} ${short(l.origin)} → ${short(l.destination)} (${l.pallets} PLT ${l.temp})`).join('; '),
      buttons: [{ label: 'Freight', primary: true, fn: () => { state.ff = { tab: 'own', origin: dockedK ? k : null }; go('boards'); } }] });
  }
  const bestOf = {};
  for (const [tid, r] of Object.entries(res)) if (r.top[0]) for (const id of r.top[0].ids) (bestOf[id] ||= []).push([tid, r.top[0]]);
  for (const [id, arr] of Object.entries(bestOf)) {
    if (arr.length < 2) continue;
    const l = ctx.loadById[id];
    arr.sort((a, b) => b[1].vsBase.gain - a[1].vsBase.gain);
    const [w, lo] = arr;
    T.push({ id: `conf-${id}`, trucks: arr.map((x) => x[0]), truck: `${w[0]} +${arr.length - 1}`, sev: l._pc < 12 ? 'medium' : 'low', icon: '⚖️', kind: 'Conflict', due: Math.max(0, l._pc),
      done: !!state.saved.booked[id] || arr.some((x) => state.saved.bookedPlans[x[0]]),
      head: `${arr.length} trucks' best plan uses ${id}`, fact: `${short(l.origin)} → ${short(l.destination)} · ${arr.map((x) => `${x[0]} ${sgn(x[1].vsBase.gain)}`).join(' · ')}`, good: '',
      why: 'Only one truck can take it; the others are re-planned after booking.',
      buttons: [{ label: `Give to ${w[0]}`, primary: true, fn: () => quickBook(w[0], 0) }, { label: lo[0], fn: () => quickBook(lo[0], 0) }] });
  }
  for (const t of ctx.trucks) {
    if (t.down) continue;
    const d = t.drivers[0];
    if (d.hos.cycle_left_h < 10) T.push({ id: `hos-${t.id}`, trucks: [t.id], truck: t.id, sev: 'medium', icon: '⏱️', kind: 'Hours', due: d.hos.cycle_left_h, dueLabel: 'out of hours', done: !!state.saved.tasksDone[`hos-${t.id}`],
      head: `${d.hos.cycle_left_h} h left this week`, fact: '34-h restart needed', good: '', why: `Agree where ${d.name} takes the restart.`,
      buttons: [{ label: 'Hours chart', primary: true, fn: () => go('planner', { truck: t.id, tab: 'hours' }) }, { label: 'Agreed ✓', fn: () => markDone(`hos-${t.id}`) }] });
  }
  const fc = {};
  for (const [tid, r] of Object.entries(res)) for (const pl of r.top) for (const id of pl.ids) if (ctx.loadById[id].status === 'forecast') (fc[id] ||= new Set()).add(tid);
  for (const [id, tids] of Object.entries(fc)) {
    const l = ctx.loadById[id], first = [...tids][0];
    T.push({ id: `fc-${id}`, trucks: [...tids], truck: [...tids].join(' · '), sev: 'low', icon: '👀', kind: 'Watch', due: Math.max(0, l._po - 12), dueLabel: 'expected', done: !!state.saved.tasksDone[`fc-${id}`],
      head: `${id} not posted yet`, fact: `${short(l.origin)} → ${short(l.destination)} · ${Math.round(l.forecast.confidence * 100)}% likely`, good: '', why: l.forecast.basis,
      buttons: [{ label: 'Impact', primary: true, fn: () => go('planner', { truck: first, tab: 'change' }) }, { label: 'Seen ✓', fn: () => markDone(`fc-${id}`) }] });
  }
  for (const [tid, bp] of Object.entries(state.saved.bookedPlans)) {
    for (const id of bp.ids) {
      const l = ctx.loadById[id]; if (!l || !l.cross_border || l.status === 'forecast') continue;
      T.push({ id: `man-${id}`, trucks: [tid], truck: tid, sev: 'high', icon: '🛂', kind: 'Border', due: Math.max(0, l._pc - 1), done: !!state.saved.tasksDone[`man-${id}`],
        head: `File ${l.customs.manifest.split(' (')[0]}`, fact: `${id} · ${short(l.origin)} → ${short(l.destination)}`, good: '', why: 'Due at least 1 h before the truck reaches the border.',
        buttons: [{ label: 'Filed ✓', primary: true, fn: () => markDone(`man-${id}`) }, { label: 'Route', fn: () => go('planner', { truck: tid, tab: 'route' }) }] });
    }
  }
  for (const d of buildSla()) {
    if (!['late', 'risk', 'warn'].includes(d.state) || (d.inc && !d.fixed)) continue;
    const fc = d.forecast;
    T.push({ id: `sla-${d.fb}`, trucks: [d.truck], truck: d.truck, pill: d.status, icon: d.state === 'warn' ? '🔮' : '🕒', kind: d.state === 'warn' ? 'Delay ahead' : 'Delivery',
      sev: d.state === 'warn' ? 'medium' : d.state === 'late' || d.slack < 1 ? 'high' : 'medium', done: !!d.handled,
      due: d.state === 'warn' ? Math.max(0, fc.actBy) : d.eta === null ? 0 : Math.max(0, Math.min(d.close, d.eta)),
      head: d.state === 'warn' ? `Delay ahead — act by ${fmtT(fc.actBy).split(' ')[1]}` : d.state === 'late' ? `Will miss the window by ${hm(-d.slack)}` : d.cause && d.cause.type === 'temperature' ? 'Reefer temperature drifting' : `Delivery at risk — ${hm(d.slack)} to spare`,
      fact: `${d.fb} · ${d.consignee} · ${short(d.destination)} by ${fmtT(d.close)}`, good: (fc || d.cause) ? (fc || d.cause).label : '', why: fc ? `${fc.text} (${fc.source})` : d.cause ? `${d.cause.text} (${d.cause.source})` : '',
      buttons: [{ label: d.options.length ? 'Fix options' : 'Open SLA', primary: true, fn: () => { state.slaOpen = d.fb; state.slaOpts = d.options.length ? d.fb : null; state.slaFilter = 'attn'; go('sla'); } }] });
  }
  return T.sort((a, b) => ((a.done ? 1 : 0) - (b.done ? 1 : 0)) || (SEV[a.sev].rank - SEV[b.sev].rank) || ((a.due ?? 999) - (b.due ?? 999)) || ((b.loss || 0) - (a.loss || 0)));
}
function planName0(tid, pl) { const keep = state.truckId; state.truckId = tid; const n = planName(pl); state.truckId = keep; return n; }
function markDone(id) { state.saved.tasksDone[id] = true; persist(); renderFleet(); renderView(); }
function quickBook(tid, idx) { const r = state.res[tid]; const pl = r.top[idx >= 0 ? idx : 0]; if (!pl) return; state.truckId = tid; confirmBook(r, pl); }

function statusStrip() {
  const ctx = state.ctx, codes = ['AVAIL', 'ASSGN', 'DEPSHIP', 'ARRSHIP', 'ARRCONS', 'DEPCONS', 'UNAVAIL'];
  const n = Object.fromEntries(codes.map((c) => [c, 0]));
  for (const t of ctx.trucks) n[tmsStatus(t)] = (n[tmsStatus(t)] || 0) + 1;
  for (const x of ctx.raw.fleet.on_schedule || []) n[x.tms_status] = (n[x.tms_status] || 0) + 1;
  const fb = (ctx.raw.freight_bills || {}).freight_bills || [];
  const bookedIds = new Set(Object.values(state.saved.bookedPlans).flatMap((b) => b.ids));
  const planned = new Set(ctx.loads.filter((l) => bookedIds.has(l.id)).flatMap((l) => l.fbs || []));
  const dk = fb.filter((f) => f.status === 'DOCKED' && !planned.has(f.id)), av = fb.filter((f) => f.status === 'AVAIL' && !planned.has(f.id));
  return `<div class="card sstrip"><div class="ss-g"><span class="ss-t">Power units</span>${codes.map((c) => `<span class="ss-i">${statusPill(c)}<b>${n[c] || 0}</b></span>`).join('')}</div>
    <div class="ss-g"><span class="ss-t">Freight bills</span><span class="ss-i">${statusPill('DOCKED')}<b>${dk.length}</b><em>${dk.reduce((x, f) => x + f.pallets, 0)} PLT</em></span>
    <span class="ss-i">${statusPill('AVAIL')}<b>${av.length}</b><em>at shippers</em></span>${planned.size ? `<span class="ss-i">${statusPill('PLANNED')}<b>${planned.size}</b></span>` : ''}</div></div>`;
}
const GROUPS = [['Act now', (t) => t.sev === 'critical' || t.sev === 'high'], ['Today', (t) => t.sev === 'medium'], ['Watch', (t) => t.sev === 'low']];
function renderDashboard() {
  const tasks = buildTasks(), open = tasks.filter((t) => !t.done), done = tasks.filter((t) => t.done);
  const ctx = state.ctx;
  const unbooked = ctx.trucks.filter((t) => !t.down && !state.saved.bookedPlans[t.id] && state.res[t.id].top[0]);
  const atStake = unbooked.reduce((s, t) => s + Math.max(0, state.res[t.id].top[0].vsBase.gain), 0);
  const emptyMi = ctx.trucks.filter((t) => !t.down && !state.saved.bookedPlans[t.id]).reduce((s, t) => s + (state.res[t.id].baseEval ? state.res[t.id].baseEval.emptyMi : 0), 0);
  const urgent = open.filter((t) => t.sev === 'critical' || t.sev === 'high').length;
  const sc = slaCounts();
  let bi = 0; const fns = {};
  const row = (t) => {
    const btns = (t.buttons || []).map((b) => { const k = `b${bi++}`; fns[k] = b.fn; return `<button class="btn sm ${b.primary && !t.done ? 'primary' : ''}" data-b="${k}">${esc(b.label)}</button>`; }).join('');
    const due = t.done ? '<span class="pill done">Done</span>' : t.sev === 'critical' ? '<span class="pill crit">Now</span>'
      : t.due !== null && t.due !== undefined ? `<span class="pill ${t.due < 3 ? 'soon' : ''}">${t.dueLabel ? esc(t.dueLabel) + ' ' : ''}${fmtIn(t.due).replace('in ', '')}</span>` : '<span class="pill">—</span>';
    return `<div class="trow ${t.sev} ${t.done ? 'done' : ''}" title="${esc(t.why || '')}">
      <span class="tr-ic">${t.icon}</span><span class="tr-truck">${esc(t.truck)}${t.pill ? '<br>' + statusPill(t.pill) : ''}${!t.pill && t.trucks && t.trucks.length === 1 && state.ctx.trucks.find((x) => x.id === t.trucks[0]) ? '<br>' + statusPill(tmsStatus(state.ctx.trucks.find((x) => x.id === t.trucks[0]))) : ''}</span>
      <span class="tr-main"><b>${esc(t.head)}</b><em>${esc(t.fact)}</em></span>
      <span class="tr-good">${esc(t.good || '')}</span>${due}<span class="tr-act">${btns}</span></div>`;
  };
  const groups = GROUPS.map(([name, f]) => { const g = open.filter(f); return g.length ? `<div class="tgroup"><h4>${name} <span>${g.length}</span></h4>${g.map(row).join('')}</div>` : ''; }).join('');
  $('#viewDashboard').innerHTML = `
    <div class="kpis">
      <div class="kpi ${urgent ? 'alert' : ''}"><span>Act now</span><b>${urgent}</b></div>
      <div class="kpi click ${sc.late ? 'alert' : ''}" id="kpiSla" title="Open the delivery / SLA view"><span>Deliveries on time</span><div class="kpi-row"><b>${sc.ok + sc.arrived}<small>/${sc.road}</small></b><em class="kpi-sub">${sc.late ? `<i class="dl late">${sc.late} late</i>` : ''}${sc.risk ? `<i class="dl risk">${sc.risk} at risk</i>` : ''}${sc.warn ? `<i class="dl warn">${sc.warn} coming</i>` : ''}</em></div></div>
      <div class="kpi"><span>Empty miles at risk</span><b>${num(emptyMi)}</b></div>
      <div class="kpi"><span>Profit at stake</span><b>${sgn(atStake)}</b></div>
    </div>
    ${statusStrip()}
    <div class="dash">
      <div class="card tasks"><div class="card-h"><h3>Tasks</h3></div>
        ${groups || '<p class="muted">All caught up.</p>'}
        ${done.length ? `<details class="done-list"><summary>Done (${done.length})</summary>${done.map(row).join('')}</details>` : ''}</div>
      <div class="dash-side">
        ${stepLog('Engine run', fleetSteps(), `${fmtMs(state.ms)} total`)}
        <div class="card map-card"><div id="dashMap"></div></div>
      </div>
    </div>`;
  document.querySelectorAll('[data-b]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); fns[b.dataset.b](); });
  $('#kpiSla').onclick = () => go('sla');
  drawDashMap();
}

let dmap, dlayer;
function drawDashMap() {
  if (!window.L) return;
  const ctx = state.ctx;
  if (dmap) { dmap.remove(); dmap = null; }
  dmap = L.map('dashMap', { zoomControl: false }).setView([40, -92], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 12 }).addTo(dmap);
  dlayer = L.layerGroup().addTo(dmap);
  const pts = [];
  for (const x of ctx.raw.fleet.on_schedule || []) L.circleMarker([ctx.loc[x.location].lat, ctx.loc[x.location].lon], { radius: 3.5, color: '#fff', weight: 1, fillColor: '#cbd5e1', fillOpacity: 1 }).bindTooltip(`${x.id} · on schedule`).addTo(dlayer);
  for (const t of ctx.trucks) {
    const p = [ctx.loc[t.location].lat, ctx.loc[t.location].lon]; pts.push(p);
    const b = state.res[t.id].baseEval;
    const col = t.down ? (t.rescuedBy ? '#f87171' : '#dc2626') : state.saved.bookedPlans[t.id] || t.committed ? '#0e5e6f' : b && (b.emptyMi > 150 || b.miles < 1) ? '#d97706' : '#64748b';
    L.circleMarker(p, { radius: t.down ? 8 : 5.5, color: '#fff', weight: 2, fillColor: col, fillOpacity: 1 }).bindTooltip(`${t.id} · ${short(t.location)}`).addTo(dlayer)
      .on('click', () => (t.down ? go('recovery', { inc: (state.recovery.find((r) => r.inc.truck === t.id) || {}).inc?.id }) : go('planner', { truck: t.id })));
  }
  dmap.fitBounds(L.latLngBounds(pts).pad(0.12));
  setTimeout(() => dmap.invalidateSize(), 60);
}


// ---------------------------------------------------------------- deliveries vs. customer SLA
const hm = (h) => { const a = Math.abs(h), H = Math.floor(a), M = Math.round((a - H) * 60); return H ? `${H} h${M ? ' ' + M + ' min' : ''}` : `${M} min`; };
const toH = (iso) => (Date.parse(iso) - state.ctx.now) / 3600e3;
const CAUSE = {
  border: { icon: '🛃', label: 'Border wait' }, weather: { icon: '🌨️', label: 'Weather' }, hours: { icon: '⏱️', label: 'Driver hours' },
  shipper: { icon: '🏭', label: 'Shipper late' }, temperature: { icon: '🌡️', label: 'Reefer temperature' }, traffic: { icon: '🚦', label: 'Slowing down' },
  breakdown: { icon: '🚨', label: 'Breakdown' }, rescue: { icon: '🛟', label: 'Rescued' }, tight: { icon: '⚠️', label: 'Tight plan' },
};
const PASSIVE = new Set(['none', 'notify']);
function slaState(d) {
  if (d.arrived !== undefined) return 'arrived';
  if (d.eta === null || d.slack < 0) return 'late';
  if (d.slack < 2 || (d.cause && d.cause.type === 'temperature' && !d.fixed)) return 'risk';
  if (d.forecast && d.projSlack < 2) return 'warn';
  return 'ok';
}
function buildSla() {
  const ctx = state.ctx, out = [];
  const raw = (ctx.raw.deliveries || {}).deliveries || [];
  for (const r of raw) {
    const d = { fb: r.fb, truck: r.truck, driver: r.driver, status: r.tms_status, origin: r.origin, destination: r.destination, shipper: r.shipper, consignee: r.consignee,
      commodity: r.commodity, temp: r.temp, pallets: r.pallets, slaType: r.sla.type, open: toH(r.sla.open), close: toH(r.sla.close), eta: toH(r.eta), planned: !!r.planned,
      pings: r.pings.map((p) => ({ at: toH(p.at), eta: toH(p.eta) })), src: 'ELD', cause: r.cause ? { ...r.cause, since: toH(r.cause.since), ...CAUSE[r.cause.type] } : null,
      forecast: r.forecast ? { ...r.forecast, ...CAUSE[r.forecast.type], hits: toH(r.forecast.hits_at), etaIf: toH(r.forecast.eta_if), actBy: toH(r.forecast.act_by) } : null,
      options: (r.options || []).map((o) => ({ ...o, eta: toH(o.eta), close: o.close ? toH(o.close) : null })) };
    if (r.arrived) d.arrived = toH(r.arrived);
    const pick = state.saved.sla[d.fb], opt = pick && d.options.find((o) => o.id === pick.opt);
    if (opt) {
      d.chosen = opt; d.eta = opt.eta; if (opt.close !== null) { d.open += opt.close - d.close; d.close = opt.close; }
      if (!PASSIVE.has(opt.id)) { d.fixed = true; d.forecast = null; }
      else if (d.forecast) d.forecast.accepted = true;
    }
    if (d.forecast && !d.forecast.accepted) d.projSlack = d.close - d.forecast.etaIf;
    if (d.forecast && d.forecast.accepted) { d.eta = d.forecast.etaIf; d.forecast = null; }
    out.push(d);
  }
  for (const t of ctx.trucks) {
    const res = state.res[t.id];
    if (t.down) {
      const rc = (state.recovery || []).find((x) => x.inc.truck === t.id); if (!rc) continue;
      const inc = rc.inc, a = state.saved.recovery[inc.id], L0 = inc.load;
      out.push({ fb: L0.ref, truck: t.id, t, driver: t.drivers[0].name, status: 'UNAVAIL', origin: inc.city, destination: L0.destination, shipper: '—', consignee: L0.customer,
        commodity: L0.commodity || 'Frozen seafood', temp: L0.temp, pallets: L0.pallets, slaType: 'deliver by', open: rc.dClose - 6, close: rc.dClose, eta: a ? a.delivered : null, pings: [], src: 'Planner', options: [],
        cause: a ? { type: 'rescue', text: `Truck broke down near ${short(inc.city)}; load moved to ${a.kind === 'truck' ? a.id : 'a power-only truck'}`, source: 'Rescue assigned in the planner', since: (Date.parse(inc.reported_at) - ctx.now) / 3600e3, ...CAUSE.rescue }
          : { type: 'breakdown', text: `${inc.summary} — no truck on the load yet`, source: 'Telematics fault alert + driver call', since: (Date.parse(inc.reported_at) - ctx.now) / 3600e3, ...CAUSE.breakdown },
        inc: inc.id, fixed: !!a });
      continue;
    }
    const bp = state.saved.bookedPlans[t.id];
    const pl = bp && res.top.find((p) => p.key === bp.key);
    const ev = pl ? pl.ev : res.baseEval;
    if (!ev) continue;
    for (const s of ev.stops) {
      if (s.kind !== 'D' || s.committed) continue;
      const l = ctx.loadById[s.id], ob = t.onboard.find((o) => o.ref === s.id);
      if (!l && !ob) continue;
      const d = { fb: s.id, truck: t.id, t, driver: t.drivers.map((x) => x.name).join(' & '), status: tmsStatus(t), origin: l ? l.origin : t.location, destination: s.city,
        shipper: l ? (l.shipper || (l.kind === 'linehaul' ? `${short(l.origin)} terminal` : l.broker.name)) : '—', consignee: l ? (l.consignee || (l.kind === 'linehaul' ? `${short(l.destination)} terminal` : l.broker.name)) : (ob.note || '').replace(/^.* for /, ''),
        commodity: l ? l.commodity : ob.note, temp: l ? l.temp : ob.temp, pallets: l ? l.pallets : ob.pallets, slaType: s.close - s.open <= 2 ? 'appointment' : 'delivery window',
        open: s.open, close: s.close, eta: Math.max(s._arrive, s.open), pings: [], src: ob ? 'ELD' : 'Planner', planned: !ob, booked: !!bp && !ob, cause: null, options: [] };
      if (d.close - d.eta < 2) d.cause = { type: 'tight', text: `The plan leaves only ${hm(Math.max(0, d.close - d.eta))} of buffer before the window closes`, source: 'Planner (hours of service simulation)', since: 0, ...CAUSE.tight };
      out.push(d);
    }
  }
  for (const d of out) {
    d.slack = d.eta === null ? -Infinity : d.close - d.eta; d.state = slaState(d);
    d.handled = !!d.chosen || (d.inc && d.fixed);
  }
  const rank = { late: 0, risk: 1, warn: 2, ok: 3, arrived: 4 };
  return out.sort((a, b) => rank[a.state] - rank[b.state] || (a.state === 'warn' ? a.forecast.actBy - b.forecast.actBy : a.slack - b.slack));
}
function slaCounts() {
  const all = buildSla(), c = { road: all.length, late: 0, risk: 0, warn: 0, ok: 0, arrived: 0, open: 0 };
  for (const d of all) { c[d.state]++; if (['late', 'risk', 'warn'].includes(d.state) && !d.handled) c.open++; }
  return c;
}
function trendSvg(d) {
  if (d.pings.length < 2) return `<span class="muted sm">${d.planned ? 'planned' : '—'}</span>`;
  const sl = d.pings.map((p) => d.close - p.eta), W = 64, Hh = 22, max = Math.max(4, ...sl.map(Math.abs));
  const y = (v) => Hh / 2 - (v / max) * (Hh / 2 - 2), x = (i) => 2 + i * ((W - 4) / (sl.length - 1));
  const col = sl[sl.length - 1] < 0 ? '#dc2626' : sl[sl.length - 1] < 2 ? '#d97706' : '#0e7a52';
  const drop = sl[0] - sl[sl.length - 1];
  return `<span class="trend"><svg width="${W}" height="${Hh}"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="#e5e7eb"/><polyline fill="none" stroke="${col}" stroke-width="2" points="${sl.map((v, i) => `${x(i)},${y(v)}`).join(' ')}"/><circle cx="${x(sl.length - 1)}" cy="${y(sl[sl.length - 1])}" r="2.5" fill="${col}"/></svg>${drop > 0.25 ? `<em>lost ${hm(drop)}</em>` : '<em>steady</em>'}</span>`;
}
const SLA_LABEL = { late: 'Late', risk: 'At risk', warn: 'Early warning', ok: 'On time', arrived: 'Arrived' };
const spare = (v) => (v >= 0 ? `+${hm(v)}` : `−${hm(-v)}`);
function bestOption(d) { // cheapest option that leaves ≥ 2 h margin, else ≥ 30 min, else the one with the most margin
  const c = (o) => (o.close ?? d.close) - o.eta;
  const by = (min) => d.options.filter((o) => c(o) >= min && o.id !== 'notify').sort((a, b) => a.cost - b.cost || c(b) - c(a))[0];
  return by(2) || by(0.5) || d.options.slice().sort((a, b) => c(b) - c(a))[0];
}
function optionsPanel(d) {
  const best = bestOption(d), c = (o) => (o.close ?? d.close) - o.eta;
  return `<div class="s-opts"><div class="s-opts-h">Options to keep ${esc(d.fb)} on time <span class="muted">· ETAs re-simulated with driver hours, border and weather</span></div>
    <table class="otable"><tr><th>Option</th><th>ETA</th><th>Window</th><th>Result</th><th>Cost / penalty</th><th></th></tr>
    ${d.options.map((o) => { const sl = c(o); return `<tr class="${o === best ? 'best' : ''}">
      <td><b>${esc(o.label)}</b>${o === best ? ' <i class="rec">Recommended</i>' : ''}${o.detail ? `<em>${esc(o.detail)}</em>` : ''}${o.needs ? `<em class="needs">Needs: ${esc(o.needs)}</em>` : ''}</td>
      <td>${fmtT(o.eta)}</td><td>${o.close !== null ? `<b>new</b> closes ${fmtT(o.close)}` : `closes ${fmtT(d.close)}`}</td>
      <td><span class="dl ${sl < 0 ? 'late' : sl < 2 ? 'risk' : 'ok'}">${sl < 0 ? 'late ' + hm(-sl) : 'on time ' + spare(sl)}</span></td>
      <td>${o.cost ? (o.cost < 0 ? `<span class="pos">${sgn(-o.cost)}</span>` : money(o.cost)) : 'C$0'}${o.cost_note ? `<em>${esc(o.cost_note)}</em>` : ''}</td>
      <td><button class="btn sm ${o === best ? 'primary' : ''}" data-pick="${esc(d.fb)}|${esc(o.id)}">Choose</button></td></tr>`; }).join('')}</table></div>`;
}
function renderSla() {
  const ctx = state.ctx, all = buildSla(), c = slaCounts(), wk = (ctx.raw.deliveries || {}).last_7_days;
  state.slaFilter ||= 'attn';
  const F = { attn: ['Needs attention', (d) => ['late', 'risk', 'warn'].includes(d.state) || (d.handled && d.state !== 'arrived')], late: ['Late', (d) => d.state === 'late'], risk: ['At risk', (d) => d.state === 'risk'],
    warn: ['Early warnings', (d) => d.state === 'warn'], ok: ['On time', (d) => d.state === 'ok' || d.state === 'arrived'], all: ['All', () => true] };
  const rows = all.filter(F[state.slaFilter][1]);
  const pct = wk ? (wk.on_time / wk.delivered) * 100 : null;
  let bi = 0; const fns = {};
  const row = (d) => {
    const cs = d.cause, fc = d.forecast, open = state.slaOpts === d.fb;
    const acts = [];
    if (d.inc && !d.fixed) acts.push({ label: 'Compare rescues', primary: true, fn: () => go('recovery', { inc: d.inc }) });
    else if (d.options.length && !d.chosen) acts.push({ label: open ? 'Hide options' : `Options to fix (${d.options.length})`, primary: !open, fn: () => { state.slaOpts = open ? null : d.fb; renderSla(); } });
    if (d.t && !d.inc) acts.push({ label: 'Planner', fn: () => go('planner', { truck: d.truck, tab: 'route' }) });
    const btn = (b) => { const k = `s${bi++}`; fns[k] = b.fn; return `<button class="btn sm ${b.primary ? 'primary' : ''}" data-s="${k}">${esc(b.label)}</button>`; };
    const done = d.chosen ? `<span class="handled">✓ ${esc(d.chosen.label)}${d.chosen.cost > 0 ? ` · ${money(d.chosen.cost)}` : ''}<button class="btn link sm" data-undo="${esc(d.fb)}">undo</button></span>` : '';
    const slackTxt = d.state === 'arrived' ? `arrived ${fmtT(d.arrived).split(' ')[1]}` : d.eta === null ? 'no ETA' : spare(d.slack);
    const lane = `${d.origin ? short(d.origin) + ' → ' : ''}${short(d.destination)}`;
    const warnLine = fc ? `<div class="s-warn"><b>🔮 ${d.projSlack < 0 ? `Will be late ${hm(-d.projSlack)}` : `Margin drops to ${hm(d.projSlack)}`}</b> unless something changes · <b>act by ${fmtT(fc.actBy).split(' ')[1]}</b> <span class="muted">(in ${hm(fc.actBy)}; seen ${hm(d.eta)} before delivery)</span><br>${fc.icon} ${esc(fc.text)} <span class="s-src">· ${esc(fc.source)} · ${Math.round(fc.confidence * 100)}% likely</span></div>` : '';
    const causeLine = cs ? `<span class="s-cause"><b>${d.fixed && !d.inc ? '✓ ' : ''}${cs.icon} ${esc(cs.label)}</b> ${esc(cs.text)}${cs.since < -0.05 ? ` · since ${fmtT(cs.since).split(' ')[1]}` : ''} <span class="s-src">· ${esc(cs.source)}</span></span>` : '<span class="s-cause"></span>';
    const line2 = warnLine || cs || acts.length || done ? `<div class="s-line2">${warnLine || causeLine}<span class="s-act">${done || acts.map(btn).join('')}</span></div>` : '';
    return `<div class="slarow ${d.state} ${d.handled ? 'handled-row' : ''} ${state.slaOpen === d.fb ? 'focus' : ''}" id="sla-${esc(d.fb)}">
      <span class="s-state"><i class="dl ${d.state}">${SLA_LABEL[d.state]}</i></span>
      <span class="s-fb"><b class="mono">${esc(d.fb)}</b><em>${esc(d.consignee)}</em></span>
      <span class="s-truck"><b>${esc(d.truck)}</b>${statusPill(d.status)}${d.booked ? '<i class="src-p" title="Added by the dispatcher in this demo">booked</i>' : ''}</span>
      <span class="s-lane">${esc(lane)}<em>${tempTag(d.temp)} ${d.pallets} PLT</em></span>
      <span class="s-win">${fmtT(d.open).split(' ')[0] === fmtT(d.close).split(' ')[0] && d.close - d.open < 24 ? `${fmtT(d.open)}–${fmtT(d.close).split(' ')[1]}` : `${fmtT(d.open)} – ${fmtT(d.close)}`}<em>${esc(d.slaType)}${d.chosen && d.chosen.close !== null ? ' · moved' : ''}</em></span>
      <span class="s-eta">${d.state === 'arrived' ? '—' : d.eta === null ? '<b class="neg">—</b>' : fmtT(d.eta)}<em>${fc ? `forecast ${fmtT(fc.etaIf)}` : d.src === 'ELD' ? 'ELD ETA' : 'plan ETA'}</em></span>
      <span class="s-slack ${d.state}">${slackTxt}${fc ? `<em class="${d.projSlack < 0 ? 'neg' : 'warn-t'}">→ ${spare(d.projSlack)}</em>` : ''}</span>
      <span class="s-trend">${trendSvg(d)}</span>
      ${line2}${open ? optionsPanel(d) : ''}</div>`;
  };
  $('#viewSla').innerHTML = `
    <div class="kpis">
      <div class="kpi click ${c.late ? 'alert' : ''} ${state.slaFilter === 'late' ? 'on' : ''}" data-kf="late"><span>Late</span><b>${c.late}</b></div>
      <div class="kpi click ${state.slaFilter === 'risk' ? 'on' : ''}" data-kf="risk"><span>At risk</span><b class="${c.risk ? 'warn-t' : ''}">${c.risk}</b></div>
      <div class="kpi warnk click ${state.slaFilter === 'warn' ? 'on' : ''}" data-kf="warn"><span>Early warnings</span><b class="${c.warn ? 'warn-p' : ''}">${c.warn}<small> delays coming</small></b></div>
      <div class="kpi click ${state.slaFilter === 'ok' ? 'on' : ''}" data-kf="ok"><span>On time</span><b>${c.ok + c.arrived}<small>/${c.road} · ${pct ? pct.toFixed(1) + '% last 7 days' : ''}</small></b></div>
    </div>
    <div class="sla-grid">
      <div class="card"><div class="card-h"><h3>Deliveries vs. customer windows</h3>
        <div class="ftabs">${Object.entries(F).map(([k, [lab, f]]) => `<button class="seg ${state.slaFilter === k ? 'on' : ''}" data-f="${k}">${lab} · ${all.filter(f).length}</button>`).join('')}</div></div>
        <div class="slarow head"><span>State</span><span>Freight bill · consignee</span><span>Truck</span><span>Lane</span><span>Window (SLA)</span><span>ETA</span><span>To spare</span><span>Last 3 h</span></div>
        ${rows.map(row).join('') || '<p class="muted" style="padding:12px">Nothing here — every delivery is inside its window.</p>'}
        <p class="muted sm" style="margin-top:10px">“To spare” = window closes − ETA; an arrow shows where the forecast takes it. <b>Early warnings</b> are deliveries still on time now that a forecast (weather, border waits, driver hours, a falling trend) says will slip; they are listed by the time you must act. Rows marked <i class="src-p">booked</i> come from plans booked in this demo.</p>
      </div>
      <div class="sla-side">
        ${stepLog('ETA check', [
          { label: 'Read ELD positions & hours', detail: `${c.road} deliveries · ${new Set(all.map((d) => d.truck)).size} trucks`, ms: fmtMs((state.fetchMs || {}).deliveries || 0) },
          { label: 'Re-planned the trucks you booked', detail: `${Object.keys(state.saved.bookedPlans).length} booked plans · hours of service simulated`, ms: fmtMs(state.runMs.plan) },
          { label: 'Projected each trip ahead', detail: 'remaining driving hours, border wait forecasts, weather forecasts, ETA trend', ms: '' },
          { label: 'Compared ETAs to the TMS windows', detail: `${c.late} late · ${c.risk} at risk · ${c.warn} early warnings · ${c.ok} on time`, ms: '' },
          { label: 'Simulated fixes for each problem', detail: `${all.reduce((n, d) => n + d.options.length, 0)} options (relay, team driver, reroute, FAST lane, new appointment…)`, ms: '' },
        ], 'Updated 07:00')}
        ${wk ? `<div class="card"><div class="card-h"><h3>Last 7 days</h3></div><div class="wk"><b>${wk.on_time}</b> of <b>${wk.delivered}</b> delivered on time · <b>${pct.toFixed(1)}%</b> <span class="muted">(target ${wk.target_pct}%)</span></div>
          <div class="wk-c">${wk.late_by_cause.map((x) => `<span>${esc(x.cause)} <b>${x.n}</b></span>`).join('')}</div></div>` : ''}
      </div>
    </div>`;
  document.querySelectorAll('#viewSla [data-s]').forEach((b) => b.onclick = () => fns[b.dataset.s]());
  document.querySelectorAll('#viewSla [data-f]').forEach((b) => b.onclick = () => { state.slaFilter = b.dataset.f; state.slaOpts = null; renderSla(); });
  document.querySelectorAll('#viewSla [data-pick]').forEach((b) => b.onclick = () => { const [fb, id] = b.dataset.pick.split('|'); slaPick(all.find((x) => x.fb === fb), id); });
  document.querySelectorAll('#viewSla [data-undo]').forEach((b) => b.onclick = () => { delete state.saved.sla[b.dataset.undo]; persist(); renderFleet(); renderSla(); });
  document.querySelectorAll('#viewSla [data-kf]').forEach((k) => k.onclick = () => { state.slaFilter = state.slaFilter === k.dataset.kf ? 'attn' : k.dataset.kf; state.slaOpts = null; renderSla(); });
  if (state.slaOpen) { const el = document.getElementById(`sla-${state.slaOpen}`); if (el) setTimeout(() => el.scrollIntoView({ block: 'center' }), 50); state.slaOpen = null; }
}
function slaPick(d, id) {
  const o = d.options.find((x) => x.id === id);
  state.saved.sla[d.fb] = { opt: id, at: Date.now() }; state.slaOpts = null;
  persist(); renderFleet(); renderView();
  const sl = (o.close ?? d.close) - o.eta;
  toast(`${d.fb}: ${o.label} · ETA ${fmtT(o.eta)} (${sl < 0 ? 'late ' + hm(-sl) : 'on time ' + spare(sl)}) · logged on the freight bill in the TMS${o.close !== null ? ' · new appointment requested' : ''}`);
}

// ---------------------------------------------------------------- recovery (compact comparison)
function seqName(t, ev) { return [t.location, ...ev.stops.map((x) => x.city)].filter((c, k, a) => k === 0 || c !== a[k - 1]).map(short).join(' → '); }
function renderRecovery() {
  const rc = state.recovery.find((r) => r.inc.id === state.incId) || state.recovery[0];
  if (!rc) { $('#viewRecovery').innerHTML = '<div class="card">No open incidents.</div>'; return; }
  const ctx = state.ctx, inc = rc.inc, L0 = inc.load;
  const assigned = state.saved.recovery[inc.id];
  const sinceH = -(Date.parse(inc.reported_at) - ctx.now) / 3600e3;
  const name = (o) => (o.kind === 'truck' ? o.id : o.name);
  const sub = (o) => (o.kind === 'truck' ? (o.truck.onboard.length ? `after ${short(o.truck.onboard[0].to)} delivery · ${num(o.dist)} mi` : `empty in ${short(o.truck.location)} · ${num(o.dist)} mi`) : o.id === 'POWER_ONLY' ? 'outside carrier · quoted' : o.id === 'DEALER' ? 'repair ready Wed' : `${Math.round(o.reliability * 100)}% chance it works`);
  const note = (o) => {
    if (o.kind === 'truck') return o.after.ids.length ? `Still hauls ${o.after.ids.map((id) => `${short(ctx.loadById[id].origin)} → ${short(ctx.loadById[id].destination)}`).join(', ')} afterwards` : 'No other load fits after the rescue';
    return o.note;
  };
  const rows = rc.options.slice(0, 8).map((o, i) => `
    <div class="orow ${i === 0 ? 'best' : ''}" data-x="${o.id}">
      <span class="or-rank">${i === 0 ? '★' : i + 1}</span>
      <span class="or-name"><b>${esc(name(o))}</b><em>${esc(sub(o))}</em></span>
      <span>${o.onTime ? '<span class="pill ok">on time</span>' : `<span class="pill late">${Math.round(o.lateH)} h late</span>`}</span>
      <span class="or-time">${fmtT(o.delivered)}</span>
      <span class="or-cost">${money(o.total)}</span>
      <span>${assigned ? '' : `<button class="btn sm ${i === 0 ? 'primary' : ''}" data-assign="${o.id}">Assign</button>`}</span>
    </div>
    <div class="orow-x" id="x-${o.id}" ${i === 0 ? '' : 'hidden'}>${esc(note(o))}${o.kind === 'truck' ? ` · without rescue ${money(o.before.net)}, with rescue ${money(o.after.net)}` : ''}${o.latePenalty ? ` · includes ${money(o.latePenalty)} penalty` : ''}</div>`).join('');
  const nOpts = rc.options.length + rc.infeasible.length;
  const trucksTested = rc.options.filter((o) => o.kind === 'truck').length + rc.infeasible.length;
  const steps = [
    { label: 'Fault alert received', detail: `${inc.source} · ${(ctx.trucks.find((x) => x.id === inc.truck).telematics.fault_codes || [])[0] || ''}`, ms: fmtT(-sinceH) },
    { label: 'Located the loaded trailer', detail: `${short(inc.city)} · ${num(rc.lane.miles)} mi to ${short(L0.destination)}`, ms: '' },
    { label: 'Tested every truck as rescuer', detail: `${trucksTested} trucks · hours of service, Driver Profile, trip end`, ms: '' },
    { label: 'Re-planned each with the rescue', detail: `${rc.options.filter((o) => o.kind === 'truck').length} can reach it · backhauls after the rescue counted`, ms: '' },
    { label: 'Priced outside options', detail: 'power-only · dealer · mobile mechanic', ms: '' },
    { label: 'Ranked by cost to the fleet', detail: `${rc.options.filter((o) => o.onTime).length} of ${nOpts} on time`, ms: fmtMs(rc.ms || 0) },
  ];
  const a = assigned;
  $('#viewRecovery').innerHTML = `
    <div class="card inc">
      <div class="inc-row"><button class="btn sm" id="backDash">← Tasks</button><span class="pill crit">Breakdown</span>
        <b class="inc-title">${inc.truck} · ${esc(cityJ(inc.city))}</b><span class="muted">${Math.round(sinceH * 60)} min ago · ${esc(inc.summary)}</span></div>
      <div class="inc-load">
        <div><span>Load</span><b>${esc(L0.ref)} → ${esc(short(L0.destination))}</b></div>
        <div><span>Deadline</span><b>${fmtT(rc.dClose)}</b></div>
        <div><span>Revenue</span><b>${money(L0.revenue)}</b></div>
        <div><span>If late / missed</span><b class="neg">−${money(L0.late_penalty)} / −${money(L0.missed_penalty)}</b></div>
      </div>
    </div>
    ${a ? `<div class="assigned-bar"><span>✓ Assigned <b>${esc(a.kind === 'truck' ? a.id : 'power-only truck')}</b> · at trailer ${fmtT(a.atTrailer)} · arrives ${fmtT(a.delivered)} · ${money(a.total)}</span>
      <span>${a.kind === 'truck' ? `<button class="btn sm primary" id="openAssigned">Open ${a.id}</button>` : ''}<button class="btn sm" id="unassign">Undo</button></span></div>` : ''}
    <div class="rgrid">
      <div class="card"><div class="card-h"><h3>Rescue options</h3><span class="muted">cost to the fleet · arrives in ${esc(short(L0.destination))}</span></div>
        <div class="orow head"><span></span><span>Option</span><span>Status</span><span>Arrives</span><span>Cost</span><span></span></div>
        ${rows}
        ${rc.infeasible.length ? `<div class="muted small" style="margin-top:8px">Can’t help: ${rc.infeasible.map((o) => `${o.id} (${esc(o.why)})`).join(' · ')}</div>` : ''}</div>
      <div class="rside">${stepLog('How this was decided', steps, a ? 'Assigned' : 'Ready')}<div class="card map-card"><div id="recMap"></div></div></div>
    </div>`;
  $('#backDash').onclick = () => go('dashboard');
  document.querySelectorAll('.orow[data-x]').forEach((r) => r.onclick = (e) => { if (e.target.closest('button')) return; const x = $(`#x-${r.dataset.x}`); x.hidden = !x.hidden; });
  if ($('#openAssigned')) $('#openAssigned').onclick = () => go('planner', { truck: a.id, tab: 'route' });
  if ($('#unassign')) $('#unassign').onclick = async () => { delete state.saved.recovery[inc.id]; delete state.saved.tasksDone[`trk-${inc.id}`]; persist(); await rerun('Undoing the assignment and re-planning…'); };
  document.querySelectorAll('[data-assign]').forEach((b) => b.onclick = async () => {
    const o = rc.options.find((x) => x.id === b.dataset.assign);
    const rec = { kind: o.kind, id: o.id, pos: o.pos, atTrailer: o.atTrailer, delivered: o.delivered, total: o.total, label: `${name(o)} — arrives ${fmtT(o.delivered)}, ${money(o.total)}` };
    if (o.kind === 'truck' && state.saved.bookedPlans[o.id]) { const bp = state.saved.bookedPlans[o.id]; for (const id of bp.ids) delete state.saved.booked[id]; delete state.saved.bookedPlans[o.id]; }
    state.saved.recovery[inc.id] = rec; persist();
    await rerun(o.kind === 'truck' ? `Adding the rescue to ${o.id} and re-planning…` : 'Ordering the power-only truck…');
    toast(`${name(o)} assigned · at the trailer ${fmtT(o.atTrailer)}`);
  });
  drawRecMap(rc, a);
}

let rmap;
function drawRecMap(rc, assigned) {
  if (!window.L || !$('#recMap')) return;
  const ctx = state.ctx, P = (c) => [ctx.loc[c].lat, ctx.loc[c].lon];
  if (rmap) { rmap.remove(); rmap = null; }
  rmap = L.map('recMap', { zoomControl: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 12 }).addTo(rmap);
  const site = P(rc.inc.city), dest = P(rc.inc.load.destination);
  L.polyline([site, dest], { color: '#dc2626', weight: 4 }).addTo(rmap);
  L.circleMarker(site, { radius: 9, color: '#fff', weight: 2, fillColor: '#dc2626', fillOpacity: 1 }).bindTooltip(rc.inc.truck, { permanent: true, direction: 'right' }).addTo(rmap);
  L.circleMarker(dest, { radius: 6, color: '#fff', weight: 2, fillColor: '#475569', fillOpacity: 1 }).bindTooltip(short(rc.inc.load.destination)).addTo(rmap);
  const pts = [site, dest];
  const list = assigned && assigned.kind === 'truck' ? [{ truck: ctx.trucks.find((x) => x.id === assigned.id), id: assigned.id }] : rc.options.filter((o) => o.kind === 'truck').slice(0, 3);
  list.forEach((o, i) => {
    const from = o.truck.onboard.length ? P(o.truck.onboard[0].to) : P(o.truck.location);
    L.polyline([P(o.truck.location), from, site], { color: i === 0 ? '#0b7285' : '#94a3b8', weight: 3, dashArray: '6 6' }).addTo(rmap);
    L.circleMarker(P(o.truck.location), { radius: 6, color: '#fff', weight: 2, fillColor: i === 0 ? '#0b7285' : '#94a3b8', fillOpacity: 1 }).bindTooltip(o.id, { permanent: i === 0, direction: 'top' }).addTo(rmap);
    pts.push(P(o.truck.location));
  });
  rmap.fitBounds(L.latLngBounds(pts).pad(0.2));
  setTimeout(() => rmap.invalidateSize(), 60);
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

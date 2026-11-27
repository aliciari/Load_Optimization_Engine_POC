// Load Scenario Planner — dispatcher screen
import { buildContext, planFleet, money, REASONS, route } from './engine.js';

const FILES = ['meta', 'rules', 'locations', 'jurisdictions', 'markets', 'fleet', 'loads', 'routes'];
const LS_KEY = 'lsp-demo-state-v1';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = {
  raw: null, ctx: null, res: null, truckId: 'T-101', planIdx: 0, openReason: null,
  saved: { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, bookedPlans: {} },
};
try { Object.assign(state.saved, JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e) { /* storage unavailable */ }
const persist = () => { try { localStorage.setItem(LS_KEY, JSON.stringify(state.saved)); } catch (e) { /* ignore */ } };

// ---------------------------------------------------------------- time & formatting
const fmtT = (h) => {
  const d = new Date(state.ctx.now + h * 3600e3);
  return d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
};
const cityName = (c) => state.ctx.loc[c].name;
const short = (c) => state.ctx.loc[c].name.replace(/ \(.*\)/, '');
const cityJ = (c) => `${short(c)}, ${state.ctx.loc[c].jur}`;
const num = (v) => Math.round(v).toLocaleString('en-US');
const REASON_COLORS = { used: '#0b7285', weak: '#67b7c4', timing: '#f59e0b', capacity: '#fb923c', lifo: '#ea580c', range: '#cbd5e1', equipment: '#e2e8f0',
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
  let html = '';
  let total = 0;
  for (const t of ctx.trucks) {
    const r = state.res[t.id]; const b = r.top[0];
    const booked = state.saved.bookedPlans[t.id];
    const w = t.onboard.reduce((s, x) => s + x.weight_lb, 0), lf = t.onboard.reduce((s, x) => s + x.linear_ft, 0);
    const d = t.drivers[0].hos;
    const tags = [];
    tags.push(`<span class="tag">${t.equipment}</span>`);
    if (t.team) tags.push('<span class="tag info">team</span>');
    if (t.division === 'CA') tags.push('<span class="tag info">CA carrier</span>');
    if (d.cycle_left_h < 12) tags.push(`<span class="tag warn">${d.cycle_left_h} h cycle</span>`);
    if (!t.drivers.every((x) => x.credentials.passport || x.credentials.fast_card)) tags.push('<span class="tag bad">no passport</span>');
    if (t.drivers[0].home_by) tags.push('<span class="tag">home time</span>');
    if (booked) tags.push('<span class="tag booked">booked</span>');
    if (b) total += b.ev.score;
    html += `<button class="tcard ${t.id === state.truckId ? 'sel' : ''}" data-t="${t.id}">
      <div class="row"><span class="tid">${t.id}</span><span class="tbest ${b && b.ev.score < 0 ? 'neg' : ''}">${b ? money(b.ev.score) + '/day' : 'no plan'}</span></div>
      <div class="row"><span class="tloc">${esc(cityJ(t.location))} · ${esc(t.heading)}</span></div>
      <div class="fill" title="Trailer: ${num(w)} lb / ${num(t.payload_lb)} lb, ${lf} / ${t.linear_ft} ft"><i style="width:${(lf / t.linear_ft) * 100}%"></i></div>
      <div class="tags">${tags.join('')}</div></button>`;
  }
  $('#fleetList').innerHTML = html;
  $('#fleetSummary').textContent = `${ctx.trucks.length} trucks · ${ctx.loads.length} loads · ${state.ms} ms`;
  document.querySelectorAll('.tcard').forEach((el) => el.onclick = () => { state.truckId = el.dataset.t; state.planIdx = 0; state.openReason = null; renderFleet(); renderTruck(); });
}

function renderTruck() {
  const { ctx } = state;
  const r = state.res[state.truckId]; const t = r.truck;
  const cp = ctx.carrier.cost_profile;
  const w = t.onboard.reduce((s, x) => s + x.weight_lb, 0), lf = t.onboard.reduce((s, x) => s + x.linear_ft, 0);
  const R = ctx.rules.hos[ctx.loc[t.location].country];
  const drv = t.drivers.map((d) => {
    const h = d.hos, cred = [d.credentials.passport ? 'passport' : null, d.credentials.fast_card ? 'FAST' : null].filter(Boolean).join(' + ') || 'no border documents';
    return `<div class="kvv"><b>${esc(d.name)}</b> · ${cred}${d.home ? ` · home ${esc(short(d.home))}${d.home_by ? ' by ' + fmtT((Date.parse(d.home_by) - ctx.now) / 3600e3) : ''}` : ''}</div>
      <div class="clocks">
        <div class="clk ${h.drive_left_h < 3 ? 'low' : ''}"><b>${h.drive_left_h}h</b><span>drive left</span></div>
        <div class="clk ${h.window_left_h < 3 ? 'low' : ''}"><b>${h.window_left_h}h</b><span>${R.window_h}-h window</span></div>
        <div class="clk ${h.cycle_left_h < 12 ? 'low' : ''}"><b>${h.cycle_left_h}h</b><span>70-h cycle</span></div>
      </div>`;
  }).join('');
  const ob = t.onboard.length ? t.onboard.map((o) => `${o.ref}: ${num(o.weight_lb)} lb / ${o.linear_ft} ft → ${esc(cityJ(o.to))}, due ${fmtT(o._dc)}`).join('<br>') : 'Empty';
  $('#truckHeader').innerHTML = `
    <div><div class="kv">${esc(t.unit)}</div><div class="big">${t.id} · ${esc(cityJ(t.location))}</div>
      <div class="kvv">${esc(t.status)}</div>
      <div class="kvv muted mono">${t.telematics.provider} ping ${fmtT((Date.parse(t.telematics.last_ping) - ctx.now) / 3600e3)} · fuel ${t.telematics.fuel_level_pct}%</div></div>
    <div><div class="kv">Trailer</div><div class="kvv">${esc(t.trailer)} · ${t.division === 'CA' ? 'Canadian' : 'US'} carrier</div>
      <div class="kvv">Spare: <b>${num(t.payload_lb - w)} lb</b> · <b>${t.linear_ft - lf} ft</b></div>
      <div class="fill" style="margin-top:6px"><i style="width:${(lf / t.linear_ft) * 100}%"></i></div></div>
    <div><div class="kv">Freight on board</div><div class="kvv">${ob}</div></div>
    <div><div class="kv">Hours of service (${ctx.loc[t.location].country === 'CA' ? 'Canada' : 'US'} rules now)</div>${drv}</div>
    <div class="story">${esc(t.demo_story)}</div>`;
  renderFunnel(r); renderPlans(r); renderDetail(r);
}

function renderFunnel(r) {
  const order = ['used', 'weak', 'timing', 'capacity', 'lifo', 'border_driver', 'border_carrier', 'cabotage', 'size', 'booked', 'range', 'equipment'];
  const tot = r.screened;
  const bar = order.filter((k) => r.funnel[k]).map((k) => `<span title="${REASONS[k]}: ${r.funnel[k]}" style="width:${(r.funnel[k] / tot) * 100}%;background:${REASON_COLORS[k]}"></span>`).join('');
  const chips = order.filter((k) => r.funnel[k]).map((k) => `<button class="freason ${state.openReason === k ? 'on' : ''}" data-k="${k}"><i style="background:${REASON_COLORS[k]}"></i>${REASONS[k]} <b>${r.funnel[k]}</b></button>`).join('');
  let rej = '';
  if (state.openReason) {
    const ids = Object.entries(r.reasons).filter(([, v]) => v === state.openReason).map(([id]) => id).slice(0, 60);
    rej = `<div class="rejects"><table>${ids.map((id) => { const l = state.ctx.loadById[id];
      return `<tr><td class="mono">${id}</td><td>${esc(cityJ(l.origin))} → ${esc(cityJ(l.destination))}</td><td>${l.equipment}</td><td>${num(l.weight_lb)} lb · ${l.linear_ft} ft${l.partial ? ' · partial' : ''}</td><td>$${(l.rate_usd / l.posted_miles).toFixed(2)}/mi</td><td class="muted">${l.note ? esc(l.note) : esc(l.source)}</td></tr>`; }).join('')}</table></div>`;
  }
  $('#funnel').innerHTML = `<div class="funnel-top">
      <div class="fstep"><b>${tot}</b><span class="muted">loads screened</span></div><span class="farrow">→</span>
      <div class="fstep"><b>${r.feasiblePlans}</b><span class="muted">legal, feasible plans (${num(r.evals)} simulated)</span></div><span class="farrow">→</span>
      <div class="fstep"><b>${r.top.length}</b><span class="muted">to decide on</span></div></div>
    <div class="fbar">${bar}</div><div class="freasons">${chips}</div>${rej}`;
  document.querySelectorAll('.freason').forEach((el) => el.onclick = () => { state.openReason = state.openReason === el.dataset.k ? null : el.dataset.k; renderFunnel(r); });
}

function ribbon(pl) {
  const t = pl.ev; let html = '';
  let prev = state.res[state.truckId].truck.location;
  html += `<span class="c">${esc(short(prev))}</span>`;
  for (const leg of t.legs) {
    if (leg.from === leg.to) continue;
    html += `<span class="a ${leg.loaded ? '' : 'dh'}">${leg.loaded ? '→' : '- - →'}</span><span class="c">${esc(short(leg.to))}</span>`;
  }
  return html;
}

function planBadges(pl) {
  const ev = pl.ev, b = [];
  if (ev.home) b.push(ev.home.met ? '<span class="tag good">home on time</span>' : '<span class="tag bad">misses home time</span>');
  if (ev.forecastPart) b.push(`<span class="tag warn">forecast · ${Math.round(ev.forecastPart.conf * 100)}%</span>`);
  if (ev.crossings.length) b.push(`<span class="tag info">border ×${ev.crossings.length}</span>`);
  if (pl.stops.some((s) => s.partial && s.kind === 'P')) b.push('<span class="tag">partial</span>');
  if (ev.restarts) b.push(`<span class="tag warn">${ev.restarts}× restart</span>`);
  return b.join(' ');
}

function renderPlans(r) {
  const booked = state.saved.bookedPlans[r.truck.id];
  if (!r.top.length) { $('#plans').innerHTML = '<div class="card">No legal plan found for this truck with the current data.</div>'; return; }
  $('#plans').innerHTML = r.top.map((pl, i) => {
    const ev = pl.ev;
    const posted = ev.revenue / Math.max(1, ev.miles);   // gross revenue per mile driven (incl. freight already on board)
    const trueNet = ev.net / Math.max(1, ev.miles);
    const conf = pl.conflicts && pl.conflicts.length ? `<div class="conflict">⚠ ${pl.conflicts.map((c) => `${c.id} is also in ${c.truck}'s top plans`).filter((v, k, a) => a.indexOf(v) === k).join('; ')}</div>` : '';
    const isBooked = booked && booked.key === pl.key;
    const hasForecast = !!ev.forecastPart;
    return `<div class="plan r${i + 1} ${i === state.planIdx ? 'sel' : ''}" data-i="${i}">
      <span class="rank">#${i + 1}</span>
      <div class="head"><span class="perday ${ev.score < 0 ? 'neg' : ''}">${money(ev.score)}</span><span class="unit">net / truck-day</span></div>
      <div class="ribbon">${ribbon(pl)}</div>
      <div class="why">${esc(pl.why.split(' — ')[1] || pl.why)}</div>
      <div class="metrics"><div><span class="muted">Net</span><b>${money(ev.net)}</b></div><div><span class="muted">Days</span><b>${ev.days.toFixed(1)}</b></div><div><span class="muted">Miles</span><b>${num(ev.miles)}</b></div></div>
      <div class="ratecmp"><span class="muted">Gross</span><span class="p">$${posted.toFixed(2)}/mi</span><span class="muted">→ true net</span><span class="t">$${trueNet.toFixed(2)}/mi</span></div>
      <div>${planBadges(pl)}</div>${conf}
      <div class="actions">
        ${isBooked ? '<span class="tag booked">Booked</span>' : `<button class="btn primary" data-act="book" data-i="${i}">${hasForecast ? 'Book posted + watch' : 'Book plan'}</button>`}
        <button class="btn" data-act="send" data-i="${i}">Send to driver</button>
        <button class="btn" disabled title="Step 4 of the build">Agent: negotiate<span class="soon">soon</span></button>
      </div></div>`;
  }).join('');
  document.querySelectorAll('.plan').forEach((el) => el.onclick = (e) => {
    const act = e.target.closest('[data-act]');
    const i = +el.dataset.i;
    if (act) { e.stopPropagation(); return action(act.dataset.act, r, r.top[i]); }
    state.planIdx = i; renderPlans(r); renderDetail(r);
  });
}

async function action(kind, r, pl) {
  const t = r.truck;
  if (kind === 'send') {
    toast(`Sent to ${t.drivers.map((d) => d.name).join(' & ')}'s ELD tablet (${t.telematics.provider}): ${pl.ids.join(' + ')}`);
    return;
  }
  if (kind === 'book') {
    const posted = pl.ids.filter((id) => state.ctx.loadById[id].status !== 'forecast');
    const watch = pl.ids.filter((id) => state.ctx.loadById[id].status === 'forecast');
    for (const id of posted) state.saved.booked[id] = t.id;
    state.saved.bookedPlans[t.id] = { key: pl.key, ids: pl.ids, at: Date.now() };
    persist();
    toast(`Booked ${posted.join(' + ') || 'nothing yet'} for ${t.id}${watch.length ? ` · alert set for ${watch.join(', ')} when it posts` : ''} · other trucks re-planned`);
    await rerun('Booking and re-planning the fleet…');
  }
}

// ---------------------------------------------------------------- detail
function renderDetail(r) {
  const pl = r.top[state.planIdx];
  if (!pl) { $('#planDetail').innerHTML = ''; $('#hosCard').innerHTML = ''; drawMap(r, null); return; }
  const ev = pl.ev, ctx = state.ctx;
  // stops timeline
  let stopsHtml = '<ul class="stops">';
  let n = 0;
  ev.stops.forEach((s, i) => {
    const leg = ev.legs[i];
    if (leg && leg.miles > 0) {
      const cr = leg.crossing ? ` · <b style="color:var(--border)">border: ${esc(ctx.crossings[leg.crossing].name)}</b>` : '';
      stopsHtml += `<div class="leg">${leg.loaded ? 'loaded' : 'empty'} ${num(leg.miles)} mi${cr}</div>`;
    }
    n++;
    const l = ctx.loadById[s.id];
    const desc = s.onboard ? 'Deliver freight already on board' : `${s.kind === 'P' ? 'Pick up' : 'Deliver'} ${s.id} · ${esc(l.commodity)} · ${num(s.w)} lb / ${s.lf} ft${s.partial ? ' · partial' : ''}`;
    const extra = !s.onboard && s.kind === 'P' ? `<div class="s">$${num(l.rate_usd)} ($${(l.rate_usd / l.posted_miles).toFixed(2)}/mi) · ${esc(l.source)} · ${esc(l.broker.name)} (credit ${l.broker.credit_score}, pays in ${l.broker.days_to_pay} d)${l.status === 'forecast' ? ' · <b style="color:var(--warn)">not posted yet: ' + esc(l.forecast.basis) + '</b>' : ''}</div>` : '';
    const wait = s._waited > 0.25 ? ` · waits ${s._waited.toFixed(1)} h` : '';
    stopsHtml += `<li><span class="n ${s.kind === 'D' ? 'd' : ''}">${n}</span>
      <div><b>${esc(cityJ(s.city))}</b><div class="s">${desc}</div>${extra}</div>
      <div class="t">arrive ${fmtT(s._arrive)}<br>window ${fmtT(s.open)}–${fmtT(s.close)}${wait}</div></li>`;
  });
  stopsHtml += '</ul>';
  // math
  const maxV = Math.max(ev.revenue, ...ev.costs.map((c) => c.v));
  const bar = (v, cls) => `<div class="barw ${cls}" style="width:${Math.min(100, (Math.abs(v) / maxV) * 100)}%"></div>`;
  let rows = `<tr><td>Revenue${ev.forecastPart ? ' (expected: forecast load weighted by confidence)' : ''}</td><td class="bar">${bar(ev.revenue, 'rev')}</td><td class="v">${money(ev.revenue)}</td></tr><tr class="sep"><td colspan="3">True costs</td></tr>`;
  for (const c of ev.costs) if (c.v > 0.5) rows += `<tr><td>${esc(c.label)}</td><td class="bar">${bar(c.v, '')}</td><td class="v">−${money(c.v)}</td></tr>`;
  rows += '<tr class="sep"><td colspan="3">Where it leaves the truck</td></tr>';
  const M = ctx.mk[ev.endCity];
  if (ev.home) {
    rows += ev.home.met ? `<tr><td>Driver home at ${esc(short(r.truck.drivers[0].home))} — next dispatch starts there either way</td><td></td><td class="v">$0</td></tr>`
      : `<tr><td>Missed home time: ${num(ev.home.dist)} empty mi to get the driver home + policy penalty</td><td class="bar">${bar(ev.homePenalty, 'neg')}</td><td class="v">−${money(ev.homePenalty)}</td></tr>`;
  } else {
    rows += `<tr><td>Next-load outlook in ${esc(short(ev.endCity))}: $${ev.outRpm.toFixed(2)}/mi outbound, load-to-truck ${M.load_to_truck}</td><td class="bar">${bar(ev.endValue, ev.endValue >= 0 ? 'pos' : 'neg')}</td><td class="v">${ev.endValue >= 0 ? '+' : ''}${money(ev.endValue)}</td></tr>
      <tr><td>Expected wait for the next load (~${Math.round(ev.idleH)} h of truck time)</td><td class="bar">${bar(ev.idleCost, 'neg')}</td><td class="v">−${money(ev.idleCost)}</td></tr>`;
  }
  rows += `<tr class="total"><td>Expected net profit</td><td></td><td class="v">${money(ev.net)}</td></tr>
    <tr><td class="muted">÷ ${ev.scoreDays.toFixed(2)} truck-days (${ev.days.toFixed(2)} on the plan${ev.idleH ? ` + ${(ev.idleH / 24).toFixed(2)} waiting to reload` : ''})</td><td></td><td class="v"><b>${money(ev.score)}/day</b></td></tr>`;
  const ifta = ev.iftaBy.map((x) => `<tr class="sub"><td>${x.j} · ${num(x.miles)} mi · ${x.gal.toFixed(0)} gal</td><td></td><td class="v">${money(x.tax + x.wd)}</td></tr>`).join('');
  const levers = (r.flip && state.planIdx === 0 ? r.flip : []).map((f) => `<div class="lever">${esc(f.text)}</div>`).join('') ||
    (state.planIdx === 0 ? '<div class="muted">Only one plan — nothing to compare.</div>' : '<div class="muted">Shown for the #1 plan versus #2.</div>');
  const addons = (pl.addOns || []).map((a) => { const l = ctx.loadById[a.id];
    return `<div><span>+ ${a.id} ${esc(short(l.origin))} → ${esc(short(l.destination))} ($${(l.rate_usd / l.posted_miles).toFixed(2)}/mi)</span><span class="${a.delta >= 0 ? '' : 'muted'}">${a.delta >= 0 ? '+' : ''}${money(a.delta)}/day${a.why.length ? ' · ' + esc(a.why.join(', ')) : ''}</span></div>`; }).join('') || '<div class="muted">No add-on load improved or fit this plan.</div>';
  const booked = state.saved.bookedPlans[r.truck.id];
  const bannner = booked ? `<div class="booked-banner"><span>Booked for ${r.truck.id}: ${booked.ids.join(' + ')}. Rate confirmations requested.</span><button class="btn" id="unbook">Undo</button></div>` : '';
  $('#planDetail').innerHTML = `${bannner}
    <div class="card"><h3>Plan #${state.planIdx + 1} — stops and timing</h3>${stopsHtml}</div>
    <div class="card math"><h3>The math: posted rate → true net</h3><table>${rows}</table>
      <details><summary>Fuel tax by state/province (IFTA) and weight-distance taxes</summary><table>${ifta}</table>
      <div class="muted" style="font-size:12px;margin-top:6px">${esc(ctx.rules.ifta.note)} Fuel is bought where it is cheapest before tax (${ev.fuelBuy.j}); the tax is still owed to each jurisdiction by miles.</div></details></div>
    <div class="two"><div class="card"><h3>What would flip the ranking</h3><div class="levers">${levers}</div></div>
      <div class="card addons"><h3>Add-on loads tested on this plan</h3>${addons}</div></div>`;
  const ub = $('#unbook');
  if (ub) ub.onclick = async () => { for (const id of booked.ids) delete state.saved.booked[id]; delete state.saved.bookedPlans[r.truck.id]; persist(); await rerun('Releasing loads…'); };
  renderHos(r, pl); drawMap(r, pl);
}

function renderHos(r, pl) {
  const ev = pl.ev, ctx = state.ctx;
  const W = 760, rowH = 22, top = 22, drivers = ev.drivers;
  const end = Math.max(24, Math.ceil(ev.elapsedH / 24) * 24);
  const x = (h) => 40 + (h / end) * (W - 50);
  const H = top + drivers * (rowH + 6) + 26;
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="Inter,sans-serif" font-size="10">`;
  for (let d = 0; d <= end; d += 24) {
    const midnight = d + 17; // demo starts 07:00 → midnight at +17h
    if (midnight <= end) svg += `<line x1="${x(midnight)}" x2="${x(midnight)}" y1="12" y2="${H - 18}" stroke="#e5e7eb"/><text x="${x(midnight) + 3}" y="12" fill="#6b7280">${fmtT(midnight + 0.01).split(' ')[0]}</text>`;
  }
  const col = (b) => (b.s === 'D' ? 'var(--drive)' : b.s === 'ON' ? (b.label.startsWith('Border') ? 'var(--border)' : 'var(--onduty)') : b.label.includes('restart') ? 'var(--restart)' : '#d1d5db');
  for (let d = 0; d < drivers; d++) {
    const y = top + d * (rowH + 6);
    svg += `<text x="0" y="${y + 15}" fill="#374151" font-weight="600">${drivers > 1 ? 'Drv ' + (d + 1) : 'Driver'}</text><rect x="40" y="${y}" width="${W - 50}" height="${rowH}" fill="#f9fafb"/>`;
    for (const b of ev.blocks) {
      const isMine = b.d === d || b.s === 'OFF' && drivers === 1;
      if (!isMine && !(drivers > 1 && b.s === 'OFF')) continue;
      if (drivers > 1 && b.d !== d && b.s !== 'OFF') continue;
      svg += `<rect x="${x(b.t0)}" y="${y + 2}" width="${Math.max(0.6, x(b.t1) - x(b.t0))}" height="${rowH - 4}" rx="2" fill="${col(b)}"><title>${esc(b.label)} · ${fmtT(b.t0)}–${fmtT(b.t1)} (${(b.t1 - b.t0).toFixed(1)} h)${b.jur ? ' · ' + b.jur : ''}</title></rect>`;
    }
  }
  ev.stops.forEach((s, i) => { svg += `<g><circle cx="${x(s._arrive)}" cy="${H - 12}" r="6" fill="${s.kind === 'P' ? 'var(--brand2)' : '#475569'}"/><text x="${x(s._arrive)}" y="${H - 9}" fill="#fff" text-anchor="middle" font-size="8" font-weight="700">${i + 1}</text></g>`; });
  svg += '</svg>';
  $('#hosCard').innerHTML = `<h3>Hours of service — simulated hour by hour</h3><div class="hos">${svg}</div>
    <div class="hos-legend"><span><i style="background:var(--drive)"></i>Driving</span><span><i style="background:var(--onduty)"></i>On duty (load, unload, fuel)</span><span><i style="background:var(--border)"></i>Border</span><span><i style="background:#d1d5db"></i>Off duty / sleeper</span><span><i style="background:var(--restart)"></i>Cycle restart</span><span>● numbered stops</span></div>
    <div class="muted" style="font-size:12px;margin-top:6px">${esc(ctx.rules.hos.US.label)}. ${esc(ctx.rules.hos.CA.label)}. Rules switch with the truck’s location; old hours come back each midnight (rolling 70-hour cycle).</div>`;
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
  $('#mapLegend').innerHTML = '<span><i style="background:#0b7285"></i>loaded</span><span><i style="background:repeating-linear-gradient(90deg,#94a3b8 0 5px,transparent 5px 9px)"></i>empty</span><span><i style="background:#db2777;height:8px;width:8px;border-radius:50%"></i>border</span>';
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

$('#btnReset').onclick = async () => {
  state.saved = { fuelPct: 0, ratePct: 0, borderWaitMult: 1, booked: {}, bookedPlans: {} }; persist();
  await rerun('Resetting the demo…'); toast('Demo reset');
};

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

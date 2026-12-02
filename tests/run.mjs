// node tests/run.mjs [truckId]  — runs the engine on the dataset and prints the top plans
import fs from 'fs';
import { buildContext, planFleet, money } from '../js/engine.js';
const rd = (f) => JSON.parse(fs.readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
const raw = Object.fromEntries(['meta','rules','locations','jurisdictions','markets','fleet','loads','routes','incidents'].map((f) => [f, rd(f)]));
const ctx = buildContext(raw);
const t0 = Date.now();
const res = planFleet(ctx);
console.log(`fleet planned in ${Date.now() - t0} ms`);
const only = process.argv[2];
for (const [tid, r] of Object.entries(res)) {
  if (only && tid !== only) continue;
  console.log(`\n=== ${tid} ${r.truck.status} | plans ${r.feasiblePlans} evals ${r.evals}`);
  console.log('   funnel', JSON.stringify(r.funnel));
  r.top.forEach((pl, i) => {
    const ev = pl.ev;
    const route = pl.stops.map((s) => `${s.kind}:${s.city}${s.onboard ? '*' : ''}`).join(' ');
    console.log(` #${i + 1} ${money(ev.score)}/day net ${money(ev.net)} rev ${money(ev.revenue)} cost ${money(ev.totalCost)} end ${money(ev.endValue)} home ${ev.home ? ev.home.met : '-'} days ${ev.days.toFixed(1)} mi ${Math.round(ev.miles)} empty ${Math.round(ev.emptyMi)} rst ${ev.restarts}`);
    console.log(`    ${pl.ids.join(',')} | ${route}`);
    console.log(`    ${pl.why}`);
    if (pl.conflicts.length) console.log('    conflicts', JSON.stringify(pl.conflicts));
  });
  r.flip.forEach((f) => console.log('   flip:', f.text));
}

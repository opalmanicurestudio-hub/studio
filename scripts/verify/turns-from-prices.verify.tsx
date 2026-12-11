// scripts/verify/turns-from-prices.verify.tsx — TURNS FROM YOUR PRICES (board RX-03, round T1; her answer, Dec 11:
// suggested from the menu, she approves). In the turn rules, by the ticket: one tap fills in the bands from the menu's
// prices (the most common price is one turn, else the middle one; every service the nearest half turn), shows what each
// service would count, and nothing changes until Save the rules.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/turns-from-prices.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const T = await import('../../src/lib/turns');
  const rules = (bands: any) => ({ ...T.DEFAULT_TURN_RULES, on: true, method: 'ticket' as const, bands });
  const menu = [20, 35, 45, 55, 45, 65, 85, 110];
  const w = T.bandsFromPrices(menu)!;
  check('the most common price is one turn; the bands end halfway to the next half turn, to the dollar',
    w.base === 45 && w.common && JSON.stringify(w.bands) === JSON.stringify([{ upTo: 0, turns: 0 }, { upTo: 33.99, turns: 0.5 }, { upTo: 55.99, turns: 1 }, { upTo: 78.99, turns: 1.5 }, { upTo: 100.99, turns: 2 }, { upTo: null, turns: 2.5 }]), w);
  check('so each service counts its nearest half turn: polish change half, gel manicure 1, acrylic 2, spa pedicure 2.5',
    [20, 35, 45, 55, 65, 85, 110].map((p) => T.turnsFor(p, rules(w.bands))).join() === '0.5,1,1,1,1.5,2,2.5');
  const m = T.bandsFromPrices([40, 50, 60])!;
  check('no price shared: the middle one; a menu all near it is one band', m.base === 50 && !m.common && JSON.stringify(m.bands) === JSON.stringify([{ upTo: 0, turns: 0 }, { upTo: null, turns: 1 }]));
  const tie = T.bandsFromPrices([20, 40, 40, 60, 60, 100])!;
  check('two prices just as common: the one nearer the middle', tie.base === 40 && tie.common, tie);
  const cheap = T.bandsFromPrices([10, 10, 10, 40, 55, 70, 90, 120])!;
  check('a cluster of cheap services isn’t the base (everything else would be the same top turn): the middle price is', cheap.base === 40 && !cheap.common
    && new Set([40, 55, 70, 90, 120].map((p) => T.turnsFor(p, rules(cheap.bands)))).size >= 4, cheap);
  check('…nor a cluster of dear ones', T.bandsFromPrices([20, 30, 40, 50, 150, 150, 150])!.base === 50);
  const small = T.bandsFromPrices([1, 1, 2, 3])!;
  check('small prices go to the cent, so a $1 service still counts one turn', small.base === 1 && [1, 2, 3].map((p) => T.turnsFor(p, rules(small.bands))).join() === '1,2,3', small);
  const wide = T.bandsFromPrices([10, 500])!;
  check('never more than three and a half turns, and never more bands than the rules allow', wide.bands[wide.bands.length - 1].turns === 3.5 && wide.bands.length <= 8 && !!T.cleanBands(wide.bands));
  check('nothing to work out from: nothing', T.bandsFromPrices([]) === null && T.bandsFromPrices([0, -5, NaN as any]) === null && T.bandsFromPrices([45])?.bands.length === 2);
  // Any menu: every price lands on its nearest half turn, except within a dollar of a band’s edge (bands end on the
  // dollar), and the bands always pass the rules’ own check.
  let off = 0, valid = true, seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const ps = Array.from({ length: 3 + Math.floor(rnd() * 10) }, () => 5 * Math.round(2 + rnd() * 40));
    const r = T.bandsFromPrices(ps); if (!r || !T.cleanBands(r.bands)) { valid = false; continue; }
    for (const p of ps) { const want = Math.min(3.5, Math.max(0.5, Math.round((p / r.base) * 2) / 2)); const got = T.turnsFor(p, rules(r.bands));
      const nearEdge = [0.75, 1.25, 1.75, 2.25, 2.75, 3.25].some((k) => Math.abs(p - r.base * k) <= 1);
      if (got !== want && !nearEdge) off++; }
  }
  check('any menu: each price its nearest half turn (away from a band’s edge), and the bands always hold', valid && off === 0, { off });

  // ── The screen ──
  const V = await import('../../src/components/turns/TurnsView');
  const svcs = [{ id: 'a', name: 'Gel manicure', price: 45 }, { id: 'b', name: 'Nail art', price: 10, type: 'addon' }, { id: 'c', name: 'Old one', price: 30, isActive: false },
    { id: 'd', name: 'Renter’s set', price: 60, renterProviderId: 'r1' }, { id: 'e', name: 'Polish change', price: 20 }, { id: 'f', name: 'Consult', price: 0 }, { id: 'g', name: 'Archived', price: 50, status: 'archived' }];
  check('the menu it works from: the business’s own priced services, not add-ons, old or archived ones, or a renter’s, cheapest first',
    V.pricedServices(svcs).map((x) => `${x.name}:${x.price}`).join() === 'Polish change:20,Gel manicure:45');
  const html = renderToStaticMarkup(<V.RulesForm start={rules(T.DEFAULT_TURN_RULES.bands)} busy={false} onSave={() => {}} services={svcs} />);
  check('by the ticket, the rules offer to work the bands out from your prices, and say nothing changes until you save',
    /From your prices/.test(html) && />Work them out</.test(html) && /Nothing changes until you save\./.test(html) && /min-h-\[44px\]/.test(html));
  check('…not without a priced service, nor by the dollar or one each', !/From your prices/.test(renderToStaticMarkup(<V.RulesForm start={rules(T.DEFAULT_TURN_RULES.bands)} busy={false} onSave={() => {}} services={[]} />))
    && !/From your prices/.test(renderToStaticMarkup(<V.RulesForm start={{ ...rules(T.DEFAULT_TURN_RULES.bands), method: 'dollar' }} busy={false} onSave={() => {}} services={svcs} />)));
  const tv = src('src/components/turns/TurnsView.tsx');
  check('the band editor can show every step a suggestion uses, up to three and a half', /const STEPS = \[0, 0\.25, 0\.5, 0\.75, 1, 1\.25, 1\.5, 1\.75, 2, 2\.5, 3, 3\.5, 4\];/.test(tv));
  check('working them out fills in the bands (by the ticket) and shows what each service counts by them; saving is still Save the rules',
    /const work = \(\) => \{ const w = bandsFromPrices\(priced\.map\(\(x\) => x\.price\)\); if \(!w\) return; setR\(\(x\) => \(\{ \.\.\.x, method: 'ticket', bands: w\.bands \}\)\); setWorked/.test(tv)
    && /\{turnWords\(turnsFor\(x\.price, r\)\)\}/.test(tv) && /Your \$\{worked\.common \? 'most common' : 'middle'\} price, \$\{usd0\(worked\.base\)\}, is one turn/.test(tv)
    && /services=\{invServices\} \/>/.test(tv) && /onClick=\{\(\) => onSave\(r\)\}/.test(tv));
  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|Math\.min|\bmin=\{/g, ''));
  check('house rules', house(tv.slice(tv.indexOf('export function pricedServices'), tv.indexOf('function RollCall') > 0 ? tv.indexOf('function RollCall') : undefined)));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// scripts/verify/desk-turns-rail.verify.tsx — THE TURNS RAIL ON THE FRONT DESK (canvas DK-01, round D1).
// - Who's next, always in view at the right of a wide desk: those free now in turn order, numbered, the first marked for
//   the next walk-in; then those with a client, by who finishes first, with a ticking timer and when they're free.
// - Everyone else on the desk's team under "Not in line", with why (a break, not taking walk-ins, not working now), and
//   the walk-in switch on every row, for a manager only. The kiosk's switch moves there from the strip.
// - What just happened: the Turns page's activity, without a card or a second live label; a turn opens its visit.
// - The desk: with the rail, the team strip, the right-hand panel and its summary fold away; the ticket opens as a
//   drawer that stops at the rail; the Today row shows in the Day view. Without turns, or when this person can't see
//   the turn sheet, the desk is as it was.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/desk-turns-rail.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { TurnsRail, RAIL_W } = await import('../../src/components/pos/desk/TurnsRail');
  const { DEFAULT_TURN_RULES } = await import('../../src/lib/turns');
  const now = Date.now(); const at = (m: number) => new Date(now + m * 60000).toISOString();
  const row = (staffId: string, name: string, turns: number) => ({ staffId, name, cells: [], adjustments: [], turns, finished: 0, going: 0, services: 0, askedFor: 0, lastAt: null, busy: false });
  const day: any = {
    day: '2026-12-12', today: '2026-12-12', zone: 'America/New_York', rules: { ...DEFAULT_TURN_RULES, on: true }, money: false, canManage: false, timeClock: false,
    rows: [row('tam', 'Tâm Nguyen', 1.5), row('thu', 'Thu Pham', 3), row('kim', 'Kim Le', 3.5), { ...row('linh', 'Linh Tran', 3.5), cells: [{ id: 'apt9:linh', staffId: 'linh', at: at(-36), kind: 'with' }] }],
    next: [{ staffId: 'linh', turns: 3.5, busy: true, why: '', name: 'Linh Tran' }, { staffId: 'tam', turns: 1.5, busy: false, why: 'Tâm has the fewest turns today', name: 'Tâm Nguyen' },
      { staffId: 'thu', turns: 3, busy: false, why: '', name: 'Thu Pham' }, { staffId: 'kim', turns: 3.5, busy: true, why: '', name: 'Kim Le' }],
    working: ['tam', 'thu', 'kim', 'linh'],
    live: { tam: { state: 'free', since: at(-38), until: null, nextAt: null, client: null }, thu: { state: 'free', since: at(-50), until: null, nextAt: null, client: null },
      linh: { state: 'with', since: new Date(now - (38 * 60 + 12) * 1000).toISOString(), until: at(22), nextAt: null, client: 'Jade' },
      kim: { state: 'with', since: at(-20), until: at(10), nextAt: null, client: 'Hana' }, vy: { state: 'break', since: at(-6), until: null, nextAt: null, client: null } },
    photos: {}, now: new Date(now).toISOString(),
    activity: [{ id: 'g1', at: at(-36), kind: 'given', text: 'Linh was given a walk-in, Jade Park.', staffId: 'linh', who: 'Linh Tran', head: 'Linh was given a walk-in, Jade Park', cellId: 'apt9:linh' }],
  };
  const team = [{ id: 'tam', name: 'Tâm Nguyen', taking: true }, { id: 'thu', name: 'Thu Pham', taking: true }, { id: 'kim', name: 'Kim Le', taking: true }, { id: 'linh', name: 'Linh Tran', taking: true },
    { id: 'vy', name: 'Vy Do', taking: true }, { id: 'mai', name: 'Mai Ho', taking: false }, { id: 'bo', name: 'Bo Kim', taking: true }];
  const noop = () => {};
  const html = (isMgr: boolean, extra: any = {}) => renderToStaticMarkup(<TurnsRail tenantId="t1" team={team} isMgr={isMgr} onTaking={noop} kiosk={{ shown: true, taking: true, onChange: noop }}
    onFullSheet={noop} onOpenVisit={noop} day={day} {...extra} />);
  const desk = html(false); const mgr = html(true);
  const order = [...desk.matchAll(/data-flip="([a-z]+)"/g)].map((m) => m[1]).join(',');
  check('who’s next: those free in turn order first, then those with a client by who finishes first', order === 'tam,thu,kim,linh', order);
  check('the free ones are numbered and the first is marked for the next walk-in; turns are shown for each',
    /<span class="sr-only">Number 1, Tâm[^<]*, next walk-in</.test(desk) && /<span class="sr-only">Number 2, Thu/.test(desk) && !/Number 3/.test(desk) && (desk.match(/Next walk-in/g) || []).length === 1 && />1\.5 turns</.test(desk) && />3\.5 turns</.test(desk));
  check('someone with a client shows who with and a ticking timer, and when they’ll be free', /With Jade<span class="tabular-nums" aria-hidden="true">, 38:1\d<\/span>/.test(desk) && /Free about /.test(desk), desk.match(/With Jade[^<]*<span[^>]*>[^<]*/)?.[0]);
  check('the rest of the team under “Not in line”, with why: a break with its timer, not taking walk-ins, not working now',
    /Not in line/.test(desk) && /On a break<span class="tabular-nums" aria-hidden="true">, 6:0\d/.test(desk) && />Not taking walk-ins</.test(desk) && />Not working now</.test(desk));
  const sw = (h: string) => [...h.matchAll(/<button type="button" aria-pressed="(true|false)"( disabled="")?[^>]*aria-label="([^"]+)"/g)].map((m) => `${m[3]}:${m[2] ? 'off' : 'on'}`);
  check('every person has the walk-in switch, at a 44px tap; only a manager can change it',
    sw(desk).length === 7 && sw(desk).every((x) => x.endsWith(':off')) && sw(mgr).length === 7 && sw(mgr).every((x) => x.endsWith(':on')) && sw(mgr).includes('Mai is not taking walk-ins:on') && /h-11 w-11/.test(mgr), sw(mgr));
  check('the kiosk’s switch moves from the strip to the rail', /The kiosk is taking them/.test(desk) && /aria-label="Take walk-ins at the kiosk"/.test(desk)
    && !/The kiosk is/.test(html(true, { kiosk: { shown: false, taking: false, onChange: noop } })));
  check('what just happened: the Turns page’s activity, with no card and no second live label', /aria-label="Activity"/.test(desk) && /Linh was given a walk-in, Jade Park/.test(desk)
    && (desk.match(/>Live</g) || []).length === 1 && !/rounded-2xl p-4/.test(desk.slice(desk.indexOf('aria-label="Activity"') - 200)) && /Open this turn\./.test(desk));
  check('the full sheet is one tap away, and the rail has a set width a drawer can stop at', />Full sheet</.test(desk) && RAIL_W === 360 && /width:360px/.test(desk));
  const empty = renderToStaticMarkup(<TurnsRail tenantId="t1" team={team} isMgr={false} onTaking={noop} kiosk={null} onFullSheet={noop} onOpenVisit={noop} day={{ ...day, next: [] }} />);
  const loading = renderToStaticMarkup(<TurnsRail tenantId="t1" team={team} isMgr={false} onTaking={noop} kiosk={null} onFullSheet={noop} onOpenVisit={noop} />);
  check('nobody in line says so and why; before the first answer it says it’s loading', /Nobody’s in line right now\. Only people who are working and take walk-ins are\./.test(empty) && /Loading who’s next…/.test(loading));
  check('until turns load (or while they can’t), the team and their walk-in switches are still there',
    /aria-label="The team"/.test(loading) && sw(loading).length === 7 && />Not taking walk-ins</.test(loading) && />Taking walk-ins</.test(loading));
  const two = renderToStaticMarkup(<TurnsRail tenantId="t1" team={team.map((m) => (m.id === 'linh' ? { ...m, serving: 2 } : m))} isMgr={false} onTaking={noop} kiosk={null} onFullSheet={noop} onOpenVisit={noop} day={day} />);
  check('someone with two clients at once says so, as the strip did, and to a screen reader', />With 2 clients at once</.test(two) && /<span class="sr-only">[^<]*Linh[^<]*, with 2 clients at once</.test(two) && !/clients at once/.test(desk)
    && /serving: active\.filter\(\(g\) => g\.staffId === s\.id && g\.stage === 'service'\)\.length/.test(src('src/components/pos/desk/DeskPOS.tsx')));

  const rail = src('src/components/pos/desk/TurnsRail.tsx');
  check('the rail reads today from the same place as the Turns page, refreshes, and hears when the desk gives a walk-in',
    /action: 'day'/.test(rail) && /setInterval\(load, 30000\)/.test(rail) && /visibilitychange/.test(rail) && /addEventListener\(TURN_GIVEN, given\)/.test(rail)
    && /export const TURN_GIVEN = EVENT;/.test(src('src/components/turns/useTurnStanding.ts')));
  check('someone who can’t see the turn sheet: the desk is told, once, before any answer arrived', /else if \(!had && \(r\.status === 401 \|\| r\.status === 403 \|\| \/front desk\|manager\/i/.test(rail) && /stateRef\.current\?\.\('denied'\)/.test(rail));
  check('a turn in the feed opens its visit', /onOpenCell=\{\(cellId\) => onOpenVisit\(String\(cellId\)\.split\(':'\)\[0\]\)\}/.test(rail));
  check('house rules in the rail', !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b/.test(rail.replace(/^\/\/.*$/gm, '').replace(/minHeight|min-h-|min-w-|minimumFractionDigits/g, '')));

  const pos = src('src/components/pos/desk/DeskPOS.tsx');
  check('the rail shows on a wide desk with a team and turns on, unless this person can’t see the sheet',
    /const railOn = wide && mode === 'desk' && !solo && kioskOn && rulesOf\(tenant\?\.turns\)\.on && railState !== 'denied';/.test(pos) && /onState=\{setRailState\}/.test(pos));
  check('with the rail: no team strip, no right-hand panel, the ticket opens over the line and stops at the rail',
    /\{lineOn && mode === 'desk' && !railOn && !turnsTab && teamStrip\}/.test(pos) && /\{wide && !railOn && <aside aria-label=\{selectedGuest/.test(pos)
    && /open=\{\(!wide \|\| railOn\) && mode === 'desk' && shown === 'day' && !!selectedGuest\} inset=\{railOn \? RAIL_W : 0\}/.test(pos));
  check('with the rail, the Day view keeps today’s numbers in the Today row and the other items below the line',
    /\{lineOn && mode === 'desk' && \(shown !== 'day' \|\| railOn\) && <section aria-label="Today"/.test(pos) && /\(shown !== 'day' \|\| !wide \|\| railOn\) && alsoToday\(false\)/.test(pos) && /avgWait\)\} minutes`/.test(pos));
  check('the rail sits beside the line, under the desk’s header, and a walk-in switch there changes the same setting',
    /<div className="flex min-h-0 flex-1">\n      <main className="min-h-0 min-w-0 flex-1/.test(pos) && /onTaking=\{\(id, v\) => setTaking\(\{ id \}, v\)\}/.test(pos) && /onOpenVisit=\{\(id\) => openVisit\(id\)\}/.test(pos));
  const kit = src('src/components/pos/desk/kit.tsx');
  check('a drawer can stop short of the right edge (not on a phone), and doesn’t slide over what’s beside it',
    /inset = 0 \}/.test(kit) && /right: still \? 0 : inset/.test(kit) && /\$\{inset && !still \? 'overflow-hidden' : ''\}/.test(kit));
  const sheet = src('src/components/turns/TurnSheet.tsx');
  check('the Turns page’s feed is unchanged: its card and live label stay when it isn’t inside the rail',
    /bare \? 'px-4 pb-6 pt-4' : 'rounded-2xl p-4'/.test(sheet) && /\{bare \? null : live \?/.test(sheet) && /<ActivityFeed d=\{d\} updatedAt=\{updatedAt\} className="xl:sticky xl:top-4"/.test(src('src/components/turns/TurnsView.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

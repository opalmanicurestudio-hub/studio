// scripts/verify/today-rush.verify.ts — Rush mode (design board I; lib/today-rush, lib/today-rush-server,
// api/drive-live 'rush', components/today/RushMode, useRush, the dashboard):
// - It's busy: 10 or more guests in 15 minutes and twice the usual pace, or the drive-thru's own rush; a card a day
//   offers rush mode, with Later as Not now.
// - Rush mode: only the counter and what can't wait, with bigger buttons, until the half hour after an hour and a half
//   from now (or Done with the rush); the counter's guests waiting, with the counter's own buttons and steps.
// - Only at a business that serves food or drink at a counter or a drive-thru; nothing at a paused one.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-rush.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: undefined };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/route-guard') return { requireRole: async () => ({ actor: { uid: 's1', name: 'Lee Park', role: 'staff' }, tenant: null }) };
  return load.call(this, request, ...rest);
};
const src = (p: string) => readFileSync(p, 'utf8');
const T = 'tenants/t1';

(async () => {
  const R = await import('../../src/lib/today-rush');
  const NOW = Date.parse('2026-11-27T16:20:00.000Z');   // 11:20 AM in New York
  const ago = (s: number) => new Date(NOW - s * 1000).toISOString();

  console.log('how busy it is');
  const base = { now: ago(0), drive: null, counter: [], waiting: 0, target: 300 } as any;
  check('10 or more guests in 15 minutes, at twice the usual pace or more, is busy, in words', R.busyOf({ ...base, pace: { last15: 31, usual15: 9.5 } })?.words === 'It’s busy: 31 orders in the last 15 minutes');
  check('…not when it’s the usual pace, or under 10', R.busyOf({ ...base, pace: { last15: 12, usual15: 7 } }) === null && R.busyOf({ ...base, pace: { last15: 9, usual15: 0 } }) === null);
  check('…10 with no usual pace read is busy', R.busyOf({ ...base, pace: { last15: 10, usual15: null } })?.by === 'orders');
  check('…20 or more is busy whatever the usual pace, so a long rush doesn’t become its own usual', R.busyOf({ ...base, pace: { last15: 20, usual15: 14 } })?.by === 'orders' && R.busyOf({ ...base, pace: { last15: 19, usual15: 14 } }) === null);
  check('the drive-thru’s own rush counts, with the cars waiting to order', R.busyOf({ ...base, pace: { last15: 3, usual15: 2 }, drive: { cars: 5, waiting: 2, rush: true, longestSince: null } })?.words === 'It’s busy: 7 cars in the drive-thru');
  check('nothing read, nothing said', R.busyOf(null) === null);

  console.log('its card');
  const card = R.rushItem({ words: 'It’s busy: 31 orders in the last 15 minutes' }, '2026-11-27');
  check('one a day, so Later puts it off for that while and it comes back if it’s still busy', card.length === 1 && card[0].id === 'rush_2026-11-27' && card[0].soon === true && !card[0].share);
  check('…Switch to rush mode, opening rush mode on Today', card[0].action.kind === 'link' && card[0].action.label === 'Switch to rush mode' && (card[0].action as any).href === '/dashboard?rush=1' && card[0].sub === 'Rush mode keeps only the counter and what can’t wait, with bigger buttons.');
  check('…none when it isn’t busy', R.rushItem(null, '2026-11-27').length === 0);

  console.log('when it turns off');
  const tz = 'America/New_York'; const at = (h: number, m: number) => Date.parse(`2026-11-27T${String(h + 5).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`);
  const word = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  check('an hour and a half from now, at the next half hour on the business’s clock', word(R.rushUntil(at(11, 20), tz)) === '1:00 PM' && word(R.rushUntil(at(11, 0), tz)) === '12:30 PM' && word(R.rushUntil(at(11, 31), tz)) === '1:30 PM');
  check('…on a clock with a half-hour offset too', new Date(R.rushUntil(Date.parse('2026-11-27T05:50:00.000Z'), 'Asia/Kolkata')).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) === '1:00 PM');

  console.log('the counter’s guests, as rush mode shows them');
  const o = (carId: string, x: any = {}) => ({ carId, orderId: `o_${carId}`, number: x.number || carId.toUpperCase(), name: x.name ?? null, since: ago(x.waited ?? 60), items: x.items || [{ name: 'Latte', qty: 2 }],
    kitchen: x.kitchen || 'making', waitingOn: x.waitingOn || [], calledAt: x.calledAt || null, calls: 0, text: x.text || null, app: x.app || null, toGo: false, staffMeal: false });
  const rows = R.rushRows([
    o('c14', { name: 'Ana', kitchen: 'ready', waited: 250, items: [{ name: 'Latte', qty: 2 }, { name: 'Muffin', qty: 1 }, { name: 'Tea', qty: 1 }, { name: 'Scone', qty: 1 }, { name: 'Bagel', qty: 1 }] }),
    o('c15', { name: 'Dev', kitchen: 'ready', calledAt: ago(130), waited: 320 }),
    o('c16', { kitchen: 'making', waitingOn: ['2 Latte', 'Cold brew'], text: { last4: '1234', sent: false, failed: false } }),
    o('c17', { kitchen: 'ready', app: { label: 'DoorDash', code: 'X7Q', shelf: '2' } }),
    o('c18', { kitchen: 'ready', text: { last4: '5678', sent: true, failed: true } }),
    { ...o('c19', { kitchen: 'ready' }), toGo: true }, { ...o('c20', { kitchen: 'ready' }), staffMeal: true, toGo: true },
  ], NOW, 300);
  check('each with how long they’ve waited, in amber past the counter’s target', rows[0].wait === '4:10' && !rows[0].over && rows[1].wait === '5:20' && rows[1].over);
  check('…what they ordered, the first three and how many more', rows[0].items === '2 Latte, Muffin, Tea and 2 more' && rows[2].items === '2 Latte');
  check('ready: Call them by name, said in green', rows[0].next === 'call' && rows[0].title === 'C14 Ana' && rows[0].state === 'Ready' && rows[0].stateTone === 'good');
  check('called: Handed over, with when it was called', rows[1].next === 'hand' && rows[1].state === 'Called 2 minutes ago' && rows[1].stateTone === 'muted');
  check('being made: what the kitchen is still making, and the text they asked for, with no button yet', rows[2].next === null && rows[2].state === 'Making 2 Latte and Cold brew. Gets a text when it’s ready (···1234)');
  check('a delivery app’s order: its code, its shelf, Picked up by the courier', rows[3].title === 'DoorDash X7Q' && rows[3].state === 'Ready on shelf 2' && rows[3].next === 'courier');
  check('a text that may not have gone says so, in amber', rows[4].state === 'Ready. The text may not have gone' && rows[4].stateTone === 'warn');
  check('to go and a staff meal are marked, as the counter marks them', rows[5].tag === 'To go' && rows[6].tag === 'Staff meal' && rows[0].tag === null);
  check('the drive-thru in a line', R.driveLine({ cars: 3, waiting: 0, rush: false, longestSince: ago(170) }, NOW) === '3 cars in the drive-thru, the longest waiting 2:50' && R.driveLine({ cars: 0, waiting: 0, rush: false, longestSince: null }, NOW) === 'No cars in the drive-thru' && R.driveLine(null, NOW) === null);

  console.log('where it belongs');
  const cafe = { name: 'Corner Cup', modules: { hospitality: true }, timezone: tz };
  check('a café with its counter: yes; a business that doesn’t serve food: no', R.rushOn(cafe) && R.rushPlaces(cafe).counter && !R.rushOn({ name: 'Opal', modules: {} }) && !R.rushOn({ ...cafe, modules: { hospitality: false } }));

  console.log('read on the server');
  await db.doc(T).set(cafe);
  const car = (id: string, x: any) => db.doc(`${T}/driveThruCars/${id}`).set({ number: id.toUpperCase(), channel: 'counter', stage: 'pickup', arrivedAt: ago(60), orderId: `o_${id}`, ...x });
  await car('c14', { arrivedAt: ago(250) });
  await car('c15', { arrivedAt: ago(320), calledAt: ago(130), calls: 1 });
  await car('c13', { stage: 'pay', arrivedAt: ago(30) });                 // still paying: not waiting yet
  await car('b9', { channel: 'drive-thru', arrivedAt: ago(90) });          // the drive-thru's
  await car('c2', { arrivedAt: ago(5 * 3600) });                          // left behind this morning
  await car('k3', { channel: 'kiosk', arrivedAt: ago(40) });
  for (let i = 0; i < 9; i++) await db.doc(`${T}/driveThruCars/g${i}`).set({ number: `C${i}`, channel: 'counter', stage: 'gone', arrivedAt: ago(100 + i * 60) });
  for (let i = 0; i < 8; i++) await db.doc(`${T}/driveThruCars/e${i}`).set({ number: `E${i}`, channel: 'counter', stage: 'gone', arrivedAt: ago(30 * 60 + i * 600) });
  await db.doc(`${T}/counterOrders/o_c14`).set({ number: 'C14', guestName: 'Ana Ruiz', status: 'sent', lines: [{ name: 'Latte', quantity: 2 }], readyText: { last4: '1234', to: '+15555551234' } });
  await db.doc(`${T}/counterOrders/o_c15`).set({ number: 'C15', guestName: 'Dev', status: 'sent', lines: [{ name: 'Cold brew', quantity: 1 }] });
  await db.doc(`${T}/counterOrders/o_k3`).set({ number: 'K3', status: 'sent', lines: [{ name: 'Bagel', quantity: 1 }], app: { code: 'X7Q', label: 'DoorDash', shelf: '2' } });
  await db.doc(`${T}/kdsTickets/t1`).set({ orderId: 'o_c14', status: 'ready', menuItemName: 'Latte', quantity: 2 });
  await db.doc(`${T}/kdsTickets/t2`).set({ orderId: 'o_c15', status: 'in_progress', menuItemName: 'Cold brew', quantity: 1 });
  await db.doc(`${T}/kdsTickets/t3`).set({ orderId: 'o_k3', status: 'cancelled', menuItemName: 'Bagel', quantity: 1 });
  const S = await import('../../src/lib/today-rush-server');
  const r: any = await S.rushNow(db, 't1', cafe, null, { nowMs: NOW });
  check('the counter’s guests waiting for their order, oldest first: paid, at pickup, this morning’s left out', r?.counter.map((x: any) => x.carId).join() === 'c15,c14,k3');
  check('…each with the kitchen’s state, what it’s still making, a first name and the text they asked for', r.counter[1].kitchen === 'ready' && r.counter[1].name === 'Ana' && r.counter[1].text?.last4 === '1234' && r.counter[1].text?.sent === false
    && r.counter[0].kitchen === 'making' && r.counter[0].waitingOn.join() === 'Cold brew' && r.counter[0].calledAt === ago(130));
  check('…a delivery app’s order with its code and shelf', r.counter[2].app?.code === 'X7Q' && r.counter[2].app?.shelf === '2');
  check('the pace: guests in the last 15 minutes, and the usual 15 minutes over the two hours before', r.pace.last15 === 14 && r.pace.usual15 === 1 && r.target === 300 && r.waiting === 3);
  const brief: any = await S.rushNow(db, 't1', cafe, null, { nowMs: NOW + 1, brief: true });
  check('for Today’s card, only how busy it is: no orders read', brief?.counter === null && brief.waiting === 3 && brief.pace.last15 === 14);
  for (const id of ['c14', 'g0', 'e0']) await db.doc(`${T}/driveThruCars/${id}`).set({ locationId: 'east' }, { merge: true });
  for (const id of ['c15', 'c13', 'b9', 'c2', 'k3', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']) await db.doc(`${T}/driveThruCars/${id}`).set({ locationId: 'west' }, { merge: true });
  const east: any = await S.rushNow(db, 't1', cafe, 'east', { nowMs: NOW + 2 });
  check('with more than one location, that location’s guests and pace only', east.counter.map((x: any) => x.carId).join() === 'c14' && east.pace.last15 === 2 && east.pace.usual15 === 0.1);
  check('at a business without a counter or a drive-thru: nothing', (await S.rushNow(db, 't1', { modules: {} }, null, { nowMs: NOW })) === null);

  console.log('the route');
  const route = src('src/app/api/drive-live/route.ts');
  check('api/drive-live rush: read-only, for the team, nothing at a paused business or without its tool', /action === 'rush'/.test(route) && /accessLockOf\(tenant\)\.locked \|\| toolLocked\(tenant, \['hospitality'\]\)\) return NextResponse\.json\(\{ ok: true, rush: null \}\)/.test(route) && /'caught', 'rush'\]/.test(route));
  check('a guest moved at the counter is read afresh', /forgetLive\(tenantId\); forgetBoard\(tenantId\); forgetRush\(tenantId\);/.test(src('src/app/api/counter/route.ts')) && /\{ brief: b\.brief === true \}/.test(route));

  console.log('on Today');
  const hook = src('src/components/today/useNeedsYou.ts'), use = src('src/components/today/useRush.ts'), page = src('src/app/(app)/dashboard/page.tsx'), view = src('src/components/today/RushMode.tsx');
  check('the card, for the team signed in with a full account, while rush mode is off', /const quick = fullAccount && !screen && rushOn\(selectedTenant\)/.test(hook) && /quick && !rush\.mode \? rushItem\(busyOf\(rush\.data\), shape\.dayOf \|\| todayIn\(zone, nowD\)\)/.test(hook));
  check('read each minute in open hours, every five seconds in rush mode, only while the page is in view', /quick && \['unset', 'open', 'late'\]\.includes\(shape\.phase\)/.test(hook) && /fast \? 5000 : 60000/.test(use) && /visibilityState === 'hidden'/.test(use) && /action: 'rush', brief: !fast/.test(use) && /fastNow\.current === fast/.test(use)
    && /const live = !!tenantId && \(shows \? on \|\| mode !== null : on && mode === null\); const fast = shows && mode !== null;/.test(use) && /zone, now, via === 'today'\)/.test(hook));
  check('kept on this device until the time it says, or Done with the rush', /localStorage\.setItem\(KEY\(tenantId\), String\(u\)\)/.test(use) && /now < until \? until : null/.test(use) && /rushUntil\(Date\.now\(\), zone\)/.test(use));
  check('the card’s link is taken by the page, and on the Front desk it switches rush mode on and opens Today', /href === RUSH_HREF && startRush/.test(page) && /<OpenHereContext\.Provider value=\{openHere\}>/.test(page)
    && /if \(href === RUSH_HREF && startRush\) \{ startRush\(\); router\.push\('\/dashboard'\); return true; \}/.test(src('src/components/pos/desk/DeskNeedsYou.tsx')));
  check('the address read once the page is in; never sent on to the Front desk while rush mode is asked for or on', /React\.useEffect\(\(\) => \{ if \(\/\[\?&\]rush=1\(&\|\$\)\/\.test\(window\.location\.search\)\) rushAsked\.current = true; \}, \[\]\);/.test(page)
    && /Number\(window\.localStorage\.getItem\(`cf\.rush\.\$\{tid\}`\)\) > Date\.now\(\)/.test(page) && /if \(!seesAll \|\| solo \|\| rushing\)/.test(page) && /startTried\.current = true; rushAsked\.current = false; startRush\(\);/.test(page));
  check('rush mode in place of the rest of Today, with what the kitchen has ready to carry out', /\{rush\?\.mode \? \(\s*<RushMode /.test(page) && /<ReadyToRun tenantId=\{tenantId\} list=\{readyToRun\} \/>\}\s*<\/RushMode>/.test(page));
  check('the counter’s own steps: Call (said out loud), Handed over, Picked up by the courier', /action: 'call', carId: r\.id/.test(view) && /action: 'move', carId: r\.id, to: 'gone'/.test(view) && /channel: 'counter'/.test(view) && /sayReady\(r\.number, r\.name\)/.test(view) && /Picked up by the courier/.test(view));
  check('what the counter needs first is said, with the counter a tap away', /d\.code === 'bags' \|\| d\.code === 'allergy' \|\| !!d\.needsManager/.test(view) && /Open the counter/.test(view));
  check('how many are waiting in all, when only the 24 who have waited longest are shown', /On the counter, \$\{waiting\} waiting/.test(view) && /These are the \{rows\.length\} who have waited longest/.test(view));
  check('what can’t wait, and that nothing is lost', /title="What can’t wait"/.test(view) && /it\.soon && !it\.id\.startsWith\('rush_'\)/.test(view) && /Everything else waits on the normal Today page\. Nothing is lost while rush mode is on\./.test(view) && /It turns off at \{until\}, or when you’re done\./.test(view));
  check('bigger buttons, and the writing rules', /min-h-\[56px\]/.test(view) && !/uppercase|font-black|\{\/\*/.test(view) && !/ · /.test(view) && !/\bmin\b/.test(view.replace(/min-h|min-w|minute|minimum/g, '')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

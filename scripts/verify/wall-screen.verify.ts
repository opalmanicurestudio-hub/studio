// scripts/verify/wall-screen.verify.ts — The wall screen (design board I; lib/wall-screen, lib/wall-screen-server,
// api/wall, app/drive-thru/[tenantId]/wall, its setup and the Screens page):
// - A TV in the back for the team: the counter's guests waiting, the drive-thru, what's coming up in the next three hours
//   (orders placed ahead, shifts starting, breaks, shifts ending), and the day's orders.
// - Sales stay off unless a manager turns them on, at setup or on the Screens page.
// - Its key shows this and nothing else, and no other screen's key shows it.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/wall-screen.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let signedIn: any = null;
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/route-guard') return { requireRole: async () => (signedIn ? { actor: signedIn, tenant: null } : { deny: { status: 401, body: { ok: false, error: 'Please sign in again.' } } }) };
  if (request === '@/lib/rate-limit') return { limitPublic: async () => null };
  return load.call(this, request, ...rest);
};
const src = (p: string) => readFileSync(p, 'utf8');
const T = 'tenants/t1';
const hash = (k: string) => createHash('sha256').update(k).digest('hex');
const req = (body: any) => ({ json: async () => body, headers: { get: () => null } }) as any;

(async () => {
  const W = await import('../../src/lib/wall-screen');
  const tz = 'America/New_York';
  const NOW = Date.parse('2026-11-27T16:20:00.000Z');   // 11:20 AM
  const at = (h: number, m: number) => new Date(Date.parse(`2026-11-27T${String(h + 5).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`)).toISOString();

  console.log('coming up');
  const ahead = [
    { number: 'A12', guestName: 'Ana Ruiz', paidAt: at(9, 0), status: 'sent', people: 40, ahead: { way: 'inside', at: at(12, 30) } },
    { number: 'A13', guestName: 'Kai', paidAt: at(9, 0), status: 'sent', ahead: { way: 'curbside', at: at(11, 45) } },
    { number: 'A14', guestName: 'Unpaid', status: 'building', ahead: { way: 'inside', at: at(11, 50) } },
    { number: 'A15', guestName: 'Done', paidAt: at(9, 0), status: 'done', ahead: { way: 'inside', at: at(11, 55) } },
    { number: 'A16', guestName: 'Late', paidAt: at(9, 0), status: 'sent', ahead: { way: 'inside', at: at(15, 0) } },
    { number: 'A17', guestName: 'Other', paidAt: at(9, 0), status: 'sent', locationId: 'west', ahead: { way: 'inside', at: at(12, 0) } },
    { number: 'A18', paidAt: at(9, 0), status: 'sent', ahead: { way: 'drive-thru', at: at(12, 10), carId: 'c1' } },
  ];
  const shifts = [
    { staffId: 's1', date: '2026-11-27', startTime: '06:45', endTime: '15:00', breakStart: '13:00', breakMinutes: 30 },
    { staffId: 's2', date: '2026-11-27', startTime: '12:00', endTime: '20:00' },
    { staffId: 's3', date: '2026-11-27', startTime: '07:00', endTime: '12:15' },
    { staffId: 's4', date: '2026-11-27', startTime: '12:00', endTime: '20:00', status: 'draft' },
  ];
  const names = new Map([['s1', 'Sam Lee'], ['s2', 'Dev Rao'], ['s3', 'Lee Park'], ['s4', 'Draft Person']]);
  const c = W.comingUp({ ahead, shifts, names, nowMs: NOW, tz, here: 'east' });
  check('orders placed ahead (paid, not handed over) and the team’s shifts, soonest first, first names only', c.map((x) => x.label).join(' | ') === 'Curbside pickup for Kai | Dev starts | Lee finishes | Pickup for Ana, 40 people | Sam’s break', c.map((x) => x.label));
  check('…each at its time', c[0].at === at(11, 45) && c[3].at === at(12, 30) && c[4].at === at(13, 0));
  check('…nothing unpaid, done, gone with a car, at another location, later than three hours, or a draft shift', !c.some((x) => /Unpaid|Done|Other|Late|Draft|A18/.test(x.label)));
  check('…at most six', W.comingUp({ ahead: Array.from({ length: 9 }, (_, i) => ({ number: `B${i}`, guestName: `G${i}`, paidAt: at(9, 0), ahead: { at: at(11, 30 + i) } })), shifts: [], names, nowMs: NOW, tz, here: null }).length === 6);
  check('the drive-thru as the wall says it', JSON.stringify(W.driveWords({ cars: 2, waiting: 1, rush: false, longestSince: new Date(NOW - 170000).toISOString() }, NOW)) === JSON.stringify({ head: '3 cars', sub: 'the longest waiting 2:50' }) && W.driveWords({ cars: 0, waiting: 0, rush: false, longestSince: null }, NOW)?.head === 'No cars' && W.driveWords(null, NOW) === null);

  console.log('read on the server');
  const cafe = { name: 'Corner Cup', modules: { hospitality: true }, timezone: tz };
  await db.doc(T).set(cafe);
  const ago = (s: number) => new Date(NOW - s * 1000).toISOString();
  await db.doc(`${T}/driveThruCars/c14`).set({ number: 'C14', channel: 'counter', stage: 'pickup', arrivedAt: ago(250), orderId: 'o14' });
  await db.doc(`${T}/counterOrders/o14`).set({ number: 'C14', guestName: 'Ana', status: 'sent', lines: [{ name: 'Latte', quantity: 1 }], toGo: true });
  for (let i = 0; i < 5; i++) await db.doc(`${T}/driveThruCars/g${i}`).set({ number: `C${i}`, channel: 'counter', stage: 'gone', arrivedAt: ago(3600 + i * 60) });
  await db.doc(`${T}/driveThruCars/y1`).set({ number: 'C1', channel: 'counter', stage: 'gone', arrivedAt: '2026-11-26T20:00:00.000Z' });
  for (const [i, a] of ahead.entries()) await db.doc(`${T}/counterOrders/a${i}`).set({ ...a, day: '2026-11-27', channel: 'ahead' });
  for (const [i, s] of shifts.entries()) await db.doc(`${T}/shifts/sh${i}`).set(s);
  for (const [id, name] of names) await db.doc(`${T}/staff/${id}`).set({ name, payRate: 22 });
  await db.doc(`${T}/transactions/x1`).set({ type: 'income', category: 'Service Revenue', amount: 120, date: at(9, 30) });
  await db.doc(`${T}/transactions/x2`).set({ type: 'income', category: 'Tips', taxBucket: 'gratuity', amount: 15, date: at(9, 30) });
  await db.doc(`${T}/transactions/x3`).set({ type: 'income', category: 'Service Revenue', amount: 80, date: '2026-11-26T20:00:00.000Z' });
  await db.doc(`${T}/transactions/x4`).set({ type: 'income', category: 'Service Revenue', amount: 40, date: '2026-11-27' });
  await db.doc(`${T}/transactions/x5`).set({ type: 'income', category: 'Service Revenue', amount: 25, date: '2026-11-28' });
  for (const [i, st] of ['sent', 'sent', 'done', 'building', 'cancelled', 'voided'].entries()) await db.doc(`${T}/counterOrders/t${i}`).set({ number: `C${i}`, channel: 'counter', status: st, day: '2026-11-27' });
  await db.doc(`${T}/counterOrders/y0`).set({ number: 'C9', channel: 'counter', status: 'sent', day: '2026-11-26' });
  await db.doc(`${T}/shifts/night`).set({ staffId: 's5', date: '2026-11-26', startTime: '18:00', endTime: '12:10' });
  await db.doc(`${T}/staff/s5`).set({ name: 'Nia Cole' });
  await db.doc(`${T}/shifts/off`).set({ staffId: 's6', date: '2026-11-27', startTime: '12:30', endTime: '18:00' });
  await db.doc(`${T}/staff/s6`).set({ name: 'Omar Day' });
  await db.doc(`${T}/shiftDayOffBlocks/b1`).set({ staffId: 's6', date: '2026-11-27', status: 'approved' });
  await db.doc(`${T}/shifts/gone`).set({ staffId: 's7', date: '2026-11-27', startTime: '12:40', endTime: '18:00' });
  await db.doc(`${T}/staff/s7`).set({ name: 'Pat Gone', isActive: false });
  const S = await import('../../src/lib/wall-screen-server');
  const w: any = await S.wallNow(db, 't1', cafe, null, tz, { nowMs: NOW });
  check('the counter’s guests waiting, with ready, called, to go', w.counter.length === 1 && w.counter[0].number === 'C14' && w.counter[0].name === 'Ana' && w.counter[0].tag === 'To go' && w.counter[0].ready === false && w.waiting === 1 && w.target === 300);
  check('orders today: those that went in today (sent or done), not one still being taken, cancelled or voided', w.ordersToday === 9, w.ordersToday);   // six placed ahead and three at the counter; yesterday's left out
  check('a shift from last night that runs into today is in it; someone on a day off or off the team isn’t', w.coming.some((x: any) => x.label === 'Nia finishes') && !w.coming.some((x: any) => /Omar|Pat/.test(x.label)));
  check('what’s coming up, with the team’s first names, at most six', w.coming.some((x: any) => x.label === 'Pickup for Ana, 40 people') && w.coming.some((x: any) => x.label === 'Dev starts') && w.coming.length === 6);
  check('sales stay off unless asked for', w.sales === null && !JSON.stringify(w).includes('payRate') && !JSON.stringify(w).includes('22'));
  const ws: any = await S.wallNow(db, 't1', cafe, null, tz, { nowMs: NOW + 1, sales: true });
  check('…and when they’re on, the day’s net sales (no tips, nothing from yesterday or tomorrow, a day-only line once)', ws.sales === 160, ws.sales);

  console.log('the route');
  const R = await import('../../src/app/api/wall/route');
  const key = 'w'.repeat(48), other = 'k'.repeat(48);
  await db.doc(`kitchenScreens/${hash(key)}`).set({ tenantId: 't1', kind: 'wall', name: 'Wall screen', sales: false });
  await db.doc(`kitchenScreens/${hash(other)}`).set({ tenantId: 't1', kind: 'drive-thru-board', name: 'Ready board' });
  const r1: any = await R.POST(req({ tenantId: 't1', key, action: 'view' }));
  check('the wall screen’s key shows it, with no sign-in', r1.status === 200 && r1.body.ok && Array.isArray(r1.body.wall?.counter) && r1.body.wall.sales === null && r1.body.screen === 'Wall screen');
  await db.doc(`kitchenScreens/${hash(key)}`).set({ sales: true }, { merge: true });
  const r1b: any = await R.POST(req({ tenantId: 't1', key, action: 'view' }));
  check('…with today’s sales when it was set to show them', typeof r1b.body.wall?.sales === 'number');
  const r2: any = await R.POST(req({ tenantId: 't1', key: other, action: 'view' }));
  check('another screen’s key doesn’t show it', r2.status === 401);
  const r3: any = await R.POST(req({ tenantId: 't1', action: 'view' }));
  check('no key and not signed in: no', r3.status === 401);
  signedIn = { uid: 's1', name: 'Sam Lee', role: 'staff' };
  const r4: any = await R.POST(req({ tenantId: 't1', action: 'view' }));
  check('someone on the team signed in sees it, never with sales', r4.status === 200 && r4.body.wall && r4.body.wall.sales === null);
  signedIn = { uid: 'r1', name: 'A renter', role: 'renter', isRenter: true };
  const r5: any = await R.POST(req({ tenantId: 't1', action: 'view' }));
  check('…not a renter', r5.status === 403);
  await db.doc(T).set({ accessLocked: true, accessLockedAt: at(8, 0) }, { merge: true });
  const r6: any = await R.POST(req({ tenantId: 't1', key, action: 'view' }));
  await db.doc(T).set({ ...cafe, modules: { hospitality: false } });
  const r7: any = await R.POST(req({ tenantId: 't1', key, action: 'view' }));
  await db.doc(T).set({ ...cafe });
  check('a paused business, or one without its quick-service tool: the screen is off', r6.body?.closed === true && r6.body.wall === undefined && r7.body?.closed === true);

  console.log('its key does nothing else');
  check('a wall key is a kind of its own, with its sales setting', /'kiosk', 'wall'\]\.includes\(s\.kind\)/.test(src('src/lib/screen-keys.ts')) && /kind === 'wall' \? \{ sales: s\.sales === true \}/.test(src('src/lib/screen-keys.ts')));
  check('…refused by the kitchen, the floor and the back, which take only their own kinds (a kind added later too)', /if \(screen\.ref && !\(screen\.kind === 'kitchen' \|\| screen\.kind === 'floor' \|\| \(screen\.kind === 'drive-thru' && action === 'pin'\)\)\) return bad/.test(src('src/app/api/kitchen/route.ts'))
    && /if \(screen\.ref && !\(screen\.kind === 'kitchen' \|\| screen\.kind === 'floor'\)\) return bad/.test(src('src/app/api/floor/route.ts')) && /if \(screen\.ref && !\(screen\.kind === 'kitchen' \|\| screen\.kind === 'floor'\)\) return bad/.test(src('src/app/api/back/route.ts')));
  check('…the counter, the kiosk and the voice line only take their own kinds', /screen\.ref && !\(screen\.kind === 'drive-thru' \|\|/.test(src('src/app/api/counter/route.ts')) && /screen\.kind !== 'kiosk'/.test(src('src/app/api/kiosk/route.ts')) && /screen\.kind !== 'drive-thru'/.test(src('src/app/api/counter/voice/route.ts')));

  console.log('setting it up');
  const kr = src('src/app/api/kitchen/route.ts'), setup = src('src/components/drive-thru/ScreenSetup.tsx'), page = src('src/app/(app)/screens/page.tsx'), wallPage = src('src/app/drive-thru/[tenantId]/wall/page.tsx');
  check('a manager sets it up once, with sales off unless they turn them on', /b\.kind === 'wall' \? 'wall'/.test(kr) && /kind === 'wall' \? \{ sales: b\.sales === true \}/.test(kr) && /const \[sales, setSales\] = useState\(false\)/.test(setup) && /Show today’s sales on it/.test(setup) && /kind: wall \? 'wall'/.test(setup));
  check('…and changes it on the Screens page (a manager’s, a wall screen’s only)', /action === 'screenSales'/.test(kr) && /if \(sc\.kind !== 'wall'\) return bad\('Only the wall screen shows sales\.'\)/.test(kr) && /action: 'screenSales', id: x\.id, on/.test(page) && /x\.kind === 'wall' && <label/.test(page));
  check('listed with the other screens, opened under the drive-thru’s screens, only where rush mode belongs', /\{ id: 'wall', page: '\/drive-thru', sub: 'wall', label: 'Wall screen'[^}]*when: rushOn \}/.test(src('src/lib/screens.ts')) && /wall: LayoutDashboard/.test(src('src/components/screens/screen-icons.ts')));
  check('the screen: polls, says when it’s out of touch, never scrolls, and says sales stay off', /POLL_MS = 10000, STALE_MS = 40000/.test(wallPage) && /Reconnecting…/.test(wallPage) && /h-dvh flex-col overflow-hidden/.test(wallPage) && /Sales stay off this screen unless a manager turns them on\./.test(wallPage) && /<ScreenSetup wall /.test(wallPage));
  check('the writing rules', [wallPage, setup].every((x) => !/uppercase|font-black|\{\/\*/.test(x) && !/ · /.test(x)) && !/\bmin\b/.test(wallPage.replace(/min-h|min-w|minute|minimum/g, '')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

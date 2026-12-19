// Checks leaving for the visit (the navigation and arrival brief, parts 2 and 3; lib/nav-apps, components/visit/
// Directions, components/visit/ShareTrip, lib/trip-server, lib/arrivals, the desk's arrivals map):
//  - once they're on their way: directions in Google Maps, Apple Maps or Waze, to the business's pin for directions
//    (else its address), their choice remembered on this phone only if they ask; opening directions shares nothing
//  - three choices for what the business sees: just that they're on their way, only their arrival time, or their live
//    trip; the arrival time only never puts where they are, or how far, in front of the team
//  - traffic, when the map service says; sharing never waits on a tap: it picks up again by itself, the same session,
//    when they're back on the page (or open it again), and keeps the screen awake while it's on screen
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/leaving.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { navUrl, likelyApp, NAV_APPS } = await import('../../src/lib/nav-apps');
  console.log('Directions in their own maps app');
  const pin = { at: { lat: 39.80011, lng: -89.60022 }, address: '12 Elm St, Springfield, IL' };
  check('Google Maps, Apple Maps or Waze, to the pin for directions', JSON.stringify(NAV_APPS.map((a) => a.name)) === JSON.stringify(['Google Maps', 'Apple Maps', 'Waze'])
    && navUrl('google', pin) === 'https://www.google.com/maps/dir/?api=1&destination=39.80011%2C-89.60022&travelmode=driving'
    && navUrl('apple', pin) === 'https://maps.apple.com/?daddr=39.80011%2C-89.60022&dirflg=d' && navUrl('waze', pin) === 'https://waze.com/ul?ll=39.80011%2C-89.60022&navigate=yes');
  check('…to the address when there’s no pin; nowhere to send them, no directions (never a guess)', navUrl('apple', { address: '12 Elm St' }) === 'https://maps.apple.com/?daddr=12%20Elm%20St&dirflg=d' && navUrl('waze', { address: '12 Elm St' }) === 'https://waze.com/ul?q=12%20Elm%20St&navigate=yes'
    && navUrl('google', {}) === null && navUrl('google', { at: { lat: 0, lng: 0 }, address: ' ' }) === null);
  check('…Apple Maps offered first on an iPhone or iPad (which says it’s a Mac with a touch screen), Google Maps elsewhere', likelyApp('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)') === 'apple' && likelyApp('Mozilla/5.0 (Linux; Android 15)') === 'google'
    && likelyApp('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5) === 'apple' && likelyApp('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0) === 'google');
  const dir = read('src/components/visit/Directions.tsx'); const day = read('src/components/booking/DayOfView.tsx'); const shell = read('src/components/booking/VisitShell.tsx');
  check('…remembered on this phone only when they tick it, and they can forget it', /const keep = \(app: NavApp\) => \{ if \(!remember\) return; try \{ localStorage\.setItem\(NAV_KEY, app\)/.test(dir) && /Remember my choice on this phone/.test(dir) && /localStorage\.removeItem\(NAV_KEY\)/.test(dir));
  check('…opens in the app or a new tab, so the visit page stays; said plainly that it shares nothing', (dir.match(/target="_blank"/g) || []).length >= 2 && /Opening directions doesn’t share where you are with/.test(dir) && /your visit is still here/.test(dir));
  check('…offered once they’re on their way (or sharing, or running late), not once they’re here', /\(status === 'on_my_way' \|\| status === 'running_late' \|\| toldNow \|\| tripOn\) && <Directions dest=\{\{ at: here\?\.to \|\| null, address \}\}/.test(day) && /!hereNow && status !== 'arrived'/.test(day));
  check('…and Getting here’s address opens in the app they chose to remember, as soon as they choose it', /href: navUrl\(app, \{ at: here\?\.to \|\| null, address \}\)/.test(shell) && /localStorage\.getItem\(NAV_KEY\)/.test(shell)
    && /window\.addEventListener\(NAV_EVENT, read\)/.test(shell) && (dir.match(/window\.dispatchEvent\(new Event\(NAV_EVENT\)\)/g) || []).length === 2);
  check('…taps 44 points or more; no all-caps', /min-h-11/.test(dir) && !/uppercase|font-black/.test(dir));

  console.log('What the business sees: three choices');
  process.env.MAPBOX_TOKEN = 'test-token';
  const { updateTrip, roadRoute } = await import('../../src/lib/trip-server');
  const { arrivalOf, sourceWords } = await import('../../src/lib/arrivals');
  const { tripLine } = await import('../../src/lib/trip');
  const T = 'tenants/t1'; const at = (hm: string) => `2026-12-21T${hm}:00.000Z`;
  const tenant = { name: 'Juniper Nails', timezone: 'UTC', studioLocation: { lat: 40.0, lng: -75.0 } };
  await db.doc(T).set(tenant);
  await db.doc(`${T}/appointments/a1`).set({ clientName: 'Ana Ruiz', status: 'confirmed', startTime: at('10:00'), endTime: at('11:00'), checkInToken: 'tok1' });
  const fetcher: any = async () => ({ ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 18 * 60, duration_typical: 12 * 60, distance: 6900, geometry: 'abc~def' }] }) });
  const now = Date.parse(at('09:40')); const appt = async () => (await db.doc(`${T}/appointments/a1`).get()).data();
  const S = 'sessionEEEE1'; const dev = (lat: number, lng: number, o: any = {}) => ({ point: { lat, lng }, source: 'device' as const, share: S, ...o });
  const r1: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.05, -75.05, { start: true, etaOnly: true }), { now, fetcher });
  const a1: any = await appt(); const p1: any = (await db.doc(`${T}/private/trip_a1`).get()).data();
  check('only their arrival time: shared as that, and the visit (which the team reads) has when, not how far', r1.ok && a1.clientTrip.shares === 'eta' && a1.clientTrip.etaAt === new Date(now + 18 * 60000).toISOString() && a1.clientTrip.distanceM === null && a1.clientTrip.distanceKm === null && p1.etaOnly === true);
  check('…their own phone still sees how far it is', r1.trip.distanceM === 6900);
  check('…traffic, when the map service says (more than the usual drive)', a1.clientTrip.trafficS === 360 && (await roadRoute({ lat: 40.05, lng: -75.05 }, { lat: 40, lng: -75 }, { fetcher: async () => ({ ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 600, distance: 100, geometry: 'x' }] }) }) as any }))?.trafficS === null);
  const r2: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.04, -75.04, { etaOnly: false }), { now: now + 60000, fetcher });
  const r2a: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.049, -75.049), { now: now + 5000, fetcher });
  check('…their phone keeps seeing how far, even on an answer that was too soon to count', r2a.throttled === true && r2a.trip.distanceM === 6900 && (await appt()).clientTrip.distanceM === null);
  check('…a later reading can’t widen it to the live trip', r2.ok && (await appt()).clientTrip.shares === 'eta' && (await db.doc(`${T}/private/trip_a1`).get()).data().etaOnly === true);
  const arr = arrivalOf(await appt(), now + 60000, (v) => new Date(v).toISOString());
  check('…the desk sees “Sharing arrival time”, never a distance', arr.chip.includes('minute') || arr.chip === 'Sharing arrival time' ? arr.distance === null && arr.etaOnly === true : false);
  check('…and says how it knows', /^Sharing their arrival time \(not where they are\)/.test(String(sourceWords(arr, now + 60000))) && /^Sharing their arrival time/.test(String(tripLine((await appt()).clientTrip, now + 60000)?.text)));
  const { arrivalsFor } = await import('../../src/lib/arrivals-server');
  const desk: any = { staffId: 'd1', name: 'Desk', role: 'front_desk', isManager: false, isOwner: false, caps: ['bookings.all'] };
  const list = await arrivalsFor(db, 't1', desk, { now: now + 60000 });
  check('…and never puts them on the arrivals map', !list.rows.find((x) => x.id === 'a1')?.point && !(list.map?.marks || []).some((m) => m.id === 'a1'));
  await updateTrip(db, 't1', tenant, 'a1', await appt(), { stop: true, share: S }, { now: now + 2 * 60000 });
  const S2 = 'sessionLLLL2';
  const r3: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: S2, start: true }, { now: now + 3 * 60000, fetcher });
  const live = await arrivalsFor(db, 't1', desk, { now: now + 3 * 60000 + 1000 });
  check('their live trip: shared as that, with how far, and on the arrivals map', r3.ok && (await appt()).clientTrip.shares === 'live' && (await appt()).clientTrip.distanceM === 6900 && !!live.rows.find((x) => x.id === 'a1')?.point);
  check('the check-in route passes the choice through, on the first reading only', /start: tr\?\.start === true, etaOnly: tr\?\.etaOnly === true, acc: /.test(read('src/app/api/checkins/route.ts')) && /etaOnly = device \? \(input\.start && !live \? input\.etaOnly === true : priv\?\.etaOnly === true\) : false/.test(read('src/lib/trip-server.ts')));
  delete process.env.MAPBOX_TOKEN;

  console.log('On their visit page');
  const st = read('src/components/visit/ShareTrip.tsx');
  check('three choices, said plainly: just that I’m on my way, my arrival time only, my live trip', /role="radiogroup" aria-label="What to share"/.test(st) && /'Just that I’m on my way'/.test(st) && /'My arrival time only'/.test(st) && /'My live trip'/.test(st)
    && /the time, not where you are/.test(st));
  check('…the arrival time starts sharing that way, on its first reading', /\{!held && choice === 'eta' && <VisitButton onClick=\{\(\) => start\(true\)\}>Share my arrival time<\/VisitButton>\}/.test(st) && /\.\.\.\(first \? \{ start: true, etaOnly, \.\.\.\(takeover \? \{ takeover: true \} : \{\}\) \} : \{\}\)/.test(st));
  check('…who sees it, for the arrival time: only when they’ll arrive', /only when you’ll arrive \(never where you are\)/.test(st));
  check('…traffic, when there is some, and “only you see this map”', /About \{traffic\} \{traffic === 1 \? 'minute' : 'minutes'\} of traffic/.test(st) && /Only you see this map\./.test(st));
  check('…back after a while away: sharing picks up by itself, the same session (no tap), kept on this phone', !/Keep sharing/.test(st) && !/paused/.test(st)
    && /localStorage\.setItem\(SESSION_KEY\(ids\.appointmentId\)/.test(st) && /const k = kept\(\); if \(k\) start\(k\.etaOnly, \{ code: k\.code \}\);/.test(st)
    && /if \(held \|\| !active \|\| watchRef\.current !== null \|\| !\(state === 'live' \|\| state === 'stale'\) \|\| trip\?\.source !== 'device'\) return;/.test(st)
    && /document\.addEventListener\('visibilitychange', back\)/.test(st) && /const cur = session\.current; if \(!cur\) return;\s*start\(cur\.etaOnly, \{ code: cur\.code \}\);/.test(st)
    && /Location update unavailable/.test(st) && /It picks up again by itself when you come back to it\./.test(st));
  check('…the screen kept awake while sharing, let go when it stops; each reading says how sure the phone is', /wakeLock\.request\('screen'\)/.test(st) && /void keepAwake\(\);/.test(st)
    && /const forgetSession = \(\) => \{ try \{ localStorage\.removeItem\(SESSION_KEY\(ids\.appointmentId\)\); \} catch \{ \/\* fine \*\/ \} letSleep\(\); \};/.test(st)
    && /acc: Number\.isFinite\(pos\.coords\.accuracy\) \? Math\.round\(pos\.coords\.accuracy\) : null/.test(st));
  check('“Just that I’m on my way” takes off a spot they marked; telling the business is its own button (choosing alone sends nothing)', /if \(c === 'none' && state === 'told' && trip\?\.source === 'pin'\) await stop\(true\); \};/.test(st) && !/const pick = async[^\n]*sayOnWay/.test(st)
    && /\{choice === 'none' && !onWay && sayOnWay && <VisitButton disabled=\{busy\} onClick=\{tellOnWay\}>/.test(st) && /Let them know I’m on my way/.test(st)
    && /sayOnWay=\{async \(\) => \{ const d: any = await onMyWay\(\); if \(failed\(d\)\) return false; setToldNow\(true\); return true; \}\}/.test(day) );
  check('…forgotten when it stops or ends', /const forgetSession = \(\) => \{ try \{ localStorage\.removeItem/.test(st) && /session\.current = null; forgetSession\(\); clearWatch\(\);/.test(st) && (st.match(/session\.current = null; forgetSession\(\);/g) || []).length >= 3);

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

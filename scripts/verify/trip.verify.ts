// Checks a guest's trip to their visit (the visit link brief, parts 4, 5 and 10; lib/trip, lib/trip-server,
// api/checkins `trip`, api/trip-map, components/visit/ShareTrip):
//  - their phone's location is routed by road (the map service) for when they'll arrive, how long and how far; early,
//    on time or late against the booked time; with no route, no time or distance is shown (never a guess)
//  - the appointment and their link keep only how far, how long and when; the spot itself is kept apart (server only),
//    only the latest one, and removed when sharing ends (stopped, here, canceled, run out) or swept when a page closed
//  - what they told us instead (about when, where in their own words) and a spot they marked on the map, each kept
//    apart from a live location; tapping "I'm on my way" never starts sharing
//  - the map picture: only the sharing phone gets its key, it runs out; the picking map needs their visit link's code
//  - the team reads one line in miles that says which kind it is
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/trip.verify.ts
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
  process.env.MAPBOX_TOKEN = 'test-token';
  const trip = await import('../../src/lib/trip');
  const { updateTrip, sweepTrips, tripMapKey, tripMapKeyOk, endTrip } = await import('../../src/lib/trip-server');
  const T = 'tenants/t1'; const at = (hm: string) => `2026-12-21T${hm}:00.000Z`;
  const tenant = { name: 'Juniper Nails', timezone: 'UTC', studioLocation: { lat: 40.0, lng: -75.0 } };
  await db.doc(T).set(tenant);
  await db.doc(`${T}/appointments/a1`).set({ clientName: 'Ana Ruiz', status: 'confirmed', startTime: at('10:00'), endTime: at('11:00'), checkInToken: 'tok1' });
  const calls: string[] = [];
  const fetcher: any = async (url: string) => { calls.push(url); return { ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 12 * 60, distance: 6900, geometry: 'abc~def' }] }) }; };
  const now = Date.parse(at('09:40'));
  const appt = async () => (await db.doc(`${T}/appointments/a1`).get()).data();

  console.log('Their phone’s location, routed by road');
  const S = 'sessionAAAA1'; const dev = (lat: number, lng: number, start = false) => ({ point: { lat, lng }, source: 'device' as const, share: S, start });
  const r1: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.05, -75.05, true), { now, fetcher });
  const a1: any = await appt(); const pub: any = (await db.doc('appointmentCheckIns/tok1').get()).data(); const priv: any = (await db.doc(`${T}/private/trip_a1`).get()).data();
  check('when they’ll arrive, how long and how far come from the route by road (to the business’s pin)', r1.ok && a1.clientTrip?.etaAt === new Date(now + 12 * 60000).toISOString() && a1.clientTrip.durationS === 720 && a1.clientTrip.distanceM === 6900 && /driving-traffic\/-75\.05000,40\.05000;-75\.00000,40\.00000/.test(calls[0]), a1.clientTrip);
  check('…early, on time or late against the booked time (here: 8 minutes early)', a1.clientTrip.arriving?.kind === 'early' && a1.clientTrip.arriving.minutes === 8);
  check('…the appointment and their link keep no coordinates; the spot is kept apart, server only', !/40\.05|75\.05/.test(JSON.stringify(a1)) && !/40\.05|75\.05/.test(JSON.stringify(pub)) && priv?.point?.lat === 40.05 && priv.kind === 'trip' && pub.clientTrip?.status === 'sharing');
  check('…only the sharing phone gets the map picture’s key: it belongs to that session, and runs out', !!r1.map && tripMapKeyOk('t1', 'a1', S, r1.map.e, r1.map.k, now) && !tripMapKeyOk('t1', 'a1', 'someoneElse1', r1.map.e, r1.map.k, now) && !tripMapKeyOk('t1', 'a2', S, r1.map.e, r1.map.k, now) && !tripMapKeyOk('t1', 'a1', S, r1.map.e, r1.map.k, now + 25 * 60000) && priv.share === S);
  const r2: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.049, -75.049), { now: now + 10000, fetcher });
  check('…a second update within 20 seconds changes nothing', r2.ok && r2.throttled === true && calls.length === 1);
  const r3: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0501, -75.0501), { now: now + 60000, fetcher });
  const r3b: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0502, -75.0502), { now: now + 90000, fetcher });
  check('…a minute later, hardly moved: the last route stands, counted down from its own time, without drifting (no new route asked for)', r3.ok && calls.length === 1 && r3.trip.durationS === 660 && r3b.trip.durationS === 630, [r3.trip.durationS, r3b.trip.durationS]);
  await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.03, -75.03), { now: now + 4 * 60000, fetcher });
  check('…a few minutes later: a new route (traffic changes)', calls.length === 2);
  const other: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 41, lng: -76 }, source: 'device', share: 'intruderCode', start: false }, { now: now + 4.5 * 60000, fetcher });
  check('…a reading from another session (someone else with the link) changes nothing and gets no map key', other.ended === true && other.map === null && (await db.doc(`${T}/private/trip_a1`).get()).data().share === S);

  console.log('No route');
  const failing: any = async () => ({ ok: false, json: async () => ({}) });
  const r4: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.02, lng: -75.02 }, source: 'pin' }, { now: now + 5 * 60000, fetcher: failing });
  check('the map service can’t answer: no time, no distance, no arrival guess, no map picture', r4.ok && r4.trip.etaAt === null && r4.trip.durationS === null && r4.trip.distanceM === null && r4.trip.arriving === null && r4.map === null);
  delete process.env.MAPBOX_TOKEN;
  const r5: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.02, lng: -75.02 }, source: 'pin' }, { now: now + 6 * 60000, fetcher });
  check('…no map service set up: the same, and nothing asked of it', r5.ok && r5.trip.etaAt === null && r5.map === null && calls.length === 2);
  process.env.MAPBOX_TOKEN = 'test-token';

  console.log('What they told us, and a spot they marked');
  const r6: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { told: { minutes: 25, landmark: '  just passed   the bridge ' } }, { now: now + 7 * 60000 });
  check('told: about when and where in their words, kept apart from a live location; a shared spot is removed', r6.ok && r6.trip.status === 'told' && r6.trip.source === 'manual' && r6.trip.landmark === 'just passed the bridge' && r6.trip.etaAt === new Date(now + 32 * 60000).toISOString() && r6.trip.arriving?.kind === 'late' && !(await db.doc(`${T}/private/trip_a1`).get()).data()?.point);
  const bad: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { told: {} }, { now });
  check('…nothing to tell: asked for when or where', !bad.ok && bad.status === 400);
  const center = { lat: 40, lng: -75 }; const target = { lat: 40.01, lng: -75.02 };
  const px = trip.pixelOf(center, 12, trip.PICK.w, trip.PICK.h, target); const back = trip.pointAt(center, 12, trip.PICK.w, trip.PICK.h, px.x, px.y);
  check('a tap on the picking map is the spot under it (the picture’s own arithmetic, both ways)', Math.abs(back.lat - target.lat) < 1e-4 && Math.abs(back.lng - target.lng) < 1e-4 && Math.abs(trip.pixelOf(center, 12, 600, 400, center).x - 300) < 1e-9);
  const r7: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { pick: { x: Math.round(px.x), y: Math.round(px.y), z: 12 } }, { now: now + 8 * 60000, fetcher });
  const p7: any = (await db.doc(`${T}/private/trip_a1`).get()).data();
  check('…a marked spot is routed from there and kept as marked, not live', r7.ok && r7.trip.source === 'pin' && r7.trip.status === 'told' && Math.abs(p7.point.lat - 40.01) < 0.001 && r7.trip.durationS === 720);
  const off: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { pick: { x: 9999, y: 1, z: 12 } }, { now, fetcher });
  check('…a tap outside the picture is refused', !off.ok && off.status === 400);

  console.log('Told while a first reading is on its way');
  const S3 = 'sessionTOLD3';
  await db.doc(`${T}/appointments/a1`).set({ clientTrip: null }, { merge: true }); await db.doc(`${T}/private/trip_a1`).delete();
  const before3 = await appt();
  const t3: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { told: { minutes: 15 }, share: S3 }, { now: now + 8.6 * 60000 });
  const s3: any = await updateTrip(db, 't1', tenant, 'a1', before3, { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: S3, start: true }, { now: now + 8.62 * 60000, fetcher });
  check('…told (or a marked spot) while sharing was starting: the reading that lands after it doesn’t start sharing again', t3.ok && s3.ended === true && (await appt()).clientTrip.status === 'told' && await (async () => !(await db.doc(`${T}/private/trip_a1`).get()).data()?.point)());
  const again3: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { told: { minutes: 10 } }, { now: now + 8.63 * 60000 });
  check('…told or marked at most every 5 seconds', !again3.ok && again3.status === 429);

  console.log('When it ends');
  const S2 = 'sessionBBBB2'; const dev2 = (start = false) => ({ point: { lat: 40.05, lng: -75.05 }, source: 'device' as const, share: S2, start });
  await updateTrip(db, 't1', tenant, 'a1', await appt(), dev2(true), { now: now + 8.5 * 60000, fetcher });
  const before = await appt();   // (a reading already on its way, read before the stop)
  const r8: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { stop: true, share: S2 }, { now: now + 9 * 60000 });
  const noSpot = async () => !(await db.doc(`${T}/private/trip_a1`).get()).data()?.point;
  check('stopped: the spot is removed and their link says it stopped', r8.ok && r8.trip.status === 'ended' && r8.trip.endedWhy === 'stopped' && await noSpot() && (await db.doc('appointmentCheckIns/tok1').get()).data().clientTrip.status === 'ended');
  const late1: any = await updateTrip(db, 't1', tenant, 'a1', before, dev2(), { now: now + 9.2 * 60000, fetcher });
  const late2: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev2(true), { now: now + 9.4 * 60000, fetcher });
  check('…a reading that lands after the stop (read before or after it, even a first reading) doesn’t start it again', late1.ended === true && late2.ended === true && await noSpot() && (await appt()).clientTrip.status === 'ended');
  await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: 'sessionCCCC3', start: true }, { now: now + 10 * 60000, fetcher });
  await db.doc(`${T}/appointments/a1`).set({ status: 'cancelled' }, { merge: true });
  const r9: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: 'sessionCCCC3' }, { now: now + 11 * 60000, fetcher });
  check('canceled: the next update ends it, and the spot is removed', r9.ok && r9.trip.endedWhy === 'canceled' && await noSpot());
  await db.doc(`${T}/appointments/a1`).set({ status: 'confirmed', clientTrip: null }, { merge: true });
  await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: 'sessionDDDD4', start: true }, { now: now + 12 * 60000, fetcher });
  const ends = (await appt()).clientTrip.endsAt;
  check('it runs out on its own: an hour after the booked time at the latest', ends === at('11:00') && trip.tripStateOf((await appt()).clientTrip, Date.parse(at('11:00'))) === 'ended');
  const r10: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: 'sessionDDDD4' }, { now: Date.parse(at('11:01')), fetcher });
  check('…an update after that ends it', r10.ok && r10.trip.endedWhy === 'expired');
  await db.doc(`${T}/appointments/a1`).set({ clientTrip: null }, { merge: true });
  await updateTrip(db, 't1', tenant, 'a1', await appt(), { point: { lat: 40.05, lng: -75.05 }, source: 'device', share: 'sessionEEEE5', start: true }, { now: now + 13 * 60000, fetcher });
  await endTrip(db, 't1', 'a1', { ...(await appt()), clientTrip: null });
  check('checked in: the spot and the summary are removed (on their link too)', !(await db.doc(`${T}/private/trip_a1`).get()).exists && (await appt()).clientTrip === null && (await db.doc('appointmentCheckIns/tok1').get()).data().clientTrip === null && /endTrip\(db, tenantId, apptId/.test(read('src/app/api/checkins/route.ts')));
  check('a shared trip’s readings don’t count against the business’s check-in limit', /if \(body\.trip === undefined && body\.guide === undefined && body\.arrival === undefined\) \{\n\s+const rlRef/.test(read('src/app/api/checkins/route.ts')));
  await db.doc(`${T}/private/trip_old`).set({ kind: 'trip', appointmentId: 'a1', at: at('08:00'), endsAt: at('09:00'), point: { lat: 1, lng: 1 } });
  await db.doc(`${T}/private/trip_live`).set({ kind: 'trip', appointmentId: 'a1', at: at('09:39'), endsAt: at('11:00'), point: { lat: 1, lng: 1 } });
  const swept = await sweepTrips(db, 't1', now);
  check('a page closed mid-trip: its spot is swept once sharing is over (the five-minute job)', swept === 1 && !(await db.doc(`${T}/private/trip_old`).get()).exists && (await db.doc(`${T}/private/trip_live`).get()).exists && /sweepTrips\(db, t\.id, now\)/.test(read('src/app/api/cron/no-shows/route.ts')));

  console.log('The rules');
  check('early, on time, late', trip.arrivingOf(Date.parse(at('09:50')), Date.parse(at('10:00')))?.kind === 'early' && trip.arrivingOf(Date.parse(at('10:02')), Date.parse(at('10:00')))?.kind === 'on_time' && trip.arrivingOf(Date.parse(at('10:06')), Date.parse(at('10:00')))?.minutes === 6);
  check('a last update over 3 minutes old shows its age', trip.tripStateOf({ status: 'sharing', source: 'device', at: at('09:40'), etaAt: null, durationS: null, distanceM: null } as any, now + 4 * 60000) === 'stale');
  check('miles and minutes, in words', trip.distanceWords(6900) === '4.3 miles' && trip.distanceWords(50) === 'less than 0.1 miles' && trip.durationWords(720) === '12 minutes' && trip.durationWords(3900) === '1 hour 5 minutes');
  const line = trip.tripLine({ status: 'sharing', source: 'device', at: at('09:40'), etaAt: at('09:52'), distanceM: 6900 }, now);
  const told = trip.tripLine({ status: 'told', source: 'manual', at: at('09:40'), etaAt: at('10:05'), landmark: 'near the mall' }, now);
  check('the team’s line says which kind it is, in miles', line?.text === 'Sharing location, about 12 minutes away (4.3 miles)' && told?.text === 'Told us about 25 minutes away, near the mall' && trip.tripLine({ status: 'ended', at: at('09:40') }, now) === null);

  console.log('On the screens');
  const card = read('src/components/visit/ShareTrip.tsx'), day = read('src/components/booking/DayOfView.tsx'), map = read('src/app/api/trip-map/route.ts');
  check('the card says who sees it and when it ends, before they start; that it updates while the page is open and picks up again by itself; answers for a stopped session are ignored', /title="Who sees it"/.test(card) && /The team at \$\{studio/.test(card) && /title="When it ends"/.test(card) && /It updates while this page is open, and keeps your screen on\./.test(card) && /it picks up again by itself when you come back here/.test(card) && /session\.current\?\.code !== from/.test(card));
  check('…loading, permission off, can’t find them, connection lost, a stale update, no travel time: each says so', /Waiting for your phone/.test(card) && /Location is off for this page/.test(card) && /Can’t find your location right now/.test(card) && /Connection lost/.test(card) && /Last update \$\{agoWords/.test(card) && /Travel time isn’t available right now/.test(card));
  check('…the map opens and closes on the card; telling us instead, and marking a spot, need no location', /Show the map/.test(card) && /Hide the map/.test(card) && /Tell them about when \(optional\)/.test(card) && /Or mark where you are on a map/.test(card));
  check('“I’m on my way” only nudges; it never starts sharing', /if \(trip\) setTripNudge\(true\)/.test(day) && !/watchPosition/.test(day) && /<ShareTrip ids=\{trip\}/.test(day));
  check('the map pictures: the route needs the sharing session’s key; the picking map needs their link’s code', /tripMapKeyOk\(tenantId, apptId, tr\.share, q\.get\('e'\), q\.get\('k'\)\)/.test(map) && /tr\.ended/.test(map) && /a\.checkInToken !== ck/.test(map));
  check('their link may read the summary, never the spot', /'clientTrip',/.test(read('src/lib/public-visit-copy.ts')) && !/'point'|trip_/.test(read('src/lib/public-visit-copy.ts')));
  check('the team’s screens say it in miles', !/km away|distanceKm \?\? '\?'/.test(read('src/lib/appointment-ops.ts') + read('src/components/ops/OpsBoard.tsx') + read('src/components/staff/ClientStatusCard.tsx')));
  check('house style', !/\buppercase\b|font-black|· |\{\/\*/.test(card));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();

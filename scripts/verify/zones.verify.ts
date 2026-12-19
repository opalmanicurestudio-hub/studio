// Checks the arrival circles around each location (the navigation and arrival brief, parts 4 and 5; lib/zones,
// lib/trip-server, lib/arrival-alerts-server, lib/arrivals, api/checkins, the visit page, Settings › Policies):
//  - two circles around where directions take guests: inside the wider one counts as close (the quiet heads-up, whatever
//    the minutes); staying in the smaller one for a while counts as arrived
//  - only readings the phone is sure enough of count: a less sure one neither counts nor resets the clock, leaving does
//  - arrived: one quiet note to the desk and their provider ("may be parking"), the desk's chip says so, and the guest's
//    visit page welcomes them when the business does; never a check-in, never twice
//  - the business picks each size in Settings › Policies
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/zones.verify.ts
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
  const { zonesOf, zoneOf, dwellStep, distanceHint, arrivedWords, ZONES, ZONE_CHOICES } = await import('../../src/lib/zones');
  const { updateTrip } = await import('../../src/lib/trip-server');
  const { alertApproaching, alertArrived } = await import('../../src/lib/arrival-alerts-server');
  const { arrivalOf } = await import('../../src/lib/arrivals');

  console.log('The circles');
  const z0 = zonesOf({});
  check('starting points: close within about 650 meters, arrived within about 120, for a minute, readings sure to within 100', z0.approachM === 650 && z0.arrivalM === 120 && z0.dwellS === 60 && z0.accuracyM === 100 && z0.welcome === true);
  const zBig = zonesOf({ bookingPolicies: { zones: { approachM: 200, arrivalM: 400, dwellS: 0, accuracyM: 9999 }, arrivalWelcome: false } });
  check('…the arrived circle is never wider than the close one; “right away” is allowed; each kept in range; the welcome can be off', zBig.approachM === 200 && zBig.arrivalM === 200 && zBig.dwellS === 0 && zBig.accuracyM === ZONES.accuracyM.max && zBig.welcome === false
    && zonesOf({ bookingPolicies: { zones: { approachM: 1 } } }).approachM === ZONES.approachM.min);
  check('which circle: arrived, close, away', zoneOf(80, 20, z0) === 'arrival' && zoneOf(400, 20, z0) === 'approaching' && zoneOf(900, 20, z0) === 'away');
  check('…a reading the phone isn’t sure of counts for nothing (no accuracy, or less sure than allowed)', zoneOf(80, null, z0) === 'unsure' && zoneOf(80, 150, z0) === 'unsure' && zoneOf(80, 0, z0) === 'unsure');
  const t0 = 1_000_000;
  const s1 = dwellStep(null, 'arrival', t0, z0); const s2 = dwellStep(s1.since, 'unsure', t0 + 30000, z0); const s3 = dwellStep(s2.since, 'arrival', t0 + 61000, z0);
  check('the arrived clock: starts in the circle, a less sure reading keeps it, a minute later they’ve arrived', s1.since === t0 && !s1.arrived && s2.since === t0 && !s2.arrived && s3.arrived);
  check('…leaving the circle starts it over', dwellStep(t0, 'approaching', t0 + 90000, z0).since === null && !dwellStep(t0, 'away', t0 + 90000, z0).arrived);
  check('sizes in words', distanceHint(650) === 'about 0.4 miles' && distanceHint(1600) === 'about 1 mile' && distanceHint(3200) === 'about 2 miles' && distanceHint(120) === 'about 390 feet', [distanceHint(650), distanceHint(1600), distanceHint(3200), distanceHint(120)]);
  check('the choices Settings offers fit inside the limits', (Object.keys(ZONE_CHOICES) as (keyof typeof ZONE_CHOICES)[]).every((k) => ZONE_CHOICES[k].every((v) => v >= (k === 'dwellS' ? 0 : ZONES[k].min) && v <= ZONES[k].max))
    && ZONE_CHOICES.approachM.includes(ZONES.approachM.default) && ZONE_CHOICES.arrivalM.includes(ZONES.arrivalM.default) && ZONE_CHOICES.dwellS.includes(ZONES.dwellS.default) && ZONE_CHOICES.accuracyM.includes(ZONES.accuracyM.default));
  check('the team’s note', arrivedWords({ client: 'Ana Ruiz', start: '11:15 AM', provider: 'Mia', forProvider: false }) === 'Ana looks to have arrived for the 11:15 AM with Mia, and may be parking.'
    && arrivedWords({ client: 'Ana Ruiz', start: '11:15 AM', provider: 'Mia', forProvider: true }) === 'Ana looks to have arrived for your 11:15 AM, and may be parking.');

  console.log('A phone sharing its trip, reading by reading');
  const T = 'tenants/t1'; const at = (hm: string) => `2026-12-21T${hm}:00.000Z`;
  const tenant: any = { name: 'Juniper Nails', timezone: 'UTC', userId: 'own1', studioLocation: { lat: 40.0, lng: -75.0 } };
  await db.doc(T).set(tenant);
  await db.doc(`${T}/staff/own1`).set({ name: 'Owner Person', role: 'owner' });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'staff' });
  await db.doc(`${T}/staff/d1`).set({ name: 'Jo', role: 'front_desk' });
  await db.doc(`${T}/staff/r1`).set({ name: 'Rosa Lee', role: 'renter' });
  await db.doc(`${T}/appointments/a1`).set({ clientName: 'Ana Ruiz', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), checkInToken: 'tok1' });
  const fetcher: any = async () => ({ ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 12 * 60, distance: 6900, geometry: 'abc~def' }] }) });
  const now = Date.parse(at('11:00'));
  const appt = async (id = 'a1') => (await db.doc(`${T}/appointments/${id}`).get()).data();
  const S = 'sessionZZZZ1';
  const dev = (lat: number, acc: number | null, start = false, share = S) => ({ point: { lat, lng: -75.0 }, source: 'device' as const, share, start, acc });
  const notes = async (id = 'a1') => (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((n: any) => n.appointmentId === id);

  const r1: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.05, 15, true), { now, fetcher });
  check('far away: away, nothing arrived', r1.ok && r1.zone === 'away' && r1.arrivedNow === false && !(await appt()).clientTrip?.nearAt);
  const r2: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.003, 15), { now: now + 30000, fetcher });
  check('about 330 meters out: close', r2.zone === 'approaching' && !r2.arrivedNow);
  const h1 = await alertApproaching(db, 't1', tenant, 'a1', now + 30000, { zone: r2.zone });
  const n1 = await notes();
  check('…inside the close circle counts as close even though the route says 12 minutes: one quiet note each', h1.told.sort().join() === 'd1,own1,s1' && n1.length === 3 && n1.every((n: any) => n.quiet === true && n.type === 'guest_approaching'), h1);
  check('…with its minutes when the route has them; never twice', (await alertApproaching(db, 't1', tenant, 'a1', now + 30000, { zone: 'arrival' })).why === 'already'
    && n1.find((n: any) => n.userId === 's1').message === 'Ana is about 12 minutes away for your 11:15 AM.', n1.map((n: any) => n.message));
  await db.doc(`${T}/appointments/a2`).set({ clientName: 'Bea Cruz', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), clientTrip: { status: 'sharing', source: 'device', at: new Date(now).toISOString(), etaAt: null } });
  const h2 = await alertApproaching(db, 't1', tenant, 'a2', now, { zone: 'approaching' });
  check('…no travel time at all, but inside the circle: “is close by”', h2.told.length === 3 && (await notes('a2')).every((n: any) => / is close by for /.test(n.message)), (await notes('a2')).map((n: any) => n.message));
  check('…a phone outside the circle with no minutes isn’t close', (await (async () => { await db.doc(`${T}/appointments/a3`).set({ clientName: 'Dee Park', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), clientTrip: { status: 'sharing', source: 'device', at: new Date(now).toISOString(), etaAt: null } }); return alertApproaching(db, 't1', tenant, 'a3', now, { zone: 'away' }); })()).why === 'not close');

  const r3: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0004, 15), { now: now + 60000, fetcher });
  const p3: any = (await db.doc(`${T}/private/trip_a1`).get()).data();
  check('about 45 meters out, sure of it: in the arrived circle, the clock starts (kept server side)', r3.zone === 'arrival' && !r3.arrivedNow && p3.arrivalSince === now + 60000 && !(await appt()).clientTrip?.nearAt, [r3.zone, r3.arrivedNow, r3.error, p3?.arrivalSince, (await appt()).clientTrip]);
  const r4: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0003, 400), { now: now + 90000, fetcher });
  check('…a reading the phone isn’t sure of: counts for nothing, the clock keeps going', r4.zone === 'unsure' && !r4.arrivedNow && (await db.doc(`${T}/private/trip_a1`).get()).data().arrivalSince === now + 60000);
  const r5: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0002, 10), { now: now + 125000, fetcher });
  const a5: any = await appt(); const pub5: any = (await db.doc('appointmentCheckIns/tok1').get()).data();
  check('…a minute in the circle: arrived, once; the visit (and their link) know since when, and that the business welcomes them', r5.zone === 'arrival' && r5.arrivedNow === true && a5.clientTrip.nearAt === new Date(now + 125000).toISOString() && a5.clientTrip.welcome === true && pub5.clientTrip?.nearAt === a5.clientTrip.nearAt);
  check('…never a check-in, and still no coordinates on the visit', a5.status === 'confirmed' && !a5.checkInStatus && !/40\.000|75\.0/.test(JSON.stringify(a5)) && !/40\.000/.test(JSON.stringify(pub5)));
  const r6: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0002, 10), { now: now + 155000, fetcher });
  check('…the next reading isn’t “just arrived” again; the time stays the first one', r6.arrivedNow === false && (await appt()).clientTrip.nearAt === new Date(now + 125000).toISOString());
  const arr1 = await alertArrived(db, 't1', tenant, 'a1', now + 125000);
  const na = (await notes()).filter((n: any) => /looks to have arrived/.test(n.message));
  check('arrived: the desk, the owner and their provider each get one quiet note (“may be parking”)', arr1.told.sort().join() === 'd1,own1,s1' && na.length === 3 && na.every((n: any) => n.quiet === true && n.read === false)
    && na.find((n: any) => n.userId === 's1').message === 'Ana looks to have arrived for your 11:15 AM, and may be parking.' && na.find((n: any) => n.userId === 'd1').message === 'Ana looks to have arrived for the 11:15 AM with Mia, and may be parking.', na.map((n: any) => n.message));
  check('…never twice for the same visit', (await alertArrived(db, 't1', tenant, 'a1', now + 160000)).why === 'already' && (await notes()).filter((n: any) => /looks to have arrived/.test(n.message)).length === 3);
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  const chip = arrivalOf(await appt(), now + 160000, clock);
  check('the desk’s chip: looks to be here, may be parking', chip.chip === 'Looks to be here, may be parking' && chip.tone === 'good', chip);
  check('…not once the reading is old', arrivalOf(await appt(), now + 10 * 60000, clock).chip !== 'Looks to be here, may be parking');

  const r6b: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.02, 10), { now: now + 190000, fetcher });
  check('driven off (a sure reading outside the close circle): “looks to be here” goes', r6b.zone === 'away' && !(await appt()).clientTrip.nearAt && !(await db.doc(`${T}/private/trip_a1`).get()).data().arrivedAt);
  const r6c: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0002, 10), { now: now + 220000, fetcher });
  const r6d: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), dev(40.0002, 10), { now: now + 290000, fetcher });
  check('…back and stayed again: arrived again, but the team’s note was already sent for this visit', !r6c.arrivedNow && r6d.arrivedNow === true && !!(await appt()).clientTrip.nearAt
    && (await alertArrived(db, 't1', tenant, 'a1', now + 290000)).why === 'already');

  console.log('Sharing only the arrival time');
  await db.doc(`${T}/appointments/e1`).set({ clientName: 'Sam Ortiz', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), checkInToken: 'tokE' });
  const e0: any = await updateTrip(db, 't1', tenant, 'e1', await appt('e1'), { ...dev(40.003, 10, true, 'sessionEEEE1'), etaOnly: true } as any, { now, fetcher });
  check('inside the close circle: nothing for the team to act on (no circle passed on)', e0.ok && e0.zone === null && e0.arrivedNow === false);
  const e1: any = await updateTrip(db, 't1', tenant, 'e1', await appt('e1'), dev(40.0002, 10, false, 'sessionEEEE1'), { now: now + 30000, fetcher });
  const e2: any = await updateTrip(db, 't1', tenant, 'e1', await appt('e1'), dev(40.0002, 10, false, 'sessionEEEE1'), { now: now + 95000, fetcher });
  const ae: any = await appt('e1'); const pubE: any = (await db.doc('appointmentCheckIns/tokE').get()).data();
  check('…stayed in the arrival circle: their own phone knows (for its welcome), the visit and their link don’t, the team isn’t told', e2.ok && e2.trip?.nearAt === new Date(now + 95000).toISOString() && e2.zone === null && e2.arrivedNow === false
    && !ae.clientTrip.nearAt && !pubE.clientTrip?.nearAt && arrivalOf(ae, now + 96000, clock).chip !== 'Looks to be here, may be parking' && (await notes('e1')).length === 0, [e1.zone, e2.trip?.nearAt, ae.clientTrip?.nearAt]);
  const e3: any = await updateTrip(db, 't1', tenant, 'e1', await appt('e1'), dev(40.0002, 10, false, 'sessionEEEE1'), { now: now + 100000, fetcher });
  check('…a throttled answer still gives their phone its own arrival', e3.throttled === true && e3.trip?.nearAt === new Date(now + 95000).toISOString());

  console.log('Every visit and every session on its own');
  const r7: any = await updateTrip(db, 't1', tenant, 'a1', await appt(), { ...dev(40.0002, 10, true, 'sessionZZZZ2') }, { now: now + 400000, fetcher });
  check('a new session doesn’t carry the old arrival', !(await appt()).clientTrip?.nearAt || (await appt()).clientTrip.nearAt === new Date(now + 400000).toISOString(), [(await appt()).clientTrip?.nearAt, r7.arrivedNow]);
  await db.doc(`${T}/appointments/a4`).set({ clientName: 'Rae Morgan', staffId: 'r1', status: 'confirmed', isRenterBooking: true, startTime: at('11:15'), endTime: at('12:15') });
  check('a renter’s guest: the business’s desk isn’t told', (await alertArrived(db, 't1', tenant, 'a4', now)).why === 'renter');
  await db.doc(`${T}/appointments/a5`).set({ clientName: 'Hana Kim', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15') });
  check('heads-ups turned off: nobody', (await alertArrived(db, 't1', { ...tenant, bookingPolicies: { approachAlert: false } }, 'a5', now)).why === 'off');
  await db.doc(`${T}/appointments/a5`).set({ checkInStatus: 'arrived' }, { merge: true });
  check('already here: nothing', (await alertArrived(db, 't1', tenant, 'a5', now)).why === 'here');
  const off: any = { ...tenant, bookingPolicies: { arrivalWelcome: false, zones: { dwellS: 0 } } };
  await db.doc(`${T}/appointments/a6`).set({ clientName: 'Kai Lee', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15') });
  const r8: any = await updateTrip(db, 't1', off, 'a6', await appt('a6'), dev(40.0002, 10, true, 'sessionZZZZ3'), { now, fetcher });
  const a8: any = await appt('a6');
  check('“right away” and the welcome off: arrived on the first sure reading, the desk still knows, their page says nothing', r8.arrivedNow === true && !!a8.clientTrip.nearAt && a8.clientTrip.welcome === false);
  const told: any = await updateTrip(db, 't1', off, 'a6', await appt('a6'), { told: { minutes: 0 } } as any, { now: now + 60000, fetcher });
  check('what they told us never counts as arrived', told.ok && !(await appt('a6')).clientTrip?.nearAt && !told.zone, [told, (await appt('a6')).clientTrip]);

  console.log('Wired in');
  const route = read('src/app/api/checkins/route.ts'); const day = read('src/components/booking/DayOfView.tsx'); const pol = read('src/app/(app)/settings/policies/page.tsx');
  check('the check-in route passes how sure the phone is, and tells the team once close or arrived', /acc: Number\.isFinite\(Number\(tr\?\.acc\)\) \? Number\(tr\.acc\) : null/.test(route)
    && /await alertApproaching\(db, tenantId, tn, apptId, Date\.now\(\), \{ zone: r\.zone \|\| null \}\); if \(r\.arrivedNow\) await alertArrived\(db, tenantId, tn, apptId\);/.test(route));
  check('their visit page welcomes them, when the business does, in place of the usual buttons, until they’re here or say not yet', /const welcomeOn = isStudio && !askedToMove && !hereNow && !nearLater && status !== 'arrived' && clientTrip\?\.status === 'sharing' && !!\(clientTrip\?\.nearAt \|\| nearMine\) && clientTrip\?\.welcome !== false;/.test(day)
    && /onMiles=\{setMiles\} onNear=\{setNearMine\}/.test(day) && /onNear\?\.\(trip\?\.status === 'sharing' && trip\?\.source === 'device' && trip\?\.nearAt \? trip\.nearAt : null\)/.test(read('src/components/visit/ShareTrip.tsx'))
    && /\{welcomeOn && <section/.test(day) && /\{!askedToMove && !welcomeOn && <section className="space-y-2\.5">/.test(day)
    && /It looks like you’re here\. \{selfCheckIn \? 'Once you’ve parked, let us know you’re here\.'/.test(day) && /'Once you’re inside, please check in at the front desk\.'/.test(day)
    && /onClick=\{arrive\}>\{busy \? 'Checking you in…' : 'I’m here'\}/.test(day) && /onClick=\{\(\) => setNearLater\(true\)\}>Not yet</.test(day) && /onClick=\{\(\) => setNearLater\(true\)\}>Not here yet</.test(day));
  check('Settings › Policies: each circle picked by size, how long, how sure, and the welcome', /<Row label="Arrival circles" icon="pin"/.test(pol) && /field="bookingPolicies\.zones\.approachM"/.test(pol) && /field="bookingPolicies\.zones\.arrivalM"/.test(pol)
    && /field="bookingPolicies\.zones\.dwellS"/.test(pol) && /field="bookingPolicies\.zones\.accuracyM"/.test(pol) && /field="bookingPolicies\.arrivalWelcome"/.test(pol) && /It never checks anyone in\./.test(pol));

  const st = read('src/components/visit/ShareTrip.tsx');
  check('a parked phone still sends readings: one is asked for regularly while the page is on screen', /pollRef\.current = setInterval\(\(\) => \{ if \(session\.current === mineNow && document\.visibilityState === 'visible'\) navigator\.geolocation\.getCurrentPosition\(onPos, onErr,/.test(st)
    && /if \(pollRef\.current\) clearInterval\(pollRef\.current\); pollRef\.current = null; setWatching\(false\); letSleep\(\); \};/.test(st));
  check('the screen is let go whenever sharing stops; location turned off ends what was shared; a late lock is let go at once', /if \(e\.code === 1\) \{ const code = mineNow\.sent \? mineNow\.code : null; session\.current = null; forgetSession\(\); clearWatch\(\); setPhase\('denied'\); if \(code\) void post\(\{ stop: true, share: code \}\); return; \}/.test(st)
    && /if \(!session\.current\) \{ l\?\.release\?\.\(\); return; \}/.test(st) && /awaking\.current = true;/.test(st));
  check('saved sessions left on the phone are cleared after a while', /const KEEP_HOURS = 12;/.test(st) && /if \(!v \|\| !\(Number\(v\.t\) > Date\.now\(\) - KEEP_HOURS \* 3600000\)\) localStorage\.removeItem\(k\);/.test(st) && /JSON\.stringify\(\{ code: mineNow\.code, etaOnly, t: Date\.now\(\) \}\)/.test(st));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

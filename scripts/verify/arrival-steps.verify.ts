// Checks what a guest tells us as they arrive, apart from checking in (the navigation and arrival brief, parts 5 to 7;
// lib/arrival-steps, lib/arrival-steps-server, lib/arrivals, api/checkins, the visit page), and fewer paid routes for a
// shared trip (lib/trip shouldReroute):
//  - "I'm parked": kept with its time for the booked time, once; a quiet note to the desk, the owner and their provider;
//    never a check-in. "I need help finding you": buzzes the people who can help, except whoever is with a client
//  - the desk sees "Parked, check-in pending" and "Needs help finding you"; their notes are marked read at check-in
//  - their visit page: the welcome with parking, I'm here, I'm parked, help, not yet, and "don't show this on this
//    phone"; once parked, the way in and anything to finish; "I'm parked" by hand once they're on their way
//  - a shared trip asks for a new route only once they've left the last one, or every 3 minutes; how far is left counts
//    down along the route in between
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/arrival-steps.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}), getAdminMessaging: () => ({ sendEachForMulticast: async () => ({ successCount: 0, responses: [] }) }) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  process.env.MAPBOX_TOKEN = 'test-token';
  const S = await import('../../src/lib/arrival-steps');
  const { markArrivalStep } = await import('../../src/lib/arrival-steps-server');
  const { clearApproachNotes } = await import('../../src/lib/arrival-alerts-server');
  const { arrivalOf } = await import('../../src/lib/arrivals');
  const { shouldReroute, offRouteM } = await import('../../src/lib/trip');
  const { updateTrip } = await import('../../src/lib/trip-server');
  const { encodeLine } = await import('../../src/lib/guide');
  const PT = await import('../../src/lib/push-tier'); const NP = await import('../../src/lib/notify-prefs');

  console.log('The rules and the words');
  const start = '2026-12-21T16:15:00.000Z';
  check('kept for the booked time: moved to another time, they start over', S.stepsOf({ startTime: start, arrivalSteps: { for: start, parkedAt: 'x1', helpAt: null } }).parkedAt === 'x1'
    && S.stepsOf({ startTime: '2026-12-21T17:15:00.000Z', arrivalSteps: { for: start, parkedAt: 'x1' } }).parkedAt === null && S.stepsOf({}).parkedAt === null);
  check('the team’s notes', S.parkedWords({ client: 'Ana Ruiz', start: '11:15 AM', provider: 'Mia', forProvider: false }) === 'Ana is parked for the 11:15 AM with Mia. Not checked in yet.'
    && S.helpWords({ client: 'Ana Ruiz', start: '11:15 AM', provider: 'Mia', forProvider: true }) === 'Ana needs help finding the way in, for your 11:15 AM.');
  check('help buzzes; parked and help while with a client never do; both are visit notices people can turn off', PT.PUSH_TIER.guest_help === 'now' && !(PT.PUSH_TIER as any).guest_parked && !(PT.PUSH_TIER as any).guest_help_quiet
    && NP.groupOf('guest_parked') === 'visits' && NP.groupOf('guest_help') === 'visits' && NP.groupOf('guest_help_quiet') === 'visits' && /case 'guest_help': return 'A guest needs help finding you';/.test(read('src/lib/push.ts')));

  console.log('On the server');
  const T = 'tenants/t1'; const now = Date.parse('2026-12-21T16:00:00.000Z');
  const tenant: any = { name: 'Juniper Nails', timezone: 'UTC', userId: 'own1' };
  await db.doc(T).set(tenant);
  await db.doc(`${T}/staff/own1`).set({ name: 'Owner Person', role: 'owner' });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'staff' });
  await db.doc(`${T}/staff/d1`).set({ name: 'Jo', role: 'front_desk' });
  await db.doc(`${T}/staff/r1`).set({ name: 'Rosa Lee', role: 'renter' });
  await db.doc(`${T}/appointments/a1`).set({ clientName: 'Ana Ruiz', staffId: 's1', status: 'confirmed', startTime: start, endTime: '2026-12-21T17:15:00.000Z', checkInToken: 'tok1' });
  const notes = async (id: string) => (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((n: any) => n.appointmentId === id);
  const p1: any = await markArrivalStep(db, 't1', tenant, 'a1', 'parked', { now });
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const pub: any = (await db.doc('appointmentCheckIns/tok1').get()).data();
  const n1 = await notes('a1');
  check('parked: kept with its time, for the booked time; their link knows too', p1.ok && a1.arrivalSteps.parkedAt === new Date(now).toISOString() && a1.arrivalSteps.for === start && pub.arrivalSteps?.parkedAt === a1.arrivalSteps.parkedAt);
  check('…a quiet note each to the desk, the owner and their provider', p1.told.sort().join() === 'd1,own1,s1' && n1.length === 3 && n1.every((n: any) => n.type === 'guest_parked' && n.quiet === true)
    && n1.find((n: any) => n.userId === 's1').message === 'Ana is parked for your 4:15 PM. Not checked in yet.', n1.map((n: any) => n.message));
  check('…never a check-in', a1.status === 'confirmed' && !a1.checkInStatus);
  const p2: any = await markArrivalStep(db, 't1', tenant, 'a1', 'parked', { now: now + 60000 });
  check('…said again: already noted, nobody told twice', p2.ok && p2.already === true && (await notes('a1')).length === 3);
  await db.doc(`${T}/appointments/busy1`).set({ clientName: 'Kim Vo', staffId: 's1', status: 'servicing', startTime: '2026-12-21T15:30:00.000Z' });
  const h1: any = await markArrivalStep(db, 't1', tenant, 'a1', 'help', { now: now + 90000 });
  const nh = (await notes('a1')).filter((n: any) => /help finding/.test(n.message));
  check('help: the desk and the owner are buzzed; their provider, with a client right now, gets it quietly', h1.ok && nh.length === 3
    && nh.find((n: any) => n.userId === 'd1').type === 'guest_help' && nh.find((n: any) => n.userId === 'own1').type === 'guest_help' && nh.find((n: any) => n.userId === 's1').type === 'guest_help_quiet' && nh.find((n: any) => n.userId === 's1').quiet === true, nh.map((n: any) => [n.userId, n.type]));
  check('…not again within 2 minutes; after that, yes', (await markArrivalStep(db, 't1', tenant, 'a1', 'help', { now: now + 120000 }) as any).already === true
    && (await markArrivalStep(db, 't1', tenant, 'a1', 'help', { now: now + 90000 + S.HELP_GAP_MS }) as any).told.length === 3);
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  const a1b: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  const helpChip = arrivalOf(a1b, now + 100000 + S.HELP_GAP_MS, clock); const later = arrivalOf(a1b, now + 90000 + S.HELP_GAP_MS + S.HELP_SHOWS_MS + 1000, clock);
  check('the desk: “Needs help finding you” for a while, then “Parked, check-in pending”', helpChip.state === 'help' && helpChip.chip === 'Needs help finding you' && helpChip.tone === 'warn'
    && later.state === 'parked' && later.chip === 'Parked, check-in pending' && later.tone === 'good', [helpChip.chip, later.chip]);
  check('…checked in, it’s “Here”', arrivalOf({ ...a1b, checkInStatus: 'arrived' }, now, clock).state === 'here');
  const { ARRIVING, arrivalMatches, arrivalCardText, arrivalShown } = await import('../../src/lib/arrivals');
  check('…and the desk still counts them on the way, under “On the way”, with a line on their planner card', ARRIVING.includes('help') && ARRIVING.includes('parked') && arrivalMatches(helpChip, 'on_the_way') && arrivalMatches(later, 'on_the_way')
    && arrivalShown(helpChip) && arrivalShown(later) && arrivalCardText(helpChip, clock) === 'Needs help finding you' && arrivalCardText(later, clock) === 'Parked, check-in pending');
  const desk = read('src/components/pos/desk/Arrivals.tsx'); const pos = read('src/components/pos/desk/DeskPOS.tsx');
  check('…in the desk’s counts and on every planner card kind', /const coming = \(data\?\.rows \|\| \[\]\)\.filter\(\(r\) => ARRIVING\.includes\(r\.arrival\.state\)\)\.length;/.test(desk) && /ARRIVING\.includes\(arrivalOf\(a, now\.getTime\(\), \(\) => ''\)\.state\)/.test(pos)
    && /arrivalShown\(arr\)/.test(read('src/components/planner/VisitNext.tsx')) && /const tripShown = arrivalShown\(arr\)/.test(read('src/components/planner/AppointmentCard.tsx')) && /arrivalShown\(r\) && !isRenterVisit\(a, staffMember\)/.test(read('src/components/planner/AgendaView.tsx')));
  const cleared = await clearApproachNotes(db, 't1', 'a1');
  check('checked in: the parked and help notes are marked read', cleared === 9 && (await notes('a1')).every((n: any) => n.read === true), cleared);
  await db.doc(`${T}/appointments/r1v`).set({ clientName: 'Dee Park', staffId: 'r1', status: 'confirmed', isRenterBooking: true, startTime: start });
  const rr: any = await markArrivalStep(db, 't1', tenant, 'r1v', 'parked', { now });
  check('a renter’s guest: only their renter is told', rr.ok && rr.told.join() === 'r1');
  await db.doc(`${T}/appointments/far`).set({ clientName: 'Bea Cruz', staffId: 's1', status: 'confirmed', startTime: '2026-12-24T16:15:00.000Z' });
  await db.doc(`${T}/appointments/gone`).set({ clientName: 'Kai Lee', staffId: 's1', status: 'cancelled', startTime: start });
  // Help: from an hour before (or on their way), longer gaps, quiet after three.
  await db.doc(`${T}/appointments/h2`).set({ clientName: 'Lena Cho', staffId: 's1', status: 'confirmed', startTime: '2026-12-21T19:00:00.000Z' });
  const early: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now });
  await db.doc(`${T}/appointments/h2`).set({ clientTrip: { status: 'sharing', source: 'device', at: new Date(now).toISOString() } }, { merge: true });
  const g1: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now });
  check('help: not hours before the visit, unless they’re on their way (sharing their trip)', early.status === 409 && /once you’re on your way/.test(early.error) && g1.ok && g1.told.length === 3);
  const g2: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now: now + 2 * 60000 });
  const g3soon: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now: now + 6 * 60000 });
  const g3: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now: now + 7 * 60000 });
  const g4soon: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now: now + 16 * 60000 });
  const g4: any = await markArrivalStep(db, 't1', tenant, 'h2', 'help', { now: now + 17 * 60000 });
  const hn = (await notes('h2')); const byRound = (i: number) => hn.slice(i * 3, i * 3 + 3).map((n: any) => n.type);
  check('…then 2, 5 and 10 minutes apart; the first three buzz (bar whoever has a client), the fourth is told quietly', g2.told.length === 3 && g3soon.already === true && g3.told.length === 3 && g4soon.already === true && g4.told.length === 3
    && hn.length === 12 && byRound(3).every((t: string) => t === 'guest_help_quiet') && byRound(2).filter((t: string) => t === 'guest_help').length === 2, hn.map((n: any) => n.type));
  await db.doc(`${T}/appointments/old1`).set({ clientName: 'Old Visit', staffId: 'd1', status: 'in_service', startTime: '2026-12-19T15:00:00.000Z' });
  await db.doc(`${T}/appointments/h3`).set({ clientName: 'Rae Morgan', staffId: 's1', status: 'confirmed', startTime: start });
  const h3: any = await markArrivalStep(db, 't1', tenant, 'h3', 'help', { now });
  check('…a visit left “in service” from another day doesn’t make someone look busy', h3.ok && (await notes('h3')).find((n: any) => n.userId === 'd1')?.type === 'guest_help');
  check('…who has a client is found from the visits under way only', /where\('status', 'in', BUSY\)/.test(read('src/lib/arrival-steps-server.ts')) && !/where\('staffId', '==', staffId\)/.test(read('src/lib/arrival-steps-server.ts')));
  check('…parked and help keep to their own limits per visit, not the business’s shared check-in limit', /if \(body\.trip === undefined && body\.guide === undefined && body\.arrival === undefined\) \{/.test(read('src/app/api/checkins/route.ts')));
  check('only on the visit’s day, and not once it’s over', (await markArrivalStep(db, 't1', tenant, 'far', 'parked', { now }) as any).status === 409 && (await markArrivalStep(db, 't1', tenant, 'gone', 'help', { now }) as any).status === 409);

  console.log('Fewer paid routes for a shared trip');
  const A = { lat: 40.0, lng: -75.02 }, B = { lat: 40.0, lng: -75.0 };
  const line = encodeLine([A, { lat: 40.0, lng: -75.01 }, B]);
  const t0 = Date.parse('2026-12-21T16:00:00.000Z'); const at0 = new Date(t0).toISOString();
  check('on the route a minute later: no new route; off it by 400 meters: a new one', !shouldReroute({ point: A, routedAt: at0, geometry: line }, { lat: 40.0001, lng: -75.012 }, t0 + 60000)
    && shouldReroute({ point: A, routedAt: at0, geometry: line }, { lat: 40.0036, lng: -75.012 }, t0 + 40000) && Math.round(offRouteM(line, { lat: 40.0036, lng: -75.012 })!) > 390);
  check('…every 3 minutes for traffic; never within 30 seconds; with no line, as before', shouldReroute({ point: A, routedAt: at0, geometry: line }, A, t0 + 3 * 60000)
    && !shouldReroute({ point: A, routedAt: at0, geometry: line }, { lat: 40.01, lng: -75.012 }, t0 + 20000) && shouldReroute({ point: A, routedAt: at0 }, { lat: 40.0, lng: -75.012 }, t0 + 50000));
  await db.doc(`${T}/appointments/tr1`).set({ clientName: 'Sam Ortiz', status: 'confirmed', startTime: start, checkInToken: 'tokT' });
  const T2: any = { ...tenant, studioLocation: B };
  const calls: string[] = []; const fx: any = async (u: string) => { calls.push(u); return { ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 600, distance: 1700, geometry: line }] }) }; };
  const dev = (p: any, startS = false) => ({ point: p, source: 'device' as const, share: 'sessionRRRR1', start: startS, acc: 10 });
  const ap = async () => (await db.doc(`${T}/appointments/tr1`).get()).data();
  await updateTrip(db, 't1', T2, 'tr1', await ap(), dev(A, true), { now: t0, fetcher: fx });
  const mid: any = await updateTrip(db, 't1', T2, 'tr1', await ap(), dev({ lat: 40.0, lng: -75.01 }), { now: t0 + 90000, fetcher: fx });
  check('…halfway along a minute and a half later: no new route asked for, how far is left counts down along it, the time from its own clock', calls.length === 1 && Math.abs(mid.trip.distanceM - 850) < 40 && mid.trip.durationS === 510, [calls.length, mid.trip.distanceM, mid.trip.durationS]);

  // A long route's line cut short (for the map picture's address) isn't measured against.
  const longLine = encodeLine(Array.from({ length: 3000 }, (_, i) => ({ lat: 40 + i * 0.00001, lng: -75.02 + (i % 2) * 0.00001 })));
  await db.doc(`${T}/appointments/tr2`).set({ clientName: 'Hana Kim', status: 'confirmed', startTime: start });
  const calls2: string[] = []; const fx2: any = async (u: string) => { calls2.push(u); return { ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 900, distance: 9000, geometry: longLine }] }) }; };
  const ap2 = async () => (await db.doc(`${T}/appointments/tr2`).get()).data();
  const dev2 = (p: any, s0 = false) => ({ point: p, source: 'device' as const, share: 'sessionLLLL1', start: s0, acc: 10 });
  await updateTrip(db, 't1', T2, 'tr2', await ap2(), dev2(A, true), { now: t0, fetcher: fx2 });
  const pv: any = (await db.doc(`${T}/private/trip_tr2`).get()).data();
  const lr: any = await updateTrip(db, 't1', T2, 'tr2', await ap2(), dev2({ lat: 40.0, lng: -75.017 }), { now: t0 + 50000, fetcher: fx2 });
  check('a long route’s line cut short: marked, not measured against (a new route once they’ve moved, as before), and the distance isn’t guessed from it', longLine.length > 6000 && pv.geometryCut === true && calls2.length === 2 && lr.trip.distanceM === 9000, [longLine.length, pv.geometryCut, calls2.length, lr.trip.distanceM]);

  console.log('Wired in');
  const route = read('src/app/api/checkins/route.ts'); const day = read('src/components/booking/DayOfView.tsx'); const page = read('src/app/check-in/[token]/page.tsx');
  check('the check-in route takes “parked” and “help” with the visit link’s own code', /if \(body\.arrival === 'parked' \|\| body\.arrival === 'help'\) \{/.test(route) && route.indexOf("body.arrival === 'parked'") > route.indexOf('appt.checkInToken !== token')
    && /const r = await markArrivalStep\(db, tenantId, tn, apptId, body\.arrival\);/.test(route));
  check('their visit page sends them and shows what it kept', /arrivalSteps=\{\(appointmentData as any\)\?\.arrivalSteps \|\| null\}/.test(page) && /onParked=\{\(\) => arrivalStep\('parked'\)\}/.test(page) && /onHelp=\{\(\) => arrivalStep\('help'\)\}/.test(page)
    && /'arrivalSteps',/.test(read('src/lib/public-visit-copy.ts')));
  check('the welcome: parking, I’m here and I’m parked, help, not here yet, and “don’t show this on this phone” (I’m parked stays)', /arr\.parking\.slice\(0, 2\)/.test(day) && /onClick=\{park\}>I’m parked<\/VisitButton>/.test(day)
    && /I need help finding you/.test(day) && /Don’t show this on this phone/.test(day) && /const PROMPT_OFF_KEY = 'cf_arrival_prompt_off';/.test(day) && /!promptOff/.test(day));
  check('…a short buzz where the phone can, once a visit on this phone', /\(navigator as any\)\.vibrate\?\.\(\[40, 60, 40\]\)/.test(day) && /cf_welcome_\$\{trip\.appointmentId\}/.test(day));
  check('parked: take your time, where we are, the entrance, the way in, anything to finish, I’m here, help', /You’re parked/.test(day) && /Take your time\. When you walk in, tap I’m here\./.test(day) && /While you’re parked/.test(day)
    && /\{wayRows\}/.test(day) && /'Watch the way in' : 'See the way in'/.test(day) && /\{!askedToMove && !welcomeOn && !parkedOn && <section className="space-y-2\.5">/.test(day));
  check('help asked: said plainly, with a way to call', /We’ve let them know/.test(day) && /Call \{brand\.studioName \|\| 'us'\}/.test(day));
  check('“I’m parked” by hand once they’re on their way (no signal needed)', /const canPark = isStudio && !!onParked && !askedToMove && !parkedOn && !welcomeOn && \(told \|\| toldNow \|\| tripOn\);/.test(day) && /\{canPark && <VisitButton quiet disabled=\{busy\} onClick=\{park\}>I’m parked<\/VisitButton>\}/.test(day));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

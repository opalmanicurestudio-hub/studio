// Checks turn-by-turn directions on the visit page (the navigation and arrival brief, part 3; lib/guide,
// lib/guide-server, api/checkins, api/trip-map, components/visit/Guide, Directions, the visit page):
//  - the route by road from where their phone is, with every turn, what to show and what to say, in miles and feet
//  - their phone follows it: where they are on it, the next turn and how far, each line said once (never late), off
//    the route a new one; there, "You're here" with parking and the way in, and I'm here
//  - nothing about where they are is kept, and the business sees nothing from directions; only on the visit's day,
//    not once it's over, and not too often
//  - a trip shared from somewhere else (another phone, or the Home Screen app) can be shared from here in one tap
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/guide.verify.ts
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
  const g = await import('../../src/lib/guide');
  const { guideRoute, GUIDE_LIMITS, claimTurnPic, guideOpen } = await import('../../src/lib/guide-server');
  const { sweepTrips, turnPicKeyOk, updateTrip } = await import('../../src/lib/trip-server');

  console.log('The route, read from the map service');
  const A = { lat: 40.0, lng: -75.01 }, B = { lat: 40.0, lng: -75.003 }, C = { lat: 40.004, lng: -75.003 }, D = { lat: 40.004, lng: -75.0 };
  const line = g.encodeLine([A, { lat: 40.0, lng: -75.006 }, B, { lat: 40.002, lng: -75.003 }, C, D]);
  const back = g.decodeLine(line);
  check('a line encodes and decodes to the same points', back.length === 6 && Math.abs(back[2].lng - B.lng) < 1e-6 && Math.abs(back[4].lat - C.lat) < 1e-6);
  const mb = { code: 'Ok', routes: [{ duration: 150, distance: 1297, duration_typical: 120, geometry: line, legs: [{ steps: [
    { distance: 597, duration: 60, name: 'Pine Street', maneuver: { type: 'depart', instruction: 'Head east on Pine Street', location: [A.lng, A.lat], bearing_before: 0 },
      voiceInstructions: [{ distanceAlongGeometry: 120, announcement: 'In 400 feet, turn left onto Elm Street.' }, { distanceAlongGeometry: 597, announcement: 'Head east on Pine Street, then turn left onto Elm Street.' }],
      bannerInstructions: [{ distanceAlongGeometry: 597, primary: { text: 'Elm Street', type: 'turn', modifier: 'left' } }] },
    { distance: 445, duration: 50, name: 'Elm Street', maneuver: { type: 'turn', modifier: 'left', instruction: 'Turn left onto Elm Street', location: [B.lng, B.lat], bearing_before: 90 },
      voiceInstructions: [{ distanceAlongGeometry: 445, announcement: 'In a quarter mile, turn right onto Oak Avenue.' }, { distanceAlongGeometry: 60, announcement: 'Turn right onto Oak Avenue.' }],
      bannerInstructions: [{ distanceAlongGeometry: 445, primary: { text: 'Oak Avenue', type: 'turn', modifier: 'right' } }] },
    { distance: 255, duration: 40, name: 'Oak Avenue', maneuver: { type: 'turn', modifier: 'right', instruction: 'Turn right onto Oak Avenue', location: [C.lng, C.lat], bearing_before: -1 },
      voiceInstructions: [{ distanceAlongGeometry: 100, announcement: 'You have arrived at Juniper Nails, on the right.' }], bannerInstructions: [] },
    { distance: 0, duration: 0, name: 'Oak Avenue', maneuver: { type: 'arrive', modifier: 'right', instruction: 'You have arrived at your destination', location: [D.lng, D.lat] } },
    { distance: 10, duration: 1, name: 'nowhere', maneuver: { type: 'turn', location: ['x', null] } },
  ] }] }] };
  const steps = g.stepsOf(mb.routes[0]);
  check('each turn kept: what it is, where, how far and long, what to show and say (latest last), and a bad one dropped', steps.length === 4 && steps[1].type === 'turn' && steps[1].modifier === 'left' && steps[1].at.lng === B.lng
    && steps[0].voice[0].atM === 597 && steps[0].voice[1].atM === 120 && steps[0].banner[0].text === 'Elm Street' && steps[1].bearing === 90 && steps[2].bearing === 359 && steps[3].type === 'arrive');

  console.log('Following it, reading by reading');
  const route: any = { line, steps, durationS: 150, distanceM: 1297, trafficS: 30, at: new Date().toISOString(), dest: { name: 'Juniper Nails', address: '12 Pine St' } };
  const t = g.trackOf(route);
  check('the route laid out: about 1.3 km, each step where the one before ended', Math.abs(t.total - 1297) < 25 && t.starts.join() === '0,597,1042,1297', [t.total, t.starts]);
  const s1 = g.snap(t, { lat: 40.0001, lng: -75.0095 });
  const p1 = g.progressAt(steps, t, s1.along);
  check('just set off: on the first stretch, about half a kilometer to the left turn, a little off the line', p1.step === 0 && Math.abs(p1.toTurnM - 554) < 20 && s1.off < 15 && p1.leftS > 100 && p1.leftS <= 150, [p1, s1.off]);
  check('…the next turn’s words: the left onto Elm Street', JSON.stringify(g.bannerFor(steps, 0, p1.toTurnM)) === JSON.stringify({ text: 'Elm Street', type: 'turn', modifier: 'left' }));
  const said = new Set<string>();
  check('…said once: the opening line, then nothing more until the next is due', g.voiceDue(steps, 0, p1.toTurnM, said) === 'Head east on Pine Street, then turn left onto Elm Street.' && g.voiceDue(steps, 0, p1.toTurnM - 30, said) === null);
  const s2 = g.snap(t, { lat: 40.0, lng: -75.0042 }, s1.seg); const p2 = g.progressAt(steps, t, s2.along);
  check('…400 feet out: “In 400 feet, turn left”', p2.step === 0 && g.voiceDue(steps, 0, p2.toTurnM, said) === 'In 400 feet, turn left onto Elm Street.' && g.turnWords(p2.toTurnM) === '350 feet', [p2.toTurnM, g.turnWords(p2.toTurnM)]);
  const said2 = new Set<string>();
  const p3 = g.progressAt(steps, t, g.snap(t, { lat: 40.0035, lng: -75.003 }).along);
  check('a line that came due while the phone wasn’t looking isn’t said late: only the latest', p3.step === 1 && g.voiceDue(steps, 1, p3.toTurnM, said2) === 'Turn right onto Oak Avenue.' && said2.size === 2);
  const off = g.snap(t, { lat: 40.0015, lng: -75.0060 }, 1);
  check('left the route (about 170 meters off): off; a reading that close to the line isn’t', g.isOff(off.off, 10) && !g.isOff(s1.off, 10) && !g.isOff(50, 40) && g.isOff(90, 20), off.off);
  const end = g.progressAt(steps, t, t.total);
  check('at the end: on the last step, nothing left', end.step === 3 && end.leftM === 0 && end.leftS === 0);
  check('how far, at a glance', g.turnWords(10) === 'Now' && g.turnWords(100) === '350 feet' && g.turnWords(500) === '0.3 miles' && g.turnWords(1609) === '1 mile' && g.turnWords(20000) === '12 miles', [g.turnWords(100), g.turnWords(500), g.turnWords(1609), g.turnWords(20000)]);
  check('which arrow', g.arrowOf('turn', 'left') === 'left' && g.arrowOf('turn', 'slight right') === 'slight-right' && g.arrowOf('roundabout', 'right') === 'roundabout' && g.arrowOf('arrive', 'left') === 'arrive' && g.arrowOf('continue', 'uturn') === 'uturn' && g.arrowOf('depart', null) === 'straight');
  const around = g.aroundTurn(t, 597);
  check('the close-up of a turn: the line from about 250 meters before it to 120 after, kept short', around.length >= 3 && around.length <= 60 && around.every((p) => g.meters(p, B) < 260)
    && Math.abs(g.meters(around[0], B) - 250) < 15 && Math.abs(g.meters(around[around.length - 1], B) - 120) < 15, around);

  console.log('The route from the server');
  const T = 'tenants/t1'; const now = Date.parse('2026-12-21T15:00:00.000Z');
  const tenant: any = { name: 'Juniper Nails', timezone: 'UTC', studioLocation: D };
  await db.doc(T).set(tenant);
  const appt: any = { clientName: 'Ana Ruiz', status: 'confirmed', startTime: '2026-12-21T15:30:00.000Z', checkInToken: 'tok1' };
  await db.doc(`${T}/appointments/a1`).set(appt);
  const calls: string[] = []; const fetcher: any = async (url: string) => { calls.push(url); return { ok: true, json: async () => mb }; };
  const r1: any = await guideRoute(db, 't1', tenant, 'a1', appt, { lat: 40.0001, lng: -75.0095 }, { now, fetcher });
  check('the route by road to where directions take guests, every turn, in miles and feet', r1.ok && r1.route.steps.length === 4 && r1.route.line === line && r1.route.dest.name === 'Juniper Nails'
    && /steps=true&banner_instructions=true&voice_instructions=true&voice_units=imperial/.test(calls[0]) && /-75\.00000,40\.00400\?/.test(calls[0]) && r1.route.trafficS === 30, calls[0]);
  const priv: any = (await db.doc(`${T}/private/guide_a1`).get()).data(); const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('…nothing about where they are is kept: only when routes were asked for', priv?.kind === 'guide' && Array.isArray(priv.at) && !/40\.0|75\.0/.test(JSON.stringify(priv)) && !/40\.0001|75\.0095/.test(JSON.stringify(a1)) && !a1.clientTrip);
  const pics = r1.route.pics || [];
  check('each turn’s close-up comes signed with the route, for exactly that picture, until the visit’s day is over', pics.length === 3 && pics.map((x: any) => x.i).join() === '1,2,3'
    && pics.every((x: any) => turnPicKeyOk('t1', 'a1', x.c, x.b, x.path, x.e, x.k, now)) && pics[0].c === '40.00000,-75.00300' && pics[0].b === 90 && x0ok(pics[0])
    && !turnPicKeyOk('t1', 'a1', pics[0].c, pics[0].b, g.encodeLine([A, D]), pics[0].e, pics[0].k, now) && !turnPicKeyOk('t1', 'a1', '41.00000,-75.00300', pics[0].b, pics[0].path, pics[0].e, pics[0].k, now)
    && !turnPicKeyOk('t1', 'a2', pics[0].c, pics[0].b, pics[0].path, pics[0].e, pics[0].k, now) && !turnPicKeyOk('t1', 'a1', pics[0].c, pics[0].b, pics[0].path, pics[0].e, pics[0].k, Date.parse('2026-12-21T17:01:00.000Z')), pics[0]);
  function x0ok(x: any) { const pts = g.decodeLine(x.path); return pts.length >= 3 && g.meters(pts[0], B) > 200 && g.meters(pts[pts.length - 1], B) > 100; }
  check('…open only on the visit’s day', guideOpen(appt, now) && !guideOpen({ ...appt, status: 'arrived' }, now) && !guideOpen(appt, Date.parse('2026-12-21T17:01:00.000Z')) && !guideOpen(appt, Date.parse('2026-12-21T03:00:00.000Z')));
  let claimed = 0; for (let i = 0; i < GUIDE_LIMITS.picsPerHour + 5; i++) if (await claimTurnPic(db, 't1', 'a1', now + i)) claimed++;
  const rec: any = (await db.doc(`${T}/private/guide_a1`).get()).data();
  check('…no more than 150 pictures an hour for a visit, kept with the times routes were asked for', claimed === GUIDE_LIMITS.picsPerHour && rec.at.length === 1 && rec.pics.length === GUIDE_LIMITS.picsPerHour && !/40\.0|75\.0/.test(JSON.stringify(rec)));
  check('…not again within 6 seconds', !(await guideRoute(db, 't1', tenant, 'a1', appt, { lat: 40.0, lng: -75.0 }, { now: now + 3000, fetcher }) as any).ok && calls.length === 1);
  await db.doc(`${T}/private/guide_a1`).set({ kind: 'guide', at: Array.from({ length: GUIDE_LIMITS.perHour }, (_, i) => now - 3000000 + i * 1000), endsAt: '2026-12-21T17:00:00.000Z' });
  const many: any = await guideRoute(db, 't1', tenant, 'a1', appt, { lat: 40.0, lng: -75.0 }, { now: now + 60000, fetcher });
  check('…nor past 40 in an hour (then: open them in your maps app)', !many.ok && many.status === 429 && many.why === 'hourly' && /maps app/.test(many.error));
  check('not once the visit is over', (await guideRoute(db, 't1', tenant, 'a1', { ...appt, status: 'arrived' }, A, { now, fetcher }) as any).status === 409
    && (await guideRoute(db, 't1', tenant, 'a1', { ...appt, status: 'cancelled' }, A, { now, fetcher }) as any).status === 409);
  check('only on the visit’s day', (await guideRoute(db, 't1', tenant, 'a1', { ...appt, startTime: '2026-12-23T15:30:00.000Z' }, A, { now, fetcher }) as any).error === 'Directions open on the day of your visit.'
    && (await guideRoute(db, 't1', tenant, 'a1', { ...appt, startTime: '2026-12-21T12:00:00.000Z' }, A, { now, fetcher }) as any).status === 409);
  await db.doc(`${T}/appointments/a2`).set({ ...appt, checkInToken: 'tok2' });
  check('a location that didn’t come through: asked again', (await guideRoute(db, 't1', tenant, 'a2', appt, { lat: NaN, lng: 1 }, { now, fetcher }) as any).status === 400);
  check('no somewhere on the map for the business: open them in your maps app', (await guideRoute(db, 't1', { name: 'X' }, 'a2', appt, A, { now, fetcher }) as any).status === 409);
  delete process.env.MAPBOX_TOKEN;
  check('no map service: open them in your maps app', (await guideRoute(db, 't1', tenant, 'a2', appt, A, { now, fetcher }) as any).status === 503);
  process.env.MAPBOX_TOKEN = 'test-token';
  const none: any = async () => ({ ok: true, json: async () => ({ code: 'NoRoute', routes: [] }) });
  check('no route back: said plainly', (await guideRoute(db, 't1', tenant, 'a2', appt, A, { now, fetcher: none }) as any).status === 502);
  await db.doc(`${T}/private/guide_old`).set({ kind: 'guide', at: [now - 86400000], endsAt: new Date(now - 3600000).toISOString() });
  await sweepTrips(db, 't1', now);
  check('the record of when routes were asked for goes once its visit’s day has', !(await db.doc(`${T}/private/guide_old`).get()).exists && (await db.doc(`${T}/private/guide_a1`).get()).exists);

  console.log('Wired in');
  const route2 = read('src/app/api/checkins/route.ts'); const map = read('src/app/api/trip-map/route.ts');
  const gd = read('src/components/visit/Guide.tsx'); const dir = read('src/components/visit/Directions.tsx'); const day = read('src/components/booking/DayOfView.tsx'); const st = read('src/components/visit/ShareTrip.tsx');
  check('the check-in route answers directions with the visit link’s own code, outside the kiosk’s limit, keeping nothing', /if \(body\.trip === undefined && body\.guide === undefined && body\.arrival === undefined\) \{/.test(route2)
    && route2.indexOf('if (body.guide !== undefined)') > route2.indexOf("appt.checkInToken !== token") && /const r = await guideRoute\(db, tenantId, tn, apptId, appt, \{ lat: Number\(g\.lat\), lng: Number\(g\.lng\) \}\);/.test(route2));
  check('the close-up of a turn: only one the server signed with a route, on the visit’s day, within the hour’s limit, kept 10 minutes', /if \(q\.get\('guide'\) === '1'\)/.test(map)
    && /if \(!turnPicKeyOk\(tenantId, apptId, c, b, path, q\.get\('e'\), q\.get\('k'\)\)\) return none\(403\);/.test(map) && /if \(!a \|\| !guideOpen\(a, Date\.now\(\)\)\) return none\(410\);/.test(map)
    && /!\(await claimTurnPic\(db, tenantId, apptId\)\)\) return none\(429\);/.test(map) && /keepMs = 10 \* 60 \* 1000;/.test(map));
  check('Directions offers it first (“Guide me from this page”), the maps apps after', /<VisitButton onClick=\{onGuide\}>Guide me from this page<\/VisitButton>/.test(dir) && /\{onGuide \? 'Or open them in:' : 'Open directions in:'\}/.test(dir)
    && /onGuide=\{trip && here\?\.to \? \(\) => \{ primeVoice\(\); setGuiding\(true\); \} : undefined\}/.test(day));
  check('the visit page opens it with I’m here, or who to tell', /\{guiding && trip && <Guide ids=\{trip\}/.test(day) && /onHere=\{selfCheckIn \? arrive : undefined\}/.test(day) && /'Please check in at the front desk\.'/.test(day));
  check('off the route: a new route after two readings, waiting longer each time one didn’t help, not while they haven’t moved, none once the hour’s limit is reached; “New route” only when it changed',
    /const REROUTE_GAPS = \[6500, 15000, 30000, 60000\];/.test(gd) && /if \(offCount\.current >= 2 && moved && !noMore\.current && Date\.now\(\) - lastAsk\.current >= gap\) \{ tries\.current\+\+; void ask\(p, true\); \}/.test(gd)
    && /const moved = !askedAt\.current \|\| meters\(p, askedAt\.current\) >= 40;/.test(gd) && /if \(\+\+onCount\.current >= 3\) tries\.current = 0;/.test(gd) && /if \(d\?\.why === 'hourly'\) noMore\.current = true;/.test(gd) && /\.\.\.\(r\.why \? \{ why: r\.why \} : \{\}\)/.test(route2) && /if \(off && changed\) speak\('New route\.'\);/.test(gd));
  check('…what’s said is queued, never cut off; the screen lock asked for once at a time', !/speechSynthesis\.cancel\(\); window\.speechSynthesis\.speak/.test(gd) && /if \(awake\.current \|\| awaking\.current \|\|/.test(gd));
  check('the phone follows by itself, each line said once, the screen on, back closes it', /void ask\(p, true\)/.test(gd) && /voiceDue\(rt\.steps, pr\.step, pr\.toTurnM, said\.current\)/.test(gd)
    && /wakeLock\.request\('screen'\)/.test(gd) && /window\.history\.pushState\(\{ \.\.\.\(window\.history\.state \|\| \{\}\), guide: true \}, ''\)/.test(gd) && /if \(e\.key === 'Escape'\)/.test(gd));
  check('voice: started on the tap (a phone needs one), on or off remembered on this phone', /export function primeVoice\(\)/.test(gd) && /localStorage\.setItem\(VOICE_KEY, v \? 'on' : 'off'\)/.test(gd) && /aria-pressed=\{voice\}/.test(gd));
  check('there: “You’re here”, where to park and the way in; said plainly what the business sees', /You’re here/.test(gd) && /When you get here/.test(gd) && /doesn’t see where you are unless you share your trip\./.test(gd) && /Keep your eyes on the road/.test(gd));
  check('a trip shared from another phone or app: one tap shares from here, the other stops', /setElsewhere\(active && \(state === 'live' \|\| state === 'stale'\) && trip\?\.source === 'device' && !watching && !kept\(\)\)/.test(st)
    && /onClick=\{\(\) => \{ setElsewhere\(false\); start\(trip\?\.shares === 'eta', undefined, true\); \}\}>Share from here<\/VisitButton>/.test(st) && /Shared from another phone or app/.test(st)
    && /\.\.\.\(takeover \? \{ takeover: true \} : \{\}\)/.test(st) && /takeover: tr\?\.takeover === true \}/.test(route2));
  // Taking over, end to end.
  await db.doc(`${T}/appointments/s1`).set({ clientName: 'Mia Lee', status: 'confirmed', startTime: '2026-12-21T15:30:00.000Z', checkInToken: 'tokS' });
  const sa = async (id: string) => (await db.doc(`${T}/appointments/${id}`).get()).data();
  const fx: any = async () => ({ ok: true, json: async () => ({ code: 'Ok', routes: [{ duration: 600, distance: 5000, geometry: 'abc' }] }) });
  const devR = (share: string, start: boolean, takeover = false) => ({ point: { lat: 40.05, lng: -75.05 }, source: 'device' as const, share, start, acc: 10, ...(takeover ? { takeover: true } : {}) });
  await updateTrip(db, 't1', tenant, 's1', await sa('s1'), devR('phoneAAAA1', true), { now, fetcher: fx });
  const noT: any = await updateTrip(db, 't1', tenant, 's1', await sa('s1'), devR('phoneBBBB1', true), { now: now + 5000, fetcher: fx });
  const yesT: any = await updateTrip(db, 't1', tenant, 's1', await sa('s1'), devR('phoneBBBB1', true, true), { now: now + 6000, fetcher: fx });
  const again: any = await updateTrip(db, 't1', tenant, 's1', await sa('s1'), devR('phoneCCCC1', true, true), { now: now + 12000, fetcher: fx });
  const oldPhone: any = await updateTrip(db, 't1', tenant, 's1', await sa('s1'), devR('phoneAAAA1', false), { now: now + 30000, fetcher: fx });
  check('“Share from here” takes over at once (no 20-second wait, no tap again); the other phone stops; once a minute at most', noT.status === 429 && yesT.ok && !yesT.ended && oldPhone.ended === true && again.status === 429, [noT.status, yesT.ok, oldPhone.ended, again.status]);

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// Checks the front desk's arrivals (the visit link brief, part 6; lib/arrivals, lib/arrivals-server, api/desk/arrivals,
// components/pos/desk/Arrivals):
//  - one reading of how each guest is arriving (here, a new time waiting, on the way by road, told us, marked a spot,
//    running late, early), with the estimate kept apart from the booked time
//  - who sees what: the desk (every visit) or a provider's own; a renter's visit never on the business's desk
//  - a guest's spot only for a visit shown, only while they share it, never in the list's words; the map is fitted to
//    the business and every guest on it, each numbered the same as the list
//  - the map service's state for the owner, with the reason ("travel time isn't available")
//  - the desk's Arrivals tab: list or map (remembered on this device), filters, details with Open visit, Call and Text
//  - the planner (part 7): each card says it the same way, the visit's page has the details and the map of their trip
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/arrivals.verify.ts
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
  const seen: string[] = [];
  (globalThis as any).fetch = async (url: string) => { seen.push(String(url)); return { ok: true, status: 200, json: async () => ({ code: 'Ok', routes: [] }) }; };
  const { arrivalOf, arrivalMatches, versusWords, sourceWords, arrivalCardText, arrivalDetails, onTrip } = await import('../../src/lib/arrivals');
  const { arrivalsFor, arrivalsPictureUrl } = await import('../../src/lib/arrivals-server');
  const { mapsHealth } = await import('../../src/lib/trip-server');
  const { fitView, pixelOf } = await import('../../src/lib/trip');
  const at = (hm: string) => `2026-12-21T${hm}:00.000Z`; const now = Date.parse(at('09:40'));
  const clock = (v: number) => new Date(v).toISOString().slice(11, 16);
  const trip = (o: any) => ({ status: 'sharing', source: 'device', at: new Date(now - 30000).toISOString(), ...o });

  console.log('How each guest is arriving');
  const a = (o: any) => arrivalOf({ startTime: at('10:00'), status: 'confirmed', ...o }, now, clock);
  check('checked in: here; started: started', a({ checkInStatus: 'arrived' }).state === 'here' && a({ status: 'servicing' }).chip === 'Started');
  check('a new time waiting for their answer, and their yes waiting for the team', a({ providerDelay: { newStartAt: at('10:20') } }).chip === 'New time 10:20 waiting for their answer' && a({ providerDelay: { newStartAt: at('10:20'), reply: 'keep', confirming: true } }).state === 'confirming');
  const onTime = a({ clientTrip: trip({ etaAt: at('09:55'), distanceM: 6900 }) });
  check('on the way by road, arriving before the booked time: on the way, minutes away, miles, and live', onTime.state === 'early' && onTime.minutesAway === 15 && onTime.distance === '4.3 miles' && onTime.live === true && onTime.vsStart === -5, onTime);
  const late = a({ clientTrip: trip({ etaAt: at('10:12') }) });
  check('…an estimate after the booked time: running about 12 minutes late (the booked time itself never changes)', late.state === 'late' && late.chip === 'Running about 12 minutes late' && versusWords(late, Date.parse(at('10:00')), clock) === 'Arriving about 10:12, 12 minutes after their 10:00 booking');
  const told = a({ clientTrip: trip({ source: 'manual', etaAt: at('10:00'), landmark: 'near the mall' }) });
  check('what they told us is “told”, never shown as a live location', told.state === 'told' && told.live === false && sourceWords(told, now)!.startsWith('Told us'));
  check('their own “running late” report', a({ checkInStatus: 'running_late', lateTimeMinutes: 10 }).chip === 'Running 10 minutes late' && a({ checkInStatus: 'running_late', lateTimeMinutes: 10 }).source === 'late_report');
  check('“I’m on my way” with no trip: on the way, no time made up', a({ checkInStatus: 'on_my_way' }).state === 'on_the_way' && a({ checkInStatus: 'on_my_way' }).etaMs === null);
  check('a trip gone quiet for 15 minutes no longer counts', a({ clientTrip: trip({ at: new Date(now - 16 * 60000).toISOString(), etaAt: at('09:50') }) }).state === 'none');
  check('filters: on the way takes early, late, told and plain on the way; not heard takes the rest', arrivalMatches(onTime, 'on_the_way') && arrivalMatches(late, 'on_the_way') && arrivalMatches(a({ checkInStatus: 'on_my_way' }), 'on_the_way') && arrivalMatches(late, 'late') && !arrivalMatches(late, 'on_time') && arrivalMatches(onTime, 'on_time') && arrivalMatches(a({}), 'not_heard') && !arrivalMatches(a({}), 'here'));

  console.log('On the planner');
  check('a card’s few words: on the way or running late, with the estimate’s time', arrivalCardText(onTime, clock) === 'On the way, about 09:55' && arrivalCardText(late, clock) === 'Running late, about 10:12' && arrivalCardText(a({ checkInStatus: 'arrived' }), clock) === null);
  check('…only for a trip (their own “running late” keeps its own words)', onTrip(told) && onTrip(onTime) && !onTrip(a({ checkInStatus: 'running_late', lateTimeMinutes: 10 })) && !onTrip(a({ checkInStatus: 'on_my_way' })));
  check('the details, a line each: against the booked time, how far, how we know', arrivalDetails(onTime, Date.parse(at('10:00')), now, clock).join('|') === 'Arriving about 09:55, 5 minutes before their 10:00 booking|15 minutes away, 4.3 miles by road|Sharing their location, updated just now', arrivalDetails(onTime, Date.parse(at('10:00')), now, clock));

  console.log('Who sees what');
  const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', studioLocation: { lat: 40.0, lng: -75.0 }, referrals: { arrival: 'Park behind the building' } });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'provider' });
  await db.doc(`${T}/staff/s2`).set({ name: 'Kim Vo', role: 'provider' });
  await db.doc(`${T}/staff/r1`).set({ name: 'Rosa Lee', role: 'renter' });
  await db.doc(`${T}/clients/c1`).set({ phone: '+15550100' });
  const ap = (id: string, o: any) => db.doc(`${T}/appointments/${id}`).set({ status: 'confirmed', startTime: at('10:00'), endTime: at('11:00'), ...o });
  await ap('v1', { clientName: 'Ana Ruiz', clientId: 'c1', staffId: 's1', clientTrip: trip({ etaAt: at('09:55'), distanceM: 6900 }), requirements: [{ id: 'f', label: 'Health form', required: true, type: 'form', status: 'pending' }] });
  await ap('v2', { clientName: 'Bea Cruz', staffId: 's2', startTime: at('10:30'), endTime: at('11:30'), clientTrip: trip({ source: 'pin', etaAt: at('10:20') }) });
  await ap('v3', { clientName: 'Dee Park', staffId: 's2', startTime: at('11:00'), endTime: at('12:00'), clientTrip: trip({ source: 'manual', etaAt: at('11:00') }) });
  await ap('v4', { clientName: 'Hana Kim', staffId: 'r1', isRenterBooking: true });
  await ap('v5', { clientName: 'Lena Cho', staffId: 's1', status: 'cancelled' });
  await ap('v6', { clientName: 'Kai Lee', staffId: 's1', startTime: at('07:00'), endTime: at('08:00') });
  await ap('v7', { clientName: 'Jo', staffId: 's1', startTime: '2026-12-22T10:00:00.000Z', endTime: '2026-12-22T11:00:00.000Z' });
  await db.doc(`${T}/private/trip_v1`).set({ kind: 'trip', point: { lat: 40.05, lng: -75.05 }, share: 'shareAAAA1' });
  await db.doc(`${T}/private/trip_v2`).set({ kind: 'trip', point: { lat: 39.98, lng: -74.97 } });
  await db.doc(`${T}/private/trip_v3`).set({ kind: 'trip', point: { lat: 41, lng: -76 } });
  const desk: any = { staffId: 'd1', name: 'Desk', role: 'front_desk', isManager: false, isOwner: false, caps: ['bookings.all'] };
  const own: any = { staffId: 's2', name: 'Kim Vo', role: 'provider', isManager: false, isOwner: false, caps: ['bookings.own'] };
  const owner: any = { staffId: 'o1', name: 'Owner', role: 'owner', isManager: true, isOwner: true, caps: [] };
  const all = await arrivalsFor(db, 't1', desk, { now });
  const ids = all.rows.map((r) => r.id);
  check('the desk sees today’s visits still to come, in order; not a renter’s, a canceled one, one already over or tomorrow’s', ids.join() === 'v1,v2,v3', ids);
  const mine = await arrivalsFor(db, 't1', own, { now });
  check('a provider sees only their own visits (and only themselves to filter by)', mine.rows.map((r) => r.id).join() === 'v2,v3' && mine.providers.map((p) => p.id).join() === 's2' && !mine.seesAll);
  check('…the renter is never in the desk’s provider list', !all.providers.some((p) => p.id === 'r1'));
  const v1 = all.rows[0];
  check('details: the service time, their provider, forms still to finish, the business’s arrival note, their phone', v1.provider?.name === 'Mia Lee' && v1.forms.join() === 'Health form' && v1.arrivalNote === 'Park behind the building' && v1.phone === '+15550100');
  check('…the arrival note is the visit link’s own getting-here words when the business has them (Booking page, Visit us)', await (async () => { const t0 = (await db.doc(T).get()).data(); await db.doc(T).set({ bookingPageSettings: { studio: { visit: { parking: 'Free lot on Pine St.\nBehind the bank', entrance: 'Side door' } } } }, { merge: true }); const r = await arrivalsFor(db, 't1', desk, { now }); await db.doc(T).set(t0); return r.rows[0].arrivalNote === 'Free lot on Pine St. Behind the bank. Side door'; })(), 'note');

  console.log('The map');
  check('a spot only for a guest sharing their phone or a marked spot (not what they told us), numbered as in the list', all.rows[0].n === 1 && all.rows[1].n === 2 && all.rows[2].n === null && all.rows[2].point === null && all.map?.marks.length === 2);
  check('…the spots never in the arrival’s words', !/40\.05|75\.05|39\.98/.test(JSON.stringify(all.rows.map((r) => r.arrival))));
  const fit = fitView([{ lat: 40, lng: -75 }, { lat: 40.05, lng: -75.05 }, { lat: 39.98, lng: -74.97 }], 640, 400, 56, 15);
  const inside = (p: { x: number; y: number }) => p.x >= 0 && p.x <= 640 && p.y >= 0 && p.y <= 400;
  check('…fitted so the business and every guest are on the picture', all.map!.zoom === fit.zoom && all.map!.homes.length === 1 && all.map!.homes.every(inside) && all.map!.marks.every(inside), all.map);
  check('…and the marker sits where its guest is drawn (to the whole point)', Math.abs(all.map!.marks[0].x - pixelOf(fit.center, fit.zoom, 640, 400, { lat: 40.05, lng: -75.05 }).x) <= 0.5 && Number.isInteger(all.map!.marks[0].x));
  check('the view the screen has is kept while everyone still fits it well (no new picture for a guest moving a little)', await (async () => {
    const keep = { center: { lat: fit.center.lat + 0.004, lng: fit.center.lng - 0.004 }, zoom: fit.zoom };
    const r = await arrivalsFor(db, 't1', desk, { now, keep });
    const far = await arrivalsFor(db, 't1', desk, { now, keep: { center: { lat: fit.center.lat + 0.2, lng: fit.center.lng }, zoom: fit.zoom } });
    const out = await arrivalsFor(db, 't1', desk, { now, keep: { center: fit.center, zoom: fit.zoom - 2 } });
    const odd = await arrivalsFor(db, 't1', desk, { now, keep: { center: { lat: String(fit.center.lat), lng: fit.center.lng }, zoom: fit.zoom } as any });
    return r.map!.center.lat === keep.center.lat && r.map!.center.lng === keep.center.lng && r.map!.zoom === fit.zoom && r.map!.marks.every(inside)
      && far.map!.center.lat === fit.center.lat && out.map!.zoom === fit.zoom && odd.map!.center.lat === fit.center.lat;
  })());
  check('…and the picture asked for with that view draws that view', await (async () => {
    process.env.MAPBOX_TOKEN = 'test-token';
    const keep = { center: { lat: fit.center.lat + 0.004, lng: fit.center.lng - 0.004 }, zoom: fit.zoom };
    const u = String(await arrivalsPictureUrl(db, 't1', desk, now, undefined, now, keep)); delete process.env.MAPBOX_TOKEN;
    return u.includes(`/${keep.center.lng.toFixed(5)},${keep.center.lat.toFixed(5)},${keep.zoom},0/`);
  })());
  check('a stopped share leaves the map', await (async () => { await db.doc(`${T}/private/trip_v2`).set({ ended: true }, { merge: true }); const r = await arrivalsFor(db, 't1', desk, { now }); await db.doc(`${T}/private/trip_v2`).set({ ended: false }, { merge: true }); return r.rows[1].point === null && r.map?.marks.length === 1; })());
  const tweak = async (id: string, patch: any, priv?: any) => { const A = `${T}/appointments/${id}`; const P = `${T}/private/trip_${id}`; const a0 = (await db.doc(A).get()).data(); const p0 = (await db.doc(P).get()).data();
    await db.doc(A).set(patch, { merge: true }); if (priv) await db.doc(P).set(priv, { merge: true }); const r = await arrivalsFor(db, 't1', desk, { now }); await db.doc(A).set(a0); await db.doc(P).set(p0); return r; };
  check('numbered by who gets here first: Bea, now due first, is pin 1', await (async () => { const r = await tweak('v2', { clientTrip: trip({ source: 'pin', etaAt: at('09:50') }) }); return r.rows.find((x) => x.id === 'v2')!.n === 1 && r.rows.find((x) => x.id === 'v1')!.n === 2; })());
  check('a guest a minute away is at the door: in the row above the map, not on it, and not on the picture', await (async () => {
    process.env.MAPBOX_TOKEN = 'test-token';
    const A = `${T}/appointments/v1`; const a0 = (await db.doc(A).get()).data();
    await db.doc(A).set({ clientTrip: trip({ etaAt: at('09:41'), durationS: 60 }) }, { merge: true });
    const r = await arrivalsFor(db, 't1', desk, { now }); const u = String(await arrivalsPictureUrl(db, 't1', desk, now)); const own1 = String(await arrivalsPictureUrl(db, 't1', desk, now, 'v1'));
    await db.doc(A).set(a0); delete process.env.MAPBOX_TOKEN;
    const v1r = r.rows.find((x) => x.id === 'v1')!;
    return v1r.atDoor && v1r.n === 1 && r.door.join() === 'v1' && r.map!.marks.every((m) => m.id !== 'v1') && !/pin-s-/.test(u) && /pin-s-1\+/.test(own1);
  })());
  check('…but not from a countdown alone: an old reading whose estimate has nearly run out stays on the map', await (async () => { const r = await tweak('v1', { clientTrip: trip({ etaAt: at('09:41'), durationS: 720, at: new Date(now - 10 * 60000).toISOString() }) }); return !r.rows.find((x) => x.id === 'v1')!.atDoor && r.door.length === 0; })());
  check('…nor a spot they marked', await (async () => { const r = await tweak('v2', { clientTrip: trip({ source: 'pin', etaAt: at('09:41'), durationS: 60 }) }); return !r.rows.find((x) => x.id === 'v2')!.atDoor; })());
  check('…a spot whose sharing has run out by now isn’t drawn, even for a list worked out a moment earlier', await (async () => { const P = `${T}/private/trip_v1`; const p0 = (await db.doc(P).get()).data(); await db.doc(P).set({ endsAt: new Date(now + 60000).toISOString() }, { merge: true });
    const early = await arrivalsFor(db, 't1', desk, { now }); const late = await arrivalsFor(db, 't1', desk, { now, endedBy: now + 90000 }); await db.doc(P).set(p0);
    return !!early.rows.find((x) => x.id === 'v1')!.point && !late.rows.find((x) => x.id === 'v1')!.point; })());
  check('the picture is drawn for the same moment as the list (bounded), not on every refresh', /const when = Number\.isFinite\(asked\) && asked <= nowMs \+ 5000 && asked >= nowMs - 120000 \? asked : nowMs;/.test(read('src/app/api/desk/arrivals/route.ts')) && !/data\.at\}` : ''/.test(read('src/components/pos/desk/Arrivals.tsx')) && /arrivalsPictureUrl\(db, tenantId, w\.actor, when, only, nowMs, only \? null : keep\)/.test(read('src/app/api/desk/arrivals/route.ts')));
  check('checked in at the desk while still sharing: off the map', await (async () => { const r = await tweak('v1', { checkInStatus: 'arrived' }); return !r.rows.find((x) => x.id === 'v1')!.point && r.map?.marks.length === 1; })());
  check('sharing run out (their page closed): off the map, though the sweep hasn’t been yet', await (async () => { const r = await tweak('v2', { clientTrip: trip({ source: 'pin', etaAt: at('10:20'), endsAt: at('09:35') }) }, { endsAt: at('09:35') }); return !r.rows.find((x) => x.id === 'v2')!.point; })());
  check('…or the private spot itself has run out', await (async () => { const r = await tweak('v2', {}, { endsAt: at('09:39') }); return !r.rows.find((x) => x.id === 'v2')!.point; })());
  check('a renter’s visit marked any way (renter id, or a renter provider id with no staff record) stays off the desk', await (async () => { const r = await tweak('v1', { renterId: 'r9' }); const r2 = await tweak('v2', { renterProviderId: 'gone1' }); return !r.rows.some((x) => x.id === 'v1') && !r2.rows.some((x) => x.id === 'v2'); })());
  check('two locations: each guest drawn with the place they’re coming to, both pins on the picture', await (async () => {
    const T2 = 'tenants/t2'; await db.doc(T2).set({ name: 'Juniper Nails', timezone: 'UTC' });
    await db.doc(`${T2}/locations/L1`).set({ name: 'Pine St', coordinates: { lat: 40.0, lng: -75.0 } }); await db.doc(`${T2}/locations/L2`).set({ name: 'Oak Ave', coordinates: { lat: 39.9, lng: -74.9 } });
    await db.doc(`${T2}/appointments/w1`).set({ clientName: 'Ana Ruiz', staffId: 's1', status: 'confirmed', startTime: at('10:00'), endTime: at('11:00'), locationId: 'L1', clientTrip: trip({ etaAt: at('09:55') }) });
    await db.doc(`${T2}/appointments/w2`).set({ clientName: 'Bea Cruz', staffId: 's1', status: 'confirmed', startTime: at('10:00'), endTime: at('11:00'), locationId: 'L2', clientTrip: trip({ etaAt: at('09:55') }) });
    await db.doc(`${T2}/private/trip_w1`).set({ kind: 'trip', point: { lat: 40.03, lng: -75.03 } }); await db.doc(`${T2}/private/trip_w2`).set({ kind: 'trip', point: { lat: 39.93, lng: -74.93 } });
    process.env.MAPBOX_TOKEN = 'test-token';
    const r = await arrivalsFor(db, 't2', desk, { now }); const u = String(await arrivalsPictureUrl(db, 't2', desk, now)); const one2 = String(await arrivalsPictureUrl(db, 't2', desk, now, 'w2'));
    delete process.env.MAPBOX_TOKEN;
    const over = (x: string) => x.split('/static/')[1]?.split('/')[0] || '';
    return r.map?.homes.length === 2 && /pin-l\+16171a\(-75\.00000,40\.00000\)/.test(over(u)) && /pin-l\+16171a\(-74\.90000,39\.90000\)/.test(over(u)) && /pin-l\+16171a\(-74\.90000,39\.90000\)/.test(over(one2)) && !/-75\.00000,40\.00000/.test(over(one2));
  })());
  check('a provider’s map has only their own guests', mine.map?.marks.length === 1 && mine.map.marks[0].id === 'v2');
  delete process.env.MAPBOX_TOKEN;
  check('no map key: no picture (and nothing asked of the map service)', (await arrivalsPictureUrl(db, 't1', desk, now)) === null);
  process.env.MAPBOX_TOKEN = 'test-token';
  const url = String(await arrivalsPictureUrl(db, 't1', desk, now));
  check('the picture: the business’s pin at the fitted view; the guests aren’t in it (the desk draws them, with their photos, over it), so no guest’s spot or face goes to the map service as a pin', /pin-l\+16171a\(-75\.00000,40\.00000\)/.test(url) && !/pin-s-/.test(url) && !/40\.05000|75\.05000/.test(url) && url.includes(`,${fit.zoom},0/640x400@2x`), url);

  const one = String(await arrivalsPictureUrl(db, 't1', desk, now, 'v2'));
  check('the visit’s own page: just that guest and the business, fitted to the two', /pin-s-2\+/.test(one) && !/pin-s-1\+/.test(one) && /pin-l\+16171a/.test(one) && one.includes(`,${fitView([{ lat: 40, lng: -75 }, { lat: 39.98, lng: -74.97 }], 640, 400, 56, 15).zoom},0/`), one);
  check('…never for a visit the person asking doesn’t see', (await arrivalsPictureUrl(db, 't1', own, now, 'v1')) === null && (await arrivalsPictureUrl(db, 't1', desk, now, 'v3')) === null);

  console.log('The map service, for the owner');
  delete process.env.MAPBOX_TOKEN;
  const none = await mapsHealth({ now });
  check('no key: says so, and where it goes', none.on === false && /MAPBOX_TOKEN/.test(none.why!) && /redeploy/.test(none.why!));
  process.env.MAPBOX_TOKEN = 'test-token';
  const said = async (status: number) => mapsHealth({ now, fetcher: (async () => ({ ok: status === 200, status })) as any });
  check('a key turned down: not valid (401), limited to web addresses (403), busy (429)', /isn’t valid/.test((await said(401)).why!) && /web addresses/.test((await said(403)).why!) && /too many/.test((await said(429)).why!) && (await said(200)).on === true);
  check('…its own request never carries anything about a guest', (await (async () => { const urls: string[] = []; await mapsHealth({ now, fetcher: (async (u: string) => { urls.push(u); return { ok: true, status: 200 }; }) as any }); return urls.every((u) => !/40\.05|75\.05/.test(u)); })()));
  const ownerView = await arrivalsFor(db, 't1', owner, { now });
  const manager: any = { ...desk, staffId: 'm1', isManager: true };
  check('only the owner (who can fix it) gets the map service’s state', !!ownerView.maps && all.maps === null && mine.maps === null && (await arrivalsFor(db, 't1', manager, { now })).maps === null);

  console.log('The desk');
  const ui = read('src/components/pos/desk/Arrivals.tsx'); const pos = read('src/components/pos/desk/DeskPOS.tsx'); const route = read('src/app/api/desk/arrivals/route.ts');
  check('the Front desk has an Arrivals tab beside Now and Coming up, counting who’s on the way', /\['arrivals', arrivingN \? `Arrivals, \$\{arrivingN\}` : 'Arrivals'\]/.test(pos) && /deskTab === 'arrivals' \? <Arrivals /.test(pos));
  check('…list or map, remembered on this device; filters by provider, location and how they’re arriving', /cf_desk_arrivals_view/.test(ui) && /aria-label="Provider"/.test(ui) && /aria-label="Location"/.test(ui) && /\['late', 'Running late'\]/.test(ui) && /\['not_heard', 'Not heard from'\]/.test(ui));
  check('…markers you can tap (44 points wide, 48 tall), each opening the same details as the list', /className="absolute flex h-12 w-11 flex-col items-center"/.test(ui) && /setOpen\(open === m\.id \? null : m\.id\)/.test(ui));
  check('…the map picture only while the map shows, one kept at a time and let go when done', /const picKey = view === 'map' && data\?\.map/.test(ui) && /URL\.revokeObjectURL\(picRef\.current\)/.test(ui) && /React\.useEffect\(\(\) => \(\) => \{ if \(picRef\.current\)/.test(ui));
  check('each guest on the map is their photo (or initials), ringed in how they’re arriving and numbered, with when they’ll arrive on hover or focus', /<Face r=\{r\} size=\{40\} \/>/.test(ui) && /onMouseEnter=\{\(\) => showTip\(m\.id\)\}/.test(ui) && /onFocus=\{\(\) => showTip\(m\.id\)\}/.test(ui) && /role="tooltip"/.test(ui) && /Arriving about \{clock\(r\.arrival\.etaMs\)\}/.test(ui));
  check('…the picture is fetched again only when the view changes, not when a guest moves', /const picKey = view === 'map' && data\?\.map \? `\$\{data\.map\.zoom\}\|/.test(ui) && !/m\.x\}:\$\{m\.y\}/.test(ui));
  check('…the time card stays while the pointer moves onto it, and Escape closes it', /className="teach-fade pointer-events-auto w-max max-w-full rounded-2xl px-3 py-2 text-\[12\.5px\] leading-snug" onMouseEnter=\{\(\) => showTip\(m\.id\)\} onMouseLeave=\{\(\) => hideTip\(m\.id\)\}/.test(ui) && /e\.key === 'Escape' && tip === m\.id/.test(ui) && /document\.addEventListener\('keydown', esc\)/.test(ui));
  check('…markers and their card aren’t cut off at the map’s edge (only the picture is clipped), the card above or below by the room on screen and lined up with the marker’s edge', /<div ref=\{boxRef\} className="relative rounded-3xl"/.test(ui) && /<div className="absolute inset-0 overflow-hidden rounded-3xl"/.test(ui) && /const below = above < 110 && under > above;/.test(ui) && /const x = Math\.max\(0, Math\.min\(box\.w - cw, left \? mx - 22 : mx \+ 22 - cw\)\);/.test(ui));
  check('…a client’s photo is loaded without telling its host which page asked', /<img src=\{r\.photo\} alt="" referrerPolicy="no-referrer"/.test(ui));
  check('…the screen sends back the view it has, for the list and the picture alike', /payPost\('\/api\/desk\/arrivals', \{ tenantId, keep: keepRef\.current \}\)/.test(ui) && /picture: true, at: dataAt\.current, keep: keepRef\.current/.test(ui));
  check('…their photo comes only from their own client record, a web address', /if \(\/\^https:\\\/\\\/\\S\+\$\/\.test\(pic\)/.test(read('src/lib/arrivals-server.ts')));
  check('…each filter says how many it holds (within the provider and location picked)', /\{data \? `\$\{l\}, \$\{counts\[k\]\}` : l\}/.test(ui) && /const picked = \(data\?\.rows \|\| \[\]\)\.filter\(\(r\) => \(!who \|\| r\.provider\?\.id === who\) && \(!where \|\| r\.locationId === where\)\);/.test(ui));
  check('…who’s at the door, a tap each (44 points), opening their details', /aria-label="At the door"/.test(ui) && /className="inline-flex h-11 items-center gap-2 rounded-full/.test(ui) && /onClick=\{\(\) => setOpen\(open === r\.id \? null : r\.id\)\}/.test(ui));
  check('…filter chips are 44 points tall', /className="h-11 shrink-0 whitespace-nowrap rounded-full/.test(ui) && !/className="h-9 shrink-0 whitespace-nowrap/.test(ui));
  check('…details: Open visit, Call and Text from this phone; an estimate is called one', /Open visit/.test(ui) && /href=\{`tel:/.test(ui) && /href=\{`sms:/.test(ui) && /\(an estimate\)/.test(ui));
  check('…the owner sees why the map is off', /data\?\.maps && !data\.maps\.on/.test(ui));
  check('…the screen gets where to put each marker, never the guest’s spot itself', /rows: ans\.rows\.map\(\(\{ point, \.\.\.r \}\) => r\)/.test(route) && !/\.point\b/.test(ui));
  check('the route checks who’s asking and fetches the picture itself (its key stays on the server)', /verifyStaffActor|requestActor/.test(route) && /arrivalsPictureUrl/.test(route) && !/MAPBOX_TOKEN/.test(ui));
  const card = read('src/components/planner/AppointmentCard.tsx'); const next = read('src/components/planner/VisitNext.tsx'); const agenda = read('src/components/planner/AgendaView.tsx'); const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('planner cards say it the same way, with the details on hover', /arrivalOf\(appointment, nowMs, hmOf\)/.test(card) && /\{ Icon: Car, text: arrText, hint: arrHint \}/.test(card) && /title=\{c\.hint\}/.test(card) && !/etaMin/.test(card));
  check('…a renter’s guest’s trip stays the renter’s on the host’s planner', /!\(isRenterVisit\(appointment, \(staff \|\| \[\]\)\.find/.test(card) && /arrivalShown\(arr\) && !isRenterVisit\(appointment, prov\)/.test(next) && /arrivalShown\(r\) && !isRenterVisit\(a, staffMember\)/.test(agenda) && /formDefs, everyone\.find\(\(x: any\) => x\.id === a\.staffId\)\)/.test(agenda) && /formDefs, everyone\.find\(\(x: any\) => x\.id === now\.staffId\)\)/.test(read('src/components/planner/NowFirst.tsx')) && /formDefs, \(staff \|\| \[\]\)\.find/.test(read('src/components/planner/VisitPanel.tsx')));
  check('…the visit page’s map: cleared when the visit changes or the picture fails, let go when done', /React\.useEffect\(\(\) => \{ show\(null\); \}, \[tenantId, id\]\)/.test(next) && /if \(!r\?\.ok\) \{ show\(null\); return; \}/.test(next) && /’s trip to you/.test(next));
  check('…the visit’s page: the details, and the map of their trip while they share it', /tripLines\.map/.test(next) && /picture: true, id \}/.test(next) && /tenantId=\{tenantId\} appointment=\{appointment\}/.test(read('src/components/planner/AppointmentDetailsSheet.tsx')) && !/etaMin/.test(next));
  check('…the agenda and the team’s portal too', /arrivalCardText\(r, /.test(agenda) && !/etaMin/.test(agenda) && /arrivalOf\(apt, /.test(portal) && !/clientTrip\?\.etaMin/.test(portal));
  check('no other guest’s name on a client screen: the arrivals are on staff screens only', !/Arrivals/.test(read('src/components/booking/DayOfView.tsx')));
  check('nothing hard-coded for one kind of business', !/salon|stylist|booth|chair|studio|nail/i.test(ui.replace(/^\/\/.*$/gm, '')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

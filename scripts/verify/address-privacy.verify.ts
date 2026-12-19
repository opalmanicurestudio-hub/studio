// Checks keeping a place private until close to the visit (for someone who works from home; lib/address-privacy,
// lib/visit-place, lib/public-business, api/visit-view, api/checkins, lib/guide-server, api/trip-map, lib/quick-send-server,
// the visit page, the booking page, Settings):
//  - the business's setting (always, once confirmed, shortly before), and a location's own, which wins for visits there
//  - while it's held: no street address, way-in words or photos on the public view or the visit page, only the area and
//    when; no map pictures, directions, trip sharing or "The way in"; telling us when they'll arrive still works
//  - once it's shared, everything is there as before; the team always sees everything
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/address-privacy.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = [];
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: true }; } };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const NOW = Date.parse('2026-12-21T15:00:00Z');
const at = (h: number) => new Date(NOW + h * 3600000).toISOString();

(async () => {
  process.env.MAPBOX_TOKEN = 'test-token'; process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  Date.now = () => NOW;
  const P = await import('../../src/lib/address-privacy');
  const { publicBusiness } = await import('../../src/lib/public-business');
  const { visitPlace, placeHeld } = await import('../../src/lib/visit-place');

  console.log('The setting');
  const home = { addressPolicy: { mode: 'before_event', offsetHours: 2, areaLabel: 'North Springfield' } };
  const pol = P.policyFor(home, null);
  check('shortly before: held five hours out, with the area and the moment it opens', (() => { const r: any = P.placeShown(pol, { status: 'confirmed', startTime: at(5) }, NOW);
    return !r.shown && r.when === '2 hours before your visit' && r.area === 'North Springfield' && r.opensAt === at(3); })());
  check('…shared inside the two hours; never before a visit is confirmed', P.placeShown(pol, { status: 'confirmed', startTime: at(1.5) }, NOW).shown
    && (P.placeShown(pol, { status: 'pending', startTime: at(1) }, NOW) as any).when === 'once your visit is confirmed');
  check('always: always shown', P.placeShown(P.policyFor({}, null), { status: 'pending', startTime: at(50) }, NOW).shown);
  const locPol = P.policyFor({}, { addressPolicy: { mode: 'before_event', offsetHours: 3 }, addressParts: { city: 'Riverton' } });
  check('a location’s own setting wins (someone who works from home), saying its town when it names no area', locPol.own && locPol.mode === 'before_event' && locPol.offsetHours === 3 && locPol.areaLabel === 'Riverton'
    && P.policyFor({ addressPolicy: { mode: 'on_confirm' } }, { addressPolicy: null }).mode === 'on_confirm');

  console.log('The public view');
  const t: any = { name: 'Juniper Nails', studioAddress: '12 Elm St, Springfield, IL', address: { line1: '12 Elm St', city: 'Springfield', state: 'IL', postalCode: '62701' },
    arrivalProfiles: { _all: { entrance: 'Side door by the garage' } }, bookingPageSettings: { studio: { visit: { parking: 'In my driveway' }, headline: 'Hi' } }, ...home };
  const pub = publicBusiness('t1', t);
  check('held: no street, no address line, no way-in words; the area and when instead', !pub.studioAddress && JSON.stringify(pub.address) === JSON.stringify({ city: 'Springfield', state: 'IL' }) && !pub.arrivalProfiles
    && !(pub.bookingPageSettings as any)?.studio?.visit && (pub.bookingPageSettings as any)?.studio?.headline === 'Hi' && JSON.stringify(pub.addressHeld) === JSON.stringify({ area: 'North Springfield', when: '2 hours before your visit' }), pub);
  const pubOpen = publicBusiness('t1', { ...t, addressPolicy: { mode: 'always' } });
  check('always: the address as before (getting-here details now go only with a visit link)', pubOpen.studioAddress === '12 Elm St, Springfield, IL' && (pubOpen.address as any).line1 === '12 Elm St' && !pubOpen.addressHeld && !pubOpen.arrivalProfiles);

  console.log('The visit');
  const T = 'tenants/t1';
  await db.doc(T).set({ ...t, studioLocation: { lat: 40, lng: -75 } });
  const vHeld: any = await visitPlace(db, 't1', { ...t }, { status: 'confirmed', startTime: at(5) }, NOW);
  check('five hours out: the place, held, with no address or pin', vHeld && vHeld.address === null && vHeld.at === null && vHeld.held?.when === '2 hours before your visit' && vHeld.held?.opensAt === at(3));
  const vOpen: any = await visitPlace(db, 't1', { ...t }, { status: 'confirmed', startTime: at(1) }, NOW + 1);
  check('…an hour out: the address, nothing held', vOpen.address === '12 Elm St, Springfield, IL' && !vOpen.held);
  await db.doc('tenants/t2').set({ name: 'Two Doors' });
  await db.doc('tenants/t2/locations/main').set({ name: 'Main', addressParts: { street: '1 Main St', city: 'Springfield' }, coordinates: { lat: 40, lng: -75 } });
  await db.doc('tenants/t2/locations/homeLoc').set({ name: 'Kim’s place', addressParts: { street: '9 Oak Ln', city: 'Riverton' }, coordinates: { lat: 40.1, lng: -75.1 }, addressPolicy: { mode: 'before_event', offsetHours: 2 } });
  const vMain: any = await visitPlace(db, 't2', { name: 'Two Doors' }, { status: 'confirmed', startTime: at(6), locationId: 'main' }, NOW + 2);
  const vHome: any = await visitPlace(db, 't2', { name: 'Two Doors' }, { status: 'confirmed', startTime: at(6), locationId: 'homeLoc' }, NOW + 3);
  check('a team member’s home as its own location: held there, while the main location is shown', vMain.address === '1 Main St, Springfield' && !vMain.held && vHome.address === null && vHome.at === null && vHome.held?.area === 'Riverton');
  check('no place on file but a setting that holds: still held (a pin alone is a place)', !!(await placeHeld(db, 't3', { addressPolicy: { mode: 'on_confirm' }, studioLocation: { lat: 1, lng: 1 } }, { status: 'pending', startTime: at(2) }, NOW)));

  console.log('What waits while it’s held');
  const { guideRoute } = await import('../../src/lib/guide-server');
  const appt: any = { clientName: 'Ana Ruiz', status: 'confirmed', startTime: at(5), checkInToken: 'tokA' };
  await db.doc(`${T}/appointments/a1`).set(appt);
  const g: any = await guideRoute(db, 't1', { ...t, studioLocation: { lat: 40, lng: -75 } }, 'a1', appt, { lat: 40.1, lng: -75.1 }, { now: NOW, fetcher: (async () => ({ ok: true, json: async () => ({}) })) as any });
  check('directions: open when the address does', g.status === 409 && g.error === 'Directions open 2 hours before your visit.', g);
  const { quickSend } = await import('../../src/lib/quick-send-server');
  await db.doc(`${T}/appointments/a2`).set({ ...appt, clientPhone: '+15125550148', startTime: at(4), staffId: 'p1' });
  const w: any = await quickSend(db, { tenantId: 't1', id: 'a2', kind: 'way_in', actor: { uid: 'd1', name: 'Jo' }, origin: 'https://app.example.com', preview: true });
  check('“The way in”: waits too, saying when', w.status === 409 && /isn’t shared yet: it goes 2 hours before their visit/.test(w.body.reason), w.body);
  const route = read('src/app/api/checkins/route.ts'); const map = read('src/app/api/trip-map/route.ts');
  check('sharing their trip or marking a spot: refused with when (telling us when they’ll arrive still works)', /const locating = !\(tr === null \|\| tr === 'stop' \|\| tr\?\.stop \|\| tr\?\.told\);/.test(route)
    && /if \(held\) return NextResponse\.json\(\{ ok: false, error: `Sharing your trip opens \$\{held\.when\}\. You can tell us when you’ll arrive instead\.`, held \}, \{ status: 409 \}\);/.test(route));
  check('map pictures: none while it’s held (the route, the map to mark a spot on, a turn’s close-up)', (map.match(/placeHeld\(db, tenantId, tenant, a\)\) return none\(403\);/g) || []).length === 3);
  const vv = read('src/app/api/visit-view/route.ts');
  check('the visit link’s getting-here details only once it’s shared', /const visitArrival = visitLocation\?\.held \? null : arrivalFor\(/.test(vv));

  console.log('On their pages');
  const page = read('src/app/check-in/[token]/page.tsx'); const shell = read('src/components/booking/VisitShell.tsx'); const st = read('src/components/visit/ShareTrip.tsx'); const book = read('src/components/booking/StudioBookingPage.tsx');
  check('the visit page: held, no address, details or pin, never the main address instead', /const arrival = held \? null : \(appointmentData as any\)\?\.visitArrival \|\|/.test(page) && /const address: string \| null = held \? null :/.test(page) && /to: !held && here\?\.address/.test(page));
  check('…Getting here says the area and when', /if \(here\?\.held\) return \(/.test(shell) && /The full address, the map and directions appear here \{here\.held\.when\}\./.test(shell));
  check('…sharing their trip: only “on my way” and about when, saying when the rest opens; no map to mark a spot on', /CHOICES\.filter\(\(c\) => !held \|\| c\.id === 'none'\)/.test(st) && /title=\{`Sharing your trip opens \$\{held\}`\}/.test(st) && /\{held \? null : !pickOpen \?/.test(st) && /if \(held \|\| !active/.test(st)
    && /held=\{here\?\.held\?\.when \|\| null\}/.test(read('src/components/booking/DayOfView.tsx')));
  check('the booking page: the area and when, no map links', /const addr = heldAddr \? '' : addressLine\(tenant\?\.address\);/.test(book) && /The full address is sent \{heldAddr\.when\}\./.test(book));

  console.log('Settings');
  const msgs = read('src/app/(app)/settings/messages/page.tsx'); const locs = read('src/components/settings/LocationsSettingsTab.tsx');
  check('Messages says everything it covers', /When guests may see your street address: in messages, on your booking page and on their visit page\./.test(msgs) && /Working from home\? Shortly before keeps it private until close to each visit\./.test(msgs));
  check('each location: its own setting (like the business, always, once confirmed, shortly before, with the area to say)', />Address privacy</.test(locs) && /\['inherit', 'Like the rest of your business'\], \['always', 'Always'\], \['on_confirm', 'Once their visit is confirmed'\], \['before_event', 'Shortly before their visit'\]/.test(locs)
    && /const pol = privDraft\.mode === 'inherit' \? null :/.test(locs) && /\{ addressPolicy: pol, updatedAt:/.test(locs) && /Address: \{privLine\(loc\)\}/.test(locs));

  check('with one location, its setting is the business’s too (booking page, messages, phone assistant)', /if \(pol && locations\.filter\(\(x: any\) => x\.isActive !== false\)\.length === 1 && \(l as any\)\.isActive !== false\) \{/.test(locs) && /fetch\('\/api\/message-settings'/.test(locs) && /With one location, this is also your business’s address setting \(Messages\)/.test(locs));
  const ref = read('src/lib/referrals-server.ts');
  check('a friend’s welcome page (from a shared referral link): the area and when, never the street', /const held = publicHeld\(tenant\);/.test(ref) && /held \? \[held\.area, `The full address is sent \$\{held\.when\}\.`\]/.test(ref));
  const { compileKnowledge } = await import('../../src/lib/voice/knowledge-compiler') as any;
  const vk = read('src/lib/voice/knowledge-compiler.ts');
  check('the phone assistant: the area, and never a street address to a caller', /const heldAddr = publicHeld\(tenant\);/.test(vk) && /Never give a street address to a caller\./.test(vk));
  void compileKnowledge;

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

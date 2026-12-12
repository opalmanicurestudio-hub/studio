// scripts/verify/walkin-party.verify.ts — THE KIOSK, MATCHED TO BOOKING (WK-02, and two at once from WK-04; round W2g).
// - Each guest's add-ons: the ones that go with their service (its own list, else any add-on), priced and timed.
// - Each guest asks for someone or anyone, with an honest wait; a guest on a different service is matched to someone
//   who does THAT service, and only a service nobody here can do goes to the desk.
// - One guest, two services at the same time: two linked places, each with its own service and provider, one person.
// - Their tickets, the desk and the visit carry the add-ons, so the time and the price are right.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-party.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const sent: any[] = [];
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: () => {} };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async () => {}, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => { sent.push(m); return { ok: m.channel === 'email' }; } });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: false }) };
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();
const kioskSrc = () => readFileSync('src/app/walk-in/[tenantId]/page.tsx', 'utf8');
const req = (body: any) => ({ json: async () => body, headers: { get: () => null }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } }) as any;

(async () => {
  const P = await import('../../src/lib/walkin-party');
  const NOW = Date.now(); const min = 60000;

  console.log('Add-ons, the way booking offers them');
  const gel = { id: 'gel', name: 'Gel manicure', duration: 45, price: 45, compatibleAddOnIds: ['art', 'removal'] };
  const pedi = { id: 'pedi', name: 'Pedicure', duration: 50, price: 55 };
  const cat = [gel, pedi, { id: 'art', name: 'Nail art', type: 'addon', duration: 15, price: 10 }, { id: 'removal', name: 'Gel removal', type: 'addon', duration: 10, price: 5 },
    { id: 'callus', name: 'Callus care', type: 'addon', duration: 10, price: 8 }, { id: 'old', name: 'Old extra', type: 'addon', isActive: false }, { id: 'desk', name: 'Desk only', type: 'addon', walkInEnabled: false }];
  check('a service with its own list offers just those; without one, any add-on that’s live and offered to walk-ins', P.addOnsFor(gel, cat).map((a) => a.id).join() === 'art,removal'
    && P.addOnsFor(pedi, cat).map((a) => a.id).join() === 'art,removal,callus');
  check('…what a guest picked is kept to those, each once', P.cleanAddOns(['art', 'callus', 'art', 'old', 'removal'], gel, cat).map((a) => a.id).join() === 'art,removal');
  check('…with the time, the price and the words a guest reads', P.seatMinutes(gel, P.cleanAddOns(['art', 'removal'], gel, cat)) === 70 && P.seatPrice(gel, P.cleanAddOns(['art'], gel, cat)) === 55
    && P.seatWords(gel, P.cleanAddOns(['art', 'removal'], gel, cat)) === 'Gel manicure with nail art and gel removal' && P.seatWords(gel, []) === 'Gel manicure' && P.seatMinutes({ name: 'x' }) === 30);

  console.log('Joining: each guest their own service, add-ons and person');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', walkInKiosk: { enabled: true }, publicOrigin: 'https://app.test', modules: { kiosk: true } });
  for (const [id, name, extra] of [['linh', 'Linh Tran', {}], ['vy', 'Vy Le', {}], ['thu', 'Thu Ho', { skillSet: ['acrylic'] }], ['kim', 'Kim Vo', {}]] as any[]) await db.doc(`${T}/staff/${id}`).set({ name, isActive: true, ...extra });
  for (const s of cat) await db.doc(`${T}/services/${s.id}`).set(s);
  await db.doc(`${T}/services/acr`).set({ id: 'acr', name: 'Acrylic full set', duration: 75, price: 70, requiredSkills: ['acrylic'] });
  await db.doc(`${T}/walkIns/busyVy`).set({ id: 'busyVy', status: 'servicing', staffId: 'vy', checkInTime: iso(NOW - 20 * min), serviceStartTime: iso(NOW - 10 * min), estimatedDuration: 45 });
  const W = await import('../../src/app/api/walkins/route');
  const res: any = await W.POST(req({ tenantId: 't1', action: 'join', name: 'Mai Tran', phone: '7135550148', email: 'mai@example.test', serviceId: 'gel', addOnIds: ['art', 'callus'], groupSize: 3,
    guests: [{ name: 'Rosa Lee', serviceId: 'acr', preferredStaffId: 'thu', waitForPreferred: true }, { name: 'Ana Ruiz', preferredStaffId: 'vy', waitForPreferred: true, addOnIds: ['removal'] },
      { sameGuest: true, serviceId: 'pedi', addOnIds: ['callus'] }] }));
  check('they’re in line', res.body?.ok === true && Array.isArray(res.body.guests) && res.body.guests.length === 4, res.body);
  const G = Object.fromEntries((res.body.guests || []).map((g: any) => [g.sameGuest ? 'mai2' : String(g.name).split(' ')[0].toLowerCase(), g]));
  const row = async (g: any) => ({ ...(await get(`${T}/walkIns/${g.walkInId}`)), id: g.walkInId });
  const mai = await row(G.mai), rosa = await row(G.rosa), ana = await row(G.ana), mai2 = await row(G.mai2);
  check('Mai’s nail art is on her place (the callus care doesn’t go with a gel manicure), timed into her visit', JSON.stringify(mai.addOnIds) === '["art"]' && JSON.stringify(mai.serviceIds) === '["gel","art"]' && mai.estimatedDuration === 60
    && G.mai.serviceWords === 'Gel manicure with nail art', mai);
  const visit = await get(`${T}/appointments/apt-walkin-${G.mai.walkInId}`);
  check('…and on her visit, so checkout prices it', JSON.stringify(visit?.addOnIds) === '["art"]', visit);
  check('Rosa, on an acrylic set, goes to Thu, who does acrylics and who she asked for; not to the desk', rosa.staffId === 'thu' && rosa.isRequested === true && rosa.needsFrontDesk === false && rosa.requestedStaffId === 'thu', rosa);
  check('Ana asked for Vy, who’s with a client: she waits for Vy, with Vy’s own wait, and her gel removal', ana.waitingForRequested === true && ana.staffId === 'vy' && ana.requestedStaffId === 'vy' && JSON.stringify(ana.addOnIds) === '["removal"]'
    && G.ana.waitingFor === 'Vy' && G.ana.estWaitMin > 0, { ana, g: G.ana });
  check('Mai’s pedicure at the same time: a second place for her, linked, her record, no second message', mai2.sameGuestAs === G.mai.walkInId && mai2.clientId === mai.clientId && mai2.customerName === 'Mai Tran'
    && !mai2.phone && !mai2.email && mai2.groupId === mai.groupId && JSON.stringify(mai2.addOnIds) === '["callus"]' && mai2.estimatedDuration === 60, mai2);
  check('…the party is three people, not four', res.body.partySize === 3 && mai.groupSize === 3);
  check('…the first message goes to Mai once, not twice', sent.filter((x) => x.to === 'mai@example.test').length === 1, sent.map((x) => x.to));

  console.log('Her second service is on her own link');
  const GS = await import('../../src/lib/walkin-guest-server');
  await db.doc(`appointmentCheckIns/${G.mai.checkInToken}`).set({ id: G.mai.walkInId, walkInId: G.mai.walkInId, tenantId: 't1', isWalkIn: true });
  const gm: any = await GS.walkInOfToken(db, G.mai.checkInToken);
  let v: any = await GS.guestLineView(db, gm, NOW);
  check('waiting: her link counts her once and mentions her pedicure at the same time', v.party === 3 && v.alsoPart === 'Pedicure', { party: v.party, alsoPart: v.alsoPart });
  await db.doc(`${T}/walkIns/${G.mai2.walkInId}`).set({ status: 'notified', staffId: 'kim', staffName: 'Kim Vo', notifiedAt: iso(NOW), guestNotifiedAt: null }, { merge: true });
  gm.row = await get(`${T}/walkIns/${G.mai.walkInId}`); v = await GS.guestLineView(db, gm, NOW);
  check('her pedicure is called first: her link shows it, for her pedicure, with Kim', v.state === 'called' && v.part === 'Pedicure' && v.with?.first === 'Kim', { state: v.state, part: v.part, w: v.with });
  let a: any = await GS.guestLineAct(db, gm, 'on_my_way', NOW + 1000);
  check('…and “I’m on my way” answers that call', a.ok && (await get(`${T}/walkIns/${G.mai2.walkInId}`)).callReply === 'on_my_way' && !(await get(`${T}/walkIns/${G.mai.walkInId}`)).callReply);
  sent.length = 0;
  await db.doc(`${T}/walkIns/${G.mai2.walkInId}`).set({ guestNotifiedAt: null }, { merge: true });
  const nres: any = await W.POST(req({ tenantId: 't1', action: 'notify', walkInId: G.mai2.walkInId, resend: true }));
  const nmail = sent.find((x) => x.to === 'mai@example.test');
  check('…told on her own email, with the link she already has, for her pedicure', nres.body.ok && !!nmail && new RegExp(`/check-in/${G.mai.checkInToken}`).test(nmail.text) && /Kim is ready for your pedicure/.test(nmail.text), nmail?.text);
  check('the desk’s “They’re back” brings back both places', /if \(String\(w\.id\) === lead \|\| sameGuestOf\(w\) === lead\) setWalkIn\(x, back\);/.test(src('src/components/pos/desk/DeskPOS.tsx')));
  await db.doc(`${T}/walkIns/${G.mai2.walkInId}`).set({ status: 'waiting', notifiedAt: null, callReply: null }, { merge: true });
  gm.row = await get(`${T}/walkIns/${G.mai.walkInId}`);
  a = await GS.guestLineAct(db, gm, 'step_out', NOW + 2000);
  const m2out: any = await get(`${T}/walkIns/${G.mai2.walkInId}`);
  check('stepping out holds both places', a.ok && m2out.steppedOutAt === (await get(`${T}/walkIns/${G.mai.walkInId}`)).steppedOutAt && !!m2out.awayUntil);
  await GS.guestLineAct(db, gm, 'back', NOW + 3000);
  check('…“I’m back” for both', !(await get(`${T}/walkIns/${G.mai2.walkInId}`)).steppedOutAt);
  a = await GS.guestLineAct(db, gm, 'leave', NOW + 4000);
  check('leaving the line takes both places off it', a.ok && (await get(`${T}/walkIns/${G.mai2.walkInId}`)).status === 'cancelled' && (await get(`${T}/walkIns/${G.mai.walkInId}`)).status === 'cancelled');
  const lobby = src('src/app/lobby/[tenantId]/page.tsx');
  check('the wall counts her once, and reads where a hold moved anyone', /twin: !!r\?\.sameGuestAs/.test(lobby) && /partyKey\(x\) === g && !x\.twin/.test(lobby) && /lineAt: r\.lineAt \|\| null, sameGuestAs: r\.sameGuestAs \|\| null/.test(src('src/app/api/walkins/route.ts')));
  check('the kiosk offers people for a guest only on the lead’s service, and clears them when the service changes', /\(!g\.serviceId \|\| g\.serviceId === service\?\.id\)/.test(kioskSrc()) && /addOnIds: \[\], preferredStaffId: ''/.test(kioskSrc()));

  await db.doc(`${T}/staff/thu`).set({ skillSet: [] }, { merge: true });
  const res2: any = await W.POST(req({ tenantId: 't1', action: 'join', name: 'Bea Cruz', phone: '7135550199', serviceId: 'gel', groupSize: 2, guests: [{ name: 'Dee Park', serviceId: 'acr' }] }));
  const dee = (res2.body.guests || []).find((g: any) => /Dee/.test(g.name));
  check('a service nobody here can do: that guest goes to the desk to match', res2.body?.ok === true && dee?.needsFrontDesk === true, res2.body);

  console.log('The kiosk, the tickets and the desk');
  const kiosk = src('src/app/walk-in/[tenantId]/page.tsx'); const desk = src('src/components/pos/desk/DeskPOS.tsx');
  check('the kiosk offers add-ons for each guest, a second service at the same time, and each guest’s own person', /function AddOnChips/.test(kiosk) && /Add to your \{String\(service\.name/.test(kiosk)
    && /Another service at the same time\?/.test(kiosk) && /Guest \$\{i \+ 2\}’s add-ons/.test(kiosk) && /Anyone who’s free first/.test(kiosk) && /sameGuest: true, serviceId: also\.serviceId/.test(kiosk));
  check('…each ticket says their service and add-ons, and who they’re waiting for', /const svcName = g\.serviceWords/.test(kiosk) && /waiting for \$\{g\.waitingFor\}/.test(kiosk) && /second service/.test(kiosk));
  check('the desk counts a second service as the same guest', /their second service, at the same time/.test(desk) && /!sameGuestOf\(x\.walkIn\)/.test(desk));
  check('the server reads add-ons by id and keeps only the ones that go with the service', /async function addOnsAt/.test(src('src/app/api/walkins/route.ts')) && /cleanAddOns\(want, service/.test(src('src/app/api/walkins/route.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// Checks three loose ends (December): a lost check-in tablet turned off completely, [address] in messages from the
// visit's own location, and an ID check as a lounge order only for adults is handed over.
// - Settings › Locations lists every check-in tablet (forms or check-in only). "Stop forms" leaves one in use checking
//   people in; "Turn off completely" (asked first) stops its key for everything at once, even while it's in use, and is
//   audited. A check-in-only tablet says when it was last used.
// - [address] about a visit is that visit's location (and that location's own sharing setting, a home studio say), held
//   until the visit is confirmed when the setting says so; not about a visit, the business's. The visit messages offer
//   it, and texts fill it in too.
// - A refreshment can ask for ID (18 or 21 and over). The order carries it, guests see it on the menu, and it isn't
//   handed over until an ID check comes with the step: kept as "checked, how, by whom", never the ID. A bump of several
//   leaves those for one at a time. Every screen that hands things over asks for the check.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/loose-ends.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV, strictTransactions } from './fake-db';
import * as webMock from './web-firestore-mock';

let db: any = strictTransactions(makeDb());
const actor: any = { uid: 'm1', name: 'Ana Ruiz', role: 'manager', isManager: true, caps: [] };
const audit: any[] = [];
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: (fn: any) => fn() };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor, tenant: {} }) };
  if (request === '@/lib/request-actor') return { requestActor: async () => ({ ok: true, actor: { staffId: 'm1', name: 'Ana Ruiz', role: 'manager', isManager: true, isOwner: false, portal: false } }) };
  if (request === '@/lib/route-guard') return { requireRole: async () => ({ actor }), requireCan: async () => ({ actor }) };
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_db: any, _t: string, e: any) => { audit.push(e); }, auditEntry: () => ({}) });
  if (request === 'firebase/firestore') return webMock;
  return load.call(this, request, ...rest);
};

const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const req = (body: any) => ({ json: async () => body, text: async () => JSON.stringify(body), headers: { get: (k: string) => (String(k).toLowerCase() === 'authorization' ? 'Bearer test' : null) }, nextUrl: { origin: 'https://app.test' } }) as any;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (h: number) => new Date(Date.now() + h * 3600000).toISOString();

(async () => {
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', userId: 'owner1', address: '12 Main Street, Springfield', addressPolicy: { mode: 'on_confirm' } });

  console.log('A lost tablet');
  const { createHash } = await import('crypto'); const h = (k: string) => createHash('sha256').update(k).digest('hex');
  await db.doc(`${T}/private/kioskDevices`).set({
    aa11aa: { hash: h('k1'), label: 'Front counter', forms: true, formsOnBy: 'Ana Ruiz', formsOnAt: iso(-48), seenAt: iso(-0.01) },
    bb22bb: { hash: h('k2'), label: 'Class sign-in', enabledBy: 'Ana Ruiz', at: iso(-72), seenAt: iso(-0.02) },
    cc33cc: { hash: h('k3'), label: 'Old tablet', revokedAt: iso(-100) },
  });
  const Screens = await import('../../src/app/api/counter-screens/route');
  let r: any = await Screens.POST(req({ tenantId: 't1' }));
  const list = r.body.screens || [];
  check('every tablet set up with a manager’s PIN is listed, forms or check-in only, never one already turned off', list.length === 2 && list[0].id === 'aa11aa' && list[0].forms === true && list[1].id === 'bb22bb' && list[1].forms === false, list);
  r = await Screens.POST(req({ tenantId: 't1', action: 'off', id: 'aa11aa' }));
  let devs: any = await get(`${T}/private/kioskDevices`);
  check('“Stop forms” on one in use: it stops taking forms and keeps checking people in', r.body.ok && r.body.whole === false && devs.aa11aa.forms === false && !devs.aa11aa.revokedAt && !audit.length);
  r = await Screens.POST(req({ tenantId: 't1', action: 'off', id: 'bb22bb', all: true }));
  devs = await get(`${T}/private/kioskDevices`);
  const C = await import('../../src/lib/counter-forms-server');
  check('“Turn off completely”, even while it’s in use: its key stops working for everything, and it’s audited', r.body.ok && r.body.whole === true && !!devs.bb22bb.revokedAt && devs.bb22bb.revokedBy === 'Ana Ruiz'
    && audit.some((e) => e.action === 'device.turned_off' && /completely/.test(e.summary)) && (await C.checkinTablets(db, 't1')).every((x) => x.id !== 'bb22bb'));
  const Door = await import('../../src/app/api/front-door/route');
  await db.doc(T).set({ kioskDoors: { students: true }, modules: { academy: true } }, { merge: true });
  r = await Door.POST(req({ tenantId: 't1', action: 'student-code', deviceKey: 'bb22bb.k2' }));
  check('…the turned-off tablet can’t show the class sign-in code any more', r.status === 403);
  const ui = src('src/components/settings/CounterScreens.tsx');
  check('Settings › Locations: “Check-in tablets”, Stop forms, and Turn off completely asked first, with Keep it', /Check-in tablets/.test(ui) && /Stop forms/.test(ui) && /Turn off completely/.test(ui) && /Turn this tablet off completely\? It stops taking guests’ forms and showing the class sign-in code/.test(ui) && /Shows the class sign-in code\./.test(ui) && !/Checks people in/.test(ui) && /Keep it/.test(ui)
    && /off\(s, true\)/.test(ui) && /var\(--bad-ink\)/.test(ui) && /teach-fade/.test(ui));
  check('a check-in-only tablet says when it was last used (so a lost one can be told apart)', /seenAt: new Date\(\)\.toISOString\(\)/.test(src('src/app/api/front-door/route.ts').split("action === 'student-code'")[1] || ''));

  console.log('[address] from the visit’s own location');
  await db.doc(`${T}/locations/home`).set({ name: 'Home studio', isActive: true, addressParts: { street: '4 Elm Court', city: 'Riverton', state: 'IL', zip: '60000' }, addressPolicy: { mode: 'before_event', offsetHours: 2, areaLabel: 'North Riverton' } });
  await db.doc(`${T}/locations/main`).set({ name: 'Main Street', isActive: true, addressParts: { street: '12 Main Street', city: 'Springfield', state: 'IL', zip: '62701' } });
  await db.doc(`${T}/appointments/v1`).set({ status: 'confirmed', locationId: 'main', startTime: iso(30) });
  await db.doc(`${T}/appointments/v2`).set({ status: 'confirmed', locationId: 'home', startTime: iso(30) });
  await db.doc(`${T}/appointments/v3`).set({ status: 'confirmed', locationId: 'home', startTime: iso(1) });
  await db.doc(`${T}/appointments/v4`).set({ status: 'pending', locationId: 'main', startTime: iso(30) });
  const VP = await import('../../src/lib/visit-place');
  const t: any = await get(T);
  const a1 = await VP.addressForMessage(db, 't1', t, { appointmentId: 'v1' });
  const a2 = await VP.addressForMessage(db, 't1', t, { appointmentId: 'v2' });
  const a3 = await VP.addressForMessage(db, 't1', t, { appointmentId: 'v3' });
  const a4 = await VP.addressForMessage(db, 't1', t, { appointmentId: 'v4' });
  const a5 = await VP.addressForMessage(db, 't1', t, {});
  check('a visit at Main Street: that location’s address, shared once it’s confirmed (the business’s setting)', a1.text === '12 Main Street, Springfield, IL 62701', a1);
  check('a visit at the home studio: its own setting holds the address until 2 hours before, saying the area instead', /^North Riverton\. We'll send you the full address 2 hours before your visit\.$/.test(a2.text) && !a2.text.includes('Elm'), a2);
  check('…and inside those 2 hours, the home studio’s address', a3.text === '4 Elm Court, Riverton, IL 60000', a3);
  check('a visit still waiting to be confirmed: held until it is', /once your visit is confirmed/.test(a4.text) && !a4.text.includes('Main Street'), a4);
  check('not about a visit: the business’s own address and setting (a sender that says it’s confirmed is believed)', /once your visit is confirmed/.test(a5.text) && (await VP.addressForMessage(db, 't1', t, { confirmed: true })).text === '12 Main Street, Springfield');
  const MP = await import('../../src/lib/message-policy');
  check('the visit messages offer [address] for the business’s own wording', ['booking_confirmation', 'request_accepted', 'appointment_reminder', 'appointment_rescheduled'].every((k) => (MP.MESSAGE_KIND_BY_ID as any)[k]?.tokens.includes('{{address}}')));
  const MT = await import('../../src/lib/message-tokens');
  const tok = await MT.messageTokens(db, 't1', t, { kind: 'appointment_reminder', appointmentId: 'v2' });
  check('…filled in from the visit for texts too (the same place notify fills it for emails)', /North Riverton/.test(tok.address || '') && /addressForMessage/.test(src('src/lib/notify.ts')) && !/t\.address\?\.street \|\| t\.address\?\.line1/.test(src('src/lib/notify.ts')), tok);
  const none = await MT.messageTokens(db, 't1', t, { kind: 'booking_request', appointmentId: 'v1' });
  check('…only for messages that offer it', none.address === undefined);

  console.log('An ID check as a lounge order is handed over');
  const IA = await import('../../src/lib/id-age');
  check('a refreshment asks for 18 or 21 and over, or nothing', IA.ageOfItem({ ageMin: 21 }) === 21 && IA.ageOfItem({ ageMin: 18 }) === 18 && IA.ageOfItem({ ageMin: 16 }) === 0 && IA.ageOfItem({}) === 0);
  await db.doc(`${T}/inventory/wine`).set({ name: 'Glass of prosecco', type: 'refreshment', price: 9, totalStock: 20, ageMin: 21, showInConcierge: true });
  await db.doc(`${T}/inventory/tea`).set({ name: 'Mint tea', type: 'refreshment', price: 0, totalStock: 20, showInConcierge: true });
  await db.doc(`${T}/refreshmentRequests/r1`).set({ id: 'r1', itemId: 'wine', itemName: 'Glass of prosecco', quantity: 1, status: 'ready', clientName: 'Rae Morgan', ageMin: 21, stockMoved: true, requestedAt: iso(-0.2) });
  await db.doc(`${T}/refreshmentRequests/r2`).set({ id: 'r2', itemId: 'wine', itemName: 'Glass of prosecco', quantity: 1, status: 'ready', clientName: 'Mia Lee', stockMoved: true, requestedAt: iso(-0.2) });
  await db.doc(`${T}/refreshmentRequests/r3`).set({ id: 'r3', itemId: 'tea', itemName: 'Mint tea', quantity: 1, status: 'ready', clientName: 'Ana Ruiz', stockMoved: true, requestedAt: iso(-0.2) });
  const Kitchen = await import('../../src/app/api/kitchen/route');
  r = await Kitchen.POST(req({ action: 'pair', tenantId: 't1', name: 'Bar' }));
  const key = r.body.key;
  r = await Kitchen.POST(req({ action: 'act', tenantId: 't1', key, col: 'refreshmentRequests', id: 'r1', step: 'deliver' }));
  check('not handed over without an ID check: said as one, with the age and the item, for the screen to ask', r.status === 409 && r.body.idNeeded === 21 && r.body.item === 'Glass of prosecco' && /Check their ID first/.test(r.body.error) && (await get(`${T}/refreshmentRequests/r1`)).status === 'ready', r.body);
  r = await Kitchen.POST(req({ action: 'act', tenantId: 't1', key, col: 'refreshmentRequests', id: 'r1', step: 'deliver', idCheck: { min: 18, how: 'eye' } }));
  check('…a check for 18 and over doesn’t cover 21', r.status === 409 && r.body.idNeeded === 21);
  r = await Kitchen.POST(req({ action: 'act', tenantId: 't1', key, col: 'refreshmentRequests', id: 'r1', step: 'deliver', idCheck: { min: 21, how: 'scan', dob: '1990-01-01', number: 'D123' } }));
  const r1 = await get(`${T}/refreshmentRequests/r1`);
  check('…with the check: handed over, keeping only that it was checked, for what age, how and by whom', r.body.ok && r1.status === 'delivered' && r1.idChecked?.min === 21 && r1.idChecked?.how === 'scan' && r1.idChecked?.by === 'Ana Ruiz' && !JSON.stringify(r1).includes('1990') && !JSON.stringify(r1).includes('D123'), r1);
  r = await Kitchen.POST(req({ action: 'act', tenantId: 't1', key, col: 'refreshmentRequests', id: 'r2', step: 'deliver' }));
  check('an order placed before the item asked for ID is checked too (the item’s own setting counts)', r.status === 409 && r.body.idNeeded === 21);
  r = await Kitchen.POST(req({ action: 'bump', tenantId: 't1', key, step: 'deliver', tickets: [{ col: 'refreshmentRequests', id: 'r2' }, { col: 'refreshmentRequests', id: 'r3' }] }));
  check('a bump of several hands over the rest and leaves the ones needing an ID check, counted, for one at a time', r.body.ok && r.body.moved === 1 && r.body.idNeeded === 1 && (await get(`${T}/refreshmentRequests/r3`)).status === 'delivered' && (await get(`${T}/refreshmentRequests/r2`)).status === 'ready');
  const K = await import('../../src/lib/kitchen');
  const tk = K.ticketFrom({ ...(await get(`${T}/refreshmentRequests/r1`)), id: 'r1' }, 'refreshmentRequests');
  check('a ticket shows the age it needs and whether the ID was checked', tk.ageMin === 21 && tk.idChecked === true && K.ticketFrom({ id: 'x', ageMin: 21 }, 'refreshmentRequests').idChecked === false);
  const surfaces = ['src/components/pos/desk/AssistQueue.tsx', 'src/app/(app)/dashboard/page.tsx', 'src/components/kitchen/ReadyToRun.tsx', 'src/app/floor/[tenantId]/page.tsx', 'src/app/kds/[tenantId]/page.tsx'];
  check('every screen that hands a lounge order over asks for the check and shows the ID mark', surfaces.every((p) => /useIdCheck\(\)/.test(src(p)) && /withId\(/.test(src(p)) && /idCheck: c/.test(src(p)) && /IdTag/.test(src(p)) && /\.sheet\}|\{sheet\}/.test(src(p))), surfaces.filter((p) => !/withId\(/.test(src(p))));
  check('…the kitchen screen never saves one to send later without the check', /needsId\(t\)\)\)/.test(src('src/app/kds/[tenantId]/page.tsx')));
  const ic = src('src/components/kitchen/IdCheck.tsx'); const gate = src('src/components/pos/desk/AgeGate.tsx');
  check('the check: scan the card or check it by eye, worded for handing over (under age: offer something else), never kept', /<AgeGate[\s\S]{0,200}handover \/>/.test(ic) && /can’t be handed over\. Offer them something else instead\./.test(gate) && /aren’t saved/.test(gate) && /Not now/.test(ic));
  const lounge = src('src/app/api/guest-lounge/route.ts'); const station = src('src/app/api/concierge/requests/route.ts');
  check('the order carries the age, and the guest’s menus say it before they order', /ageOfItem\(item\) \? \{ ageMin: ageOfItem\(item\) \}/.test(lounge) && /ageOfItem\(item\) \? \{ ageMin: ageOfItem\(item\) \}/.test(station) && /ageMin: ageOfItem\(i\) \|\| null/.test(lounge) && /ageMin: ageOfItem\(i\) \|\| null/.test(station)
    && /<IdNotice/.test(src('src/components/visit/VisitLounge.tsx')) && /<IdNotice/.test(src('src/app/concierge/[tenantId]/page.tsx')) && /it’s checked when this is brought to you/.test(src('src/components/visit/IdNotice.tsx')));
  check('a refreshment’s page in Inventory has the setting, and its open orders take it on', /kindOf === 'refreshment' && <AgeSection product=\{p\} onSave=\{handleAgeSave\} refreshment \/>/.test(src('src/app/(app)/inventory/(detail)/product/[id]/page.tsx')) && /whereIs\('itemId', '==', product\.id\), whereIs\('status', 'in', \['pending', 'in_progress', 'ready'\]\)/.test(src('src/app/(app)/inventory/(detail)/product/[id]/page.tsx')) && /Guests see it on the menu before they order/.test(src('src/components/inventory/AgeSection.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nAll loose-ends checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

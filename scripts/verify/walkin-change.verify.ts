// scripts/verify/walkin-change.verify.ts — CHANGING THE VISIT WHILE WAITING (WK-06, round W2i).
// - From their link, until they're called: their service, add-ons and who they'd like, only from what's offered to
//   walk-ins and who's here and does it; what it would mean shows first (their place, wait, with whom); they keep their place.
// - Saving changes their row, their visit (so checkout prices it) and their link; a new service that needs a form they
//   haven't signed isn't changed from here; the business can turn it off; the desk sees what changed.
// - Rejoining checks for room as joining does (near closing, full); the desk can still put someone back.
// - The kiosk's "forms at check-in" message is in Settings, Messages now.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-change.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const audits: any[] = []; let deskOk = false;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: () => {} };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_db: any, _t: any, e: any) => { audits.push(e); }, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => ({ ok: m.channel === 'email' }) });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => (deskOk ? { ok: true, actor: { uid: 'u1', name: 'Bea Cruz', role: 'front_desk' }, tenant: {} } : { ok: false }) };
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();
const req = (body: any) => ({ json: async () => body, headers: { get: () => null }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } }) as any;
// (The walk-in close time is on the business's clock: Chicago here, whatever the server's own.)
const hhmm = (ms: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Chicago' }).format(new Date(ms));

(async () => {
  const NOW = Date.now(); const min = 60000;
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', walkInKiosk: { enabled: true }, publicOrigin: 'https://app.test', modules: { kiosk: true } });
  for (const [id, name, extra] of [['linh', 'Linh Tran', {}], ['vy', 'Vy Le', {}], ['thu', 'Thu Ho', { skillSet: ['acrylic'] }]] as any[]) await db.doc(`${T}/staff/${id}`).set({ name, isActive: true, ...extra });
  const svcs = [{ id: 'gel', name: 'Gel manicure', duration: 45, price: 45, compatibleAddOnIds: ['art'] }, { id: 'pedi', name: 'Pedicure', duration: 50, price: 55 },
    { id: 'acr', name: 'Acrylic full set', duration: 75, price: 70, requiredSkills: ['acrylic'] }, { id: 'brow', name: 'Brow lamination', duration: 40, price: 60, requiredFormIds: ['f1'] },
    { id: 'hidden', name: 'Desk only', duration: 30, walkInEnabled: false }, { id: 'art', name: 'Nail art', type: 'addon', duration: 15, price: 10 }, { id: 'callus', name: 'Callus care', type: 'addon', duration: 10, price: 8 }];
  for (const s of svcs) await db.doc(`${T}/services/${s.id}`).set(s);
  await db.doc(`${T}/consentForms/f1`).set({ title: 'Brow consent', version: 1 });
  const W = await import('../../src/app/api/walkins/route');
  const join = async (name: string, phone: string, body: any = {}) => { const r: any = await W.POST(req({ tenantId: 't1', action: 'join', name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.test`, serviceId: 'gel', ...body }));
    if (!r.body?.ok) console.log('join failed', name, r.body); return r.body; };
  const ana = await join('Ana Ruiz', '7135550101'); const mai = await join('Mai Tran', '7135550148', { addOnIds: ['art'] });
  const anaId = ana.guests[0].walkInId; const maiId = mai.guests[0].walkInId; const token = mai.guests[0].checkInToken;
  const waitRow = { status: 'waiting', staffId: null, staffName: null, assignedStaffId: null };
  await db.doc(`${T}/walkIns/${anaId}`).set({ ...waitRow, checkInTime: iso(NOW - 30 * min) }, { merge: true });
  await db.doc(`${T}/walkIns/${maiId}`).set({ ...waitRow, checkInTime: iso(NOW - 20 * min) }, { merge: true });
  const GS = await import('../../src/lib/walkin-guest-server'); const C = await import('../../src/lib/walkin-change-server');
  const g = async () => (await GS.walkInOfToken(db, token))!;

  console.log('What she can choose from');
  let v: any = await GS.guestLineView(db, await g(), NOW);
  check('waiting, number 2: her link offers “Change my visit”', v.state === 'waiting' && v.place === 2 && v.canChange === true, { place: v.place, canChange: v.canChange });
  const o: any = await C.changeOptions(db, await g(), NOW);
  const ids = (o.services || []).map((s: any) => s.id).sort().join();
  check('services offered to walk-ins only (no add-ons, nothing kept for the desk)', o.ok && ids === 'acr,brow,gel,pedi', ids);
  check('…each with its add-ons and who here does it', o.services.find((s: any) => s.id === 'gel').addOns.map((a: any) => a.id).join() === 'art'
    && o.services.find((s: any) => s.id === 'acr').people.join() === 'thu' && o.services.find((s: any) => s.id === 'pedi').people.length === 3 && o.people.every((p: any) => p.first && !('name' in p)), o.services);
  check('…and what she has now', o.current.serviceId === 'gel' && o.current.addOnIds.join() === 'art' && o.current.staffId === null, o.current);

  console.log('Seeing what a change means, before it changes');
  let p: any = await C.changePreview(db, await g(), { serviceId: 'pedi', addOnIds: ['callus'], staffId: 'vy' }, NOW);
  check('a pedicure with callus care, with Vy: still number 2, 60 minutes, $63, with Vy', p.ok && p.place === 2 && p.minutes === 60 && p.price === 63 && p.words === 'Pedicure with callus care'
    && p.with?.first === 'Vy' && p.same === false && p.needsForm === false, p);
  p = await C.changePreview(db, await g(), { serviceId: 'gel', addOnIds: ['art', 'callus'], staffId: null }, NOW);
  check('…an add-on that doesn’t go with the service is left off', p.ok && p.words === 'Gel manicure with nail art' && p.minutes === 60 && p.same === true, p);
  p = await C.changePreview(db, await g(), { serviceId: 'gel', addOnIds: ['art'], staffId: null }, NOW);
  check('…what she has now says so', p.ok && p.same === true, p);
  p = await C.changePreview(db, await g(), { serviceId: 'acr', addOnIds: [], staffId: 'linh' }, NOW);
  check('…only someone who does that service', !p.ok && /isn’t taking that service/.test(p.error), p);
  p = await C.changePreview(db, await g(), { serviceId: 'hidden', addOnIds: [], staffId: null }, NOW);
  check('…only a service offered to walk-ins', !p.ok && /isn’t offered to walk-ins/.test(p.error), p);
  p = await C.changePreview(db, await g(), { serviceId: 'brow', addOnIds: [], staffId: null }, NOW);
  check('…and a service that needs a form she hasn’t signed is flagged', p.ok && p.needsForm === true, p);
  const before = JSON.stringify(await get(`${T}/walkIns/${maiId}`));
  check('looking changes nothing', before === JSON.stringify(await get(`${T}/walkIns/${maiId}`)));

  console.log('Saving');
  let a: any = await GS.guestLineAct(db, await g(), 'change', NOW, { change: { serviceId: 'brow', addOnIds: [], staffId: null } });
  check('the form-needing service is refused from here, kindly', !a.ok && /needs a form/.test(a.error) && /ask us/.test(a.error), a);
  a = await GS.guestLineAct(db, await g(), 'change', NOW, { change: { serviceId: 'pedi', addOnIds: ['callus'], staffId: 'vy' } });
  let row: any = await get(`${T}/walkIns/${maiId}`);
  check('changed: a pedicure with callus care, waiting for Vy, timed and priced from it', a.ok && row.serviceId === 'pedi' && JSON.stringify(row.serviceIds) === '["pedi","callus"]' && JSON.stringify(row.addOnIds) === '["callus"]'
    && row.estimatedDuration === 60 && row.serviceName === 'Pedicure' && row.waitingForRequested === true && row.staffId === 'vy' && row.requestedStaffId === 'vy' && row.isRequested === true, row);
  check('…what it was is kept for the desk, and her quote starts again', row.changedFrom?.serviceName === 'Gel manicure' && Date.parse(row.changedAt) === NOW && Date.parse(row.quotedAt) === NOW && !row.behindToldAt && row.changeCount === 1, row);
  const vis: any = await get(`${T}/appointments/apt-walkin-${maiId}`);
  check('…her visit too, so checkout prices the pedicure', vis.serviceId === 'pedi' && JSON.stringify(vis.addOnIds) === '["callus"]' && vis.requestedStaffId === 'vy' && vis.estimatedDuration === 60
    && Date.parse(vis.endTime) - Date.parse(vis.startTime) === 60 * min && (vis.timeline || []).some((x: any) => /Changed to Pedicure with callus care, with Vy, from their link/.test(x.text)), vis);
  const copy: any = await get(`appointmentCheckIns/${token}`);
  check('…and her link', copy.serviceName === 'Pedicure' && copy.serviceId === 'pedi' && copy.staffId === 'vy' && (await get(`${T}/appointmentCheckIns/${token}`)).serviceName === 'Pedicure', copy);
  v = await GS.guestLineView(db, await g(), NOW + 1000);
  check('…she keeps her place, number 2, now waiting for Vy', v.place === 2 && v.asked?.first === 'Vy' && v.service === 'Pedicure' && !!v.changed, { place: v.place, asked: v.asked, service: v.service });
  check('…written down', audits.some((x) => x.action === 'walkin.changed' && /Gel manicure to Pedicure with callus care, with Vy/.test(x.summary)));
  a = await GS.guestLineAct(db, await g(), 'change', NOW + 2000, { change: { serviceId: 'pedi', addOnIds: [], staffId: null } });
  row = await get(`${T}/walkIns/${maiId}`);
  check('back to whoever’s free first: nobody held for her', a.ok && !row.waitingForRequested && !row.requestedStaffId && !row.staffId && row.waitForPreferred === false, row);
  await db.doc(`${T}/walkIns/${maiId}`).set({ staffId: 'linh', staffName: 'Linh Tran', updatedAt: iso(NOW + 3000) }, { merge: true });
  a = await GS.guestLineAct(db, await g(), 'change', NOW + 4000, { change: { serviceId: 'gel', addOnIds: [], staffId: null } });
  check('given to Linh, who does a gel manicure too: Linh keeps her', a.ok && (await get(`${T}/walkIns/${maiId}`)).staffId === 'linh');
  await db.doc(`${T}/walkIns/${maiId}`).set({ offerTo: 'linh', offerUntil: iso(NOW + 60000), updatedAt: iso(NOW + 4500) }, { merge: true });
  a = await GS.guestLineAct(db, await g(), 'change', NOW + 4600, { change: { serviceId: 'gel', addOnIds: ['art'], staffId: null } });
  row = await get(`${T}/walkIns/${maiId}`);
  check('…on offer to Linh for a minute: still an offer, so it moves on if Linh doesn’t take it', a.ok && row.staffId === 'linh' && row.offerTo === 'linh' && Date.parse(row.offerUntil) === NOW + 60000, row);
  a = await GS.guestLineAct(db, await g(), 'change', NOW + 5000, { change: { serviceId: 'acr', addOnIds: [], staffId: null } });
  row = await get(`${T}/walkIns/${maiId}`);
  check('…an acrylic set Linh doesn’t do: back to whoever’s free first who does it', a.ok && !row.staffId && row.serviceId === 'acr', row);

  console.log('When she can’t');
  await db.doc(`${T}/walkIns/${maiId}`).set({ status: 'notified', notifiedAt: iso(NOW), staffId: 'thu', updatedAt: iso(NOW + 6000) }, { merge: true });
  a = await GS.guestLineAct(db, await g(), 'change', NOW + 7000, { change: { serviceId: 'gel', addOnIds: [], staffId: null } });
  check('called: it’s her turn, so she asks us', !a.ok && /your turn/.test(a.error), a);
  v = await GS.guestLineView(db, await g(), NOW + 7000);
  check('…and her link doesn’t offer it', v.canChange === false);
  await db.doc(`${T}/walkIns/${maiId}`).set({ status: 'waiting', notifiedAt: null, staffId: null, updatedAt: iso(NOW + 8000) }, { merge: true });
  await db.doc(T).set({ walkInRejoin: { changeFromLink: false } }, { merge: true });
  v = await GS.guestLineView(db, await g(), NOW + 9000);
  a = await GS.guestLineAct(db, await g(), 'change', NOW + 9000, { change: { serviceId: 'gel', addOnIds: [], staffId: null } });
  check('switched off in Settings: not offered, and refused', v.canChange === false && !a.ok && /please ask us/.test(a.error), a);
  await db.doc(T).set({ walkInRejoin: { changeFromLink: true } }, { merge: true });
  await db.doc(`${T}/walkIns/twin1`).set({ id: 'twin1', status: 'waiting', sameGuestAs: maiId, serviceId: 'pedi', checkInToken: token, checkInTime: iso(NOW - 20 * min), updatedAt: iso(NOW) });
  const tw: any = await C.changeWalkIn(db, { ...(await g()), walkInId: 'twin1', ref: db.doc(`${T}/walkIns/twin1`), visitRef: db.doc(`${T}/appointments/apt-walkin-twin1`), row: { checkInToken: token } }, { serviceId: 'gel', addOnIds: [], staffId: null }, NOW);
  check('a second service at the same time changes with the desk', !tw.ok && /ask us/.test(tw.error), tw);
  await db.doc(`${T}/walkIns/twin1`).set({ status: 'completed' }, { merge: true });
  const stranger: any = await C.changeWalkIn(db, { ...(await g()), row: { checkInToken: 'not-hers' } }, { serviceId: 'gel', addOnIds: [], staffId: null }, NOW);
  check('a link only changes its own guest', !stranger.ok && /isn’t valid/.test(stranger.error), stranger);

  console.log('Rejoining checks for room, as joining does');
  const RS = await import('../../src/lib/walkin-rejoin-server');
  const leftNow = { status: 'cancelled', leftBy: 'guest', leftAt: iso(Date.now() - 5 * min), cancelledAt: iso(Date.now() - 5 * min) };
  await db.doc(`${T}/walkIns/${anaId}`).set(leftNow, { merge: true });
  await db.doc(T).set({ walkInCloseTime: hhmm(Date.now() + 20 * min) }, { merge: true });
  let x: any = await RS.rejoinWalkIn(db, 't1', await get(T), anaId, { from: 'link', token: ana.guests[0].checkInToken });
  check('20 minutes before the walk-in close time: not taken back from her link', !x.ok && /not taking anyone new into the line now, as we close at/.test(x.error), x);
  const ga: any = await GS.walkInOfToken(db, ana.guests[0].checkInToken);
  const lv: any = await GS.guestLineView(db, ga, Date.now());
  check('…her link doesn’t offer it, and says why', lv.state === 'left' && lv.rejoin === null && /close at/.test(String(lv.rejoinNote)), { rejoin: lv.rejoin, note: lv.rejoinNote });
  const lk: any = await W.POST(req({ tenantId: 't1', action: 'lookup', phone: '7135550101' }));
  check('…nor the kiosk', lk.body?.ok && !lk.body.leftToday, lk.body?.leftToday);
  const CAP = await import('../../src/lib/walkin-capacity');
  check('…and the close time is read on the business’s clock, and said in it', Math.abs((CAP.closingMs(await get(T), Date.now()) || 0) - (Date.now() + 20 * min)) < 60000
    && CAP.fmtCloseTime(await get(T), Date.now()) === new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }).format(new Date(Date.now() + 20 * min)), CAP.fmtCloseTime(await get(T), Date.now()));
  deskOk = true;
  const dr: any = await W.POST(req({ tenantId: 't1', action: 'rejoin', source: 'desk', walkInId: anaId }));
  check('…the desk can still put her back', dr.body?.ok === true && (await get(`${T}/walkIns/${anaId}`))?.status === 'waiting', dr.body);
  await db.doc(`${T}/walkIns/${anaId}`).set({ ...leftNow, leftAt: iso(Date.now() - 4 * min), cancelledAt: iso(Date.now() - 4 * min) }, { merge: true });
  await db.doc(T).set({ walkInCloseTime: hhmm(Date.now() + 90 * min) }, { merge: true });
  for (let i = 0; i < 12; i++) await db.doc(`${T}/walkIns/q${i}`).set({ id: `q${i}`, status: 'waiting', checkInTime: iso(Date.now() - (10 - i) * min), serviceId: 'gel', estimatedDuration: 45 });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), anaId, { from: 'kiosk', clientId: (await get(`${T}/walkIns/${anaId}`)).clientId });
  check('a full line: not taken back at the kiosk either', !x.ok && /line is full/.test(x.error), x);
  await db.doc(T).set({ walkInCloseTime: '' }, { merge: true });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), anaId, { from: 'kiosk', clientId: (await get(`${T}/walkIns/${anaId}`)).clientId });
  check('no close time set: there’s room, as for anyone new', x.ok, x);

  console.log('Forms at check-in, in Settings, Messages');
  const pol = await import('../../src/lib/message-policy');
  const k = pol.MESSAGE_KIND_BY_ID.checkin_link;
  const f = k && pol.fillCustom('checkin_link', { body: k.defaultBody, subject: k.defaultSubject }, { client_first: 'Mai', whose: 'your', forms: 'your form', link: 'https://app.test/check-in/t', studio: 'Juniper Nails' });
  check('“Forms at check-in” is a message the business can reword, and it can’t be switched off', !!k && k.group === 'Booking' && k.canDisable === false && k.requiredTokens.includes('{{link}}')
    && !!f && f.ok && f.body === 'Hi Mai, before your visit today, please complete your form using this link: https://app.test/check-in/t' && f.subject === 'Before your visit: your form to finish', f);
  const route = src('src/app/api/walkins/route.ts');
  check('…the kiosk sends it from there, with its details, so their own wording fills', /fillCustom\('checkin_link'/.test(route) && /kind: 'checkin_link', tokens: fTokens/.test(route) && /forWhom \? `\$\{forWhom\}’s` : 'your'/.test(route) && /client_first: \(forWhom \? fallback\?\.name : firstName\(c\.name \|\| a\.clientName\)\) \|\| 'there'/.test(route));
  check('the close time and room left are one rule for joining and rejoining', /from '@\/lib\/walkin-capacity'/.test(route) && !/function closingMs/.test(route) && /from '@\/lib\/walkin-capacity'/.test(src('src/lib/walkin-rejoin-server.ts')));

  console.log('Every screen');
  const line = src('src/components/visit/WalkInLine.tsx'); const page = src('src/app/check-in/[token]/page.tsx'); const desk = src('src/components/pos/desk/DeskPOS.tsx'); const card = src('src/components/settings/WalkInRejoinCard.tsx');
  check('their link: Change my visit, what it would mean, then save', /Change my visit/.test(line) && /With this change you’d be/.test(line) && /Nothing changes until you save\./.test(line) && /Save, number \$\{pv\.place\}/.test(line)
    && (page.match(/ask=\{line\.ask\}/g) || []).length === 2 && /You can change your visit until you’re called\./.test(line));
  check('the desk: Changed, when, and what it was', /<Pill>Changed<\/Pill>/.test(desk) && /changed at \$\{format\(toDate\(w\.changedAt\)!, 'h:mm'\)\}/.test(desk) && /was \$\{was\.charAt\(0\)\.toLowerCase\(\)\}/.test(desk));
  check('Settings: Let them change their visit from their link', /Let them change their visit from their link/.test(card) && /changeFromLink: e\.target\.checked/.test(card));
  const ui = line.slice(line.indexOf('type Choice = '), line.indexOf('export function WalkInLine')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/className="[^"]*"/g, '');
  check('the new screen: no capitals styling, curly apostrophes, “minutes”', !/uppercase/.test(ui) && !/[a-z]'[a-z]/i.test(ui.replace(/'[a-z_]+'/g, '').replace(/\{[^{}]*\}/g, '')) && !/\bmin\b/.test(ui), null);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

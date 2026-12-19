// Checks the front desk's quick actions on an arriving guest (the navigation and arrival brief, part 10; lib/quick-message,
// lib/quick-send-server, lib/arrivals-server, lib/arrival-steps-server ackHelp, api/desk/arrivals, the desk's Arrivals,
// the visit page):
//  - "Send the way in": where to park, the entrance and the suite, with their link, in the business's saved wording
//    (Settings, Messages, "The way in"), opened first to change where the business wants that; the address only as the
//    business shares it; a part that isn't set leaves no gap; not twice in a row, not to someone already here, not to a
//    renter's own client
//  - "Ask when they'll arrive" ("Where are you?"), from 15 minutes before their time
//  - "I'll go help them": once, by someone who sees the visit; the other help notes are marked read; their page says who
//    is coming (first name only)
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/arrival-actions.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = [];
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}), getAdminMessaging: () => ({ sendEachForMulticast: async () => ({ successCount: 0, responses: [] }) }) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: true }; } };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const tz = 'America/New_York';
const NOW = Date.parse('2026-12-21T19:00:00Z');   // 2 PM in New York
const at = (m: number) => new Date(NOW + m * 60000).toISOString();

(async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
  Date.now = () => NOW;
  const QM = await import('../../src/lib/quick-message');
  const { quickSend } = await import('../../src/lib/quick-send-server');
  const { MESSAGE_KIND_BY_ID } = await import('../../src/lib/message-policy');

  console.log('The way in, as a message');
  const k = MESSAGE_KIND_BY_ID.way_in;
  check('its own saved wording in Settings, Messages, sent only by someone on the team, always with their link', !!k && k.label === 'The way in' && k.canDisable === false && k.requiredTokens.join() === '{{link}}'
    && ['{{where}}', '{{parking}}', '{{entrance}}', '{{link}}'].every((t) => k.tokens.includes(t)) && QM.QUICK_MESSAGE_NAMES.way_in === 'The way in' && /way_in: '“The way in”'/.test(read('src/lib/contact-record.ts')));
  const T = 'tenants/t1';
  const tenant: any = { name: 'Juniper Nails', timezone: tz, studioAddress: '12 Pine St, Springfield, IL', addressPolicy: { mode: 'always' },
    arrivalProfiles: { _all: { suite: '210', floor: '2', entrance: 'Glass doors next to the bakery', parking: { guest: 'Spots marked Juniper behind the building' } } } };
  await db.doc(T).set(tenant);
  const put = (id: string, x: any) => db.doc(`${T}/appointments/${id}`).set({ clientName: `${id[0].toUpperCase()}${id.slice(1)} Ruiz`, clientPhone: '+15125550148', staffId: 'p1', status: 'confirmed', checkInToken: `tok_${id}`, startTime: at(60), ...x });
  await put('ana', {});
  const pv: any = await quickSend(db, { tenantId: 't1', id: 'ana', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com', preview: true });
  check('as it would go: where (the address and the suite), parking and the entrance, then their link', pv.status === 200 && pv.body.ok
    && pv.body.text === 'Hi Ana, here’s how to find us: 12 Pine St, Springfield, IL, Suite 210, 2nd floor. Parking: Spots marked Juniper behind the building. The entrance: Glass doors next to the bakery. More on your visit page: https://app.example.com/check-in/tok_ana'
    && pv.body.facts.some((f: any) => f.key === 'link'), pv.body.text);
  const out: any = await quickSend(db, { tenantId: 't1', id: 'ana', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com' });
  const a1: any = (await db.doc(`${T}/appointments/ana`).get()).data();
  check('…sent by text, kept on the visit, and not twice in a row', out.status === 200 && sent.at(-1).kind === 'way_in' && sent.at(-1).channel === 'sms' && !!a1.quickSent?.way_in?.at
    && (await quickSend(db, { tenantId: 't1', id: 'ana', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com' }) as any).status === 409);
  await db.doc(T).set({ ...tenant, arrivalProfiles: { _all: { entrance: 'Side door' } }, addressPolicy: { mode: 'on_confirm' } });
  await put('bea', { status: 'pending' });
  const pv2: any = await quickSend(db, { tenantId: 't1', id: 'bea', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com', preview: true });
  check('…held by the address setting (not before they’re confirmed, when it says so): it waits, saying when', pv2.status === 409 && /isn’t shared yet: it goes once their visit is confirmed/.test(pv2.body.reason), pv2.body);
  await put('bea', { status: 'confirmed' });
  const pv2b: any = await quickSend(db, { tenantId: 't1', id: 'bea', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com', preview: true });
  check('…confirmed: the address, and no gap where parking isn’t set', pv2b.body.ok && /how to find us: 12 Pine St, Springfield, IL\. The entrance: Side door\. More on your visit page/.test(pv2b.body.text) && !/ {2}/.test(pv2b.body.text), pv2b.body.text);
  // A long entrance: the text keeps its first sentence (the email has every word).
  const longWay = 'Come in through the glass doors next to the bakery on Oak Avenue. Then take the elevator on your left to the second floor, turn right, and look for the door with the green sign. If the elevator is out, the stairs are behind the bakery counter.';
  await db.doc(T).set({ ...tenant, arrivalProfiles: { _all: { entrance: longWay, parking: { guest: 'Spots marked Juniper behind the building. More on the street after 6 PM.', accessible: 'Two spots by the front doors.' } } } });
  await db.doc(`${T}/clients/cfay`).set({ email: 'fay@example.com', phone: '+15125550149' });
  await put('fay', { clientId: 'cfay' });
  const pv3: any = await quickSend(db, { tenantId: 't1', id: 'fay', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com', preview: true });
  check('a long way in: the text keeps the first sentence of each, one parking row, short enough; the email keeps it all', pv3.body.ok && /The entrance: Come in through the glass doors next to the bakery on Oak Avenue\. More on your visit page/.test(pv3.body.textAlt)
    && !/elevator/.test(pv3.body.textAlt) && !/Accessible/.test(pv3.body.textAlt) && pv3.body.textAlt.length < 360 && /elevator/.test(pv3.body.text) && /Accessible parking: Two spots by the front doors\./.test(pv3.body.text), [pv3.body.textAlt, pv3.body.textAlt?.length]);
  await db.doc(T).set({ ...tenant, arrivalProfiles: { _all: { entrance: 'Use the side door that faces the parking garage, walk past the fountain, and keep going toward the courtyard where the blue awning is, then ring the bell beside the green door on the left' } } });
  const pv4: any = await quickSend(db, { tenantId: 't1', id: 'fay', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com', preview: true });
  check('…a part cut short ends in “…” alone, never “….”', /…\s/.test(pv4.body.textAlt) && !/…\./.test(pv4.body.textAlt), pv4.body.textAlt);
  await db.doc(`${T}/staff/rr`).set({ name: 'Rosa Lee', role: 'renter' });
  await put('gia', { staffId: 'rr' });
  check('…a renter’s own client (by their renter’s record too) hears from the renter', (await quickSend(db, { tenantId: 't1', id: 'gia', kind: 'way_in', actor: { uid: 'd1', name: 'Jo Park' }, origin: 'https://app.example.com', preview: true }) as any).status === 409);
  await db.doc(T).set(tenant);
  check('not to someone already here; not to a renter’s own client', QM.quickBlocked('way_in', { status: 'confirmed', startTime: at(10), checkInStatus: 'arrived' }, NOW, tz) === 'They’re already here.'
    && QM.quickBlocked('way_in', { status: 'confirmed', startTime: at(10), isRenterBooking: true }, NOW, tz) === 'A renter’s own clients hear from the renter.'
    && QM.quickBlocked('way_in', { status: 'confirmed', startTime: at(200) }, NOW, tz) === null);

  console.log('On the desk’s list');
  const { arrivalsFor } = await import('../../src/lib/arrivals-server');
  await db.doc(`${T}/staff/d1`).set({ name: 'Jo Park', role: 'front_desk' });
  await db.doc(`${T}/staff/p1`).set({ name: 'Mia Lee', role: 'staff' });
  await put('cal', { startTime: at(10), endTime: at(70) });
  const actor: any = { staffId: 'own1', name: 'Owner', role: 'owner', isManager: true, isOwner: true, portal: false };
  const ans: any = await arrivalsFor(db, 't1', actor, { now: NOW });
  const rowOf = (id: string) => ans.rows.find((r: any) => r.id === id);
  check('each guest says which quick messages can go now: the way in all day, “Where are you?” from 15 minutes before', rowOf('cal').quick.join() === 'way_in,where_are_you' && rowOf('ana').quick.join() === 'way_in');
  const desk = read('src/components/pos/desk/Arrivals.tsx'); const pos = read('src/components/pos/desk/DeskPOS.tsx');
  check('the desk’s buttons, only for someone whose role may send them, opened first where the business wants that', /mayMessage && r\.quick\?\.includes\('way_in'\)/.test(desk) && />Send the way in</.test(desk)
    && /mayMessage && r\.quick\?\.includes\('where_are_you'\)/.test(desk) && />Ask when they’ll arrive</.test(desk) && /<QuickMessageFirst tenantId=\{tenantId\} appointmentId=\{quick\.id\}/.test(desk)
    && /mayMessage=\{mayTiming\} opens=\{opensFirst\(tenant, mayEdit\)\} onSaid=/.test(pos));

  console.log('I’ll go help them');
  const { markArrivalStep, ackHelp } = await import('../../src/lib/arrival-steps-server');
  const { arrivalOf } = await import('../../src/lib/arrivals');
  const { stepsOf } = await import('../../src/lib/arrival-steps');
  await db.doc(T).set({ ...tenant, userId: 'own1' });
  await put('dee', { startTime: at(20) });
  await markArrivalStep(db, 't1', { ...tenant, userId: 'own1' }, 'dee', 'help', { now: NOW });
  const notes = async () => (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((n: any) => n.appointmentId === 'dee');
  check('someone who doesn’t see the visit can’t', (await ackHelp(db, 't1', { staffId: 'x9', name: 'Kai Lee' }, 'dee', { now: NOW + 30000 }) as any).status === 403);
  const h: any = await ackHelp(db, 't1', { staffId: 'd1', name: 'Jo Park' }, 'dee', { now: NOW + 30000, seesAll: true });
  const d1: any = (await db.doc(`${T}/appointments/dee`).get()).data(); const pub: any = (await db.doc('appointmentCheckIns/tok_dee').get()).data();
  check('the desk takes it: who’s helping is kept, their link shows their first name only, and everyone’s help notes are marked read', h.ok && h.by === 'Jo' && d1.arrivalSteps.helpBy?.name === 'Jo'
    && pub.arrivalSteps?.helpBy?.name === 'Jo' && !pub.arrivalSteps.helpBy.staffId && (await notes()).filter((n: any) => /help finding/.test(n.message)).every((n: any) => n.read === true));
  const again: any = await ackHelp(db, 't1', { staffId: 'p1', name: 'Mia Lee' }, 'dee', { now: NOW + 40000, seesAll: true });
  check('…once: the next person is told who already is', again.ok && again.already === true && again.by === 'Jo');
  const ch = arrivalOf(d1, NOW + 60000, (v) => String(v));
  check('…the desk’s chip says so', ch.state === 'help' && ch.chip === 'Jo is helping them' && ch.tone === 'info');
  check('asked again later, it’s a new request with nobody on it yet', stepsOf({ startTime: at(20), arrivalSteps: { ...d1.arrivalSteps, helpAt: at(5) } }).helpBy === null);
  await put('rgv', { startTime: at(20), staffId: 'rr' });
  await markArrivalStep(db, 't1', { ...tenant, userId: 'own1' }, 'rgv', 'help', { now: NOW });
  check('a renter’s own guest is theirs to help, not the desk’s', (await ackHelp(db, 't1', { staffId: 'd1', name: 'Jo Park' }, 'rgv', { now: NOW + 30000, seesAll: true }) as any).status === 403
    && (await ackHelp(db, 't1', { staffId: 'rr', name: 'Rosa Lee' }, 'rgv', { now: NOW + 30000 }) as any).ok === true);
  await put('eve', { startTime: at(20) });
  check('nothing to take when they haven’t asked', (await ackHelp(db, 't1', { staffId: 'd1', name: 'Jo Park' }, 'eve', { now: NOW, seesAll: true }) as any).status === 409);
  const day = read('src/components/booking/DayOfView.tsx'); const route = read('src/app/api/desk/arrivals/route.ts');
  check('their page: “Jo is coming to help you”', /title=\{`\$\{steps\.helpBy\.name\} is coming to help you`\}/.test(day) && /Stay where you are if you can\. They’ll find you\./.test(day));
  check('the desk’s button, and the route checks who may', /I’ll go help them/.test(desk) && /r\.arrival\.state === 'help' && r\.arrival\.tone === 'warn'/.test(desk)
    && /const r = await ackHelp\(db, tenantId, w\.actor as any, id, \{ seesAll: w\.actor\.isOwner \|\| actorMay\(w\.actor, 'bookings\.all'\) \}\);/.test(route));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

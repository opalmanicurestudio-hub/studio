// Checks the quick messages from a visit's tiles (board QA-01; lib/quick-message, api/visits/quick-message,
// components/visit/QuickMessageFirst, the visit and the staff app):
//  - "Where are you?" and "Ready for you" are messages of their own in Settings, Messages, that always go and are only
//    sent by hand; ours is warm and complete; the business's own words go when it wrote them
//  - when each can go: today only, "Where are you?" from 15 minutes before their time until they're here, "Ready for
//    you" once they've checked in, neither once the visit has started or is over; a written message any time before
//    it's over
//  - opened first: the email's words when they have an email, the text's too, what it must give (their link; who's
//    ready), and Text, Email or both by how they like to hear; sent by what was chosen; a change refused where only
//    managers may; the same message twice within two minutes refused; on the visit's history, with who and how
//  - a written message is the sender's own words, sent as a message from the team; it needs words
//  - only someone whose role may message clients; never to a client with no way to be reached
//  - the screens: the tiles on the visit and in the staff app, by the same rules; the sheet's line says it's their own
//    words for a written message
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/quick-message.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = []; const audits: any[] = [];
let quietNow = false;   // (the business's quiet hours: a text that can wait is held for the morning, one that can't isn't sent)
let actor: any = { uid: 'p1', name: 'Linh Tran', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { sent.push(x); return x.channel === 'sms' && quietNow ? (x.noHold ? { ok: false, quiet: true } : { ok: false, held: true }) : { ok: true }; } };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async (_d: any, _t: string, e: any) => { audits.push(e); } };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com' }, headers: { get: () => '' } });

(async () => {
  // (Pinned to the middle of a day, so “today” never runs past midnight while it checks.)
  Date.now = () => Date.parse('2026-12-12T19:10:00Z');
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
  const MP = await import('../../src/lib/message-policy');
  const Q = await import('../../src/lib/quick-message');

  console.log('In Settings, Messages');
  const k = ['where_are_you', 'ready_for_you'].map((id) => MP.MESSAGE_KIND_BY_ID[id]);
  check('two messages of their own, that always go, by text or email', k.every((d) => d && d.canDisable === false && !!d.mandatoryNote && d.channels.join() === 'email,sms'));
  check('“Where are you?” must keep their link, so they can answer', JSON.stringify(k[0].requiredTokens) === '["{{link}}"]');
  const tz = 'America/New_York';
  const ours = Q.quickMessageParts('where_are_you', { tenant: { timezone: tz }, first: 'Mia', studio: 'Juniper Nails', staff: 'Linh', time: '2:30 PM', link: 'https://x.test/check-in/t1' });
  check('ours: warm, with their time and their link', /^Hi Mia, we’re ready for your 2:30 PM appointment at Juniper Nails and wanted to check you’re on your way\. .*https:\/\/x\.test\/check-in\/t1$/.test(ours.text), ours.text);
  const ready = Q.quickMessageParts('ready_for_you', { tenant: {}, first: 'Mia', studio: 'Juniper Nails', staff: 'Linh', time: '', link: '' });
  check('“Ready for you” says who’s ready', /^Hi Mia, Linh is ready for you now\./.test(ready.text) && ready.subject === 'Linh is ready for you', ready);
  const own = Q.quickMessageParts('ready_for_you', { tenant: { messagePolicy: { ready_for_you: { smsBody: 'Hi {{client_first}}, come on back, {{staff}} is ready.', body: 'Hi {{client_first}},\n{{staff}} is ready for you.\n{{studio}}' } } }, first: 'Mia', studio: 'Juniper Nails', staff: 'Linh', time: '', link: '' });
  check('the business’s own words go when it wrote them, each channel its own', own.text === 'Hi Mia, come on back, Linh is ready.' && own.lines.join('|') === 'Hi Mia,|Linh is ready for you.|Juniper Nails', own);

  console.log('When each can go');
  const now = Date.parse('2026-12-12T19:20:00Z');   // 2:20 PM in New York
  const at = (m: number) => new Date(now + m * 60000).toISOString();
  const B = (kind: any, a: any) => Q.quickBlocked(kind, { status: 'confirmed', startTime: at(10), ...a }, now, tz);
  check('Where are you?: from 15 minutes before their time', B('where_are_you', {}) === null && /a little early/.test(String(B('where_are_you', { startTime: at(40) }))));
  check('…not once they’re here, or the visit has started, or another day', /already here/.test(String(B('where_are_you', { checkInStatus: 'arrived' }))) && /already started/.test(String(B('where_are_you', { status: 'servicing' })))
    && /today’s visits/.test(String(B('where_are_you', { startTime: at(60 * 24) }))));
  check('Ready for you: only once they’ve checked in', /haven’t checked in/.test(String(B('ready_for_you', {}))) && B('ready_for_you', { checkInStatus: 'arrived' }) === null && B('ready_for_you', { status: 'checked_in' }) === null);
  check('a walk-in is called up from the walk-in line, never with these (a written message is fine)', /walk-in line/.test(String(B('ready_for_you', { checkInStatus: 'arrived', isWalkIn: true })))
    && /walk-in line/.test(String(B('where_are_you', { walkInId: 'w1' }))) && B('custom', { isWalkIn: true }) === null);
  check('a written message any time before it’s over, never after', B('custom', { startTime: at(60 * 24 * 3) }) === null && /over or canceled/.test(String(B('custom', { status: 'completed' }))));

  const T = 'tenants/t1';
  const reset = async (tenant: any = {}, appt: any = {}, client: any = {}) => {
    sent.length = 0; audits.length = 0;
    await db.doc(T).set({ name: 'Juniper Nails', timezone: tz, ...tenant });
    await db.doc(`${T}/clients/c1`).set({ name: 'Mia Lee', phone: '+15125550148', email: 'mia@example.com', ...client });
    await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', role: 'staff' });
    await db.doc(`${T}/appointments/a1`).set({ clientId: 'c1', clientName: 'Mia Lee', staffId: 'p1', staffName: 'Linh Tran', status: 'confirmed', startTime: new Date(Date.now() + 10 * 60000).toISOString(), checkInToken: 'tok1', ...appt });
  };
  const R = await import('../../src/app/api/visits/quick-message/route');
  const call = (body: any) => R.POST(req({ tenantId: 't1', appointmentId: 'a1', ...body }) as any) as any;

  console.log('Opened first');
  await reset();
  let r: any = await call({ kind: 'where_are_you', preview: true });
  check('the email’s words, the text’s too, and what it must give', r.status === 200 && /check you’re on your way/.test(r.body.text) && !!r.body.textAlt && r.body.facts.some((f: any) => f.key === 'link' && /check-in\/tok1$/.test(f.value)), r.body);
  check('…Text and Email by what they can get, set to how they like to hear', r.body.can.text === true && r.body.can.email === true && Array.isArray(r.body.prefer) && r.body.prefer.length === 1, r.body);
  r = await call({ kind: 'where_are_you', text: r.body.textAlt, channels: ['text'] });
  check('sent by text, as chosen, in the text’s words', r.body.ok && sent.length === 1 && sent[0].channel === 'sms' && sent[0].kind === 'where_are_you' && /check-in\/tok1/.test(sent[0].text), sent);
  check('…on the visit’s history, with who and how', audits.length === 1 && /Linh Tran sent Mia Lee “Where are you\?”, by text$/.test(audits[0].summary), audits);
  check('…and on their conversation as sent by that person, to them', sent[0].sentBy?.name === 'Linh Tran' && sent[0].sentBy?.id === 'p1' && sent[0].recipientType === 'client' && sent[0].recipientId === 'c1', sent[0]);
  r = await call({ kind: 'where_are_you', text: 'Hi Mia, where are you?', channels: ['text'] });
  check('the same message again within two minutes is refused', r.status === 409 && /a moment ago/.test(r.body.reason) && sent.length === 1, r.body);

  await reset({ messageSending: { whoCanEdit: 'managers' } }, { checkInStatus: 'arrived' });
  r = await call({ kind: 'ready_for_you', text: 'Hi Mia, Linh is ready, come back now please.', channels: ['email'] });
  check('a change is refused where only managers may change a message, and nothing goes', r.status === 403 && /Only managers/.test(r.body.reason) && sent.length === 0, r.body);
  const pv: any = await call({ kind: 'ready_for_you', preview: true });
  r = await call({ kind: 'ready_for_you', text: pv.body.text, channels: ['email'] });
  check('…the saved wording still goes, by email as chosen', r.body.ok && sent.length === 1 && sent[0].channel === 'email' && /Linh is ready for you/.test(sent[0].subject), sent);
  check('…and “Ready for you” gives who’s ready', pv.body.facts.some((f: any) => f.key === 'staff' && f.value === 'Linh'), pv.body);
  const ar = (await db.doc(`${T}/appointments/a1`).get()).data().arrivalReply;
  check('…and counts as their provider’s “coming now”, so the desk and their page say the same', ar?.kind === 'now' && ar?.by === 'p1', ar);

  console.log('Not opened first');
  await reset();
  r = await call({ kind: 'where_are_you' });
  check('the saved wording goes the way they like to hear, one way', r.body.ok && sent.length === 1, { r: r.body, sent });

  console.log('A message they write');
  await reset();
  r = await call({ kind: 'custom', preview: true });
  check('opens empty, for their own words', r.status === 200 && r.body.text === '' && r.body.facts.length === 0, r.body);
  r = await call({ kind: 'custom', text: '   ', channels: ['text'] });
  check('it needs words', r.status === 400 && /Write something/.test(r.body.reason) && sent.length === 0);
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  r = await call({ kind: 'custom', text: 'Hi Mia, parking is around the back today.', channels: ['text'] });
  check('their own words go as written, as a message from the team (not saved wording, so never “changed”)', r.body.ok && sent[0]?.kind === 'staff_message' && sent[0]?.text === 'Hi Mia, parking is around the back today.' && /a message they wrote/.test(audits[0]?.summary), { r: r.body, sent });
  r = await call({ kind: 'custom', text: 'And one more thing.', channels: ['text'] });
  check('…and can be followed by another straight away', r.body.ok);
  quietNow = true; sent.length = 0;
  r = await call({ kind: 'custom', text: 'Hi Mia, see you tomorrow.', channels: ['text'] });
  check('in quiet hours their own words wait for the morning, and count as on their way: no email doubles them', r.body.ok && r.body.smsHeld === true && sent.length === 1 && sent[0].channel === 'sms' && !sent[0].noHold && /the text goes when your quiet hours end\./.test(r.body.said), { r: r.body, sent });
  await reset({}, { checkInStatus: 'arrived' }); quietNow = true;
  r = await call({ kind: 'ready_for_you', text: (await call({ kind: 'ready_for_you', preview: true })).body.textAlt || 'x', channels: ['text'] });
  check('…while “Ready for you” is never held for the morning: with an email on file, the email goes instead', r.body.ok && sent.some((x) => x.channel === 'sms' && x.noHold === true) && sent.some((x) => x.channel === 'email'), { r: r.body, sent: sent.map((x) => [x.channel, x.noHold]) });
  quietNow = false; await reset({ messageSending: { whoCanEdit: 'managers' } });

  console.log('Who, and when not');
  await reset();
  actor = { uid: 'a2', name: 'Kai Lee', role: 'assistant', isTenantOwner: false, isManager: false, caps: ['team.view'] };
  r = await call({ kind: 'where_are_you', preview: true });
  check('someone whose role doesn’t allow sending this message is refused', r.status === 403 && /doesn’t allow sending this message/.test(r.body.reason));
  actor = { uid: 'p1', name: 'Linh Tran', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  await reset({}, { startTime: new Date(Date.now() + 3 * 864e5).toISOString() });
  r = await call({ kind: 'where_are_you', preview: true });
  check('another day’s visit is refused, saying why', r.status === 409 && /today’s visits/.test(r.body.reason));
  await reset({}, {}, { phone: '', email: '' });
  r = await call({ kind: 'where_are_you', channels: ['email'], text: 'x' });
  check('no way to reach them: refused, nothing sent', r.status === 400 && sent.length === 0, r.body);
  r = await call({ kind: 'where_are_you' });
  check('…and said plainly when sent in the saved wording', r.status === 409 && /let them know in person/.test(r.body.reason), r.body);

  console.log('The screens');
  const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx');
  check('the visit: Where are you?, Ready for you and Write to them, by the same rules and the role', /const mayQuick = \(k: QuickMessageKind\) => \(k === 'custom' \? mayWrite : mayTiming\) && contact && !quickBlocked\(k, appointment, Date\.now\(\), tz, \{ graceMinutes \}\)/.test(sheet)
    && /mayQuick\('where_are_you'\) \? \[\{ key: 'where', label: 'Where are you\?', icon: MapPin, kind: 'time'/.test(sheet) && /mayQuick\('ready_for_you'\) \? \[\{ key: 'ready', label: 'Ready for you', icon: BellRing, kind: 'talk'/.test(sheet)
    && /mayQuick\('custom'\) \? \[\{ key: 'write', label: `Write to \$\{first\}`/.test(sheet) && /<QuickMessageFirst tenantId=\{tenantId\}/.test(sheet));
  const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('the staff app: the same three, never for a renter, by the role', /capsFor\(portalTenant, String\(staffMember\?\.role \|\| ''\)\)\.includes\(k === 'custom' \? 'messages\.written' : 'messages\.timing'\)/.test(portal) && /!isRenter && drawerApt/.test(portal)
    && /quickKinds\.includes\('ready_for_you'\)/.test(portal) && /<QuickMessageFirst tenantId=\{tenantId\} appointmentId=\{String\(quickAsk\.apt\.id\)\}/.test(portal));
  const qmf = read('src/components/visit/QuickMessageFirst.tsx'), of = read('src/components/messages/OpenFirst.tsx');
  check('opened first by the business’s rules, a written message always; its line says they’re their own words', /const open = opens \|\| kind === 'custom';/.test(qmf) && /intro=\{kind === 'custom' \? `Write your message to \$\{first\}\. It goes as you write it\.` : undefined\}/.test(qmf)
    && /\{intro \|\| `Your saved wording from Settings, Messages, filled in for \$\{name\}\. Change anything for this message\.`\}/.test(of));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

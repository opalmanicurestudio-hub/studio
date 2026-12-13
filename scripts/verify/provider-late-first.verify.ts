// Checks that telling the clients after a provider who's running late opens first (board MS-01, "A provider running
// late"; lib/provider-late, api/appointments/provider-late, components/ops/ProviderLateFirst, OpenFirstMany):
//  - "Provider running late" is a message of its own in Settings, Messages: our wording, or the business's, is what each
//    client is shown first and what they're sent; it can't leave out the new time
//  - preview: each affected client's message as it would go, how, and the new time, with nothing saved or sent
//  - the send keeps the times they saw (`at`), sends a changed message to that one client only and records it as edited,
//    and refuses a change, before anything is saved or sent, from someone the business doesn't let change messages
//  - no text to someone who said no to texts
//  - the planner, a visit, the front desk's card and a service running over all open it first where the business has that
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/provider-late-first.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/app') return { getApps: () => [{ name: 'admin' }], initializeApp: () => ({ name: 'admin' }), cert: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
let sent: { url: string; body: any }[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || '');
  sent.push({ url: String(url), body: raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)) });
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) };
};
const emails = () => sent.filter((x) => x.url.includes('resend')).map((x) => x.body);
const texts = () => sent.filter((x) => x.url.includes('twilio')).map((x) => String(x.body.Body || ''));
const toOf = (e: any) => (Array.isArray(e?.to) ? e.to[0] : e?.to);

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'Opal <hello@mail.example.com>';
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  const MP = await import('../../src/lib/message-policy');
  const PL = await import('../../src/lib/provider-late');
  const SF = await import('../../src/lib/send-first');

  console.log('Provider running late, in Settings, Messages');
  const def = MP.MESSAGE_KIND_BY_ID.provider_late;
  check('a message of its own, that always goes, that can’t leave out the new time', !!def && def.group === 'Booking' && def.label === 'Provider running late' && def.canDisable === false && !!def.mandatoryNote && JSON.stringify(def.requiredTokens) === '["{{new_time}}"]' && def.channels.join() === 'email,sms');
  const f = { first: 'Eve', provider: 'Jo', delayMin: 15, newStart: Date.UTC(2026, 11, 12, 19, 20), timeZone: 'America/New_York', credit: 0, studio: 'North Loft' };
  const ours = PL.providerLateWords({}, f);
  check('our wording, said in full, as it was before', ours === 'Hi Eve, Jo is running about 15 minutes behind schedule today, so your appointment is now expected to start at about 2:20 PM. We\'re sorry for the wait, and thank you for your patience. What happens next: to keep your appointment, there\'s nothing you need to do. If the new time doesn\'t work for you, you\'re welcome to reschedule or cancel at no charge using your visit link.', ours);
  check('…with the thank-you credit when the business offers one', PL.providerLateWords({}, { ...f, credit: 5 }).endsWith('using your visit link. If you\'re able to wait, we\'ll add a $5.00 credit to your account as a thank-you.'));
  const own = { messagePolicy: { provider_late: { body: 'Hi {{client_first}}, {{staff}} is {{late}} behind. New time: {{new_time}}.', smsBody: 'Hi {{client_first}}, {{staff}} is {{late}} behind. New time: {{new_time}}.' } } };
  check('the business’s own wording, filled in', PL.providerLateWords(own, f) === 'Hi Eve, Jo is 15 minutes behind. New time: 2:20 PM.');
  check('…and its subject', PL.providerLateSubject({}, f) === 'North Loft: an update on your appointment today');

  // A day: Jo is with someone now; Eve and Lou are next.
  const now = Date.now(); const mid = new Date(now); mid.setHours(24, 0, 0, 0);
  if (mid.getTime() - now < 50 * 60000) { console.log('(near midnight on this machine: the day’s visits would fall into tomorrow, so the rest waits)'); console.log(failures ? `${failures} failed` : 'all passed'); process.exit(failures ? 1 : 0); }
  const iso = (m: number) => new Date(now + m * 60000).toISOString();
  const T = 'tenants/t1';
  const reset = async (tenant: any = {}, eve: any = { email: 'eve@example.com', phone: '+15555550101' }) => {
    for (const c of ['appointments', 'auditLogs', 'messageLog']) for (const d of (await db.collection(`${T}/${c}`).get()).docs) await db.doc(`${T}/${c}/${d.id}`).delete();
    await db.doc(T).set({ name: 'North Loft', timezone: 'America/New_York', ...tenant });
    await db.doc(`${T}/staff/jo`).set({ name: 'Jo Park' });
    await db.doc(`${T}/appointments/now1`).set({ staffId: 'jo', clientName: 'Kai Lee', status: 'servicing', startTime: iso(-30), endTime: iso(0) });
    await db.doc(`${T}/appointments/eve1`).set({ staffId: 'jo', clientName: 'Eve Lang', clientId: 'eve', status: 'confirmed', startTime: iso(5), endTime: iso(25), checkInToken: 'tokE' });
    await db.doc(`${T}/appointments/lou1`).set({ staffId: 'jo', clientName: 'Lou Diaz', clientId: 'lou', status: 'confirmed', startTime: iso(30), endTime: iso(50), checkInToken: 'tokL' });
    await db.doc(`${T}/clients/eve`).set(eve); await db.doc(`${T}/clients/lou`).set({ email: 'lou@example.com' });
    sent = []; };
  const { POST } = await import('../../src/app/api/appointments/provider-late/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', staffId: 'jo', minutes: 20, ...b }), headers: new Map(), nextUrl: { origin: 'https://app.test' } } as any) as any;
  const logs = async () => (await db.collection(`${T}/auditLogs`).get()).docs.map((d: any) => d.data());

  console.log('Opened first');
  await reset();
  let r = await call({ preview: true });
  const g = r.body.guests || [];
  check('each client after them who moves, with the message they’d get, nothing saved or sent', r.body.ok && g.length === 2 && g[0].id === 'eve1' && g[1].id === 'lou1' && sent.length === 0 && !(await db.doc(`${T}/appointments/eve1`).get()).data().providerDelay, r.body);
  const eveWhen = PL.lateClock(now + 20 * 60000, 'America/New_York');
  check('…in our wording, filled in for that client, with the new time it must give', g[0].text === PL.providerLateWords({}, { ...f, first: 'Eve', delayMin: 15, newStart: now + 20 * 60000 }) && JSON.stringify(g[0].facts) === JSON.stringify([{ key: 'time', label: `The new time, ${eveWhen}`, value: eveWhen }]) && g[0].to === 'Eve Lang' && /^Booked .*, now about /.test(g[0].line), g[0]);
  check('…by email until texting is set up', g[0].via.join() === 'email' && g[1].via.join() === 'email');
  check('…and the moment it was worked out, to send with', typeof r.body.at === 'string' && Math.abs(Date.parse(r.body.at) - now) < 60000);

  console.log('Sending');
  await reset();
  r = await call({ texts: { eve1: g[0].text, lou1: `  ${g[1].text} ` } });
  let ls = await logs();
  check('left as they were: the saved wording goes to each, and the new times are saved', r.body.ok && emails().length === 2 && String(emails()[0].html).includes('Jo is running about 15 minutes behind') && (await db.doc(`${T}/appointments/eve1`).get()).data().providerDelay?.minutes === 15 && !ls.some((e: any) => /edited before sending/.test(e.summary)), r.body);
  await reset();
  r = await call({ texts: { eve1: `Hi Eve, so sorry, Jo is behind. New time about ${eveWhen}.`, lou1: g[1].text } });
  ls = await logs();
  const eveMail = emails().find((e: any) => toOf(e) === 'eve@example.com'); const louMail = emails().find((e: any) => toOf(e) === 'lou@example.com');
  check('changed for Eve: she gets it as it was left, Lou gets the saved wording', r.body.ok && String(eveMail?.html).includes(`Hi Eve, so sorry, Jo is behind. New time about ${eveWhen}.`) && String(louMail?.html).includes('Hi Lou, Jo is running about'), { eve: eveMail?.html?.slice?.(0, 200) });
  check('…recorded as edited before sending, for Eve only', ls.some((e: any) => e.targetId === 'eve1' && /, edited before sending$/.test(e.summary)) && !ls.some((e: any) => e.targetId === 'lou1' && /edited/.test(e.summary)) && r.body.affected.find((x: any) => x.id === 'eve1')?.edited === true && !r.body.affected.find((x: any) => x.id === 'lou1')?.edited, ls.map((e: any) => e.summary));
  check('…the saved wording isn’t changed', !(await db.doc(T).get()).data().messagePolicy?.provider_late);
  await reset();
  r = await call({ at: iso(-5), texts: {} });
  check('the times sent are worked out from when they saw them', (await db.doc(`${T}/appointments/eve1`).get()).data().providerDelay?.newStartAt === new Date(Date.parse(iso(-5)) + 20 * 60000).toISOString());
  await reset();
  r = await call({ at: iso(-40), texts: {} });
  check('…but not from long ago', Math.abs(Date.parse((await db.doc(`${T}/appointments/eve1`).get()).data().providerDelay?.newStartAt) - (now + 20 * 60000)) < 60000);

  console.log('A service running over, told once');
  await reset();
  const over = (b: any) => call({ reason: 'overrun', inServiceId: 'now1', minutes: 20, ...b });
  const [o1, o2] = await Promise.all([over({ texts: {} }), over({ texts: {} })]);
  check('two screens sending at once: the next clients are told once', o1.body.ok && o2.body.ok && [o1, o2].filter((x: any) => x.body.already).length === 1 && emails().length === 2, { a: o1.body.already, b: o2.body.already, n: emails().length });
  r = await over({ preview: true });
  check('…and opening it again after says they were told', r.body.ok && r.body.already === true && Array.isArray(r.body.guests) && r.body.guests.length === 0);
  check('the mark is claimed in one step, after the check on who may change it', /const claimed = await db\.runTransaction/.test(read('src/app/api/appointments/provider-late/route.ts')) && read('src/app/api/appointments/provider-late/route.ts').indexOf('Only managers can change a message before sending') < read('src/app/api/appointments/provider-late/route.ts').indexOf('const claimed = await db.runTransaction'));

  console.log('Who can change it');
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  actor = { uid: 'jo', name: 'Jo Park', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await call({ texts: { eve1: 'Hi Eve, Jo is a bit behind, see you soon.' } });
  check('changes kept to managers: a provider’s change is refused, and nothing is saved or sent', r.status === 403 && /Only managers can change a message before sending/.test(r.body.error) && sent.length === 0 && !(await db.doc(`${T}/appointments/eve1`).get()).data().providerDelay, r);
  r = await call({ texts: { eve1: g[0].text } });
  check('…they can still send the saved wording', r.body.ok && emails().length === 2);
  await reset({ messageSending: { openFirst: false } });
  actor = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
  r = await call({ texts: { eve1: 'Hi Eve, Jo is a bit behind, see you soon.' } });
  check('opening first switched off: nobody changes it', r.status === 403 && sent.length === 0);

  console.log('Texts');
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  await reset();
  r = await call({ preview: true });
  check('texting set up: by email and text', r.body.guests[0].via.join() === 'email,text');
  await reset({}, { email: 'eve@example.com', phone: '+15555550101', smsOptOut: true });
  r = await call({ preview: true });
  check('…but never by text to someone who said no to texts', r.body.guests[0].via.join() === 'email');
  r = await call({ texts: {} });
  check('…and that’s how it goes', r.body.ok && texts().length === 0 && emails().some((e: any) => toOf(e) === 'eve@example.com'));
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;

  console.log('On the screens');
  const pf = read('src/components/ops/ProviderLateFirst.tsx'); const many = read('src/components/messages/OpenFirstMany.tsx'); const sheet = read('src/components/messages/OpenFirstSheet.tsx');
  check('it opens first by the business’s rules and its own manager test, the owner included', /return opensFirst\(tenant \|\| \{\}, mgr\);/.test(pf) && /String\(role \|\| ''\) === 'owner' \|\| isManagerRole\(tenant, String\(role \|\| ''\)\)/.test(pf));
  check('…loads each message from the server and sends what they left, with the moment they saw it', /postProviderLate\(\{ \.\.\.body, preview: true \}\)/.test(pf) && /postProviderLate\(\{ \.\.\.body, texts, \.\.\.\(at\.current \? \{ at: at\.current \} : \{\}\), \.\.\.\(via \? \{ channels: via \} : \{\}\) \}\)/.test(pf) && /savedName="Provider running late"/.test(pf));
  check('each client’s own message, checked, with one Send and a few seconds to undo', /missingFacts\(texts\[g\.id\] \|\| '', g\.facts \|\| \[\]\)/.test(many) && /whyItMatters\(missing\[0\]\.key\)/.test(many) && /Send anyway/.test(many) && /UNDO_SECONDS/.test(many) && /Undo<\/button>/.test(many) && /We can’t reach \{name\} by message, so please call them\./.test(many));
  check('…a change is just for that client', /A change is just for that client\. Your saved wording stays the same/.test(many));
  check('the sheet is on the app’s dialog layer, so over a visit or a desk drawer it owns taps, focus and Escape', /import \* as D from '@radix-ui\/react-dialog';/.test(sheet) && /<D\.Root open onOpenChange=\{\(open\) => \{ if \(!open\) onClose\(\); \}\}>/.test(sheet) && /z-\[91\]/.test(sheet) && /<D\.Title /.test(sheet) && /<D\.Close className="min-h-11/.test(sheet));
  check('…and Escape closes only it, not the desk drawer behind it', /onEscapeKeyDown=\{\(e\) => e\.stopPropagation\(\)\}/.test(sheet) && !/\{\/\*/.test(sheet));
  const ov = read('src/components/ops/OverrunPanel.tsx'); const ops = read('src/components/ops/OpsBoard.tsx'); const plan = read('src/app/(app)/planner/page.tsx'); const sh = read('src/components/planner/AppointmentDetailsSheet.tsx');
  check('a service running over', /if \(lateOpensFirst\(tenant, role\)\) \{ setAsk\(a\); return; \}/.test(ov) && /<ProviderLateFirst tenantId=\{tenantId\} ask=\{ask\}/.test(ov) && !/They’ll get:/.test(ov));
  check('the front desk’s provider-late card, when telling them', /if \(m > 0 && tell && lateOpensFirst\(tenant, role, uid\)\) \{ setAsk\(\{ staffId: who, minutes: m \}\); return; \}/.test(ops) && /<ProviderLateFirst tenantId=\{tenantId\} ask=\{ask\}/.test(ops));
  check('the planner', /if \(lateOpensFirst\(selectedTenant, role, currentUser\?\.uid\)\) \{ setLateFirst\(\{ staffId, minutes \}\); return; \}/.test(plan) && /<ProviderLateFirst tenantId=\{tenantId\} ask=\{lateFirst\}/.test(plan));
  check('a visit', /if \(lateOpensFirst\(selectedTenant, role\)\) \{ setLateFirst\(\{ staffId: appointment\.staffId, minutes \}\); return; \}/.test(sh) && /<ProviderLateFirst tenantId=\{tenantId\} ask=\{lateFirst\}/.test(sh));
  check('otherwise each sends at once, in the saved wording', /postProviderLate\(\{ tenantId, \.\.\.a \}\)/.test(ov) && /staffPost\('\/api\/appointments\/provider-late', \{ tenantId, staffId: who, minutes: m, tell \}\)/.test(ops) && /postProviderLate\(\{ tenantId, staffId, minutes \}\)/.test(plan) && /postProviderLate\(\{ tenantId, staffId: appointment\.staffId, minutes \}\)/.test(sh));
  check('the new time, when dropped, says why it matters', SF.whyItMatters('time').includes('new time'));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

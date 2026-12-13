// Checks text, email or both, chosen when a message opens first (board MS-01; lib/reach, lib/reach-server, OpenFirst,
// OpenFirstMany and each route that sends by hand):
//  - it opens with Text and Email to choose, whichever this client can get, set to how they like to hear
//  - no text option for someone with no mobile, who said no to texts, or who replied STOP, or before texting is on,
//    and it says which
//  - the send keeps to the choice, never more than the client can get; an empty or impossible choice is refused; a text
//    chosen but not delivered falls back to email so they're still told
//  - the screens no longer say texting is waiting for approval
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/reach.verify.ts
import Module from 'module';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const emails: any[] = []; const texts: string[] = [];
let actor: any = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  return load.call(this, request, ...rest);
};
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || '');
  if (String(url).includes('resend')) emails.push(raw.startsWith('{') ? JSON.parse(raw) : {});
  if (String(url).includes('twilio')) texts.push(String(Object.fromEntries(new URLSearchParams(raw)).Body || ''));
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) };
};
const read = (p: string) => readFileSync(p, 'utf8');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : []; });

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'Opal <hello@mail.example.com>';
  const on = () => { process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; };
  const off = () => { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM; };
  const R = await import('../../src/lib/reach'); const RS = await import('../../src/lib/reach-server');

  console.log('How they like to hear');
  const both = { email: true, text: true };
  check('texts preferred: text', JSON.stringify(R.preferOf({}, { notificationPreferences: { reminderChannel: 'sms' } }, both)) === '["text"]');
  check('email preferred: email', JSON.stringify(R.preferOf({}, { notificationPreferences: { reminderChannel: 'email' } }, both)) === '["email"]');
  check('no preference: both, or one for a message that goes one way', JSON.stringify(R.preferOf({}, {}, both)) === '["text","email"]' && JSON.stringify(R.preferOf({}, {}, both, 'one')) === '["text"]');
  check('the business sends to everyone the same way: both', JSON.stringify(R.preferOf({ notificationDefaults: { allowClientOverride: false } }, { notificationPreferences: { reminderChannel: 'email' } }, both)) === '["text","email"]');
  check('preferred way not possible: the other', JSON.stringify(R.preferOf({}, { notificationPreferences: { reminderChannel: 'sms' } }, { email: true, text: false })) === '["email"]');

  console.log('What the send keeps to');
  check('no choice made: the usual way', R.chosenVia(undefined, both).use === null && !R.chosenVia(undefined, both).error);
  check('an empty choice, or one they can’t get, is refused', !!R.chosenVia([], both).error && !!R.chosenVia(['text'], { email: true, text: false }).error);
  check('…otherwise exactly what was chosen, within what they can get', JSON.stringify(R.chosenVia(['email', 'text'], { email: true, text: false }).use) === '{"email":true,"text":false}');
  check('in words', R.viaWords(['text', 'email']) === 'by text and email' && R.viaWords({ email: true }) === 'by email');

  console.log('Why there’s no text option');
  const T = 'tenants/t1';
  off();
  check('before texting is on', (await RS.textState(db, 't1', {}, '+15125550148')).why === 'Texting isn’t switched on yet.');
  on();
  check('no mobile number', (await RS.textState(db, 't1', {}, '')).why === 'No mobile number on file.');
  check('they said no to texts', (await RS.textState(db, 't1', { smsOptOut: true }, '+15125550148')).why === 'They’ve asked not to get texts.');
  await db.doc(`${T}/private/smsOptOuts`).set({ '15125550148': '2026-11-01T00:00:00Z' });
  check('they replied STOP', (await RS.textState(db, 't1', {}, '+15125550148')).why === 'They replied STOP, so texts to them are off.');
  await db.doc(`${T}/private/smsOptOuts`).set({});
  check('…otherwise a text can reach them', (await RS.textState(db, 't1', {}, '+15125550148')).ok === true);

  console.log('A cancellation, by text, email or both');
  const reset = async () => {
    await db.doc(T).set({ name: 'North Loft', timezone: 'America/Chicago', publicOrigin: 'https://x.test' });
    await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes', email: 'dana@example.com', phone: '+15125550148' });
    await db.doc(`${T}/appointments/a1`).set({ clientId: 'cl1', clientName: 'Dana Reyes', serviceName: 'Gel manicure', serviceId: 's1', startTime: '2026-12-18T21:30:00Z', status: 'cancelled', cancellationEventId: `ev${Math.random()}`, cancelTold: null });
    for (const d of (await db.collection(`${T}/auditLogs`).get()).docs) await db.doc(`${T}/auditLogs/${d.id}`).delete();
    emails.length = 0; texts.length = 0; };
  const { POST } = await import('../../src/app/api/appointments/cancel-notify/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', appointmentId: 'a1', outcome: { who: 'client', feeDollars: 0 }, ...b }), headers: new Map(), nextUrl: { origin: 'https://x.test' } } as any) as any;
  await reset();
  let r = await call({ preview: true });
  check('it opens with both to choose, set to how they like to hear', JSON.stringify(r.body.can) === '{"email":true,"text":true}' && JSON.stringify(r.body.prefer) === '["text","email"]' && !r.body.textWhy, r.body);
  const shown = r.body.text; const shownText = r.body.textAlt;
  r = await call({ text: shown, channels: ['email'] });
  check('email chosen: only an email', r.body.ok && emails.length === 1 && texts.length === 0, { e: emails.length, t: texts.length });
  await reset();
  r = await call({ text: shownText, channels: ['text'] });
  check('text chosen: only a text', r.body.ok && texts.length === 1 && emails.length === 0, { e: emails.length, t: texts.length });
  await reset();
  r = await call({ text: shown, channels: ['text', 'email'] });
  check('both chosen: both', r.body.ok && texts.length === 1 && emails.length === 1);
  await reset();
  check('nothing chosen is refused, and nothing goes', (await call({ text: shown, channels: [] })).status === 400 && !emails.length && !texts.length);
  await reset(); await db.doc(`${T}/clients/cl1`).set({ notificationPreferences: { reminderChannel: 'sms' } }, { merge: true });
  r = await call({ preview: true });
  check('a client who prefers texts: Text chosen, and the text’s own words come with it', JSON.stringify(r.body.prefer) === '["text"]' && /^Hi Dana, your appointment on .+ has been canceled\./.test(r.body.textAlt) && !/Kind regards/.test(r.body.textAlt) && Array.isArray(r.body.factsAlt), r.body);
  r = await call({ text: r.body.textAlt, channels: ['text'] });
  const logsNow = (await db.collection(`${T}/auditLogs`).get()).docs.map((d: any) => d.data()).filter((e: any) => e.action === 'client.told_cancellation');
  check('…sent as it opened, by text: those words, not counted as changed', r.body.ok && texts.length === 1 && emails.length === 0 && /has been canceled\./.test(texts[0]) && !/reply to this email/.test(texts[0]) && !logsNow.some((e: any) => /edited/.test(e.summary)), { texts, logsNow: logsNow.map((e: any) => e.summary) });
  off(); await reset();
  r = await call({ preview: true });
  check('before texting is on: email only, and it says why', JSON.stringify(r.body.can) === '{"email":true,"text":false}' && r.body.textWhy === 'Texting isn’t switched on yet.' && JSON.stringify(r.body.prefer) === '["email"]', r.body);
  check('…and a text can’t be chosen', (await call({ text: shown, channels: ['text'] })).status === 400 && !texts.length);

  console.log('Running behind, by text or email');
  on();
  await db.doc(`${T}/appointments/m1`).set({ clientName: 'Dana Reyes', clientId: 'cl1', staffId: 'dani', startTime: new Date(Date.now() + 60 * 60000).toISOString(), status: 'confirmed', checkInToken: 'tok1' });
  await db.doc(`${T}/staff/dani`).set({ name: 'Dani Ortiz' });
  const D = await import('../../src/app/api/appointments/delay-tell/route');
  const late = (b: any) => D.POST({ json: async () => ({ tenantId: 't1', appointmentId: 'm1', expectedStartAt: new Date(Date.now() + 80 * 60000).toISOString(), ...b }), headers: new Map(), nextUrl: { origin: 'https://x.test' } } as any) as any;
  emails.length = 0; texts.length = 0;
  r = await late({ preview: true });
  check('it opens with both to choose, a text first as it usually goes', JSON.stringify(r.body.can) === '{"email":true,"text":true}' && JSON.stringify(r.body.prefer) === '["text"]', r.body);
  r = await late({ text: r.body.text, channels: ['email'] });
  check('email chosen: only an email, even with texting on', r.body.ok && emails.length === 1 && texts.length === 0, { e: emails.length, t: texts.length });
  off();

  console.log('On the screens');
  const of = read('src/components/messages/OpenFirst.tsx'); const many = read('src/components/messages/OpenFirstMany.tsx');
  check('Text and Email to choose, 44px, pressed or not, and at least one', /role="group" aria-label="Send by"/.test(of) && /aria-pressed=\{on\}/.test(of) && /inline-flex h-11 items-center rounded-full/.test(of) && /Choose text, email or both\./.test(of) && /\(choosing && !via\.length\)/.test(of));
  check('…why there’s no text, and what’s chosen in the heading', /pv\.textWhy/.test(of) && /`To \$\{pv\.to\}, \$\{viaWords\(via\)\}`/.test(of) && /void send\(words, ways\)/.test(of));
  check('Text alone shows the text’s own words while untouched; changed words are kept, with a check that they read well as a text', /const choose = \(next: Via\[\]\) =>/.test(of) && /if \(!touched && want !== base\) \{ setText\(want === 'text' \? pv\.textAlt : pv\.text\)/.test(of) && /These words were written for an email\. Check they read well as a text before sending\./.test(of) && /const factsNow = base === 'text' && pv\?\.factsAlt/.test(of) && /const startAlt = /.test(of));
  check('no way to reach them: it says why there’s no text, and never that there’s no number', /\{pv\.textWhy\} There’s no email on file either, so \{name\} can’t be told by message\./.test(of) && !/We have no email or number for them/.test(read('src/components/pos/desk/SendFirst.tsx')));
  check('a number on file, but they asked to hear by email: it says so', /reach\.textWhy = 'They’ve asked to hear by email\.'/.test(read('src/app/api/forms/visit/route.ts')));
  check('every route that opens on the email’s words also gives the text’s, and checks a send against what was chosen', ['src/app/api/appointments/cancel-notify/route.ts', 'src/app/api/forms/visit/route.ts', 'src/app/api/notifications/send-completion-link/route.ts', 'src/app/api/desk/collect/route.ts', 'src/app/api/waitlist/route.ts'].every((p) => /textAlt/.test(read(p)) && /use && !use\.email \?/.test(read(p))));
  check('several clients at once: one choice, and anyone who can’t get it that way still gets it', /aria-label="Send by"/.test(many) && /Anyone who can’t get it that way gets it however they can\./.test(many) && /void send\(words, ways\)/.test(many));
  const stale = walk('src/components').filter((p) => /texting is approved|once texting is set up|Until then, email/.test(read(p)));
  check('no screen says texting is waiting for approval', stale.length === 0, stale);
  const routes = ['src/app/api/walkins/route.ts', 'src/app/api/appointments/delay-tell/route.ts', 'src/app/api/appointments/provider-late/route.ts', 'src/app/api/forms/visit/route.ts', 'src/app/api/notifications/send-completion-link/route.ts', 'src/app/api/desk/collect/route.ts', 'src/app/api/appointments/cancel-notify/route.ts', 'src/app/api/waitlist/route.ts'];
  const without = routes.filter((p) => !/reachFor\(/.test(read(p)) || !/channels/.test(read(p)));
  check('every message sent by hand offers the choice and keeps to it', without.length === 0, without);

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

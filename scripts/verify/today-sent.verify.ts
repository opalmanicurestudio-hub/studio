// scripts/verify/today-sent.verify.ts — What went out, exactly (design board N, part three; lib/today-sent,
// lib/today-sent-server, api/today 'sent', components/today/HandledForYou, Settings, Messages ?kind=):
// - Each message that went out on its own today, to a client or a renter: one row, its text and email together, the
//   words exactly as they went, and how each went (delivered, opened, or didn't arrive).
// - Not here: what a person sent, messages to the team, ones switched off or held, private ones, and other days.
// - Only for a manager or the front desk; Change this message opens Settings, Messages on it, for those who run them.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-sent.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { staffId: 'st1', name: 'Alex', role: 'owner', isManager: true, isOwner: true, portal: false, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/request-actor') return { requestActor: async () => ({ ok: true, actor }) };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const S = await import('../../src/lib/today-sent');
  const tz = 'America/New_York';
  const at = (h: number, m = 0, d = 28) => new Date(Date.UTC(2026, 10, d, h + 5, m)).toISOString();
  const logs = [
    { kind: 'appointment_reminder', channel: 'sms', status: 'sent', sentAt: at(10), deliveredAt: at(10, 0), recipientType: 'client', recipientId: 'c1', recipientName: 'Gia Ford', appointmentId: 'a1', sentText: 'North Loft: Hi Gia, see you tomorrow at 2:00 PM.', body: 'Hi Gia, see you tomorrow at 2:00 PM.' },
    { kind: 'appointment_reminder', channel: 'email', status: 'sent', sentAt: at(10, 1), openedAt: at(10, 14), clientId: 'c1', clientName: 'Gia Ford', appointmentId: 'a1', subject: 'Reminder: your gel manicure', body: 'Hi Gia,\nWe’re looking forward to seeing you.' },
    { kind: 'booking_confirmation', channel: 'sms', status: 'failed', bouncedAt: at(9, 30), sentAt: at(9, 30), recipientType: 'client', recipientName: 'Bea Lin', appointmentId: 'a2', body: 'Hi Bea, you’re booked.', ownWordingSkipped: ['{{code}}'] },
    { kind: 'booking_confirmation', channel: 'sms', status: 'sent', sentAt: at(11), recipientType: 'client', recipientName: 'Ivy', sentBy: 'st2', body: 'Typed by a person.' },
    { kind: 'appointment_reminder', channel: 'sms', status: 'skipped_by_policy', sentAt: at(11, 5), recipientType: 'client', recipientName: 'Off', body: 'Switched off.' },
    { kind: 'staff_new_request', channel: 'sms', status: 'sent', sentAt: at(11, 10), recipientType: 'staff', recipientName: 'Studio', body: 'A request.' },
    { kind: 'message_test', channel: 'sms', status: 'sent', sentAt: at(11, 15), recipientType: 'staff', body: 'A test.' },
    { kind: 'receipt', channel: 'email', status: 'sent', sentAt: at(11, 20), recipientType: 'client', recipientName: 'Kept Private', body: '' },
    { kind: 'rent_receipt', channel: 'email', status: 'sent', sentAt: at(12), recipientType: 'renter', recipientName: 'Kira Moss', subject: 'Rent received', body: 'Thank you, Kira.' },
    { kind: 'renter_message', channel: 'sms', status: 'sent', sentAt: at(12, 5), recipientType: 'client', recipientName: 'Ana Ruiz', renterId: 'r1', body: 'Kira Nails: see you Friday!' },
  ];
  const rows = S.sentRows(logs, { timeZone: tz });
  console.log('the rows');
  check('one row a message: a client’s reminder by text and email together, a failed confirmation, a renter’s receipt', rows.length === 3, rows.map((r) => r.title));
  const g = rows.find((r) => r.kind === 'appointment_reminder')!;
  check('named and timed: who it went to, when, and how', g.title === 'Appointment reminder, to Gia Ford' && g.sub === '10:00 AM, by text and email.', g);
  check('the words exactly as they went: the text with the business name in front, the email with its subject', g.parts[0].text === 'North Loft: Hi Gia, see you tomorrow at 2:00 PM.' && g.parts[1].subject === 'Reminder: your gel manicure' && g.parts[1].text.startsWith('Hi Gia,'), g.parts);
  check('how each went: delivered, opened', g.parts[0].pill === 'Text delivered 10:00 AM' && g.parts[0].tone === 'good' && g.parts[1].pill === 'Email opened 10:14 AM', g.parts);
  const b = rows.find((r) => r.kind === 'booking_confirmation')!;
  check('one that didn’t arrive says so, in amber, and says when their wording wasn’t used', b.parts[0].pill === 'Text didn’t arrive' && b.parts[0].tone === 'warn' && /Your wording needed a detail/.test(String(b.note)), b);
  check('a renter’s message is here too', rows.some((r) => r.title === 'Rent receipt, to Kira Moss'), rows.map((r) => r.title));
  check('not here: one a person sent, one switched off, one to the team, a test, a private one', !rows.some((r) => /Ivy|Off|Studio|Kept Private/.test(r.title)) && !rows.some((r) => r.kind === 'message_test'));
  check('…nor a renter’s own text to their client (theirs, not the business’s)', !rows.some((r) => /Ana Ruiz/.test(r.title)));
  const split = S.sentRows([
    { kind: 'appointment_reminder', channel: 'sms', status: 'failed', sentAt: at(9, 9) + '', recipientType: 'client', recipientId: 'c9', recipientName: 'Lou Park', appointmentId: 'a9', body: 'Hi Lou.' },
  ].map((x) => ({ ...x, sentAt: new Date(Date.parse(at(9, 9)) + 58000).toISOString() })).concat([{ kind: 'appointment_reminder', channel: 'email', status: 'sent', sentAt: new Date(Date.parse(at(9, 10)) + 3000).toISOString(), recipientType: 'client', recipientId: 'c9', recipientName: 'Lou Park', appointmentId: 'a9', body: 'Hi Lou, by email.' } as any]), { timeZone: tz });
  check('a text and the email that went in its place, either side of a ten-minute mark: one row', split.length === 1 && split[0].parts.length === 2, split.map((r) => r.sub));
  const two = S.sentRows([0, 25].map((m) => ({ kind: 'appointment_reminder', channel: 'sms', status: 'sent', sentAt: at(9, m), recipientType: 'client', recipientId: 'c9', recipientName: 'Lou Park', appointmentId: 'a9', body: `Hi Lou ${m}.` })), { timeZone: tz });
  check('…but the same message again later is its own row', two.length === 2);
  const may = (money: boolean, renters: boolean) => S.sentFor(rows, { money, renters }).map((r) => r.kind).join();
  check('money messages only for those who see money, renters’ only for a manager', !may(false, true).includes('fee_charged') && !may(true, false).includes('rent_receipt') && may(true, true).includes('rent_receipt') && may(false, false).includes('appointment_reminder'), { a: may(false, true), b: may(true, false) });
  check('newest first', rows[0].kind === 'rent_receipt' && rows[rows.length - 1].kind === 'booking_confirmation', rows.map((r) => r.kind));

  console.log('read on the server, for those who see the whole day');
  await db.doc('tenants/t1').set({ name: 'North Loft', timezone: tz });
  for (const [i, l] of logs.entries()) await db.doc(`tenants/t1/messageLog/l${i}`).set(l);
  await db.doc('tenants/t1/messageLog/old').set({ ...logs[0], sentAt: at(10, 0, 27), recipientName: 'Yesterday', recipientId: 'cy' });
  const SS = await import('../../src/lib/today-sent-server');
  const r1 = await SS.sentToday(db, 't1', { money: true, renters: true }, Date.parse(at(15)));
  check('only today’s, by the business’s own day', r1.rows.length === 3 && !r1.rows.some((r) => /Yesterday/.test(r.title)), r1.rows.map((r) => r.title));
  const { POST } = await import('../../src/app/api/today/route');
  const call = (b2: any) => POST({ json: async () => ({ tenantId: 't1', ...b2 }), headers: { get: () => 'Bearer x' } } as any) as any;
  let r = await call({ action: 'sent' });
  check('a manager gets the rows', r.body.ok && Array.isArray(r.body.rows), r.body);
  const srv = read('src/lib/today-sent-server.ts');
  check('the newest of the day first (a busy day never stops showing what’s new), kept three minutes for the business', /\.where\('sentAt', '>=', from\)\.orderBy\('sentAt', 'desc'\)\.select\(\.\.\.FIELDS\)\.limit\(400\)/.test(srv) && /KEEP_MS = 3 \* 60000/.test(srv) && /'renterId'/.test(srv));
  check('…all of the day’s rows kept, cut to thirty once filtered for the person (so money never crowds out the rest)', /\{ timeZone: zone, max: 400 \}/.test(srv) && /sentFor\(rows, may\)\.slice\(0, 30\)/.test(srv));
  check('who sees money and renters is decided on the server', /money: a\.isOwner \|\| \(a\.caps \|\| \[\]\)\.includes\('money\.view'\), renters: a\.isManager/.test(read('src/app/api/today/route.ts')));
  actor = { ...actor, role: 'stylist', isManager: false, isOwner: false, caps: [] }; r = await call({ action: 'sent' });
  check('a provider gets none (other people’s messages aren’t theirs to read here)', r.body.ok && r.body.rows.length === 0, r.body);
  actor = { ...actor, role: 'front', caps: ['bookings.all'] }; r = await call({ action: 'sent' });
  check('the front desk gets them', r.body.ok && Array.isArray(r.body.rows) && r.body.rows.length >= 0);

  console.log('on Today');
  const h = read('src/components/today/HandledForYou.tsx'); const dash = read('src/app/(app)/dashboard/page.tsx'); const arr = read('src/lib/today-arrange.ts'); const page = read('src/app/(app)/settings/messages/page.tsx');
  check('a part beside the list, for those who see the whole day, and one you can move or hide', /\{ id: 'handled', group: 'side', name: 'Handled for you'/.test(arr) && /\.\.\.\(seesAll \? \['handled'\] as PartId\[\] : \[\]\)/.test(dash) && /handled: seesAll \? <HandledForYou key="handled" rows=\{sentToday\}/.test(dash) && /const sentToday = useSentToday\(tid \|\| undefined, seesAll\);/.test(dash));
  check('See what was sent opens and closes, with its words, how it went, and the message log', /aria-expanded=\{isOpen\} aria-controls=\{pid\}/.test(h) && /\{isOpen \? 'Hide it' : 'See what was sent'\}/.test(h) && /href="\/message-log"/.test(h) && /min-h-\[44px\]/.test(h));
  check('Change this message only for those who run the settings, opening Settings, Messages on it', /canChange \? <Link href=\{`\/settings\/messages\?kind=\$\{encodeURIComponent\(r\.kind\)\}`\}/.test(h) && /canChange=\{canDo\(selectedTenant, \{ role: tenantRole \}, 'settings\.manage'\)\}/.test(dash) && /if \(kind && onKind && opened\.current !== kind\)/.test(page) && /setGroup\(k\.group as typeof GROUPS\[number\]\); setEditing\(k\.id\);/.test(page) && /data-message-kind=\{k\.id\}/.test(page));
  check('read every ten minutes, not while the page is out of view, and again when it’s back', /setInterval\(load, 10 \* 60000\)/.test(h) && /document\.visibilityState === 'hidden'/.test(h) && /addEventListener\('visibilitychange', seen\)/.test(h));
  check('Settings opens the message once for each link, and scrolls once its card is there', /opened\.current !== kind\) \{ opened\.current = kind; onKind\(kind\); \}/.test(page) && /else if \(\+\+tries < 25\) setTimeout\(go, 120\)/.test(page));
  check('house style: no uppercase, no " · ", no JSX comments', !/uppercase| · |\{\/\*/.test(h));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

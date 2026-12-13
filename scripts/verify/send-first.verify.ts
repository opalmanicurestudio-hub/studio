// scripts/verify/send-first.verify.ts — OPEN FIRST (board MS-01, round M1).
// - Calling a walk-in up at the desk opens their "Your turn" message first, filled in from the business's own wording
//   when it wrote one, with what it's there to give (their link, who's ready, where).
// - Sent as the desk left it, to that guest only and once; the saved wording never changes; their visit records it.
// - "Call without a message" sends nothing; left open, the saved wording goes out on its own after 2 minutes.
// - The business can turn it off, or keep changing messages to managers.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/send-first.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const sent: any[] = []; let actor: any = null;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: () => {} };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async () => {}, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => { sent.push(m); return { ok: m.channel === 'email' }; } });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => (actor ? { ok: true, actor, tenant: {} } : { ok: false }) };
  if (request === '@/lib/request-actor' || /\/src\/lib\/request-actor(\.ts)?$/.test(request)) return fake(request, { requestActor: async () => (actor ? { ok: true, actor } : { ok: false, error: 'Please sign in again.', status: 401 }) });
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();
const req = (body: any) => ({ json: async () => body, headers: { get: () => null }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } }) as any;
// (The wall and desk boards poll with view=board; that poll sends call messages that are due.)
const getReq = () => ({ headers: { get: () => null }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams({ tenantId: 't1', view: 'board' }) } }) as any;

(async () => {
  const S = await import('../../src/lib/send-first');
  const NOW = Date.now(); const min = 60000;

  console.log('The rules');
  check('on by default, for everyone on the team', S.opensFirst({}, false) && S.sendFirstOf({}).whoCanEdit === 'everyone');
  check('…managers only when the business says so (its own manager test, passed in); off for everyone when it’s off', !S.opensFirst({ messageSending: { whoCanEdit: 'managers' } }, false) && S.opensFirst({ messageSending: { whoCanEdit: 'managers' } }, true)
    && !S.opensFirst({ messageSending: { openFirst: false } }, true));
  check('the same words, ignoring extra spaces', S.sameText(' Hi  Mai,\n come back ', 'Hi Mai, come back') && !S.sameText('Hi Mai', 'Hi Ana'));
  const facts = [{ key: 'link', label: 'Their link', value: 'https://app.test/check-in/abc' }, { key: 'staff', label: 'Who’s ready, Linh', value: 'Linh' }];
  check('what an edit no longer carries', S.missingFacts('Hi Mai, linh is ready. https://app.test/check-in/abc', facts).length === 0 && S.missingFacts('Hi Mai, come on back!', facts).map((f) => f.key).join() === 'link,staff');
  check('a call waits for the desk for 2 minutes, then not', S.pendingCall({ guestMessagePending: iso(NOW - min) }, NOW) && !S.pendingCall({ guestMessagePending: iso(NOW - 3 * min) }, NOW) && !S.pendingCall({}, NOW));
  check('what a missing fact means, said plainly', /can’t see their place/.test(S.whyItMatters('link')) && /who’s ready/.test(S.whyItMatters('staff')));

  console.log('Calling Mai up, opened first');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', walkInKiosk: { enabled: true }, publicOrigin: 'https://app.test', modules: { kiosk: true } });
  for (const [id, name] of [['linh', 'Linh Tran'], ['vy', 'Vy Le']]) await db.doc(`${T}/staff/${id}`).set({ name, isActive: true });
  await db.doc(`${T}/services/gel`).set({ id: 'gel', name: 'Gel manicure', duration: 45, price: 45 });
  const W = await import('../../src/app/api/walkins/route');
  const join = async (name: string, phone: string): Promise<any> => ((await W.POST(req({ tenantId: 't1', action: 'join', name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.test`, serviceId: 'gel' }))) as any).body;
  const mai = await join('Mai Tran', '7135550148'); const ana = await join('Ana Ruiz', '7135550101');
  const maiId = mai.guests[0].walkInId; const anaId = ana.guests[0].walkInId; const token = mai.guests[0].checkInToken;
  // (The desk calls her up for Linh, with her message opened first.)
  await db.doc(`${T}/walkIns/${maiId}`).set({ status: 'notified', staffId: 'linh', staffName: 'Linh Tran', notifiedAt: iso(Date.now()), guestNotifiedAt: null, guestMessagePending: iso(Date.now()) }, { merge: true });
  sent.length = 0;
  await W.GET(getReq());
  check('while the desk has it open, nothing goes out on its own', !sent.some((m) => m.kind === 'walkin_ready'), sent.map((m) => m.kind));
  let r: any = await W.POST(req({ tenantId: 't1', action: 'call_preview', source: 'desk', walkInId: maiId }));
  check('signed out: asked to sign in again', r.status === 401, r);
  actor = { uid: 'u1', name: 'Bea Cruz', role: 'front_desk', isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await W.POST(req({ tenantId: 't1', action: 'call_preview', source: 'desk', walkInId: maiId }));
  check('the desk sees her message, filled in, with what it’s there to give', r.body?.ok && /Linh/.test(r.body.text) && new RegExp(`/check-in/${token}`).test(r.body.text) && r.body.channel === 'email' && r.body.to === 'Mai Tran'
    && r.body.facts.map((f: any) => f.key).join() === 'link,staff', r.body);
  await db.doc(T).set({ messagePolicy: { walkin_ready: { body: 'Hey {{client_first}}! {{ready_line}} {{link}}' } } }, { merge: true });
  r = await W.POST(req({ tenantId: 't1', action: 'call_preview', source: 'desk', walkInId: maiId }));
  check('…in the business’s own wording, when it wrote one', r.body?.ok && /^Hey Mai!/.test(r.body.text), r.body?.text);
  const edited = 'Hi Mai, come on back, Linh is ready for you. ' + `https://app.test/check-in/${token}`;
  sent.length = 0;
  r = await W.POST(req({ tenantId: 't1', action: 'call_send', source: 'desk', walkInId: maiId, text: edited }));
  const mail = sent.find((m) => m.channel === 'email' && m.kind === 'walkin_ready');
  check('sent as the desk left it, to Mai only, without the saved wording laid over it', r.body?.ok && r.body.delivered && !!mail && mail.text === edited && mail.wordingDone === true && mail.to === 'mai@example.test', { body: r.body, mail });
  const row: any = await get(`${T}/walkIns/${maiId}`);
  check('…marked told, and changed first (worked out by the server, not the browser), by whom', !!row.guestNotifiedAt && row.guestMessageEdited === true && row.guestMessageBy === 'Bea Cruz' && !row.guestMessagePending, row);
  const visit: any = await get(`${T}/appointments/apt-walkin-${maiId}`);
  const entry = (visit?.timeline || []).find((x: any) => x.kind === 'message');
  check('…her visit says it was edited before sending, by whom, and exactly what went', !!entry && /Your turn, by email, edited before sending/.test(entry.text) && entry.by === 'Bea Cruz' && entry.sent === edited, entry);
  check('…and the saved wording didn’t change', (await get(T)).messagePolicy.walkin_ready.body === 'Hey {{client_first}}! {{ready_line}} {{link}}');
  r = await W.POST(req({ tenantId: 't1', action: 'call_send', source: 'desk', walkInId: maiId, text: edited }));
  check('once only', r.status === 409 && /already been told/.test(r.body.error), r);
  sent.length = 0; await W.GET(getReq());
  check('…and the board doesn’t send another', !sent.some((m) => m.kind === 'walkin_ready'));

  console.log('Calling without a message, and left open');
  await db.doc(`${T}/walkIns/${anaId}`).set({ status: 'notified', staffId: 'vy', staffName: 'Vy Le', notifiedAt: iso(Date.now()), guestNotifiedAt: null, guestMessagePending: iso(Date.now()) }, { merge: true });
  sent.length = 0;
  await db.doc(`${T}/appointments/apt-walkin-${anaId}`).set({ timeline: Array.from({ length: 60 }, (_, i) => ({ at: iso(NOW - (60 - i) * 1000), kind: 'note', text: `n${i}` })) }, { merge: true });
  r = await W.POST(req({ tenantId: 't1', action: 'call_skip', source: 'desk', walkInId: anaId }));
  const ar: any = await get(`${T}/walkIns/${anaId}`);
  const atl: any[] = (await get(`${T}/appointments/apt-walkin-${anaId}`))?.timeline || [];
  check('called up without a message: nothing sent, and her visit says so', r.body?.ok && !sent.length && !!ar.guestNotifySkippedAt && atl[atl.length - 1]?.text === 'Called up without a message', ar);
  check('…her visit keeps its last 60 entries, as everywhere', atl.length === 60 && atl[0].text === 'n1', atl.length);
  await db.doc(`${T}/walkIns/${anaId}`).set({ guestNotifiedAt: null, guestNotifySkippedAt: null, notifiedAt: iso(Date.now() - 3 * min), guestMessagePending: iso(Date.now() - 3 * min) }, { merge: true });
  sent.length = 0; await W.GET(getReq());
  check('left open for 2 minutes: the saved wording goes out on its own, so she’s never left untold', sent.some((m) => m.kind === 'walkin_ready' && m.to === 'ana@example.test'), sent.map((m) => m.to));

  console.log('Managers only');
  await db.doc(`${T}/walkIns/${maiId}`).set({ guestNotifiedAt: null, guestMessagePending: iso(Date.now()) }, { merge: true });
  await db.doc(T).set({ messageSending: { openFirst: true, whoCanEdit: 'managers' } }, { merge: true });
  r = await W.POST(req({ tenantId: 't1', action: 'call_send', source: 'desk', walkInId: maiId, text: 'Changed by someone else', edited: false }));
  check('someone who isn’t a manager can’t send a changed message, whatever the browser says about it', r.status === 403 && !(await get(`${T}/walkIns/${maiId}`)).guestNotifiedAt, r);
  sent.length = 0;
  r = await W.POST(req({ tenantId: 't1', action: 'call_send', source: 'desk', walkInId: maiId, saved: true }));
  check('…but can send the saved wording as it is, recorded as not changed and as sent on its own (the desk’s timer, not whoever is signed in)', r.body?.ok === true && (await get(`${T}/walkIns/${maiId}`)).guestMessageEdited === false && (await get(`${T}/walkIns/${maiId}`)).guestMessageBy === 'Walk-ins'
    && ((await get(`${T}/appointments/apt-walkin-${maiId}`))?.timeline || []).some((x: any) => x.by === 'Walk-ins' && /sent on its own/.test(x.text)) && /^Hey Mai!/.test(sent.find((m) => m.kind === 'walkin_ready')?.text || ''), r);
  await db.doc(`${T}/walkIns/${maiId}`).set({ guestNotifiedAt: null, guestMessagePending: iso(Date.now()) }, { merge: true });
  actor = { uid: 'u2', name: 'Dee Park', role: 'shift_lead', isManager: true, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await W.POST(req({ tenantId: 't1', action: 'call_send', source: 'desk', walkInId: maiId, text: 'Changed by a shift lead' }));
  check('…a role with manager permissions (or the owner) can', r.body?.ok === true && (await get(`${T}/walkIns/${maiId}`)).guestMessageEdited === true, r);

  console.log('Telling someone on the waitlist a spot opened (round M1b)');
  const WL = await import('../../src/app/api/waitlist/route');
  const wreq = (body: any) => ({ json: async () => body, headers: { get: () => 'Bearer t' }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } }) as any;
  await db.doc(T).set({ messageSending: { openFirst: true, whoCanEdit: 'everyone' }, messagePolicy: {} }, { merge: true });
  await db.doc(`${T}/waitlist/w1`).set({ status: 'waiting', clientName: 'Rosa Lee', email: 'rosa@example.test', serviceName: 'Gel manicure', notifyCount: 0 });
  actor = { staffId: 'u3', name: 'Kai Lee', role: 'front_desk', isManager: false, isOwner: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  const slot = { holdMinutes: 15, offeredSlot: { date: '2026-12-13', time: '13:00' } };
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', preview: true, ...slot }));
  check('preview: the message as it would go, with the service, the offered time and the hold, and that it opens first', r.body?.ok && r.body.openFirst === true && r.body.to === 'Rosa Lee' && r.body.channel === 'email'
    && r.body.text === 'Hi Rosa, a spot just opened up for your Gel manicure at Juniper Nails on Sun, Dec 13 at 1:00 pm. It’s held for you for 15 minutes. Reply or give us a call and we’ll get you in.'
    && r.body.subject === 'A spot just opened up at Juniper Nails' && r.body.facts.map((f: any) => f.key).join() === 'service,when', r.body);
  check('…nothing sent, nothing marked', !sent.length || !sent.some((m) => m.kind === 'waitlist_opening'), sent.map((m) => m.kind));
  await db.doc(T).set({ messagePolicy: { waitlist_opening: { body: 'Good news {{client_first}}! A time opened{{when_part}}. {{hold_line}}' } } }, { merge: true });
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', preview: true, ...slot }));
  check('…in the business’s own wording, when it wrote one (Settings, Messages)', r.body?.text === 'Good news Rosa! A time opened on Sun, Dec 13 at 1:00 pm. It’s held for you for 15 minutes.', r.body?.text);
  sent.length = 0;
  const mine = 'Good news Rosa! Linh can take you Sunday at 1:00. It’s held for 15 minutes.';
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', message: mine, ...slot }));
  const wmail = sent.find((m) => m.kind === 'waitlist_opening');
  const w1: any = await get(`${T}/waitlist/w1`);
  check('sent as the team left it, to Rosa only, without the saved wording laid over it, and recorded as changed, by whom', r.body?.ok && !!wmail && wmail.text === mine && wmail.wordingDone === true && w1.lastMessageEdited === true && w1.lastMessageBy === 'Kai Lee' && w1.status === 'notified', { wmail, w1 });
  await db.doc(T).set({ messageSending: { openFirst: true, whoCanEdit: 'managers' } }, { merge: true });
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', preview: true, ...slot }));
  check('managers only: it doesn’t open first for someone who isn’t one', r.body?.ok && r.body.openFirst === false, r.body);
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', message: 'Something else', ...slot }));
  check('…and a changed message from them is refused', r.status === 403, r);
  sent.length = 0;
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', ...slot }));
  check('…the saved wording goes as it is, recorded as not changed', r.body?.ok && (await get(`${T}/waitlist/w1`)).lastMessageEdited === false && /^Good news Rosa!/.test(sent.find((m) => m.kind === 'waitlist_opening')?.text || ''), r.body);
  actor = { staffId: 'u2', name: 'Dee Park', role: 'shift_lead', isManager: true, isOwner: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await WL.POST(wreq({ tenantId: 't1', action: 'notify', entryId: 'w1', message: 'From a manager', ...slot }));
  check('…a manager can change it', r.body?.ok === true, r);
  const pol = await import('../../src/lib/message-policy');
  check('“A spot opened up” is in Settings, Messages, under Booking, always on (it only goes when the team sends it)', pol.MESSAGE_KIND_BY_ID.waitlist_opening?.group === 'Booking' && pol.MESSAGE_KIND_BY_ID.waitlist_opening.canDisable === false);

  console.log('Every screen');
  const desk = src('src/components/pos/desk/DeskPOS.tsx'); const sf = src('src/components/pos/desk/SendFirst.tsx') + src('src/components/messages/OpenFirst.tsx'); const page = src('src/app/(app)/settings/messages/page.tsx'); const card = src('src/components/settings/SendFirstSettings.tsx');
  check('the desk: calling up, assigning and calling again all open the message first', /e\.handleAssignStaff\(g\.walkIn, staffId, open \? \{ guestMessagePending/.test(desk) && /label: 'Call them again', hint: 'Gives them the full time to come up again', onSelect: \(\) => callUp\(g\)/.test(desk)
    && /const callAgain = \(key: string\) => \{ const g = active\.find\(\(x\) => x\.key === key\); if \(g\) callUp\(g\); \};/.test(desk) && /<SendFirst tenantId=/.test(desk));
  check('…who may change it is the business’s own manager test, the owner included', /const mayEdit = isManagerRole\(tenant, e\.role\) \|\| \(!!tenant\?\.userId && tenant\.userId === e\.currentUser\?\.uid\);/.test(desk) && /opensFirst\(tenant, mayEdit\)/.test(desk)
    && /opensFirst\(tenant, actor\?\.isManager === true\)/.test(src('src/app/api/walkins/route.ts')));
  check('…open, the call keeps waiting; closed without sending, the desk sends the saved wording when it’s due, with no wall screen needed', /\{ guestMessagePending: new Date\(\)\.toISOString\(\) \}\), 60000\)/.test(desk)
    && /pendingCall\(w, at\)/.test(desk) && /action: 'call_send', walkInId: w\.id, saved: true/.test(desk) && /dueSent\.current\.has\(key\)/.test(desk));
  check('…the browser never says whether it was edited', !/edited/.test(sf.replace(/\/\/.*$/gm, '')), null);
  check('the sheet: Undo, Put it back, Send anyway, and Call without a message', /Sending to \{name\} in \{left\}/.test(sf) && /Put it back/.test(sf) && /Send anyway/.test(sf) && /Call without a message/.test(sf) && /Just for \{name\}\. Your saved wording stays the same/.test(sf) && /If you close this without sending, your saved wording goes out in about 2 minutes\./.test(sf));
  const ws = src('src/components/planner/WaitlistSheet.tsx'); const wm = src('src/components/pos/WaitlistManager.tsx'); const hook = src('src/hooks/useWaitlist.ts');
  check('the waitlist: both screens ask for the message first and open it when the business has that on; the hook no longer writes its own', /action: 'notify', entryId: row\.id, preview: true/.test(ws) && /if \(data\?\.ok && data\.openFirst\)/.test(ws) && /<OpenFirst preview=\{firstFor\.preview\} savedName="A spot opened up"/.test(ws)
    && /notifyPv\.ok && notifyPv\.openFirst && activeEntry/.test(wm) && /savedName="A spot opened up"/.test(wm) && !/a spot just opened up/i.test(hook) && /preview: true/.test(hook));
  check('Settings, Messages: Sending by hand, and who can change a message', /<SendFirstSettings /.test(page) && /Open messages before sending/.test(card) && /Managers only/.test(card));
  const of = src('src/components/messages/OpenFirst.tsx');
  check('the shared sheet’s colors: its own outside the desk, the desk’s inside it (light and dark), never pointing at themselves', /\.desk \.open-first\{--of-ink:var\(--ink\);--of-muted:var\(--muted\);--of-card:var\(--card\);--of-soft:var\(--soft\);--of-warn:var\(--warn\);--of-ok:var\(--ok\)/.test(of)
    && !/--of-([a-z-]+):var\(--of-\1\)/.test(of) && /\.dark \.open-first\{/.test(of));
  const ui = (sf + card + of).replace(/\/\/.*$/gm, '').replace(/className="[^"]*"/g, '');
  check('the new screens: no capitals styling, no “min”, no straight apostrophes in words', !/uppercase/.test(ui) && !/\bmin\b/.test(ui.replace(/min-h|min-w/g, '')) && !/>[^<{]*[a-z]'[a-z][^<{]*</i.test(ui), null);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

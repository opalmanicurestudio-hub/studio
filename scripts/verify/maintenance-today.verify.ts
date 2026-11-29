// scripts/verify/maintenance-today.verify.ts — Maintenance on Today (design board O, part two; lib/maintenance-routing,
// api/maintenance-report, components/today/MaintenanceToday, components/maintenance/RoutingCard):
// - Anyone on the team reports a problem from Today: what's wrong, what kind, where, how soon, a photo.
// - Each kind goes on its own to the person the business chose for it (texted, with their link to answer); a kind with
//   no one chosen waits for a manager. Choosing is for managers, on the Maintenance page.
// - Today shows each open problem as it goes (a manager every one; anyone else, their own), and while the person it
//   went to hasn't answered, when it comes back to a manager.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/maintenance-today.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { uid: 'jo', name: 'Jo Park', isTenantOwner: false, isManager: false, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}), getAdminStorage: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === './audit' || request === '@/lib/audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
let sent: { url: string; body: any }[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || ''); sent.push({ url: String(url), body: raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)) });
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) };
};
const texts = () => sent.filter((x) => x.url.includes('twilio')).map((x) => ({ to: String(x.body.To || ''), body: String(x.body.Body || '') }));

(async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  const R = await import('../../src/lib/maintenance-routing');

  console.log('the rules');
  check('how soon sets how urgent', R.priorityOf('stops') === 'urgent' && R.priorityOf('today') === 'high' && R.priorityOf('wait') === 'normal' && R.priorityOf('x') === 'normal');
  check('who hears about a kind, as kept: known kinds, people who exist', R.routeOf({ maintenanceRouting: { plumbing: 'ray' } }, 'plumbing') === 'ray' && R.routeOf({}, 'plumbing') === null
    && JSON.stringify(R.cleanRouting({ plumbing: 'ray', electrical: 'ghost', request: 'ray', nope: 'ray' }, ['ray', 'dee'])) === JSON.stringify({ plumbing: 'ray' }));
  const now = Date.UTC(2026, 10, 28, 16, 20); const tz = 'America/New_York'; const iso = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 28, h + 5, m)).toISOString();
  const tub = { id: 'k1', title: 'Pedicure tub 2 is leaking', status: 'open', priority: 'urgent', reporter: { name: 'Jo Park', staffId: 'jo' }, photoUrls: ['x'], boothName: 'Pedicure area', createdAt: iso(10, 40),
    assigneeName: 'Ray Diaz', routedAt: iso(10, 41), answerBy: iso(11, 41), updates: [{ at: iso(10, 40), byType: 'staff', note: 'Reported from Today' }, { at: iso(10, 41), byType: 'system', note: 'Ray was texted on their own. Your setting sends plumbing to Ray.' }] };
  const v = R.ticketView(tub, { now: Date.parse(iso(11, 20)), timeZone: tz, me: 'jo', manager: false });
  check('a problem as Today shows it: whose it is, who reported it, what happened on its own', v.flag === 'Sent to Ray' && v.tone === 'warn' && v.by === 'You reported it 10:40 AM, with a photo. Pedicure area.' && v.lines[0].text.startsWith('Ray was texted'), v);
  check('…and while Ray hasn’t answered, when it comes to a manager', v.waiting === 'If Ray hasn’t answered by 11:41 AM, it comes to a manager’s Needs you.', v.waiting);
  const ans = { ...tub, status: 'in_progress', updates: [...tub.updates, { at: iso(11, 20), byType: 'tech', note: 'Coming at 3:00 PM.' }] };
  const va = R.ticketView(ans, { now: Date.parse(iso(11, 30)), timeZone: tz, me: 'alex', manager: true });
  check('once he answers: with him, his answer shown, nothing waiting', R.answered(ans) && va.flag === 'With Ray' && va.tone === 'blue' && va.waiting === null && va.lines.some((l) => l.text === 'Coming at 3:00 PM.') && va.by.startsWith('Jo reported it'), va);
  const moved = { ...tub, routedTo: 'ray', assigneeId: 'lee', assigneeName: 'Lee Moss' };
  check('given to someone else, or under way: no longer waiting on Ray, and nothing comes back to you', R.waitOver(moved) && R.waitOver({ ...tub, routedTo: 'ray', assigneeId: 'ray', status: 'in_progress' }) && !R.waitOver({ ...tub, routedTo: 'ray', assigneeId: 'ray' }) && !R.repairItems([moved], Date.parse(iso(12)), tz).length);
  const MT = await import('../../src/lib/maintenance');
  check('a note the app wrote on its own isn’t anyone answering (the overnight check still asks)', !MT.ticketAcknowledged({ status: 'open', assigneeId: null, updates: [{ byType: 'staff' }, { byType: 'system' }] } as any) && MT.ticketAcknowledged({ status: 'open', assigneeId: null, updates: [{ byType: 'staff' }, { byType: 'owner' }] } as any));
  const none = R.ticketView({ ...tub, assigneeName: null, routedAt: null }, { now, timeZone: tz, manager: true });
  check('no one chosen: No one yet', none.flag === 'No one yet' && none.tone === 'warn');
  const list = [tub, { ...tub, id: 'k2', priority: 'normal', reporter: { name: 'Sam', staffId: 'sam' }, createdAt: iso(11) }, { ...tub, id: 'k3', status: 'resolved' }];
  check('a manager sees every open one, urgent first; anyone else, their own', R.ticketsFor(list, 'alex', true).map((t: any) => t.id).join() === 'k1,k2' && R.ticketsFor(list, 'jo', false).map((t: any) => t.id).join() === 'k1' && R.ticketsFor(list, 'lee', false).length === 0);

  const items = R.repairItems([tub, ans, { ...tub, id: 'k9', assigneeId: null, assigneeName: null, routedAt: null, answerBy: null, source: 'today', category: 'electrical', title: 'The card reader keeps disconnecting', createdAt: iso(10, 58), reporter: { name: 'Lee Moss' } }], Date.parse(iso(11, 50)), tz);
  check('past the promised time with no answer: a manager’s Needs you says so, and opens Maintenance', items.some((x) => x.id === 'fix_wait_k1' && x.title === 'Ray hasn’t answered about “Pedicure tub 2 is leaking”' && /Sent to Ray at 10:41 AM\. Call Ray, or choose someone else/.test(String(x.sub)) && (x.action as any).href === '/maintenance' && x.soon) , items.map((x) => x.title));
  check('…and one no one is set up for comes to you, with who to choose', items.some((x) => x.id === 'fix_none_k9' && /No one is set up for electrical, so it came to you\./.test(String(x.sub)) && (x.action as any).label === 'Choose who handles electrical'), items.map((x) => x.id));
  check('…not before the promised time', !R.repairItems([tub], Date.parse(iso(11, 20)), tz).length);
  check('…nor while it’s still being sent (no flash of “no one has it”)', !R.repairItems([{ ...tub, id: 'kp', pending: true, assigneeId: null, assigneeName: null, routedAt: null, source: 'today', createdAt: iso(11, 49) }], Date.parse(iso(11, 50)), tz).length);
  const hook = read('src/components/today/useNeedsYou.ts');
  check('a manager’s Today reads the open problems with the same query as the Maintenance part (one listener)', /col\('tickets', where\('status', 'in', \['open', 'in_progress'\]\), limit\(100\)\)/.test(hook) && /\.\.\.\(isManager && fullAccount \? repairItems\(\(w\.problems \|\| \[\]\) as any\[\], now, zone\) : \[\]\)/.test(hook) && /query\(collection\(firestore, `tenants\/\$\{tenantId\}\/tickets`\), where\('status', 'in', \['open', 'in_progress'\]\), limit\(100\)\)/.test(read('src/components/today/MaintenanceToday.tsx')));

  console.log('reporting one');
  await db.doc('tenants/t1').set({ name: 'North Loft', timezone: tz, maintenanceRouting: { plumbing: 'ray' } });
  await db.doc('tenants/t1/maintenanceWorkers/ray').set({ name: 'Ray Diaz', phone: '+15555550177', token: 'tk-ray', active: true });
  await db.doc('tenants/t1/maintenanceWorkers/dee').set({ name: 'Dee Ray', phone: '+15555550188', token: 'tk-dee', active: true });
  const { POST } = await import('../../src/app/api/maintenance-report/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', ...b }), headers: { get: () => null }, nextUrl: { origin: 'https://app.test' } } as any) as any;
  sent = []; let r = await call({ action: 'report', what: 'Pedicure tub 2 is leaking', kind: 'plumbing', where: 'Pedicure area', soon: 'stops' });
  const t1 = (await db.doc(`tenants/t1/tickets/${r.body.ticketId}`).get()).data();
  check('it’s a problem on the Maintenance page, from Today, with who reported it (no longer pending once sent)', r.body.ok && t1.pending === undefined && t1.updates.length === 2 && t1.title === 'Pedicure tub 2 is leaking' && t1.category === 'plumbing' && t1.priority === 'urgent' && t1.status === 'open' && t1.reporter.staffId === 'jo' && t1.boothName === 'Pedicure area' && t1.source === 'today' && !!t1.dueAt && !!t1.respondBy, t1);
  check('…sent on its own to the person chosen for plumbing, and it says so', r.body.sentTo === 'Ray' && t1.assigneeId === 'ray' && !!t1.routedAt && !!t1.answerBy && t1.updates.some((u: any) => u.note === 'Ray was texted on their own. Your setting sends plumbing to Ray.'));
  check('…texted, with his link to answer', texts().some((x) => x.to.endsWith('5550177') && /A problem was reported: "Pedicure tub 2 is leaking" at Pedicure area\. It stops work\. Details and to answer: https:\/\/app\.test\/maintain\/t1\?t=tk-ray/.test(x.body)), texts());
  sent = []; r = await call({ action: 'report', what: 'The card reader keeps disconnecting', kind: 'electrical', soon: 'today' });
  const t2 = (await db.doc(`tenants/t1/tickets/${r.body.ticketId}`).get()).data();
  check('a kind with no one chosen waits for a manager, and no one is texted', r.body.ok && r.body.sentTo === null && !t2.assigneeId && t2.updates.some((u: any) => /No one is set up for electrical, so it waits for a manager\./.test(u.note)) && !texts().length, t2);
  r = await call({ action: 'report', what: '   ', kind: 'plumbing' });
  check('nothing said: not sent, and it says what to do', r.status === 400 && /Say what’s wrong/.test(r.body.error));
  await db.doc('tenants/t1/maintenanceWorkers/kim').set({ name: 'Kim Lo', token: 'tk-kim', active: true });
  await db.doc('tenants/t1/maintenanceWorkers/off').set({ name: 'Ola Fern', phone: '+15555550199', token: 'tk-off', active: false });
  await db.doc('tenants/t1').set({ maintenanceRouting: { plumbing: 'ray', cleaning: 'kim', safety: 'off' } }, { merge: true });
  sent = []; r = await call({ action: 'report', what: 'Mop bucket cracked', kind: 'cleaning' });
  const t3 = (await db.doc(`tenants/t1/tickets/${r.body.ticketId}`).get()).data();
  check('the person chosen can’t be reached: it says so, nobody is counted down, and it waits for a manager', r.body.sentTo === null && /Kim is chosen for cleaning but couldn’t be reached by text or email/.test(String(r.body.why)) && !t3.routedAt && !t3.assigneeId && !t3.updates.some((u: any) => /texted|emailed/.test(u.note)), { body: r.body, t3 });
  r = await call({ action: 'report', what: 'Exit sign is out', kind: 'safety' });
  check('…or is switched off: it says that', r.body.sentTo === null && /Ola is chosen for safety but is switched off/.test(String(r.body.why)), r.body);
  actor = { ...actor, isRenter: true }; r = await call({ action: 'report', what: 'Leak', kind: 'plumbing' }); actor = { ...actor, isRenter: false };
  check('a renter reports from their own portal', r.status === 403);

  actor = { uid: 'busy', name: 'Busy Bee', isTenantOwner: false, isManager: false, caps: [] }; let last: any = null;
  for (let i = 0; i < 11; i++) last = await call({ action: 'report', what: `Problem ${i}`, kind: 'other' });
  check('ten reports an hour for each person', last.status === 429 && /ten reports this hour/.test(last.body.error), last.body);
  actor = { uid: 'jo', name: 'Jo Park', isTenantOwner: false, isManager: false, caps: [] };
  console.log('who hears about what');
  r = await call({ action: 'routing', routing: { electrical: 'dee' } });
  check('only a manager chooses', r.status === 403);
  actor = { uid: 'alex', name: 'Alex Kim', isTenantOwner: true, isManager: true, caps: [] };
  r = await call({ action: 'routing', routing: { electrical: 'dee', plumbing: 'ghost', request: 'dee' } });
  check('kept clean: known kinds, people who exist', r.body.ok && JSON.stringify((await db.doc('tenants/t1').get()).data().maintenanceRouting) === JSON.stringify({ electrical: 'dee' }), r.body);

  console.log('on Today, and on the Maintenance page');
  const c = read('src/components/today/MaintenanceToday.tsx'); const dash = read('src/app/(app)/dashboard/page.tsx'); const rc = read('src/components/maintenance/RoutingCard.tsx');
  check('Report a problem: what’s wrong, what kind, where, how soon, a photo, Send it or Cancel', /What’s wrong\?/.test(c) && /aria-label="What kind"/.test(c) && /aria-label="How soon"/.test(c) && /accept="image\/\*"/.test(c) && /Send it/.test(c) && /aria-pressed=\{kind === k\.value\}/.test(c));
  check('…a photo made small before it goes', /Math\.min\(1, 1280 \/ Math\.max\(img\.width, img\.height\)\)/.test(c) && /toDataURL\('image\/jpeg', 0\.8\)/.test(c));
  check('a part beside the list, not for a portal sign-in', /\.\.\.\(meId && tid && !viaPortal \? \['repairs'\] as PartId\[\] : \[\]\)/.test(dash) && /repairs: meId && tid && !viaPortal \? <MaintenanceToday/.test(dash) && /\{ id: 'repairs', group: 'side', name: 'Maintenance'/.test(read('src/lib/today-arrange.ts')));
  check('the Maintenance page: who hears about each kind, saved through the server', /<RoutingCard tenantId=\{tenantId\}/.test(read('src/app/(app)/maintenance/page.tsx')) && /action: 'routing', routing: next/.test(rc) && /No one yet/.test(rc));
  check('house style: 44px, no uppercase, no " · ", no JSX comments', /min-h-\[44px\]/.test(c + rc) && !/uppercase| · |\{\/\*/.test(c + rc));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

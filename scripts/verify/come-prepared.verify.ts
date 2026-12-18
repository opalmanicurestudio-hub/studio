// Checks guests coming prepared (lib/come-prepared, lib/come-prepared-server, the hourly reminders job, the visit's
// Activity, the message and its switch):
//  - two days before a visit and the morning of it, one text and email with their visit link and only what's still
//    left (the business's own list, plus confirming they're coming when it asks for that)
//  - never twice, never right after they booked or were asked, never at night, never for a renter's guest, a request
//    not accepted yet, a visit with no link, or one that's started; nothing when everything's done
//  - off when the business turns it off, or turns reminders off, or is paused; never more than the client wants
//  - what went, how and what it asked for is on the visit, and its Activity says so; nothing is charged or released
//  - a booking shows as "Booked", and "Guest confirmed" only once the guest said so
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/come-prepared.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = [];
const M: any = Module as any; const load = M._load;
const fake = (request: string, fns: any) => { const mock = { __esModule: true, ...fns, default: fns }; const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
let notifyOk = true;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === './notify' || request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: notifyOk }; } });
  if (request === './sms' || request === '@/lib/sms' || /\/src\/lib\/sms(\.ts)?$/.test(request)) return fake(request, { smsConfigured: () => true });
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { prepStepDue, prepItems, PREP_GAP_HOURS, reminderDueMs } = await import('../../src/lib/come-prepared');
  const { prepAskLine } = await import('../../src/lib/come-prepared-words');
  const { comePreparedSweep, prepMessage } = await import('../../src/lib/come-prepared-server');
  const { visitActivity } = await import('../../src/lib/visit-activity');
  const tenant: any = { name: 'Juniper Nails', timezone: 'America/New_York', publicOrigin: 'https://opal.test' };
  const now = Date.parse('2026-12-21T15:00:00.000Z');   // 10 AM in New York
  const iso = (ms: number) => new Date(ms).toISOString(); const H = 3600e3;
  const visit = (over: any = {}) => ({ id: 'v1', status: 'confirmed', checkInToken: 'tok1', clientName: 'Ana Ruiz', clientId: 'c1', serviceId: 's1', startTime: iso(now + 40 * H), createdAt: iso(now - 5 * 24 * H), ...over });

  console.log('When it asks');
  check('two days before, in the daytime', prepStepDue(visit(), now, tenant) === 'two_days');
  check('…not further out, nor the day before (the reminder goes then)', prepStepDue(visit({ startTime: iso(now + 50 * H) }), now, tenant) === null && prepStepDue(visit({ startTime: iso(now + 20 * H) }), now, tenant) === null);
  check('…not at night on the business’s clock', prepStepDue(visit(), Date.parse('2026-12-21T07:00:00.000Z'), tenant) === null);
  const morning = Date.parse('2026-12-23T13:30:00.000Z');   // 8:30 AM in New York
  check('the morning of the visit, from 8, until an hour before', prepStepDue(visit({ startTime: '2026-12-23T19:00:00.000Z' }), morning, tenant) === 'morning'
    && prepStepDue(visit({ startTime: '2026-12-23T14:00:00.000Z' }), morning, tenant) === null && prepStepDue(visit({ startTime: '2026-12-23T19:00:00.000Z' }), Date.parse('2026-12-23T11:30:00.000Z'), tenant) === null);
  check(`never twice, never after two tries, and not within ${PREP_GAP_HOURS} hours of booking or of being asked or reminded`,
    prepStepDue(visit({ prepAsks: { two_days: { at: iso(now - 30 * H), sent: true } } }), now, tenant) === null && prepStepDue(visit({ prepTries: { two_days: 2 } }), now, tenant) === null
    && prepStepDue(visit({ createdAt: iso(now - 2 * H) }), now, tenant) === null && prepStepDue(visit({ reminderSentAt: iso(now - 3 * H) }), now, tenant) === null
    && prepStepDue(visit({ lastRequirementsRequestedAt: iso(now - 9 * H) }), now, tenant) === null && prepStepDue(visit({ formsReminderSentAt: iso(now - 11 * H) }), now, tenant) === 'two_days');
  check('not for a renter’s guest, a request not accepted, one waiting on payment, a visit with no link, or one checked in',
    [visit({ isRenterBooking: true }), visit({ renterProviderId: 'r1' }), visit({ status: 'requested' }), visit({ status: 'pending_payment' }), visit({ checkInToken: '' }), visit({ linkRevokedAt: iso(now) }), visit({ checkInStatus: 'arrived' }), visit({ status: 'cancelled' })]
      .every((a) => prepStepDue(a, now, tenant) === null));

  // Tuesday 9 AM in New York; a visit Wednesday at 7 PM, whose reminder goes the day before at 9 (the default).
  const tue9 = Date.parse('2026-12-22T14:00:00.000Z'); const wed7 = '2026-12-24T00:00:00.000Z';
  check('…and not in the same run as the visit’s own reminder (the business’s day and hour, or the visit’s own timing): the reminder says what’s left too',
    reminderDueMs(visit({ startTime: wed7 }), tenant) === tue9 && prepStepDue(visit({ startTime: wed7 }), tue9, tenant) === null && prepStepDue(visit({ startTime: wed7 }), tue9 - 11 * H, tenant) === null
    && prepStepDue(visit({ startTime: wed7, ownReminder: true, reminderHoursBefore: 30 }), tue9 + 4 * H, tenant) === null
    && prepStepDue(visit({ startTime: wed7 }), tue9, { ...tenant, clientNotify: { daysBefore: 0, sendHour: 9 } }) === 'two_days'
    && prepStepDue(visit({ startTime: wed7, reminderSentAt: iso(tue9 - 26 * H) }), tue9, tenant) === 'two_days');

  console.log('What it asks for');
  const svc = { id: 's1', name: 'Gel manicure', requiredFormIds: ['f1'] }; const forms = [{ id: 'f1', title: 'Health form' }];
  const deposit = { depositAmountCents: 2500, depositStatus: 'pending' };
  check('the forms, the deposit, then confirming they’re coming (the business’s own list, in that order)', JSON.stringify(prepItems(visit(deposit), svc, {}, tenant, forms, true)) === JSON.stringify(['forms', 'deposit', 'confirm']));
  check('…not confirming once they said so, or when the business doesn’t ask', !prepItems(visit({ ...deposit, clientConfirmedAt: iso(now) }), svc, {}, tenant, forms, true).includes('confirm') && !prepItems(visit(deposit), svc, {}, tenant, forms, false).includes('confirm'));
  check('…not what the business switched off, nor what doesn’t apply', !prepItems(visit(deposit), svc, {}, { ...tenant, readiness: { deposit: 'off' } }, forms, true).includes('deposit') && !prepItems(visit(), svc, {}, tenant, forms, true).includes('deposit'));
  check('…nothing when everything’s done', prepItems(visit({ depositAmountCents: 2500, depositStatus: 'paid', clientConfirmedAt: iso(now) }), { id: 's1' }, {}, tenant, forms, true).length === 0);
  const m = prepMessage({ first: 'Ana', studio: 'Juniper Nails', when: 'Wednesday, December 23 at 2:00 AM', items: ['forms', 'deposit', 'confirm'], link: 'https://opal.test/check-in/tok1', step: 'two_days' });
  check('the message: what’s left in plain words, with their link', m.text === 'Hi Ana, to be all set for your visit with Juniper Nails on Wednesday, December 23 at 2:00 AM, could you please sign your form, pay your deposit and confirm you’re coming? It takes a minute: https://opal.test/check-in/tok1'
    && m.tokens.asks === 'sign your form, pay your deposit and confirm you’re coming' && prepMessage({ first: 'Ana', studio: 'Juniper Nails', when: 'x', items: ['card'], link: 'l', step: 'morning' }).subject === 'Before your visit today with Juniper Nails');

  console.log('Sending it');
  const T = 'tenants/t1';
  await db.doc(T).set(tenant);
  await db.doc(`${T}/services/s1`).set(svc); await db.doc(`${T}/consentForms/f1`).set({ title: 'Health form' });
  await db.doc(`${T}/clients/c1`).set({ name: 'Ana Ruiz', email: 'ana@example.test', phone: '+15555550101' });
  await db.doc(`${T}/clients/c2`).set({ name: 'Bea Cruz', email: 'bea@example.test', phone: '+15555550102', notificationPreferences: { reminderChannel: 'none' } });
  await db.doc(`${T}/appointments/v1`).set(visit(deposit));
  await db.doc(`${T}/appointments/v2`).set(visit({ id: 'v2', clientId: 'c2', clientName: 'Bea Cruz', ...deposit }));
  await db.doc(`${T}/appointments/v3`).set(visit({ id: 'v3', depositAmountCents: 2500, depositStatus: 'paid', clientConfirmedAt: iso(now), serviceId: 's9' }));
  await db.doc(`${T}/appointments/v4`).set(visit({ id: 'v4', startTime: iso(now + 72 * H), ...deposit }));
  const n = await comePreparedSweep(db, 't1', tenant, new Date(now));
  const v1 = (await db.doc(`${T}/appointments/v1`).get()).data();
  const mine = sent.filter((x) => x.appointmentId === 'v1');
  check('one text and one email, as "Getting ready for their visit", with the details the business’s own wording can use', n === 1 && mine.length === 2 && mine.every((x) => x.kind === 'visit_prepare' && x.tokens?.link === 'https://opal.test/check-in/tok1' && x.tokens?.asks === 'sign your form, pay your deposit and confirm you’re coming')
    && mine.some((x) => x.channel === 'sms' && x.to === '+15555550101') && mine.some((x) => x.channel === 'email' && x.to === 'ana@example.test' && /Get ready now/.test(x.html) && /Sign your form/.test(x.html)));
  check('…recorded on the visit: when, what it asked for and how (and the visit shows as asked)', v1.prepAsks?.two_days?.sent === true && JSON.stringify(v1.prepAsks.two_days.via) === JSON.stringify(['text', 'email'])
    && JSON.stringify(v1.prepAsks.two_days.items) === JSON.stringify(['forms', 'deposit', 'confirm']) && JSON.stringify(v1.prepAsks.two_days.labels) === JSON.stringify(['Sign the form', 'Pay the deposit', 'Confirm they’re coming'])
    && v1.lastRequirementsRequestedAt === iso(now) && JSON.stringify(v1.requestedItems) === JSON.stringify(['forms', 'deposit', 'confirm']));
  check('…asking them to confirm is the follow-up to confirm, too (no separate one after it)', v1.confirmNudgedAt === iso(now) && v1.confirmAskedAt === iso(now));
  check('…the email lists what’s left in the guest’s own words', mine.some((x) => x.channel === 'email' && /Sign your form/.test(x.html) && /Confirm you’re coming/.test(x.html) && !/Confirm they’re coming/.test(x.html)));
  check('…nothing charged, released or canceled by it', v1.status === 'confirmed' && v1.depositStatus === 'pending' && !v1.cancelledAt);
  const v2 = (await db.doc(`${T}/appointments/v2`).get()).data();
  check('a client who chose no reminders isn’t asked (tried, not marked as asked)', !sent.some((x) => x.appointmentId === 'v2') && !v2.prepAsks?.two_days && v2.prepTries?.two_days === 1);
  check('nothing for a visit that’s all set, or one not yet two days out', !sent.some((x) => x.appointmentId === 'v3' || x.appointmentId === 'v4') && !(await db.doc(`${T}/appointments/v3`).get()).data().prepAsks);
  const before = sent.length;
  await comePreparedSweep(db, 't1', tenant, new Date(now + H));
  check('never twice', !sent.slice(before).some((x) => x.appointmentId === 'v1'));
  await db.doc(`${T}/appointments/v5`).set(visit({ id: 'v5', ...deposit }));
  const off = async (t: any) => { const k = sent.length; await comePreparedSweep(db, 't1', t, new Date(now)); return sent.length === k; };
  check('off when the business turns it off, turns reminders off, or is paused or closed', await off({ ...tenant, clientNotify: { comePrepared: false } }) && await off({ ...tenant, clientNotify: { enabled: false } })
    && await off({ ...tenant, accessLocked: true, accessLockedAt: iso(now) }) && await off({ ...tenant, subscriptionStatus: 'cancelled' }));
  notifyOk = false;
  await comePreparedSweep(db, 't1', tenant, new Date(now));
  const v5 = (await db.doc(`${T}/appointments/v5`).get()).data();
  check('when the message service fails, the mark comes off for one more try', !v5.prepAsks?.two_days && v5.prepTries?.two_days === 1 && prepStepDue({ id: 'v5', ...v5 }, now + H, tenant) === 'two_days');
  notifyOk = true;

  console.log('On the visit');
  const act = visitActivity({ appointment: { ...v1, id: 'v1' }, clientName: 'Ana Ruiz' } as any);
  const line = act.find((x) => /Asked for what’s still needed, two days before/.test(x.title));
  check('its Activity: asked two days before, for what, and how; once (not again as the team’s own ask)', !!line && line.detail === 'Sign the form, pay the deposit, confirm they’re coming. By text and email' && act.filter((x) => /Asked for what’s still needed/.test(x.title)).length === 1);
  check('…and the team’s own ask is still its own line', visitActivity({ appointment: { ...v1, lastRequirementsRequestedAt: iso(now + 5 * H) } } as any).filter((x) => /Asked for what’s still needed/.test(x.title)).length === 2);
  check('…the morning one says so', prepAskLine('morning', { labels: ['Add a card'], via: ['email'] }).title === 'Asked for what’s still needed, the morning of the visit' && prepAskLine('morning', { labels: ['Add a card'], via: ['email'] }).detail === 'Add a card. By email');

  console.log('The desk: not ready yet, today and tomorrow');
  const { notReadyFor } = await import('../../src/lib/come-prepared-server');
  const desk: any = { staffId: 'd1', caps: ['bookings.all', 'messages.links'] }; const mia: any = { staffId: 'mia', caps: ['bookings.own'] };
  await db.doc(`${T}/staff/mia`).set({ name: 'Mia Lee' }); await db.doc(`${T}/staff/rent1`).set({ name: 'Kai Lee', isRenter: true });
  for (const id of ['v1', 'v2', 'v3', 'v4', 'v5']) await db.doc(`${T}/appointments/${id}`).delete();
  const d1 = { ...deposit, staffId: 'mia', serviceName: 'Gel manicure' };
  await db.doc(`${T}/appointments/n1`).set(visit({ id: 'n1', ...d1, startTime: iso(now + 4 * H), prepAsks: { two_days: { at: iso(now - 40 * H), sent: true, via: ['text', 'email'], items: ['forms'] } }, lastRequirementsRequestedAt: iso(now - 40 * H) }));
  await db.doc(`${T}/appointments/n2`).set(visit({ id: 'n2', ...d1, staffId: 'd9', clientName: 'Bea Cruz', startTime: iso(now + 26 * H) }));
  await db.doc(`${T}/appointments/n3`).set(visit({ id: 'n3', depositAmountCents: 2500, depositStatus: 'paid', clientConfirmedAt: iso(now), serviceId: 's9', startTime: iso(now + 5 * H) }));
  await db.doc(`${T}/appointments/n4`).set(visit({ id: 'n4', ...d1, staffId: 'rent1', startTime: iso(now + 6 * H) }));
  await db.doc(`${T}/appointments/n5`).set(visit({ id: 'n5', ...d1, startTime: iso(now + 60 * H) }));
  await db.doc(`${T}/appointments/n6`).set(visit({ id: 'n6', ...d1, status: 'requested', startTime: iso(now + 7 * H) }));
  const nr = await notReadyFor(db, 't1', desk, { now });
  const r1 = nr.rows.find((x) => x.id === 'n1');
  check('today’s and tomorrow’s guests with something left, soonest first; not one that’s all set, a renter’s, a request, or one further out', JSON.stringify(nr.rows.map((x) => x.id)) === JSON.stringify(['n1', 'n2']) && nr.rows[0].day === 'today' && nr.rows[1].day === 'tomorrow');
  check('…what’s left in the business’s words, and what the visit can’t start without', !!r1 && JSON.stringify(r1.items) === JSON.stringify([{ key: 'forms', label: 'Sign the form', needed: true }, { key: 'deposit', label: 'Pay the deposit', needed: true }, { key: 'confirm', label: 'Confirm they’re coming', needed: false }]) && r1.provider === 'Mia');
  check('…when they were last asked, by whom and how, and that they haven’t opened their link since', !!r1?.asked && r1.asked.by === 'app' && r1.asked.via === 'text and email' && r1.asked.opened === false && nr.rows[1].asked === null);
  await db.doc(`${T}/appointments/n1`).set({ linkViews: { visit: { first: iso(now - 2 * H), last: iso(now - 2 * H), count: 1 } } }, { merge: true });
  check('…and once they have', (await notReadyFor(db, 't1', desk, { now })).rows[0].asked?.opened === true);
  check('…whoever may send links can send what’s left; someone who sees only their own sees only their own', nr.canSend === true && nr.auto === true && await (async () => { const m = await notReadyFor(db, 't1', mia, { now }); return m.canSend === false && JSON.stringify(m.rows.map((x) => x.id)) === JSON.stringify(['n1']); })());
  const ui = read('src/components/before/NotReady.tsx'); const route = read('src/app/api/desk/not-ready/route.ts');
  check('the list is the server’s, for the person asking', /const ans = await notReadyFor\(db, tenantId, w\.actor\);/.test(route) && /requestActor\(db, req\.headers\.get\('authorization'\), tenantId\)/.test(route) && /payPost\('\/api\/desk\/not-ready', \{ tenantId \}\)/.test(ui));
  check('…at the top of Coming up', /\{tenantId && <NotReady tenantId=\{tenantId\} \/>\}/.test(read('src/components/before/BeforeTheVisit.tsx')));
  check('“Send what’s left” and “Send to everyone” open first where the business has messages open first, as “What’s still needed”, with only what’s left', /onClick=\{\(\) => \(opens \? setOne\(r\) : void sendNow\(r\)\)\}/.test(ui) && /onClick=\{\(\) => void sendEveryone\(\)\}/.test(ui)
    && /<OpenFirst load=\{\(\) => ask\(one, \{ preview: true \}\)\} savedName="What’s still needed"/.test(ui) && /<OpenFirstMany savedName="What’s still needed"/.test(ui) && /items: r\.items\.map\(\(i\) => i\.key\), reason: 'requirements'/.test(ui));
  check('“Send to everyone” leaves out anyone asked in the last 3 hours, asks first where messages don’t open first, and says why any didn’t go',
    /const due = rows\.filter\(\(r\) => !r\.asked \|\| Date\.now\(\) - Date\.parse\(r\.asked\.at\) > RECENT_HOURS \* 3600e3\);/.test(ui) && /onClick=\{\(\) => \(opens \? setAll\(true\) : setSure\(true\)\)\}/.test(ui)
    && /Yes, send \{due\.length\}/.test(ui) && /missed\.push\(`Not sent to \$\{r\.client\}: /.test(ui) && /load=\{async \(\) => \{ const guests = \(await Promise\.all\(due\.map/.test(ui) && /const tz = tenantTimeZone\(selectedTenant\);/.test(ui));
  check('…only for someone who may send links; buttons 44 points tall', /\{data\.canSend && <div><button type="button"/.test(ui) && (ui.match(/className="h-11 rounded-full/g) || []).length >= 2 && !/uppercase|font-black| · /.test(ui));

  console.log('Wired in, and named');
  const policy = read('src/lib/message-policy.ts'); const sw = read('src/lib/automation-switches.ts');
  check('the message is in Settings, Messages, with their link required, and can be turned off', /id: 'visit_prepare', group: 'Reminders', label: 'Getting ready for their visit'/.test(policy) && /id: 'visit_prepare'[\s\S]{0,700}requiredTokens: \['\{\{link\}\}'\]/.test(policy) && /id: 'visit_prepare'[\s\S]{0,300}canDisable: true/.test(policy));
  check('its switch is under Automations, on unless turned off, with its words on the Messages page', /\{ id: 'come-prepared', kinds: \['visit_prepare'\], who: 'clients', title: 'Ask for what’s still needed before a visit'[^\n]*field: 'clientNotify\.comePrepared', defaultOn: true, words: true \}/.test(sw));
  check('the hourly reminders job runs it', /const \{ comePreparedSweep \} = await import\('@\/lib\/come-prepared-server'\); await comePreparedSweep\(db, tid, tDoc\.data\(\)\);/.test(read('src/app/api/cron/reminders/route.ts')));
  check('the contact record names it', /visit_prepare: 'getting ready for the visit'/.test(read('src/lib/contact-record.ts')));
  check('"Guest confirmed" only once the guest said so; a booking itself is "Booked"', /confirmed: 'Guest confirmed'/.test(read('src/lib/readiness-rules.ts')) && /v\.clientConfirmedAt \? 'Guest confirmed'/.test(read('src/lib/today-items.ts'))
    && /next\.clientConfirmedAt \? \[\{ text: 'Guest confirmed'/.test(read('src/lib/today-solo.ts')) && !/confirmed: 'Confirmed'|'● Confirmed'/.test(read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx'))
    && /apt\.status === 'confirmed' \? 'booked'/.test(read('src/lib/appointment-ticket.ts')) && /apt\?\.status === 'confirmed' \? 'booked'/.test(read('src/components/planner/ScanCheckInDialog.tsx')));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

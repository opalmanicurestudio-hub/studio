// scripts/verify/offboard.verify.ts — stopping booking a client (lib/offboard, lib/offboard-words, api/clients/offboard,
// the client record's card): the three levels, the private reason, settling up, telling the client, holding it
// everywhere, and booking them again.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/offboard.verify.ts
import fs from 'fs';
import path from 'path';
import { makeDb, check, failures } from './fake-db';

const DAY = 864e5;
const NOW = Date.parse('2026-11-28T15:00:00Z');
const T = 'tenants/t1';
const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');
const mgr = { uid: 'u1', name: 'Alex', isManager: true };

async function setup() {
  const db = makeDb();
  await db.doc(T).set({ name: 'North Loft', timezone: 'America/New_York', phone: '(555) 010-2200' });
  await db.doc(`${T}/clients/rob`).set({ name: 'Rob Vance', email: 'rob@example.com', phone: '+15550100', status: 'active', outstandingBalance: 35, unpaidFees: [{ feeId: 'f1', amount: 35 }], loyalty: { balance: 320 }, smsMarketingOptIn: true });
  await db.doc(`${T}/appointments/a1`).set({ clientId: 'rob', clientName: 'Rob Vance', serviceName: 'Gel fill', staffId: 'dani', staffName: 'Dani', startTime: new Date(NOW + 5 * DAY).toISOString(), status: 'confirmed', depositStatus: 'paid', depositAmountCents: 2000, checkInToken: 'tok1' });
  await db.doc(`${T}/depositCredits/dc1`).set({ clientId: 'rob', status: 'available', sourceAppointmentId: 'a1', amountCents: 2000, createdAt: new Date(NOW - DAY).toISOString() });
  await db.doc(`${T}/appointments/a0`).set({ clientId: 'rob', serviceName: 'Gel fill', staffId: 'dani', startTime: new Date(NOW - 20 * DAY).toISOString(), status: 'completed' });
  await db.doc(`${T}/waitlist/w1`).set({ clientId: 'rob', status: 'waiting', serviceId: 'gel' });
  return db;
}

(async () => {
  const W = await import('../../src/lib/offboard-words');
  const O = await import('../../src/lib/offboard');
  const G = await import('../../src/lib/outreach-guard');

  console.log('The words');
  const f: any = { first: 'Rob', business: 'North Loft', phone: '(555) 010-2200', upcoming: [{ id: 'a1', when: 'Thursday, December 3 at 10:00 AM', service: 'Gel fill', staffName: 'Dani', depositCents: 2000 }], balance: 35, waitlist: 1, points: 320, storeCredit: 25, payLink: 'https://x.example/p' };
  const n3 = W.noteFor(f, { level: 'not_booked', balance: 'statement', letter: true })!;
  check('the notice to someone no longer booked: professional, the facts and the amounts, never a reason', /We are writing to let you know that North Loft is no longer able to accept appointments for you\./.test(n3.body) && /has been canceled, and no cancellation fee applies\. Your \$20\.00 deposit will be refunded to you\./.test(n3.body) && /A balance of \$35\.00 remains on your account\. You can pay it securely here: https:\/\/x\.example\/p/.test(n3.body) && !/reason|because|rude|missed|won't|we're/i.test(n3.body), n3.body);
  check('…greets by first name, signs off as the business; the text doesn’t repeat the business name', /^Hi Rob,/.test(n3.body) && /Kind regards,\nNorth Loft$/.test(n3.body) && /^Hi Rob, we are writing to let you know that we are no longer able to accept appointments for you\./.test(n3.text) && !/North Loft/.test(n3.text) && n3.subject === 'Your appointments with North Loft', n3.text);
  check('…a written-off balance isn’t mentioned', !/balance/.test(W.noteFor(f, { level: 'not_booked', balance: 'writeoff', letter: true })!.body));
  const fm = { ...f, membership: { name: 'Gold', price: '$89.00 a month' }, packages: [{ name: 'Pedicure package', left: 2 }] };
  const nmem = W.noteFor(fm, { level: 'not_booked', balance: 'writeoff', letter: true })!;
  check('a canceled membership is stated: canceled, and not charged again', /Your Gold membership has also been canceled, and you will not be charged again\./.test(nmem.body) && W.mustTell({ ...fm, upcoming: [] }, 'not_booked'), nmem.body);
  const n2 = W.noteFor(f, { level: 'desk_only', balance: 'statement', letter: true })!;
  check('front desk only: booked by phone, a deposit each time, the appointment still booked', /appointments with North Loft are booked by phone at \(555\) 010-2200, and a deposit is required for each one\. Your appointment on Thursday, December 3 at 10:00 AM remains booked\./.test(n2.body) && /will be collected when you next book/.test(n2.body), n2.body);
  check('no notice at all for pausing promotional messages', W.noteFor(f, { level: 'no_offers', balance: 'statement', letter: true }) === null && !W.canTell('no_offers'));
  const many = { ...f, upcoming: Array.from({ length: 26 }, (_, i) => ({ id: `v${i}`, when: `Week ${i + 1}`, service: 'Gel fill', staffName: 'Dani', depositCents: i === 25 ? 1000 : 0 })) };
  const nm = W.noteFor(many, { level: 'not_booked', balance: 'writeoff', letter: true })!;
  check('many appointments: the notice gives the count, the first and the last; the list shows five and the rest', /Your 26 upcoming appointments, from Week 1 to Week 26, have been canceled, and no cancellation fee applies\. Your \$10\.00 deposit will be refunded to you\./.test(nm.body)
    && W.whatHappens(many, { level: 'not_booked', balance: 'writeoff', letter: false }).some((r) => /^21 more appointments, the last on Week 26$/.test(r.what) && /A further \$10\.00 in deposits/.test(r.then)), nm.body);
  check('a client whose appointment is canceled must be told', W.mustTell(f, 'not_booked') && !W.mustTell({ ...f, upcoming: [] }, 'not_booked') && !W.mustTell(f, 'desk_only'));
  const rows = W.whatHappens(fm, { level: 'not_booked', balance: 'statement', letter: false });
  check('appointments and account, row by row: appointment, balance (with a choice), membership, package, credit, points, waitlist, messages', rows.length === 8 && /Refunds to process/.test(rows[0].then) && rows[1].choose === true && /^Gold membership, \$89\.00 a month$/.test(rows[2].what) && /not charged again/.test(rows[2].then) && /^Pedicure package, 2 visits remaining$/.test(rows[3].what) && /refund unused visits from the original sale in Books/.test(rows[3].then) && /refund it from the original sale in Books/.test(rows[4].then) && /restored if bookings resume/.test(rows[5].then) && rows[6].then === 'Removed.' && rows[7].then === 'Not sent.', rows);
  const sum = W.summaryFor(fm, { level: 'not_booked', balance: 'writeoff', letter: false }, 'Rob');
  check('the review names each step, including the membership and the notice', sum.includes('Cancel their appointment with no fee, and add $20.00 in deposits to Refunds to process.') && sum.includes('Write off the $35.00 balance.') && sum.includes('Cancel their Gold membership so it is not charged again.') && sum.includes('Send Rob the notice above.'), sum);
  check('the words are professional: no shorthand or casual phrasing anywhere', !/\b(don’t book them anymore|how far|stop offers|nothing optional|texts?\b|visit link)\b/i.test([W.LEVEL_LABEL, W.LEVEL_SUB, W.LEVEL_TAG, W.LEVEL_NOW, W.LEVEL_CONFIRM].map((x) => Object.values(x).join(' ')).join(' ') + W.OFF_REASONS.map((x) => x[1]).join(' ')), W.LEVEL_LABEL);

  console.log('Don’t book them anymore');
  const db = await setup(); const sent: any[] = [];
  const send = async (to: any, m: any) => { sent.push({ to, m }); return 'email' as const; };
  const bad = await O.offboardApply(db, 't1', { ...mgr, isManager: false }, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'] }, NOW, { send });
  check('only a manager or the owner', !bad.ok);
  const noWhy = await O.offboardApply(db, 't1', mgr, { clientId: 'rob', level: 'not_booked' }, NOW, { send });
  check('a reason is required', !noWhy.ok && /reason/.test((noWhy as any).error));
  const r: any = await O.offboardApply(db, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['missed_visits', 'conduct'], note: 'Missed 4 visits since June. Raised his voice at Dani on Nov 12.', balance: 'statement', letter: false }, NOW, { send });
  const c: any = (await db.doc(`${T}/clients/rob`).get()).data();
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('done: status Not booked, the level, when and by whom on the record', r.ok && c.status === 'banned' && c.offboard?.level === 'not_booked' && c.offboard?.by === 'Alex', { r, c: c.offboard });
  check('the reason is never on the client’s record, not even its kind; it’s kept privately, with what was there before', !JSON.stringify(c).includes('Raised his voice') && !JSON.stringify(c).includes('conduct') && (await db.doc(`${T}/private/offboard/notes/rob`).get()).data()?.note?.startsWith('Missed 4') && (await db.doc(`${T}/private/offboard/notes/rob`).get()).data()?.prior?.status === 'active');
  check('the upcoming visit is canceled by the business, with no fee and no late mark; the past one is untouched', a1.status === 'cancelled' && a1.cancelledBy === 'studio' && a1.cancellationFee === 0 && a1.lateCancellation === false && (await db.doc(`${T}/appointments/a0`).get()).data()?.status === 'completed');
  check('…its visit link says so too', (await db.doc('appointmentCheckIns/tok1').get()).data()?.status === 'cancelled');
  const dec = (await db.collection(`${T}/depositDecisions`).get()).docs.map((d: any) => d.data());
  check('the deposit goes to Refunds to process (nothing is refunded from here)', dec.length === 1 && dec[0].outcome === 'refund_pending' && dec[0].amountDollars === 20 && r.refundsQueued === 1, dec);
  check('off the waitlist', (await db.doc(`${T}/waitlist/w1`).get()).data()?.status === 'closed');
  check('a final statement keeps the balance', c.outstandingBalance === 35);
  check('they’re told even with the note switched off, because a visit was canceled; with the deposit and the link to pay', sent.length === 1 && sent[0].to.email === 'rob@example.com' && /\$20\.00 deposit will be refunded to you/.test(sent[0].m.body) && /\$35\.00/.test(sent[0].m.body) && r.told === 'email', sent[0]?.m?.body);
  const nt = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  check('Dani hears her visit was canceled, without the reason', nt.some((x: any) => x.userId === 'dani' && /canceled/.test(x.message) && !/voice|missed/i.test(x.message)));
  check('the history on the record says it, and how they were told', c.offboardHistory?.length === 1 && (await db.doc(`${T}/clients/rob`).get()).data()?.offboardHistory?.[0]?.told === 'email');
  check('nothing optional goes to them', G.outreachHold(c, {}) === 'not_booked' && G.noneOptional(c));

  console.log('Every visit ahead, and only the business’s own');
  const db6 = await setup();
  for (let i = 0; i < 30; i++) await db6.doc(`${T}/appointments/s${i}`).set({ clientId: 'rob', serviceName: 'Gel fill', staffId: 'dani', startTime: new Date(NOW + (7 + i * 7) * DAY).toISOString(), status: 'confirmed' });
  await db6.doc(`${T}/appointments/rent1`).set({ clientId: 'rob', serviceName: 'Brows', staffId: 'rae', isRenterBooking: true, startTime: new Date(NOW + 3 * DAY).toISOString(), status: 'confirmed', depositStatus: 'paid', depositPaidTo: 'renter', depositAmountCents: 1500 });
  const r6: any = await O.offboardApply(db6, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'] }, NOW, { send: async () => 'email' as const });
  const left6 = (await db6.collection(`${T}/appointments`).get()).docs.map((d: any) => ({ id: d.id, ...d.data() })).filter((a: any) => a.status === 'confirmed').map((a: any) => a.id);
  check('a long series: all 31 visits ahead are canceled, not just the first ones', r6.canceled === 31, r6);
  check('a renter’s booking is left to the renter (their own business and money)', left6.join() === 'rent1', left6);

  console.log('Writing off the balance');
  const db2 = await setup(); const r2: any = await O.offboardApply(db2, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['unpaid_balance'], balance: 'writeoff' }, NOW, { send: async () => 'email' as const });
  const c2: any = (await db2.doc(`${T}/clients/rob`).get()).data();
  check('written off as at the desk: nothing owed, recorded as written off, by whom', r2.wroteOff === 35 && c2.outstandingBalance === 0 && c2.unpaidFees.length === 0 && c2.balanceWaived?.by === 'Alex');
  const db3 = await setup(); await db3.doc(`${T}/clients/rob`).set({ unpaidFees: [{ feeId: 'f1', amount: 35, collectingAt: new Date(NOW).toISOString() }] }, { merge: true });
  const r3: any = await O.offboardApply(db3, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['unpaid_balance'], balance: 'writeoff' }, NOW, { send: async () => 'email' as const });
  check('…never while a card payment for it is going through', !r3.ok && /going through/.test(r3.error), r3);

  console.log('Book only through the desk');
  const db4 = await setup(); const s4: any[] = [];
  const r4: any = await O.offboardApply(db4, 't1', mgr, { clientId: 'rob', level: 'desk_only', reasons: ['missed_visits'], letter: false }, NOW, { send: async (to, m) => { s4.push(m); return 'email' as const; } });
  const c4: any = (await db4.doc(`${T}/clients/rob`).get()).data();
  check('every booking takes a deposit; their visit stays; off the waitlist; not told unless chosen', r4.ok && c4.requireDeposit === true && c4.status === 'active' && (await db4.doc(`${T}/appointments/a1`).get()).data()?.status === 'confirmed' && (await db4.doc(`${T}/waitlist/w1`).get()).data()?.status === 'closed' && s4.length === 0);
  check('nothing optional goes to them', G.outreachHold(c4, {}) === 'stopped' && G.noneOptional(c4) && O.deskOnly(c4));
  const u4: any = await O.offboardUndo(db4, 't1', mgr, 'rob', NOW + DAY);
  const c4b: any = (await db4.doc(`${T}/clients/rob`).get()).data();
  check('back to normal booking: the deposit flag as it was before, offers paused until turned back on', u4.ok && c4b.offboard === null && c4b.requireDeposit === false && c4b.offersPaused === true && G.outreachHold(c4b, {}) === 'stopped');
  const on: any = await O.offersBackOn(db4, 't1', mgr, 'rob', NOW + 2 * DAY);
  check('…and offers back on when a manager says so', on.ok && !G.offersStopped((await db4.doc(`${T}/clients/rob`).get()).data()) && (await db4.doc(`${T}/clients/rob`).get()).data()?.offboardHistory?.map((h: any) => h.kind).join() === 'stopped,back,offers_on');

  console.log('Book them again');
  const u1: any = await O.offboardUndo(db, 't1', mgr, 'rob', NOW + DAY);
  const c1: any = (await db.doc(`${T}/clients/rob`).get()).data();
  check('status back to active, the canceled visit stays canceled, offers paused, the reason kept', u1.ok && u1.was === 'not_booked' && c1.status === 'active' && (await db.doc(`${T}/appointments/a1`).get()).data()?.status === 'cancelled' && c1.offersPaused === true && (await db.doc(`${T}/private/offboard/notes/rob`).get()).data()?.notes?.length === 1);
  check('…a second press does nothing more', (await O.offboardUndo(db, 't1', mgr, 'rob', NOW + DAY) as any).already === true);

  console.log('Stop offers only');
  const db5 = await setup(); await O.offboardApply(db5, 't1', mgr, { clientId: 'rob', level: 'no_offers', note: 'Asked us to stop contacting him except about visits.', letter: true }, NOW, { send: async () => { throw new Error('should not send'); } });
  const c5: any = (await db5.doc(`${T}/clients/rob`).get()).data();
  check('visits, waitlist and status as they were; nothing optional; nobody told', c5.status === 'active' && (await db5.doc(`${T}/appointments/a1`).get()).data()?.status === 'confirmed' && (await db5.doc(`${T}/waitlist/w1`).get()).data()?.status === 'waiting' && G.outreachHold(c5, {}, 'service') === 'stopped');

  console.log('Applying twice, and a client already marked the old way');
  const dbA = await setup();
  await O.offboardApply(dbA, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'] }, NOW, { send: async () => 'email' as const });
  await O.offboardApply(dbA, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'], note: 'Adding the details.' }, NOW + 3600e3, { send: async () => 'email' as const });
  check('applying again (to add details) keeps them not to be booked', (await dbA.doc(`${T}/clients/rob`).get()).data()?.status === 'banned');
  const dbB = await setup(); await dbB.doc(`${T}/clients/rob`).set({ status: 'banned' }, { merge: true });
  await O.offboardApply(dbB, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'] }, NOW, { send: async () => 'email' as const });
  check('a client already marked Banned in Edit client stays not to be booked', (await dbB.doc(`${T}/clients/rob`).get()).data()?.status === 'banned');
  check('an overdue membership is described as overdue, not paid', /overdue renewal is not retried/.test(W.whatHappens({ ...f, membership: { name: 'Gold', price: '$89.00 a month', paid: false } }, { level: 'not_booked', balance: 'statement', letter: false }).find((r) => /membership/.test(r.what))?.then || ''));
  const ren = src('lib/memberships/renewals.ts');
  check('a renewal finishing just as the membership is canceled leaves it canceled, and a declined one isn’t retried', /status: stillCanceled \? 'canceled' : 'active'/.test(ren) && /if \(nowSub\.status === 'canceled'\) \{ results\.push/.test(ren));

  console.log('Membership and packages');
  const db7 = await setup();
  await db7.doc(`${T}/memberships/gold`).set({ name: 'Gold', price: 89, interval: 'monthly' });
  await db7.doc(`${T}/clients/rob`).set({ activeMembershipId: 'gold', subscription: { membershipId: 'gold', status: 'active', nextBillingDate: new Date(NOW + 10 * DAY).toISOString() }, activePackages: [{ packageId: 'p1', name: 'Pedicure package', sessionsRemaining: 2 }, { packageId: 'p2', name: 'Used up', sessionsRemaining: 0 }] }, { merge: true });
  await db7.doc(`${T}/subscriptionInstances/si1`).set({ clientId: 'rob', status: 'active' });
  const v7: any = await O.offboardView(db7, 't1', 'rob', NOW);
  check('the record view lists the membership with its price, and only packages with visits left', v7.facts.membership?.name === 'Gold' && v7.facts.membership?.price === '$89.00 a month' && v7.facts.packages?.length === 1 && v7.facts.packages[0].left === 2, v7.facts);
  const s7: any[] = []; const r7: any = await O.offboardApply(db7, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'], balance: 'writeoff' }, NOW, { send: async (_to, m) => { s7.push(m); return 'email' as const; } });
  const c7: any = (await db7.doc(`${T}/clients/rob`).get()).data();
  check('no longer booked: the membership is canceled so renewals never charge it again, and the notice says so', r7.membershipEnded && c7.subscription?.status === 'canceled' && c7.activeMembershipId === null && (await db7.doc(`${T}/subscriptionInstances/si1`).get()).data()?.status === 'cancelled' && /Gold membership has also been canceled, and you will not be charged again/.test(s7[0]?.body || ''), { c7: c7.subscription, body: s7[0]?.body });
  check('…packages stay on the record', c7.activePackages?.[0]?.sessionsRemaining === 2);
  const u7: any = await O.offboardUndo(db7, 't1', mgr, 'rob', NOW + DAY);
  check('restoring bookings doesn’t restart the membership', u7.ok && (await db7.doc(`${T}/clients/rob`).get()).data()?.subscription?.status === 'canceled');
  const db8 = await setup(); await db8.doc(`${T}/memberships/gold`).set({ name: 'Gold', price: 89 }); await db8.doc(`${T}/clients/rob`).set({ activeMembershipId: 'gold', subscription: { membershipId: 'gold', status: 'active' } }, { merge: true });
  await O.offboardApply(db8, 't1', mgr, { clientId: 'rob', level: 'desk_only', reasons: ['missed_visits'] }, NOW, { send: async () => 'email' as const });
  check('front desk only: the membership continues', (await db8.doc(`${T}/clients/rob`).get()).data()?.subscription?.status === 'active');

  console.log('When a restricted client tries to book');
  const db9 = await setup();
  for (const [id, role] of [['own', 'owner'], ['mgr', 'manager'], ['desk', 'front_desk'], ['tech', 'staff']]) await db9.doc(`${T}/staff/${id}`).set({ role, isActive: true });
  const t1 = await O.noteRefusedAttempt(db9, 't1', { clientId: 'rob', name: 'Rob Vance', typed: 'Robert V.', level: 'not_booked', matchedBy: 'phone', startIso: '2026-12-02T21:00:00Z', service: 'Gel fill' }, NOW);
  const nt9 = (await db9.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  check('a booking under another name with their phone number: managers and the owner are told, the front desk and providers aren’t', t1 === 2 && nt9.every((x: any) => ['own', 'mgr'].includes(x.userId)), nt9.map((x: any) => x.userId));
  check('…professionally, with the name used, the time, and how to book a different person; never the reason', /^An online booking used Rob Vance’s phone number\. It was made as Robert V\. for gel fill on Wednesday, December 2 at 4:00 PM\. Rob is not to be booked, so the booking was declined online and they were asked to contact you\. If this is a different person, you can book them as a new client\.$/.test(nt9[0]?.message || ''), nt9[0]?.message);
  check('…at most once a day for each client', (await O.noteRefusedAttempt(db9, 't1', { clientId: 'rob', name: 'Rob Vance', level: 'not_booked', matchedBy: 'record' }, NOW + 3600e3)) === 0);
  const db10 = await setup(); for (const [id, role] of [['own', 'owner'], ['desk', 'front_desk'], ['tech', 'staff']]) await db10.doc(`${T}/staff/${id}`).set({ role, isActive: true });
  await O.noteRefusedAttempt(db10, 't1', { clientId: 'rob', name: 'Rob Vance', level: 'desk_only', matchedBy: 'record', startIso: '2026-12-04T16:00:00Z', service: 'Pedicure' }, NOW);
  const nt10 = (await db10.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  check('front desk only: the front desk is told too, with the deposit reminder', nt10.length === 2 && nt10.some((x: any) => x.userId === 'desk') && /Rob books through the front desk only, so they were asked to call\. A deposit is required when you book them\./.test(nt10[0]?.message || ''), nt10.map((x: any) => x.message));
  const bookSrc = src('app/api/appointments/book/route.ts');
  check('the booking route says it professionally, with the business’s number, and records the attempt', /We’re sorry, we’re unable to complete this booking online\. Please contact us directly\$\{tenant\.phone/.test(bookSrc) && (bookSrc.match(/attempt: /g) || []).length === 4 && /noteRefusedAttempt\(db, String\(tenantId\)/.test(bookSrc));

  console.log('What the front desk sees');
  const tagged = ['components/clients/ClientProfileParts.tsx', 'components/clients/ClientSnapshot.tsx', 'components/clients/ClientsList.tsx'].every((p) => /Front desk bookings only/.test(src(p)) && /Promotional messages paused/.test(src(p)));
  check('the client header, snapshot and list show Front desk bookings only and Promotional messages paused (Not to be booked was already there)', tagged);
  check('an appointment for a front desk only client says a deposit is required', /Front desk bookings only\. A deposit is required for every booking\./.test(src('components/planner/AppointmentDetailsSheet.tsx')));

  console.log('A client marked Banned before restrictions existed');
  const dbL = await setup(); await dbL.doc(`${T}/clients/rob`).set({ status: 'banned', bannedAt: '2026-06-01T12:00:00Z', banReason: 'Repeated no-shows.' }, { merge: true });
  const vL: any = await O.offboardView(dbL, 't1', 'rob', NOW);
  check('shows as not to be booked, with when and the old note, so it can be restored here', vL.level === 'not_booked' && vL.since === '2026-06-01T12:00:00Z' && vL.note === 'Repeated no-shows.', vL);
  const uL: any = await O.offboardUndo(dbL, 't1', mgr, 'rob', NOW);
  check('…and restoring bookings makes them active, with promotional messages paused', uL.ok && uL.was === 'not_booked' && (await dbL.doc(`${T}/clients/rob`).get()).data()?.status === 'active' && (await dbL.doc(`${T}/clients/rob`).get()).data()?.offersPaused === true, uL);

  console.log('Edit client');
  const ecd = src('components/clients/EditClientDialog.tsx');
  check('Edit client offers Active and Archived only; Not to be booked is set and restored through restrictions', !/value="banned"/.test(ecd) && /Open restrictions/.test(ecd) && /onRestrict=\{isPrivacyManager \? /.test(src('app/(app)/clients/[id]/page.tsx')) && /id="client-restrictions"/.test(src('components/clients/StopBookingCard.tsx')));
  check('…a client already not to be booked keeps that status when other details are saved', /field\.value === 'banned' \? <p/.test(ecd));
  check('an appointment for a client not to be booked says so professionally', /Not to be booked\. A manager can restore bookings on the client’s Overview\.\$\{client\?\.banMessage \? ` Note on file: /.test(src('components/planner/AppointmentDetailsSheet.tsx')));

  console.log('It holds everywhere');
  const book = src('app/api/appointments/book/route.ts');
  check('online booking: a desk-only client is turned away online (the team can still book them, with a deposit)', (book.match(/if \(!trust && clientRecord\?\.offboard\?\.level === 'desk_only'\)/g) || []).length === 2);
  check('the phone assistant takes their details for the team', /clientDoc\?\.offboard\?\.level === 'desk_only'/.test(src('lib/booking/create-booking.ts')) && /clientDoc\?\.offboard\?\.level === 'desk_only'/.test(src('app/api/voice/create-booking/route.ts')));
  check('automatic text replies go to a person', /offboard\?\.level === 'desk_only'\) return \{ replied: false/.test(src('lib/text-assist.ts')));
  check('gift card notes, the waitlist, the switch-over notice and the renter thank-you skip anyone stopped', ['lib/gift-cards.ts', 'lib/waitlist-server.ts', 'app/api/import/tell/route.ts', 'app/api/cron/reminders/route.ts'].every((p) => src(p).includes('noneOptional(')));
  check('campaigns count those stopped separately', /skippedStopped\+\+/.test(src('lib/campaigns.ts')) && /stopped: 'promotional messages are paused for them'/.test(src('components/campaigns/AudienceList.tsx')));
  const route = src('app/api/clients/offboard/route.ts'); const card = src('components/clients/StopBookingCard.tsx');
  check('managers and the owner only, on the server', /Only a manager or the owner can do this\./.test(route) && /\['owner', 'admin', 'manager'\]/.test(route));
  check('the card is on the client’s record for managers, and shows the note exactly as it goes', /isPrivacyManager && tenantId && <StopBookingCard/.test(src('app/(app)/clients/[id]/page.tsx')) && /noteFor\(f, choice\)/.test(card) && /summaryFor\(f, choice, first\)/.test(card));
  check('house rules on the card: no uppercase, no heavy weights, 44px buttons, no JSX comments', !/uppercase|font-black|\{\/\*/.test(card) && /min-h-\[44px\]/.test(card));

  const rb = src('lib/rebook-actions.ts'); const vr = src('app/api/visit-rebook/route.ts');
  check('their own visit link can’t book or join the waitlist for someone not booked or desk only', /if \(await selfServeStopped\(db, ctx, rb\)\) return \{ ok: false, error: SELF_SERVE_STOPPED, status: 403 \}/.test(rb) && /if \(await selfServeStopped\(db, ctx, rb\)\) return \{ ok: false, error: SELF_SERVE_STOPPED \}/.test(rb) && /c\.offboard\?\.level === 'desk_only'\) return bad\(/.test(vr));
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

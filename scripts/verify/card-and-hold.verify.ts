// scripts/verify/card-and-hold.verify.ts — A CARD FOR INCIDENTALS, AND THE ONLINE HOLD (RX-01 S3a).
// - Settings › Booking asks who leaves a card on file for incidentals: everyone, new clients only, or off (the older
//   on/off switch still reads as everyone). Asked whatever the booking mode, even when a deposit is paid.
// - New clients only: a client record the booking makes is new; one known to have been in isn't; anyone else is asked,
//   and the booking route lets them off once their visits show they've been in.
// - An online booking's time is held 10 minutes while they pay unless the business sets its own Hold time, read the
//   same way by the calendar, the booking route, the release job, pay links and what clients are told.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/card-and-hold.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const D = await import('../../src/lib/deposit-policy');
  check('who leaves a card: the older switch reads as everyone; off unless set', D.cardForOf({}) === 'off' && D.cardForOf({ bookingMode: { requireCardOnFile: true } }) === 'everyone'
    && D.cardForOf({ bookingMode: { cardFor: 'new', requireCardOnFile: false } }) === 'new' && D.cardForOf({ bookingMode: { cardFor: 'off', requireCardOnFile: true } }) === 'off');
  check('the online hold is 10 minutes unless the business sets one', D.holdMinutesOf({}) === 10 && D.holdMinutesOf({ bookingMode: { holdMinutes: 30 } }) === 30 && D.holdMinutesOf({ bookingMode: { holdMinutes: 0 } }) === 10
    && D.resolveBookingMode({}).holdMinutes === 10 && D.DEFAULT_BOOKING_MODE.holdMinutes === 10);
  const svc = { id: 'gel', name: 'Gel manicure', price: 55 };
  const t = (bm: any, extra: any = {}) => ({ bookingMode: bm, ...extra });
  const plan = (tenant: any, o: any = {}) => D.resolveBookingPlan({ tenant, service: o.service || svc, price: 55, client: o.client, byStaff: o.byStaff, isNewClient: o.isNewClient } as any);
  const pNew = plan(t({ cardFor: 'new' })), pBack = plan(t({ cardFor: 'new' }), { isNewClient: false }), pYes = plan(t({ cardFor: 'new' }), { isNewClient: true });
  check('new clients only: someone who may be new is asked (and marked as only because they may be new); someone who’s been in isn’t',
    pNew.requiresCardOnFile && pNew.cardOnlyIfNew === true && pYes.requiresCardOnFile && pYes.cardOnlyIfNew === true && !pBack.requiresCardOnFile && !pBack.cardOnlyIfNew, [pNew, pBack]);
  const pAll = plan(t({ cardFor: 'everyone' }), { isNewClient: false }), pSvc = plan(t({ cardFor: 'new' }), { isNewClient: false, service: { ...svc, requireCardOnFile: true } });
  const pMode = plan(t({ mode: 'card_on_file', cardFor: 'new' }), { isNewClient: false }), pOff = plan(t({ cardFor: 'off' }));
  check('everyone, a service that asks for one, or the card-on-file mode always ask, returning or not; off asks no one',
    pAll.requiresCardOnFile && !pAll.cardOnlyIfNew && pSvc.requiresCardOnFile && !pSvc.cardOnlyIfNew && pMode.requiresCardOnFile && !pMode.cardOnlyIfNew && !pOff.requiresCardOnFile);
  const pDep = plan(t({ mode: 'deposit_required', cardFor: 'everyone' }, { depositsLive: true, depositPolicy: { mode: 'flat', flatAmount: 20 } }), { service: { ...svc, depositType: 'deposit', depositAmount: 20 } });
  check('asked even when a deposit is paid, and the client is told the time is held for 10 minutes', pDep.requiresCardOnFile && pDep.depositCents > 0 && /held for 10 minutes/.test(pDep.clientNotice), pDep);
  const pRenter = plan(t({ cardFor: 'everyone' }), { service: { ...svc, collectsOwnPayment: true } });
  check('a renter’s own service is never asked for a card (their clients use the renter’s payments)', !pRenter.requiresCardOnFile && !pRenter.cardOnlyIfNew);

  const R = await import('../../src/lib/deposit-release');
  const now = Date.parse('2026-12-12T15:00:00Z'); const held = { id: 'a1', status: 'pending_payment', createdAt: new Date(now - 11 * 60000).toISOString(), startTime: new Date(now + 5 * 864e5).toISOString() };
  check('a checkout left 11 minutes ago is let go by default, and held when the business sets 30 minutes', R.releaseCall(held, now, {}) === 'release' && R.releaseCall(held, now, { bookingMode: { holdMinutes: 30 } }) === 'wait');

  const files: Record<string, string> = { availability: 'src/lib/availability.ts', policies: 'src/lib/booking-policies.ts', release: 'src/lib/release-unpaid.ts', copy: 'src/lib/policy-copy.ts', webhook: 'src/lib/connect-webhook.ts', sessions: 'src/lib/deposit-sessions.ts' };
  const txt = Object.fromEntries(Object.entries(files).map(([k, p]) => [k, src(p)]));
  check('the calendar, booking policies, the release job, what clients are told, late payments and pay links all read the same hold',
    /const holdMsOf = \(input: any\) => holdMinutesOf\(input\?\.tenant\) \* 60000;/.test(txt.availability) && /const PENDING_HOLD_MS = DEFAULT_HOLD_MINUTES \* 60 \* 1000;/.test(txt.availability)
    && /\[DEFAULT_HOLD_MINUTES, 'default'\]/.test(txt.policies) && /const holdMin = holdMinutesOf\(t\);/.test(txt.release) && /holdMinutesOf\(t\) \* 60000\)/.test(txt.copy)
    && /const holdMin = holdMinutesOf\(biz\);/.test(txt.webhook) && /const holdMin = holdMinutesOf\(tenant\);/.test(txt.sessions)
    && !Object.values(txt).some((x) => /holdMinutes\) : 30\b/.test(x)) && !/PENDING_HOLD_MS/.test(src('src/app/api/appointments/book/route.ts').replace(/\/\/.*$/gm, '')));
  // A payment after the hold ran out is never confirmed onto a time someone else took since.
  const nowT = Date.parse('2026-12-12T15:00:00Z'); const at = (m: number) => new Date(nowT + m * 60000).toISOString();
  const mine = { id: 'a1', staffId: 'kim', status: 'pending_payment', createdAt: at(-15), startTime: at(240), endTime: at(300) };
  const theirs = { id: 'a2', staffId: 'kim', status: 'confirmed', createdAt: at(-5), startTime: at(270), endTime: at(330) };
  check('a hold past its time with someone else booked over it is taken; one still inside its time, a desk hold, another provider, or a cancelled booking isn’t',
    R.holdRanOut(mine, {}, nowT) && !!R.takenBy(mine, [mine, theirs], {}, nowT) && !R.holdRanOut({ ...mine, createdAt: at(-5) }, {}, nowT) && !R.holdRanOut({ ...mine, paymentDueAt: at(600) }, {}, nowT)
    && !R.holdRanOut({ ...mine, depositDeskHold: true }, {}, nowT) && !R.takenBy(mine, [{ ...theirs, staffId: 'vy' }], {}, nowT) && !R.takenBy(mine, [{ ...theirs, status: 'cancelled' }], {}, nowT)
    && !R.takenBy(mine, [{ ...theirs, status: 'pending_payment', createdAt: at(-30) }], {}, nowT) && !R.holdRanOut(mine, { bookingMode: { holdMinutes: 30 } }, nowT));
  // The whole step, on a database: paid at minute 15 after someone else booked the time at minute 12 → recorded, let go,
  // flagged; the same payment with the time still free → confirmed.
  const OD = await import('../../src/lib/online-deposit');
  const db = makeDb(); const T = 'tenants/t1'; const at2 = (m: number) => new Date(Date.now() + m * 60000).toISOString();
  await db.doc(T).set({ name: 'Juniper Nails' });
  await db.doc(`${T}/appointments/h1`).set({ id: 'h1', staffId: 'kim', clientId: 'rosa', status: 'pending_payment', depositAmountCents: 2000, createdAt: at2(-15), startTime: at2(240), endTime: at2(300) });
  await db.doc(`${T}/appointments/n1`).set({ id: 'n1', staffId: 'kim', clientId: 'mai', status: 'confirmed', createdAt: at2(-3), startTime: at2(240), endTime: at2(300) });
  await db.doc(`${T}/appointments/h2`).set({ id: 'h2', staffId: 'vy', clientId: 'ana', status: 'pending_payment', depositAmountCents: 2000, createdAt: at2(-15), startTime: at2(240), endTime: at2(300) });
  const r1: any = await OD.recordOnlineDeposit(db, 't1', { appointmentId: 'h1', sessionId: 'cs_1', paymentIntentId: 'pi_1', paidCents: 2000, via: 'online booking' } as any);
  const r2: any = await OD.recordOnlineDeposit(db, 't1', { appointmentId: 'h2', sessionId: 'cs_2', paymentIntentId: 'pi_2', paidCents: 2000, via: 'online booking' } as any);
  const h1: any = (await db.doc(`${T}/appointments/h1`).get()).data(); const h2: any = (await db.doc(`${T}/appointments/h2`).get()).data();
  check('on a database: a late payment for a taken time is recorded and flagged, the visit let go; for a free time it’s confirmed',
    r1?.released === true && h1.status === 'cancelled' && h1.depositStatus === 'paid' && h1.needsAttention === 'deposit_paid_after_hold_released' && h1.cancellationReason === 'payment_not_received'
    && r2?.released === false && h2.status === 'confirmed' && h2.depositStatus === 'paid' && !h2.needsAttention, { r1, h1, r2, h2 });
  const od = src('src/lib/online-deposit.ts');
  check('the payment is recorded and flagged (re-confirm or refund), the visit let go, and the pay page doesn’t open for a taken time',
    (od.match(/const taken = twice \? false : await takenSince\(tx, db, tenantId, d\.appointmentId, ap\);/g) || []).length === 2 && (od.match(/const released = ap\.status === 'cancelled' \|\| ap\.status === 'canceled' \|\| taken;/g) || []).length === 2
    && (od.match(/\.\.\.\(taken \? \{ cancellationReason: 'payment_not_received', cancelledAt: now, releasedAt: now, cancelledBy: 'system' \} : \{\}\),/g) || []).length === 2
    && /if \(holdRanOut\(ap, tz, Date\.now\(\)\) && await timeTaken\(\(r: any\) => r\.get\(\), db, tenantId/.test(src('src/app/api/stripe/deposit/route.ts'))
    && /if \(holdRanOut\(ap, tn, nowMs\)\) taken = await timeTaken\(\(r: any\) => tx\.get\(r\), db, tenantId/.test(src('src/lib/deposit-record.ts')));
  // The last room or station counts too: another provider's booking can take it (RX-01 S3a, the gap closed).
  const dbR = makeDb(); const TR = 'tenants/t2';
  await dbR.doc(TR).set({ name: 'Juniper Nails' });
  await dbR.doc(`${TR}/resources/spa`).set({ name: 'Pedicure chair', capacity: 1 });
  await dbR.doc(`${TR}/resources/rooms`).set({ name: 'Facial room', capacity: 2 });
  await dbR.doc(`${TR}/services/pedi`).set({ name: 'Pedicure', requiredResourceIds: ['spa'] });
  await dbR.doc(`${TR}/services/facial`).set({ name: 'Facial', requiredResourceIds: ['rooms'] });
  const hold = (id: string, staffId: string, serviceId: string, extra: any = {}) => ({ id, staffId, serviceId, status: 'pending_payment', createdAt: at2(-15), startTime: at2(240), endTime: at2(300), ...extra });
  const booked = (id: string, staffId: string, serviceId: string, extra: any = {}) => ({ id, staffId, serviceId, status: 'confirmed', createdAt: at2(-3), startTime: at2(250), endTime: at2(310), ...extra });
  for (const x of [booked('b1', 'vy', 'pedi'), booked('b2', 'linh', 'facial'), booked('b3', 'tam', 'facial', { requiredResourceIds: ['rooms'] }), booked('b4', 'mai', 'facial', { status: 'cancelled' })]) await dbR.doc(`${TR}/appointments/${x.id}`).set(x);
  const get = (r: any) => r.get(); const nowR = Date.now();
  const pedi = await R.timeTaken(get, dbR, 't2', hold('p1', 'kim', 'pedi'), {}, nowR);
  const pediRecorded = await R.timeTaken(get, dbR, 't2', hold('p2', 'kim', 'other', { requiredResourceIds: ['spa'] }), {}, nowR);
  const facial2 = await R.timeTaken(get, dbR, 't2', hold('f1', 'kim', 'facial'), {}, nowR);
  await dbR.doc(`${TR}/appointments/b3`).set({ status: 'cancelled' }, { merge: true });
  const facial1 = await R.timeTaken(get, dbR, 't2', hold('f2', 'kim', 'facial'), {}, nowR);
  const noRoom = await R.timeTaken(get, dbR, 't2', hold('n1', 'kim', 'none'), {}, nowR);
  const fresh = await R.timeTaken(get, dbR, 't2', hold('p3', 'kim', 'pedi', { createdAt: at2(-5) }), {}, nowR);
  check('another provider’s booking that takes the last pedicure chair (from its service or recorded on the visit) takes the time; one of two facial rooms free doesn’t; neither does a hold still inside its time',
    pedi && pediRecorded && facial2 && !facial1 && !noRoom && !fresh, { pedi, pediRecorded, facial2, facial1, noRoom, fresh });
  // A deposit taken at the desk or on the reader for that taken time: the money is recorded, the visit let go and flagged.
  await dbR.doc(`${TR}/appointments/p1`).set({ ...hold('p1', 'kim', 'pedi'), depositAmountCents: 2000, clientId: 'rae' });
  const DR = await import('../../src/lib/deposit-record');
  const rec: any = await DR.recordCardDeposit(dbR, 't2', 'p1', { cents: 2000, paymentIntentId: 'pi_r1', via: 'Card reader' });
  const p1: any = (await dbR.doc(`${TR}/appointments/p1`).get()).data();
  check('a deposit taken at the desk or on the reader for a taken time is recorded, the visit let go and flagged, never confirmed',
    rec?.ok && rec.released === true && p1.status === 'cancelled' && p1.depositStatus === 'paid' && p1.needsAttention === 'deposit_paid_after_hold_released' && p1.cancellationReason === 'payment_not_received', { rec, p1 });
  const br = src('src/app/api/appointments/book/route.ts');
  check('the booking route says whether they’re new, and lets a returning client off the card once their visits show it, before anything asks for it',
    /let beenIn: boolean \| null = !clientRecord \|\| clientNew \? false : clientRecord\.beenBefore === true \? true : null;/.test(br) && /isNewClient: beenIn === null \? null : !beenIn,/.test(br)
    && /if \(r\.plan\?\.cardOnlyIfNew && r\.clientId && !r\.clientNew && !r\.lookedUp\) \{/.test(br) && /r\.plan = \{ \.\.\.r\.plan, requiresCardOnFile: false, cardOnlyIfNew: false, \.\.\.\(r\.noticeIfReturning \? \{ clientNotice: r\.noticeIfReturning \} : \{\}\) \};/.test(br)
    && /const noticeIfReturning = plan\.cardOnlyIfNew \? resolveBookingPlan\(\{ tenant, service: svcAsBooked, price: depositBase, client: clientRecord, byStaff: staffSide, isNewClient: false, groupSize: groupSizeOf\(body\), groupRole: groupRoleOf\(body\) \}\)\.clientNotice : null;/.test(br)
    && br.indexOf('r.plan?.cardOnlyIfNew') < br.indexOf('requiresCardOnFile: !!r.plan?.requiresCardOnFile'));
  const sp = src('src/app/(app)/settings/booking/page.tsx');
  check('Settings › Booking asks everyone, new clients only or off, in 44px choices, kept with the older switch',
    /A card on file, for incidentals/.test(sp) && /\[\['everyone', 'Everyone'\], \['new', 'New clients only'\], \['off', 'Off'\]\]/.test(sp) && /role="radio" aria-checked=\{bm\.cardFor === k\}/.test(sp)
    && /\{ 'bookingMode\.cardFor': v, 'bookingMode\.requireCardOnFile': v === 'everyone' \}/.test(sp) && /min-h-\[44px\] rounded-full px-4/.test(sp)
    && !/Also keep a card on file/.test(sp));
  check('a returning client is never told a card was saved, and the owner is told the real hold', !/A card is saved on file/.test(pBack.clientNotice) && /A card is saved on file to hold the appointment; nothing extra is charged today\./.test(pNew.clientNotice)
    && /your Hold time, 10 minutes unless you change it/.test(src('src/app/(app)/settings/booking/page.tsx')) && !/held for 30 minutes|older than 30 minutes/.test(src('src/app/(app)/settings/booking/page.tsx') + src('src/lib/availability.ts')));
  check('the online sheet and the settings summary say it plainly', /If it’s your first visit, you’ll add a card when you book\. Nothing is charged to it today\./.test(src('src/components/booking/BookingSheet.tsx'))
    && /and new clients leave a card\./.test(src('src/lib/settings-map.ts')) && /isNewClient: false \} as any\);/.test(src('src/lib/rebook-actions.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

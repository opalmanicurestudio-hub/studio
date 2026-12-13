// Checks the running-late fees, from the business's own policy (board RP-04):
//  - what each choice costs, worked out once with their choices: their full visit past the grace time (the late fee), an
//    adjusted service (the late service adjustment on what's removed, never more than what's removed, the late fee, both,
//    or none), a new time (a late cancellation, a late reschedule, or none), and "the desk decides" shows nothing
//  - only for bookings made once the policy was set, and once the fees were on (what they agreed to)
//  - their full visit still fits but has a late fee: they're asked first (keep it, or a new time), never charged silently
//  - agreed with a tap, once, and paid at that visit's checkout (moved, canceled or missed, nothing is owed); a courtesy
//    waiver they can use themselves covers it
//  - their visit link shows each amount, what's removed, the waiver, and why each fee applies
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/late-fees.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

process.env.TZ = 'UTC';
const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify') return { sendNotification: async () => ({ ok: true }) };
  return load.call(this, request, ...rest);
};
(globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' });
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com', searchParams: new URLSearchParams() }, headers: { get: () => '' } });

(async () => {
  const LF = await import('../../src/lib/late-fees');
  const LP = await import('../../src/lib/late-policy');

  console.log('What each choice costs');
  const since = '2026-12-01T00:00:00.000Z'; const after = '2026-12-20T10:00:00.000Z';
  const ten = (lateRules: any, extra: any = {}) => ({ lateArrivalGracePeriod: 15, lateArrivalFee: 10, cancellationWindowHours: 24, defaultCancellationMode: 'percentage', bookingPolicies: { lateRules: { since, ...lateRules } }, ...extra });
  const gel = { id: 's1', name: 'Gel full set', price: 60, minutes: 60, protect: true, mode: 'inherit' as const, value: 0, matrixBasis: 30 };
  const art = { id: 's2', name: 'Nail art', price: 20, minutes: 30, protect: true, mode: 'percentage' as const, value: 50, matrixBasis: 8 };
  const all = [gel, art];
  const opts = ['full', 'condense', 'reschedule'];
  const am = (t: any, o: Partial<{ removed: any[]; options: string[]; bookedAt: string | null; live: boolean }> = {}) => LF.lateAmounts(t, { all, removed: o.removed ?? [art], options: o.options ?? opts, bookedAt: o.bookedAt === undefined ? after : o.bookedAt, live: o.live ?? true });
  check('nothing when the fees aren’t on, the policy isn’t set, or it was booked before', am(ten({ shortened: 'both', moved: 'late_cancellation' }), { live: false }) === null
    && LF.lateAmounts({ lateArrivalFee: 10 }, { all, removed: [art], options: opts, bookedAt: after, live: true }) === null
    && am(ten({ shortened: 'both', moved: 'late_cancellation' }), { bookedAt: '2026-12-05T10:00:00.000Z' }) === null && am(ten({ shortened: 'both' }), { bookedAt: null }) === null);
  let a: any = am(ten({ shortened: 'adjustment', moved: 'late_cancellation' }));
  check('their full visit: the late fee, and why', a.full.total === 10 && a.full.kind === 'late_fee' && a.full.lines[0].label === 'Late fee' && a.full.lines[0].note === 'After the grace time', a.full);
  check('…no late fee set: nothing to pay', (am(ten({ shortened: 'adjustment' }, { lateArrivalFee: 0 })) as any).full.total === 0 && (am(ten({ shortened: 'adjustment' }, { lateArrivalFee: 0 })) as any).full.kind === 'none');
  check('an adjusted service (late service adjustment): what’s removed shown at its price, and the cancellation rule on it', a.condense.lines[0].label === 'Nail art, removed' && a.condense.lines[0].was === 20 && a.condense.lines[0].amount === 0
    && a.condense.lines[1].label === 'Late service adjustment' && a.condense.lines[1].amount === 10 && a.condense.lines[1].note === '50% of the $20 removed today' && a.condense.total === 10 && a.condense.kind === 'late_adjustment', a.condense);
  const flat = am(ten({ shortened: 'adjustment' }, { defaultCancellationMode: 'flat', cancellationFee: 35 }), { removed: [{ ...art, mode: 'inherit', value: 0 }] }) as any;
  check('…never more than what’s removed', flat.condense.total === 20 && flat.condense.lines[1].amount === 20, flat.condense);
  check('…the late fee instead', (am(ten({ shortened: 'fee' })) as any).condense.total === 10 && (am(ten({ shortened: 'fee' })) as any).condense.kind === 'late_fee' && (am(ten({ shortened: 'fee' })) as any).condense.lines.some((l: any) => l.label === 'Late fee'));
  check('…both', (am(ten({ shortened: 'both' })) as any).condense.total === 20 && (am(ten({ shortened: 'both' })) as any).condense.kind === 'late_adjustment');
  check('…no fee: still shows what’s removed', (am(ten({ shortened: 'none' })) as any).condense.total === 0 && (am(ten({ shortened: 'none' })) as any).condense.kind === 'none' && (am(ten({ shortened: 'none' })) as any).condense.lines[0].was === 20);
  check('…the desk decides: nothing shown or added', !('condense' in (am(ten({ shortened: 'desk' })) as any)));
  const allInherit = [gel, { ...art, mode: 'inherit' as const, value: 0 }];
  const lc = LF.lateAmounts(ten({ moved: 'late_cancellation' }), { all: allInherit, removed: [], options: ['reschedule'], bookedAt: after, live: true }) as any;
  check('a new time (late cancellation): the cancellation rule on the whole visit, and how it was worked out', lc.reschedule.total === 80 && lc.reschedule.kind === 'late_cancellation' && lc.reschedule.lines[0].note === '100% of your $80 visit', lc.reschedule);
  check('…a late reschedule: the rescheduling fee', (am(ten({ moved: 'late_reschedule' }, { rescheduleFee: 15 })) as any).reschedule.total === 15 && (am(ten({ moved: 'late_reschedule' }, { rescheduleFee: 15 })) as any).reschedule.kind === 'late_reschedule'
    && (am(ten({ moved: 'late_reschedule' })) as any).reschedule.total === 0);
  check('…no fee, or the desk decides', (am(ten({ moved: 'none' })) as any).reschedule.total === 0 && !('reschedule' in (am(ten({ moved: 'desk' })) as any)));
  const unprotected = LF.lateAmounts(ten({ moved: 'late_cancellation' }), { all: [gel, { ...art, protect: false }], removed: [], options: ['reschedule'], bookedAt: after, live: true }) as any;
  check('a service the business doesn’t protect is never charged for', unprotected.reschedule.total === 60, unprotected.reschedule);
  check('which courtesy waiver a fee can use', LF.waiverEventFor('full', a.full) === 'late_arrival' && LF.waiverEventFor('condense', a.condense) === 'late_arrival' && LF.waiverEventFor('reschedule', lc.reschedule) === 'late_cancellation'
    && LF.waiverEventFor('full', { lines: [], total: 0, kind: 'none' }) === null);
  check('the fees are on, from tomorrow’s bookings', LP.LATE_FEES_LIVE === true && LP.LATE_FEES_FROM === '2026-12-14T00:00:00.000Z');

  console.log('Their full visit still fits, with a late fee');
  const D = new Date(new Date().getTime() + 86400000).toISOString().slice(0, 10);
  Date.now = () => Date.parse(`${D}T14:00:00Z`);
  const at = (h: number, mi = 0) => `${D}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00.000Z`;
  const T = 'tenants/t1'; const TOK = 'tok-feesabcdefghijk';
  const grace = { late_arrival: { enabled: true, selfServe: true, permits: 'waive_fee', allowance: 1, periodMonths: 6 } };
  const setUp = async (lateRules: any, extra: any = {}, visit: any = {}) => {
    await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', lateArrivalGracePeriod: 15, lateArrivalFee: 10, cancellationWindowHours: 24, defaultCancellationMode: 'percentage', bookingPolicies: { lateRules: { since, ...lateRules } }, ...extra });
    await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', isActive: true });
    await db.doc(`${T}/services/s1`).set({ name: 'Gel full set', duration: 60, price: 60 });
    await db.doc(`${T}/services/s2`).set({ name: 'Nail art', duration: 30, price: 20, cancellationFeeMode: 'percentage', cancellationFeeValue: 50 });
    await db.doc(`${T}/clients/c1`).set({ name: 'Mia Lee', outstandingBalance: 0, unpaidFees: [] });
    for (const c of ['appointments/a2']) await db.doc(`${T}/${c}`).delete();
    for (const d of (await db.collection(`${T}/graceUses`).get()).docs) await d.ref.delete();
    await db.doc(`${T}/appointments/a1`).set({ staffId: 'p1', staffName: 'Linh Tran', serviceId: 's1', addOnIds: [], clientId: 'c1', clientName: 'Mia Lee', startTime: at(14, 30), endTime: at(15, 30), status: 'confirmed', createdAt: at(9),
      checkInToken: TOK, checkInStatus: 'running_late', lateTimeMinutes: 20, etaAt: at(14, 50), lateChoices: null, ...visit });
    await db.doc(`appointmentCheckIns/${TOK}`).set({ tenantId: 't1', appointmentId: 'a1' });
    await db.doc(`${T}/appointmentCheckIns/${TOK}`).set({ tenantId: 't1', appointmentId: 'a1' });
  };
  const L = await import('../../src/lib/late-choices');
  const plan = async () => L.planLateChoices(db, 't1', 'a1', (await db.doc(`${T}/appointments/a1`).get()).data(), true);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' });
  let p: any = await plan();
  check('they’re asked first: keep their full visit (with the late fee), or a new time', p.needed === true && p.fits === true && JSON.stringify(p.options) === '["full","reschedule"]' && p.amounts?.full?.total === 10 && p.amounts?.reschedule?.total === 60 && !p.waiver, p);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, { lateArrivalFee: 0 });
  p = await plan();
  check('no late fee: nothing to choose, their full visit simply stands', p.needed === false && p.fits === true, p);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { createdAt: '2026-12-05T10:00:00.000Z' });
  p = await plan();
  check('booked before the fees were on: nothing to choose or pay (the desk, as before)', p.needed === false && p.fits === true, p);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, { bookingPolicies: { lateRules: { pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation', since }, grace } });
  p = await plan();
  check('a courtesy waiver they can use themselves comes with it', p.waiver?.remaining === 1 && p.waiver?.allowance === 1 && p.waiver?.periodMonths === 6, p);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, { bookingPolicies: { lateRules: { pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation', since }, grace: { late_arrival: { ...grace.late_arrival, permits: 'extend_window' } } } });
  p = await plan();
  check('…only when it waives the fee', !p.waiver, p);

  console.log('It doesn’t fit: an adjusted service, priced');
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { addOnIds: ['s2'], endTime: at(16) });
  await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(16), endTime: at(17), status: 'confirmed' });
  p = await plan();
  check('without the nail art, with what it comes to (the adjustment on what’s removed, and the late fee)', p.needed === true && p.fits === false && p.options.includes('condense') && p.amounts?.condense?.total === 20 && p.amounts.condense.lines[0].was === 20, p);
  check('…and a new time, as a late cancellation of the whole visit', p.amounts?.reschedule?.total === 70 && p.amounts.reschedule.kind === 'late_cancellation', p.amounts?.reschedule);

  console.log('Agreed with a tap, once, and paid at this visit’s checkout');
  const A = await import('../../src/app/api/appt/route');
  const CC = await import('../../src/lib/checkout-calc');
  const sentLc = (o: any) => ({ status: 'sent', choice: null, etaAt: at(14, 50), why: '', ...o });
  const fullCost = { lines: [{ label: 'Late fee', amount: 10, note: 'After the grace time' }], total: 10, kind: 'late_fee' };
  const calcFor = (v: any, waivedIds: string[] = []) => CC.computeCheckout({ visits: [{ appointment: { id: 'a1', ...v }, service: { id: 's1', name: 'Gel full set', price: 60 }, addOnServices: [] }], items: [], fees: [], staff: [], waivedIds } as any);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { lateChoices: sentLc({ options: ['full', 'reschedule'], fits: true, amounts: { full: fullCost } }) });
  let v: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('nothing is due before they choose', LF.lateFeeDue(v) === 0 && calcFor(v).visits[0].lateFee === 0);
  let r: any = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'full' }) as any);
  let c: any = (await db.doc(`${T}/clients/c1`).get()).data(); v = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('keeping their full visit: the late fee they saw is on the visit, for this time, line by line', r.status === 200 && r.body.fee === 10 && v.lateFee?.amount === 10 && v.lateFee.kind === 'late_fee' && v.lateFee.waived === false && v.lateFee.forStart === at(14, 30) && v.lateFee.lines[0].label === 'Late fee', { r: r.body, fee: v.lateFee });
  check('…and nothing is added to what they owe until the visit is checked out', c.outstandingBalance === 0 && c.unpaidFees.length === 0, c);
  const calc = calcFor(v);
  check('at checkout: on the ticket, never taxed, and named on the receipt', calc.visits[0].lateFee === 10 && LF.lateFeeLabel(v) === 'Running late: late fee' && calcFor({ ...v, lateFee: null }).subtotal + 10 === calc.subtotal && calcFor({ ...v, lateFee: null }).tax === calc.tax, { sub: calc.subtotal, tax: calc.tax });
  check('…the desk can still waive it, as with any fee on the visit', calcFor(v, ['a1']).visits[0].lateFee === 0);
  check('moved to another time, there’s nothing to pay (it was agreed for this time); canceled or missed, there’s no checkout', LF.lateFeeDue({ ...v, startTime: at(17) }) === 0 && LF.lateFeeDue(v) === 10);
  const notes = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  check('…their provider is told it’s on the ticket, without the amount', notes.some((n: any) => /keep their full visit\. The fee they agreed to is on their ticket at checkout\./.test(n.message)) && !notes.some((n: any) => /\$10/.test(n.message)), notes.map((n: any) => n.message));
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'full' }) as any);
  check('a second tap (or a second phone) can’t choose again', r.status === 409 && (await db.doc(`${T}/appointments/a1`).get()).data().lateChoices.choice === 'full', r.body);

  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, { bookingPolicies: { lateRules: { pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation', since }, grace } }, { lateChoices: sentLc({ options: ['full', 'reschedule'], fits: true, amounts: { full: fullCost }, waiver: { remaining: 1, allowance: 1, periodMonths: 6 } }) });
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'full', useWaiver: true }) as any);
  v = (await db.doc(`${T}/appointments/a1`).get()).data();
  let uses = (await db.collection(`${T}/graceUses`).get()).docs.map((d: any) => d.data());
  check('their courtesy waiver covers it: nothing due, the waiver used and recorded, together with their choice', r.status === 200 && r.body.waived === true && LF.lateFeeDue(v) === 0 && v.lateFee?.waived === true && v.lateFee.amount === 0 && uses.length === 1 && uses[0].event === 'late_arrival' && uses[0].permit === 'waive_fee' && uses[0].appointmentId === 'a1' && v.lateChoices.choice === 'full', { r: r.body, uses, fee: v.lateFee });
  check('…for this time, so it’s given back if the visit then moves or doesn’t happen (nothing was owed)', uses[0].forStart === at(14, 30) && uses[0].voidedAt === null && uses[0].settled === false);
  check('…not while the visit is still on at that time', (await L.returnUnusedLateWaivers(db, 't1', Date.parse(at(14)) + 86400000)) === 0 && !(await db.collection(`${T}/graceUses`).get()).docs[0].data().voidedAt);
  await db.doc(`${T}/appointments/a1`).set({ startTime: at(17) }, { merge: true });
  check('…the visit moved: given back overnight', (await L.returnUnusedLateWaivers(db, 't1', Date.parse(at(14)) + 86400000)) === 1 && !!(await db.collection(`${T}/graceUses`).get()).docs[0].data().voidedAt);
  await db.doc(`${T}/appointments/a1`).set({ startTime: at(14, 30), status: 'cancelled' }, { merge: true });
  for (const d of (await db.collection(`${T}/graceUses`).get()).docs) await d.ref.set({ voidedAt: null, settled: false }, { merge: true });
  check('…or canceled (or missed)', (await L.returnUnusedLateWaivers(db, 't1', Date.parse(at(14)) + 86400000)) === 1 && (await db.collection(`${T}/graceUses`).get()).docs[0].data().settled === true);
  await db.doc(`${T}/appointments/a1`).set({ status: 'completed' }, { merge: true });
  for (const d of (await db.collection(`${T}/graceUses`).get()).docs) await d.ref.set({ voidedAt: null, settled: false }, { merge: true });
  check('…once the visit went ahead at that time, the waiver stays used and it’s never looked at again', (await L.returnUnusedLateWaivers(db, 't1', Date.parse(at(14)) + 86400000)) === 0 && (await db.collection(`${T}/graceUses`).get()).docs[0].data().settled === true && !(await db.collection(`${T}/graceUses`).get()).docs[0].data().voidedAt);
  check('…every night, for every business', /const \{ returnUnusedLateWaivers \} = await import\('@\/lib\/late-choices'\); const n = await returnUnusedLateWaivers\(db, tDoc\.id\)/.test(read('src/app/api/cron/nightly/route.ts')));
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { lateChoices: sentLc({ options: ['full', 'reschedule'], fits: true, amounts: { full: fullCost } }) });
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'full', useWaiver: true }) as any);
  v = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('…no waiver to use (the business doesn’t let clients use one themselves): nothing taken or chosen, so they can choose again', r.status === 409 && /courtesy waiver isn’t available/.test(r.body.error) && !v.lateChoices.choice && !v.lateFee && (await db.collection(`${T}/graceUses`).get()).docs.length === 0, { r: r.body, lc: v.lateChoices });
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { lateChoices: sentLc({ options: ['full', 'reschedule'], fits: true, amounts: { full: fullCost } }) });
  const Mod = await import('../../src/app/api/appt/route');
  const stale = (await db.doc(`${T}/appointments/a1`).get()).data();
  // Their choices are replaced (a new "how late") between the page loading them and the tap reaching the server.
  const origRun = db.runTransaction; db.runTransaction = async (fn: any) => { await db.doc(`${T}/appointments/a1`).set({ lateChoices: { ...stale.lateChoices, amounts: { full: { ...fullCost, total: 15, lines: [{ label: 'Late fee', amount: 15 }] } }, sentAt: at(14, 1) } }, { merge: true }); db.runTransaction = origRun; return origRun(fn); };
  r = await Mod.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'full' }) as any);
  v = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('if new choices replaced the ones they were looking at, nothing is taken from the old ones: they choose again', r.status === 409 && /just been updated/.test(r.body.error) && !v.lateChoices.choice && !v.lateFee, { r: r.body, fee: v.lateFee });
  const appt0 = read('src/app/api/appt/route.ts');
  check('the choice, its fee and the waiver are written in one step (nothing left half done if a write fails)', /tx\.set\(ref, \{ lateChoices: \{ \.\.\.cur, choice, answeredAt: nowIso \}, \.\.\.fields, \.\.\.fee \}, \{ merge: true \}\);[\s\S]{0,400}?if \(gRef\) tx\.set\(gRef,/.test(appt0) && !/unpaidFees: FieldValue\.arrayUnion\(\{ feeId, appointmentId: apptId, appointmentDate: a\.startTime/.test(appt0));

  const condCost = { lines: [{ label: 'Nail art, removed', amount: 0, was: 20, note: 'A partial cancellation' }, { label: 'Late service adjustment', amount: 10, note: '50% of the $20 removed today' }, { label: 'Late fee', amount: 10 }], total: 20, kind: 'late_adjustment' };
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { addOnIds: ['s2'], endTime: at(16), lateChoices: sentLc({ options: ['condense', 'reschedule'], fits: false, why: 'next_client', dropAddOnIds: ['s2'], keepMinutes: 80, dropNames: ['Nail art'], amounts: { condense: condCost } }) });
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'condense' }) as any);
  v = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('an adjusted service: the nail art removed, and the adjustment and late fee due at checkout', r.status === 200 && JSON.stringify(v.addOnIds) === '[]' && LF.lateFeeDue(v) === 20 && v.lateFee.kind === 'late_adjustment' && LF.lateFeeLabel(v) === 'Running late: late service adjustment and late fee', v.lateFee);
  check('…and it now ends when it really will, from their arrival for the minutes it keeps (the booked end kept for their link), so that time isn’t offered to anyone else', v.endTime === at(16, 10) && v.bookedEndTime === at(16));
  const LC2 = await import('../../src/lib/late-choices');
  check('an adjusted service that finishes before the booked end ends then (the booked end kept); choices sent before the minutes were kept change nothing', JSON.stringify(LC2.adjustedEndFields({ startTime: at(14, 30), endTime: at(15, 30) }, at(14, 40), 40)) === JSON.stringify({ endTime: at(15, 20), bookedEndTime: at(15, 30) })
    && JSON.stringify(LC2.adjustedEndFields({ startTime: at(14, 30), endTime: at(15, 30) }, at(14, 40), undefined)) === '{}');
  const dd = read('src/components/pos/desk/DeskDelay.tsx'); const ci = read('src/app/api/checkins/route.ts');
  check('the desk’s own decisions move the end by the same rule (full visit, or the adjusted service’s minutes), on the visit and its link', /from '@\/lib\/late-end'/.test(dd) && /option === 'keep' \? lateEndFields\(vis,/.test(dd) && /option === 'condense' \? adjustedEndFields\(vis,/.test(dd) && /lateDecision: decision, \.\.\.endFields,/.test(dd) && /tenantId: e\.tenantId, \.\.\.endFields,/.test(dd));
  check('…and another provider takes the visit from when they arrive, for its booked length, like a client’s own switch', /option === 'switch' && Number\.isFinite\(bookedLen\) && bookedLen > 0\s*\? \{ startTime: model\.arrive\.toISOString\(\), endTime: new Date\(model\.arrive\.getTime\(\) \+ bookedLen \* 60000\)\.toISOString\(\), bookedEndTime: null \}/.test(dd) && /originalScheduledTime: appt\.originalScheduledTime \|\| appt\.startTime/.test(dd));
  check('the end-time rules are pure, so the desk can use them (nothing from the server)', !/^import/m.test(read('src/lib/late-end.ts')) && /export \{ lateEndFields, adjustedEndFields \} from '\.\/late-end';/.test(read('src/lib/late-choices.ts')) && /if \(!done && st === 'running_late' && etaAt && choiceTook\(appt\)\) await standsLater\(\);/.test(ci));
  const hub = read('src/components/pos/CheckoutHub.tsx'); const eng = read('src/components/pos/usePosEngine.tsx'); const done = read('src/app/api/checkout/complete/route.ts');
  check('the till shows it on the visit and counts it (never taxed); the receipt and the books name it', /\[lateFeeLabel\(data\.appointment\), lateFeeDue\(data\.appointment\)\]/.test(hub) && /adjTotal \+= lateFeeDue\(data\.appointment\)/.test(eng) && /\+ lateFeeDue\(d\.appointment\)\), 0\);/.test(eng)
    && /fee\(vc\.lateFee, `\$\{lateFeeLabel\(a\)\}: \$\{v\.service\.name\}`, 'Adjustment Fee'\);/.test(done) && /\[vc\.lateFee, lateFeeLabel\(a\)\]/.test(done) && /lateFeeDue\(appointment\) > 0\) lines\.push/.test(read('src/components/planner/AppointmentFinancials.tsx')));

  console.log('What they agreed to');
  check('agreeing later (their pre-visit forms) never moves a booking onto newer terms', L.lateBookedAt({ createdAt: '2026-12-01T10:00:00.000Z', policyAcceptance: { acceptedAt: '2026-12-20T10:00:00.000Z' } }) === '2026-12-01T10:00:00.000Z'
    && L.lateBookedAt({ createdAt: '2026-12-20T10:00:00.000Z', policyAcceptance: { acceptedAt: '2026-12-19T10:00:00.000Z' } }) === '2026-12-19T10:00:00.000Z'
    && L.lateBookedAt({ seriesId: 'x', createdAt: '2026-12-20T10:00:00.000Z', policyAcceptance: { acceptedAt: '2026-12-20T10:00:00.000Z' } }) === null && L.lateBookedAt({}) === null);
  const kept = LF.lateAmounts(ten({ moved: 'late_cancellation' }, { bookingPolicies: { lateRules: { moved: 'late_cancellation', since }, lateCancelConsequence: 'deposit' } }), { all, removed: [], options: ['reschedule'], bookedAt: after, live: true }) as any;
  const PC = await import('../../src/lib/policy-copy');
  const keptWords = PC.latePolicyParagraph(ten({ moved: 'late_cancellation' }, { bookingPolicies: { lateRules: { moved: 'late_cancellation', since }, lateCancelConsequence: 'deposit' } }), { fees: true });
  check('where a late cancellation keeps the deposit instead of a fee, a new time adds no fee, and the policy says so', kept.reschedule.total === 0 && kept.reschedule.kind === 'none' && /counts as a late cancellation, because your reserved time can’t be filled at this point\. There’s no added fee\./.test(keptWords) && !/deposit you paid is kept/.test(keptWords), { kept: kept.reschedule, keptWords });
  check('a late cancellation’s waiver is offered online only when it waives the fee (one that reduces it or moves a deposit is the desk’s)', /\(graceEvent !== 'late_cancellation' \|\| gr\.permits === 'waive_fee'\)/.test(read('src/app/api/appt/route.ts')));

  console.log('A new time: the fee their choices showed');
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { lateChoices: sentLc({ options: ['condense', 'reschedule'], fits: false, why: 'next_client', amounts: { reschedule: { lines: [{ label: 'Late cancellation', amount: 60 }], total: 60, kind: 'late_cancellation' } } }) });
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'view' }) as any);
  check('moving now counts as a late cancellation, at the amount they saw', r.status === 200 && r.body.policy?.lateMove?.kind === 'late_cancellation' && r.body.policy.lateMove.amount === 60 && r.body.policy.rescheduleFee === 60, r.body.policy);
  await setUp({ pastGrace: 'fit', shortened: 'both', moved: 'late_cancellation' }, {}, { lateChoices: sentLc({ options: ['condense', 'reschedule'], fits: false, why: 'next_client', amounts: { reschedule: { lines: [], total: 0, kind: 'none' } } }) });
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'view' }) as any);
  check('…or nothing, when the policy says no fee', r.status === 200 && r.body.policy?.rescheduleFee === 0, r.body.policy);
  const appt = read('src/app/api/appt/route.ts');
  check('…charged as their late cancellation, with its own name, and their late cancellation’s waiver', /description: lateMove\?\.kind === 'late_cancellation' \? 'Late cancellation fee \(running late\)'/.test(appt) && /reason: lateMove\?\.kind === 'late_cancellation' \? 'late_cancellation_fee' : 'reschedule_fee'/.test(appt) && /const graceEvent: 'late_reschedule' \| 'late_cancellation' = lateMove\?\.kind === 'late_cancellation'/.test(appt));

  console.log('Their visit link');
  const card = read('src/components/booking/LateOptionsCard.tsx');
  check('each choice shows what it comes to, what’s removed struck through, before they agree', /<Costs cost=\{am\?\.full\} covered=\{covers\('full'\)\} \/>/.test(card) && /<Costs cost=\{am\?\.condense\} covered=\{covers\('condense'\)\} \/>/.test(card) && /<Costs cost=\{am\?\.reschedule\} moving \/>/.test(card) && /Number\(l\.was\) > 0 \? struck\(Number\(l\.was\), l\.amount\)/.test(card) && /\{!alone && <div/.test(card) && /'No fee'/.test(card));
  check('their courtesy waiver, right there, with its icon, saying what it covers (it’s sent with their choice)', /<PubIcon name="gift" tone="good" motion=\{useWaiver\} \/>/.test(card) && /Life happens: you have \{lateChoices\.waiver!\.remaining\} courtesy waiver/.test(card) && /Use one to cover \{waiverCovers\}\./.test(card) && /'the fee for your full visit or an adjusted service'/.test(card) && /onLateChoice\(c, covers\(c\) \? \{ useWaiver: true \} : undefined\)/.test(card)
    && /useWaiver: true/.test(read('src/app/check-in/[token]/page.tsx')));
  check('why each fee applies, said once', /<PubWhy title="Why there’s a fee" icon="receipt">/.test(card) && /Removing a service on the day is a partial cancellation/.test(card) && /counts as a late cancellation/.test(card) && /counts as a late reschedule/.test(card));
  check('their full visit still fits: said that way (not “good news”, nothing was given up)', /fitsNow \? <PubPill icon="hourglass">Past our grace time<\/PubPill>/.test(card) && /'Your full visit still fits\. Here’s what each choice comes to:'/.test(card));
  check('once chosen, they’re told the fee is added at checkout (or that their waiver covers it)', /` The \$\{cash\(d\.fee\)\} fee is added at checkout\.`/.test(card) && /' Your courtesy waiver covers the fee\.'/.test(card));
  const dayOf = read('src/components/booking/DayOfView.tsx');
  check('right after “how late”: their full visit fits, the late fee applies, and their options are at the top', /d\?\.choicesSent && d\?\.fits !== true \? 'choices'/.test(dayOf) && /late fee applies`\}>Because it’s past our grace time\. \{lcOpen \? 'Keep your full visit, or choose another option, at the top of this page\.'/.test(dayOf));
  const ck = read('src/app/api/checkins/route.ts');
  check('the check-in answer: fits (with choices to make) whenever their full visit fits', /else if \(lo\.ok && \(lo\.data\?\.needed === false \|\| lo\.data\?\.fits === true\)\) reply = \{ \.\.\.reply, fits: true \}/.test(ck) && /if \(reply\.fits === true\) await runsLater\(\);/.test(ck));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();

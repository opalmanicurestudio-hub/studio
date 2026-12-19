// scripts/verify/released-credit.verify.ts — A SERVICE CREDIT WHEN RELEASED TIME IS FILLED (board RP-01, "When the hour
// is filled"; lib/released-credit, lib/released-credit-server).
// - Off until the business turns it on (Settings, Policies), and only for time given back after that.
// - Late cancellations and service downgrades, from what was really collected for them where it was paid (a card at
//   cancellation, the desk sale, a card or link, the desk marking a balance paid, a gift card online) or a deposit kept;
//   never a fee waived or not collected, a no-show, a cancellation the business made, or a renter's booking.
// - Added the moment a visit booked into that time afterwards, with the same provider, is paid: never more than their
//   share of what they paid, never more than the new visits paid for that time, each visit once. For services only,
//   with a ledger line, a private record and an email in the business's own words.
// - A fee paid later, once the time is already filled, adds it then. A voided sale takes back what's unused (with a
//   line in the books undoing it), and the next paid visit, or the same one rung up again, can earn it again.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/released-credit.verify.ts
import Module from 'module';
import fs from 'fs';
import { makeDb, check, failures, FV, strictTransactions } from './fake-db';
import * as webMock from './web-firestore-mock';

process.env.STRIPE_SECRET_KEY = 'sk_test_x'; process.env.RESEND_API_KEY = 're_test'; process.env.NOTIFY_FROM_EMAIL = 'Juniper Nails <hello@mail.example.com>';
function StripeMock(this: any) { return { paymentIntents: { retrieve: async () => { throw new Error('no card here'); } }, refunds: { create: async () => ({ id: 're_1', status: 'succeeded' }) } }; }
let db: any = strictTransactions(makeDb());
const actor: any = { uid: 'm1', name: 'Ana Ruiz', role: 'manager', isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'stripe') return Object.assign(StripeMock, { default: StripeMock });
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin' || /\/src\/lib\/firebase-admin(\.ts)?$/.test(request)) return fake(request, { getAdminDb: () => db, getAdminAuth: () => ({}), getAdminStorage: () => ({}) });
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor, tenant: {} }) };
  if (request === '@/lib/request-actor' || /\/src\/lib\/request-actor(\.ts)?$/.test(request)) return fake(request, { requestActor: async () => ({ ok: true, actor: deskActor }) });
  if (request === '@/lib/route-guard' || /\/src\/lib\/route-guard(\.ts)?$/.test(request)) return fake(request, { requireRole: async () => ({ actor }), requireCan: async () => ({ actor }), staffOrServer: async () => true });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request) || request === './audit') return fake(request, { logAuditAdmin: async (_db: any, _t: any, e: any) => { audits.push(e); }, auditEntry: () => ({}) });
  if (request === 'firebase/firestore') return webMock;
  return load.call(this, request, ...rest);
};
const audits: any[] = [];
let deskActor: any = { staffId: 'm1', name: 'Ana Ruiz', role: 'manager', isManager: true, isOwner: false, portal: false, caps: [] };
const mails: any[] = [];
(globalThis as any).fetch = async (url: string, init: any) => { if (String(url).includes('resend')) mails.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ id: `m${mails.length}` }), text: async () => '' }; };

const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const all = async (p: string) => (await db.collection(p).get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));
const req = (body: any) => ({ json: async () => body, text: async () => JSON.stringify(body), headers: { get: (k: string) => (String(k).toLowerCase() === 'authorization' ? 'Bearer test' : null) }, nextUrl: { origin: 'https://app.test' } }) as any;
const src = (p: string) => fs.readFileSync(p, 'utf8');
const H = 3600e3; const base = Math.floor(Date.now() / 60000) * 60000; const iso = (n: number) => new Date(n).toISOString();
const rules = (x: any = {}) => ({ on: true, since: iso(base - 48 * H), earnedBy: 'both', pct: 100, endsMonths: 0, ...x });

async function fresh(rc: any = rules(), more: any = {}) {
  db = strictTransactions(makeDb()); mails.length = 0; audits.length = 0;
  await db.doc(T).set({ id: 't1', name: 'Juniper Nails', timezone: 'America/Chicago', salesTax: { configured: true, productsPct: 0, servicesTaxed: false }, bookingPolicies: { releasedCredit: rc } });
  await db.doc(`${T}/staff/m1`).set({ name: 'Ana Ruiz', role: 'manager' });
  await db.doc(`${T}/staff/st1`).set({ name: 'Linh', role: 'staff' }); await db.doc(`${T}/staff/st2`).set({ name: 'Thu', role: 'staff' });
  for (const [id, name, price, duration] of [['s65', 'Chrome finish', 65, 60], ['s25', 'Polish change', 25, 30], ['s30', 'Hand treatment', 30, 30]] as const) await db.doc(`${T}/services/${id}`).set({ id, name, price, duration });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', email: 'mai@example.com', ...(more.mai || {}) });
  await db.doc(`${T}/clients/c2`).set({ name: 'Rosa Lee', email: 'rosa@example.com' });
}
/** Mai's 3:00 to 4:00 with Linh, cancelled late an hour ago with a $40 fee paid. */
const maiCancelled = (x: any = {}) => db.doc(`${T}/appointments/a1`).set({ id: 'a1', clientId: 'c1', clientName: 'Mai Tran', staffId: 'st1', serviceId: 's65', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H),
  status: 'cancelled', cancelledAt: iso(base - H), cancellationFeeCharged: 40, cancellationAudit: { actorType: 'client' }, createdAt: iso(base - 200 * H), ...x });
const visit = (id: string, x: any) => db.doc(`${T}/appointments/${id}`).set({ id, clientId: 'c2', clientName: 'Rosa Lee', staffId: 'st1', status: 'checked_in', createdAt: iso(base - H / 2), ...x });
const payVisit = (POST: any, id: string, total: number, extra: any = {}) => POST(req({ tenantId: 't1', clientId: 'c2', appointmentIds: [id], expectedTotal: total, payment: { method: 'cash', amountTendered: total }, ...extra }));
const credits = async (cid = 'c1') => ((await get(`${T}/clients/${cid}`))?.storeCredits || []) as any[];
const live = (list: any[]) => list.filter((x) => x.status === 'available');
const sum = (list: any[]) => Math.round(list.reduce((s, x) => s + Number(x.amount), 0) * 100) / 100;

(async () => {
  const R = await import('../../src/lib/released-credit');

  console.log('The rules');
  check('off until the business turns it on, all of what they paid, never ending', JSON.stringify(R.releasedRulesOf({})) === JSON.stringify({ on: false, since: null, earnedBy: 'both', pct: 100, endsMonths: 0, approve: false }));
  check('only the choices offered are read', R.releasedRulesOf({ bookingPolicies: { releasedCredit: { on: true, pct: 33, endsMonths: 3, earnedBy: 'x' } } }).pct === 100 && R.releasedRulesOf({ bookingPolicies: { releasedCredit: { on: true, pct: 50, endsMonths: 6 } } }).endsMonths === 6);
  const on = R.releasedRulesOf({ bookingPolicies: { releasedCredit: rules() } });
  const a = { id: 'a1', clientId: 'c1', staffId: 'st1', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H), status: 'cancelled', cancelledAt: iso(base - H), cancellationFeeCharged: 40, cancellationAudit: { actorType: 'client' } };
  const got = { cancel: 4000 };
  let parts = R.releasedParts(a, { rules: on, collected: got });
  check('a late cancellation she paid for: its whole hour, with what was collected', parts.length === 1 && parts[0].key === 'cancel' && parts[0].paidCents === 4000 && parts[0].capCents === 4000 && parts[0].end - parts[0].start === H);
  check('a fee charged but never collected (waived, written off, unpaid) earns nothing', R.releasedParts(a, { rules: on }).length === 0 && R.releasedParts(a, { rules: on, collected: { change: 4000 } }).length === 0);
  check('…never more than was charged for it, and a deposit kept counts on its own', R.releasedParts(a, { rules: on, collected: { cancel: 9000 } })[0].paidCents === 4000
    && R.releasedParts(a, { rules: on, collected: got, keptDepositCents: 2000 })[0].paidCents === 6000 && R.releasedParts({ ...a, cancellationFeeCharged: 0 }, { rules: on, keptDepositCents: 2000 })[0].paidCents === 2000);
  check('nothing while anything for that visit is still owed', R.releasedParts(a, { rules: on, collected: got, owes: R.owesFor({ unpaidFees: [{ appointmentId: 'a1', feeAmount: 40 }] }, 'a1') }).length === 0 && !R.owesFor({ unpaidFees: [{ appointmentId: 'zz', feeAmount: 40 }] }, 'a1'));
  check('never a no-show, a cancellation the business made, a renter’s booking, or before it was turned on',
    [{ ...a, cancellationAudit: { actorType: 'no_show' } }, { ...a, status: 'no_show' }, { ...a, studioCancelled: true }, { ...a, cancellationAudit: { actorType: 'studio' } }, { ...a, isRenterBooking: true }, { ...a, cancelledAt: iso(base - 72 * H) }]
      .every((x) => R.releasedParts(x, { rules: on, collected: got }).length === 0) && R.releasedParts(a, { rules: { ...on, on: false }, collected: got }).length === 0);
  check('which part a fee was for', R.feePart({ kind: 'partial_cancellation' }) === 'change' && R.feePart({ feeId: 'cancel-a1' }) === 'cancel');
  const dg = { id: 'a2', clientId: 'c1', staffId: 'st1', startTime: iso(base + H), endTime: iso(base + 3 * H), status: 'confirmed',
    serviceChanges: [{ kind: 'partial_cancellation', choice: 'charge', amount: 40, releasedMinutes: 60, at: iso(base - H) }, { kind: 'partial_cancellation', choice: 'waiver', amount: 40, releasedMinutes: 30, at: iso(base - H) }] };
  parts = R.releasedParts(dg, { rules: on, collected: { change: 4000 } });
  check('a service downgrade she paid for: the hour taken off the end of her visit (a waived one doesn’t count)', parts.length === 1 && parts[0].key === 'change' && parts[0].start === base + 3 * H && parts[0].end === base + 4 * H && parts[0].paidCents === 4000);
  check('which changes earn it, as the business chose; and its share', R.releasedParts(dg, { rules: { ...on, earnedBy: 'cancellations' }, collected: { change: 4000 } }).length === 0 && R.releasedParts(a, { rules: { ...on, earnedBy: 'changes' }, collected: got }).length === 0
    && R.releasedParts(a, { rules: { ...on, pct: 50 }, collected: got })[0].capCents === 2000);
  const p = R.releasedParts(a, { rules: on, collected: got })[0];
  const v = { id: 'v1', clientId: 'c2', staffId: 'st1', status: 'completed', checkoutSessionId: 'cs1', createdAt: iso(base - H / 2), startTime: iso(base + 3 * H), endTime: iso(base + 4 * H), revenue: 65 };
  check('a visit worth to it: its services, paid, booked after the time was given back, with the same provider', R.fillCents(p, v) === 6500);
  check('…only the part inside that time', R.fillCents(p, { ...v, startTime: iso(base + 3.5 * H), endTime: iso(base + 4.5 * H) }) === 3250);
  check('…what was paid after its discounts', R.fillCents(p, { ...v, revenuePaid: 52 }) === 5200);
  check('…nothing for one booked before, another provider, one not paid, a renter’s, or her own', [{ ...v, createdAt: iso(base - 2 * H) }, { ...v, staffId: 'st2' }, { ...v, status: 'checked_in' }, { ...v, checkoutSessionId: null }, { ...v, renterProviderId: 'r1' }, { ...v, clientId: 'c1' }].every((x) => R.fillCents(p, x) === 0));
  check('the credit: each paid visit once, in order, never past her share', JSON.stringify(R.newCredits(p, [{ id: 'x', cents: 2500 }, { id: 'y', cents: 3000 }])) === JSON.stringify([{ id: 'x', cents: 2500 }, { id: 'y', cents: 1500 }])
    && R.newCredits(p, [{ id: 'x', cents: 2500 }, { id: 'y', cents: 3000 }], { x: 2500, y: 1500 }).length === 0);
  check('…a visit that counted for less (part of its credit taken back) adds the rest, still never past her share', JSON.stringify(R.newCredits(p, [{ id: 'x', cents: 6500 }], { x: 1500 })) === JSON.stringify([{ id: 'x', cents: 2500 }]));
  check('…a visit refunded since counts only for what it still paid', R.fillCents(p, { ...v, revenueRefunded: 40 }) === 2500);
  check('what clients read in the policies, only when it’s on', R.releasedPolicyLine({}) === '' && /comes back to you as a service credit, never more than the new visit paid for it/.test(R.releasedPolicyLine({ bookingPolicies: { releasedCredit: rules() } }))
    && /It’s added once both are paid/.test(R.releasedPolicyLine({ bookingPolicies: { releasedCredit: rules() } })) && /A missed appointment never earns one\./.test(R.releasedPolicyLine({ bookingPolicies: { releasedCredit: rules() } })) && /50% of what you paid/.test(R.releasedPolicyLine({ bookingPolicies: { releasedCredit: rules({ pct: 50 }) } })));

  const { POST: complete } = await import('../../src/app/api/checkout/complete/route');
  const { POST: voidSale } = await import('../../src/app/api/checkout/void/route');
  const S = await import('../../src/lib/released-credit-server');

  const MP0 = await import('../../src/lib/message-policy');
  const { processCancellationEvent } = await import('../../src/lib/cancellation-events');
  const { POST: balance } = await import('../../src/app/api/clients/balance/route');
  const { settleFeesPaid } = await import('../../src/lib/fee-pay');
  /** Mai's $40 fee, taken by card when she cancelled (the cancellation's own record of it). */
  const cardAtCancel = async () => { await db.doc(`${T}/cancellationEvents/ev1`).set({ id: 'ev1', status: 'pending', chargeStatus: 'succeeded', stripePaymentIntentId: 'pi_fee1', chargeFee: true, feeAmount: 40,
    paymentMethod: 'card_on_file', appointmentId: 'a1', clientId: 'c1', clientName: 'Mai Tran', clientEmail: null, clientPhone: null, cancellationAudit: { actorType: 'client' }, createdAt: iso(base - H) });
    return processCancellationEvent(db, null, 't1', 'ev1'); };
  const owed = { mai: { unpaidFees: [{ feeId: 'cancel-a1', appointmentId: 'a1', feeAmount: 40, reason: 'Cancellation Fee' }], outstandingBalance: 40 } };
  const rosaPays = async () => { await visit('v1', { serviceId: 's65', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }); return payVisit(complete, 'v1', 65); };

  console.log('Rosa takes the hour and pays');
  await fresh(); await maiCancelled(); await cardAtCancel();
  check('the fee taken by card when she cancelled is written down as collected for that hour', (await get(`${T}/private/releasedPaid_a1`))?.cancel?.pi_pi_fee1 === 4000);
  let r: any = await rosaPays();
  let mine = await credits();
  check('the sale saves as always', r.status === 200 && r.body.ok, r.body);
  check('$40 goes on Mai’s account the moment it’s paid: all she paid, since Rosa paid more', mine.length === 1 && mine[0].amount === 40 && mine[0].id === 'rt_a1_cancel_v1' && (await get(`${T}/clients/c1`)).totalStoreCredit === 40, mine);
  check('…as service credit, never the shop’s, from released time, ending when the business chose', mine[0].appliesTo === 'services' && mine[0].source === 'released_time' && mine[0].expiresAt === null && mine[0].status === 'available');
  const rec = await get(`${T}/private/released_a1_cancel`); const line = await get(`${T}/transactions/credit_rt_a1_cancel_v1`);
  check('…with its record (server-only), and a line in the books on the returns side', rec?.fills?.v1 === 4000 && rec.capCents === 4000 && rec.credits?.rt_a1_cancel_v1?.fillId === 'v1' && line?.amount === 40 && line.taxBucket === 'refund' && line.type === 'expense'
    && (await get(`${T}/private/releasedFill_v1`))?.items?.rt_a1_cancel_v1?.cents === 4000);
  check('…Rosa’s visit records what she paid after discounts', (await get(`${T}/appointments/v1`))?.revenuePaid === 65);
  const mail = mails.find((m) => (Array.isArray(m.to) ? m.to : [m.to]).includes('mai@example.com'));
  check('…and Mai gets an email in the business’s words', !!mail && /\$40\.00 service credit/.test(String(mail.subject)) && /Hi Mai/.test(String(mail.html)) && /comes off the services at your next visit/.test(String(mail.html)), mail?.subject);
  check('…and it’s in the activity log', audits.some((e) => e.action === 'credit.released_time' && e.amount === 40));
  await S.settleReleasedTime(db, 't1', { visits: [{ id: 'v1', staffId: 'st1', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }], feeAppointmentIds: ['a1'] });
  check('counted once, however often it’s checked', (await credits()).length === 1 && (await get(`${T}/clients/c1`)).totalStoreCredit === 40);

  console.log('A voided sale takes it back, and ringing it up again earns it again');
  let receipt: any = (await all(`${T}/receipts`))[0];
  r = await voidSale(req({ tenantId: 't1', receiptId: receipt.id, reason: 'Rang up the wrong client' }));
  mine = await credits();
  check('unused, so it’s taken back, and the desk is told', r.body.ok && mine[0].status === 'voided' && (await get(`${T}/clients/c1`)).totalStoreCredit === 0 && (r.body.warnings || []).some((w: string) => /\$40\.00 of service credit for rebooked time is taken back from Mai Tran/.test(w)), r.body);
  const back = await get(`${T}/transactions/void__credit_rt_a1_cancel_v1`);
  check('…the books get a line undoing it, as every void does, and the first line stays as it was', back?.category === 'Void' && back.voidOf === 'credit_rt_a1_cancel_v1' && back.amount === 40 && (await get(`${T}/transactions/credit_rt_a1_cancel_v1`)).amount === 40);
  check('…and the time can earn it again', !(await get(`${T}/private/released_a1_cancel`)).fills?.v1);
  r = await payVisit(complete, 'v1', 65);
  mine = await credits();
  check('…and Mai isn’t emailed again for the same $40', mails.filter((m) => /service credit/.test(String(m.subject))).length === 1);
  check('the same visit rung up again: a new $40 credit, the one taken back left as it was', r.body.ok && sum(live(mine)) === 40 && mine.some((x) => x.id === 'rt_a1_cancel_v1_2' && x.status === 'available') && mine.some((x) => x.id === 'rt_a1_cancel_v1' && x.status === 'voided'), mine.map((x) => `${x.id}:${x.status}`));

  console.log('Two shorter visits fill it');
  await fresh(); await maiCancelled(); await cardAtCancel();
  await visit('v2', { serviceId: 's25', startTime: iso(base + 3 * H), endTime: iso(base + 3.5 * H) }); await visit('v3', { serviceId: 's30', startTime: iso(base + 3.5 * H), endTime: iso(base + 4 * H) });
  await payVisit(complete, 'v2', 25);
  check('rebooked for $25: a $25 credit', sum(live(await credits())) === 25);
  await payVisit(complete, 'v3', 30);
  check('…the next paid visit adds $15, up to the $40 she paid, never more', sum(live(await credits())) === 40 && (await credits()).length === 2);
  check('…each emailed as it’s added: $25, then $15', mails.filter((m) => /service credit/.test(String(m.subject))).map((m) => String(m.subject).match(/\$[\d.]+/)?.[0]).join() === '$25.00,$15.00');

  console.log('Her fee was still owed');
  await fresh(rules(), owed); await maiCancelled(); await rosaPays();
  check('Rosa pays, but nothing yet: Mai’s fee isn’t paid', (await credits()).length === 0);
  r = await complete(req({ tenantId: 't1', clientId: 'c1', feeIds: ['cancel-a1'], expectedTotal: 40, payment: { method: 'cash', amountTendered: 40 } }));
  check('the moment she pays it at the desk, the $40 is added', r.body.ok && sum(live(await credits())) === 40, r.body);
  const feeSale: any = (await all(`${T}/receipts`)).find((x: any) => x.clientId === 'c1');
  r = await voidSale(req({ tenantId: 't1', receiptId: feeSale.id, reason: 'Wrong amount' }));
  check('…that payment voided: it stops counting, and the credit is taken back', r.body.ok && sum(live(await credits())) === 0 && Object.keys((await get(`${T}/private/releasedPaid_a1`))?.cancel || {}).length === 0, r.body.warnings);

  console.log('Paid another way, or never paid');
  await fresh(rules(), owed); await maiCancelled(); await rosaPays();
  r = await balance(req({ tenantId: 't1', clientId: 'c1', action: 'waive', reason: 'Long-time client' }));
  await S.settleReleasedTime(db, 't1', { feeAppointmentIds: ['a1'] });
  check('a manager waives her balance: nothing owed, but nothing was paid, so no credit', r.body.ok && (await get(`${T}/clients/c1`)).unpaidFees.length === 0 && (await credits()).length === 0, r.body);
  await fresh(rules(), owed); await maiCancelled(); await rosaPays();
  r = await balance(req({ tenantId: 't1', clientId: 'c1', action: 'settled', via: 'cash' }));
  check('the desk marks her balance paid: the $40 is added', r.body.ok && sum(live(await credits())) === 40, r.body);
  await fresh(rules(), owed); await maiCancelled(); await rosaPays();
  await settleFeesPaid(db, 't1', { clientId: 'c1', feeIds: ['cancel-a1'], how: 'card_on_file', paymentIntentId: 'pi_card1', by: 'Front desk' });
  check('paid by card, a link or automatic collection: the $40 is added', sum(live(await credits())) === 40);

  console.log('Not earned');
  for (const [label, setup] of [
    ['a no-show', async () => { await fresh(); await maiCancelled({ cancellationAudit: { actorType: 'no_show' } }); await cardAtCancel(); }],
    ['the business hasn’t turned it on', async () => { await fresh(rules({ on: false })); await maiCancelled(); await cardAtCancel(); }],
    ['a visit booked before the time was given back', async () => { await fresh(); await maiCancelled({ cancelledAt: iso(base - H / 4) }); await cardAtCancel(); }],
    ['only service downgrades earn it here', async () => { await fresh(rules({ earnedBy: 'changes' })); await maiCancelled(); await cardAtCancel(); }],
    ['her fee was waived when she cancelled', async () => { await fresh(); await maiCancelled({ cancellationFeeCharged: 0, cancellationFeeWaived: true }); }],
  ] as [string, () => Promise<void>][]) {
    await setup(); await rosaPays();
    check(`no credit: ${label}`, (await credits()).length === 0 && mails.every((m) => !/service credit/.test(String(m.subject))));
  }
  await fresh(); await maiCancelled(); await cardAtCancel(); await visit('v1', { serviceId: 's65', staffId: 'st2', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }); await payVisit(complete, 'v1', 65);
  check('no credit: another provider’s visit at that time', (await credits()).length === 0);
  await fresh(); await maiCancelled(); await cardAtCancel(); await visit('v1', { clientId: 'c1', clientName: 'Mai Tran', serviceId: 's65', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) });
  await complete(req({ tenantId: 't1', clientId: 'c1', appointmentIds: ['v1'], expectedTotal: 65, payment: { method: 'cash', amountTendered: 65 } }));
  check('no credit: she booked the time back herself (someone else has to)', (await credits()).length === 0);

  console.log('A service downgrade, and half back');
  await fresh(rules({ pct: 50, endsMonths: 6 }), { mai: { unpaidFees: [{ feeId: 'pc1', appointmentId: 'a2', feeAmount: 40, kind: 'partial_cancellation', reason: 'Late service adjustment' }], outstandingBalance: 40 } });
  await db.doc(`${T}/appointments/a2`).set({ ...dg, clientName: 'Mai Tran', serviceId: 's65', createdAt: iso(base - 200 * H) });
  await complete(req({ tenantId: 't1', clientId: 'c1', feeIds: ['pc1'], expectedTotal: 40, payment: { method: 'cash', amountTendered: 40 } }));
  check('her late service adjustment paid at the desk counts for the hour she took off', (await get(`${T}/private/releasedPaid_a2`))?.change && Object.values((await get(`${T}/private/releasedPaid_a2`)).change).includes(4000));
  await rosaPays();
  mine = await credits();
  check('the hour she took off her visit, rebooked: half of the $40 she paid, ending in 6 months', mine.length === 1 && mine[0].amount === 20 && mine[0].id === 'rt_a2_change_v1' && !!mine[0].expiresAt && Date.parse(mine[0].expiresAt) > Date.now() + 170 * 24 * H, mine);
  check('…and her email says when it ends', mails.some((m) => /It can be used until/.test(String(m.html))));

  console.log('Used before the sale was voided');
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  const { useCredit } = await import('../../src/lib/store-credit');
  const u = await useCredit(db, 't1', 'c1', 15, { checkoutSessionId: 'later', servicesDue: 15 });
  check('(she used $15 of it on a visit)', u.applied === 15, u);
  receipt = (await all(`${T}/receipts`)).find((x: any) => x.clientId === 'c2');
  r = await voidSale(req({ tenantId: 't1', receiptId: receipt.id, reason: 'Wrong client' }));
  mine = await credits();
  check('the $25 left is taken back; the $15 used stays used, and the desk is told', sum(live(mine)) === 0 && mine.some((x) => x.status === 'used' && x.amount === 15) && (r.body.warnings || []).some((w: string) => /\$15\.00 of service credit for rebooked time was already used/.test(w)), r.body.warnings);
  check('…what was used still counts against her $40, and the books undo only the $25', (await get(`${T}/private/released_a1_cancel`)).fills?.v1 === 1500 && (await get(`${T}/transactions/void__credit_rt_a1_cancel_v1`))?.amount === 25);
  r = await payVisit(complete, 'v1', 65);
  mine = await credits();
  check('rung up again, the visit earns back the $25 that wasn’t used: $40 in all, never more', r.body.ok && sum(live(mine)) === 25 && mine.some((x) => x.id === 'rt_a1_cancel_v1_2' && x.amount === 25), mine.map((x) => `${x.id}:${x.status}:${x.amount}`));
  r = await voidSale(req({ tenantId: 't1', receiptId: (await all(`${T}/receipts`)).filter((x: any) => x.clientId === 'c2' && !x.voided)[0].id, reason: 'Wrong client again' }));
  check('…voided again: the old used part isn’t said twice', (r.body.warnings || []).every((w: string) => !/already used/.test(w)) && sum(live(await credits())) === 0, r.body.warnings);

  console.log('Refunds from Money');
  const { recordSaleRefund } = await import('../../src/lib/money-refund');
  const feeLine = { id: 'card_charge__pi_fee1', tenantId: 't1', type: 'income', category: 'Cancellation Fees', amount: 40, stripePaymentIntentId: 'pi_fee1', appointmentId: 'a1', clientId: 'c1', clientOrVendor: 'Mai Tran', date: iso(base - H) };
  await fresh(); await maiCancelled(); await cardAtCancel(); await db.doc(`${T}/transactions/${feeLine.id}`).set(feeLine);
  await recordSaleRefund(db, 't1', feeLine.id, { sent: [{ pi: 'pi_fee1', cents: 4000 }], record: { reason: 'Complaint' }, by: 'Ana Ruiz' });
  await rosaPays();
  check('her fee refunded before the time is filled: it stops counting, so no credit', (await credits()).length === 0 && Object.keys((await get(`${T}/private/releasedPaid_a1`))?.cancel || {}).length === 0);
  await fresh(); await maiCancelled(); await cardAtCancel(); await db.doc(`${T}/transactions/${feeLine.id}`).set(feeLine); await rosaPays();
  check('(the time filled, $40 added)', sum(live(await credits())) === 40);
  await recordSaleRefund(db, 't1', feeLine.id, { sent: [{ pi: 'pi_fee1', cents: 4000 }], record: { reason: 'Complaint' }, by: 'Ana Ruiz' });
  check('her fee refunded after: the unused credit is taken back', sum(live(await credits())) === 0 && (await credits()).every((x) => x.status === 'voided'));
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  const svcLine: any = (await all(`${T}/transactions`)).find((x: any) => x.appointmentId === 'v1' && x.type === 'income' && x.category === 'Service Revenue');
  await recordSaleRefund(db, 't1', svcLine.id, { sent: [{ pi: 'pi_x', cents: 4000 }], record: { reason: 'Partly redone' }, by: 'Ana Ruiz' });
  mine = await credits();
  check('Rosa refunded $40 of her $65: the credit becomes the $25 she still paid', (await get(`${T}/appointments/v1`))?.revenueRefunded === 40 && sum(live(mine)) === 25 && mine.some((x) => x.status === 'voided' && x.amount === 40), mine.map((x) => `${x.id}:${x.status}:${x.amount}`));
  check('the refund is recorded as it always is', !!(await get(`${T}/transactions/refund_${svcLine.id}`)));
  check('…and the credit taken back says why (a refund), for its history', (await credits()).some((x) => x.status === 'voided' && x.voidedWhy === 'refund'));
  check('…its books line says it was a refund', /the payment behind it was refunded/.test(String((await all(`${T}/transactions`)).find((x: any) => String(x.id).startsWith('void__credit_'))?.notes)));
  await fresh(); await maiCancelled(); await cardAtCancel(); await db.doc(`${T}/transactions/${feeLine.id}`).set(feeLine); await rosaPays();
  await recordSaleRefund(db, 't1', feeLine.id, { sent: [{ pi: 'pi_fee1', cents: 2000 }], record: { reason: 'Half back' }, by: 'Ana Ruiz' });
  check('half her fee refunded: the half she still paid keeps counting, so her credit becomes $20', sum(live(await credits())) === 20 && (await get(`${T}/private/releasedPaid_a1`))?.cancel?.pi_pi_fee1 === 2000, (await credits()).map((x) => `${x.id}:${x.status}:${x.amount}`));
  await S.takeBackForRefund(db, 't1', { ...feeLine }, 2000, `refund_${feeLine.id}`);
  check('…worked out again, not emailed as new money (she heard about $40)', mails.filter((m) => /service credit/.test(String(m.subject))).length === 1 && audits.some((e) => e.action === 'credit.released_time_again'));
  check('…the same refund taken into account again changes nothing', sum(live(await credits())) === 20 && (await get(`${T}/private/releasedPaid_a1`))?.cancel?.pi_pi_fee1 === 2000);
  await S.takeBackForRefund(db, 't1', { ...feeLine }, 2000, 'refund_second');
  check('…a second refund of the other half: nothing left counts, so no credit', sum(live(await credits())) === 0 && !(await get(`${T}/private/releasedPaid_a1`))?.cancel?.pi_pi_fee1);
  await fresh(); await maiCancelled(); await cardAtCancel(); await db.doc(`${T}/transactions/${feeLine.id}`).set(feeLine); await rosaPays();
  await useCredit(db, 't1', 'c1', 10, { checkoutSessionId: 'later2', servicesDue: 10 }); audits.length = 0;
  await recordSaleRefund(db, 't1', feeLine.id, { sent: [{ pi: 'pi_fee1', cents: 4000 }], record: { reason: 'Complaint' }, by: 'Ana Ruiz' });
  check('credit already used when the fee is refunded stays used, and the owner sees it in the activity log', sum(live(await credits())) === 0 && audits.some((e) => e.action === 'credit.released_time_used' && e.amount === 10), audits.map((e) => e.action));

  await fresh(); await maiCancelled(); await cardAtCancel(); await db.doc(`${T}/transactions/${feeLine.id}`).set(feeLine); await rosaPays();
  // Stopped partway: the refund is on the note and off what counts, but the credit wasn't worked out again.
  await db.doc(`${T}/private/releasedPaidBy_pi_pi_fee1`).set({ original: 4000, refunds: { refund_stop: 4000 }, cents: 0, pending: { refund_stop: true } }, { merge: true });
  await db.doc(`${T}/private/releasedPaid_a1`).set({ cancel: {} });
  check('(stopped partway: her $40 credit still there)', sum(live(await credits())) === 40);
  await S.takeBackForRefund(db, 't1', { ...feeLine }, 4000, 'refund_stop');
  check('asked again, a refund stopped partway is finished: the credit is taken back, and it’s marked done', sum(live(await credits())) === 0 && !(await get(`${T}/private/releasedPaidBy_pi_pi_fee1`)).pending?.refund_stop);

  console.log('A refund recorded on Money’s own screen (cash)');
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  const cashLine: any = (await all(`${T}/transactions`)).find((x: any) => x.appointmentId === 'v1' && x.type === 'income' && x.category === 'Service Revenue');
  check('(nothing happens for a sale that wasn’t refunded)', (await S.takeBackForRecordedRefund(db, 't1', cashLine.id)).ok === false && sum(live(await credits())) === 40);
  await db.doc(`${T}/transactions/refund_${cashLine.id}`).set({ id: `refund_${cashLine.id}`, type: 'reversal', category: 'Refunds', amount: 40, reversalOf: cashLine.id, date: iso(Date.now()) });
  await db.doc(`${T}/transactions/${cashLine.id}`).set({ refundedAt: iso(Date.now()), refundTransactionId: `refund_${cashLine.id}` }, { merge: true });
  await S.takeBackForRecordedRefund(db, 't1', cashLine.id); await S.takeBackForRecordedRefund(db, 't1', cashLine.id);
  check('$40 of Rosa’s $65 refunded in cash: the credit becomes $25, counted once however often it’s asked', sum(live(await credits())) === 25 && (await get(`${T}/appointments/v1`))?.revenueRefunded === 40);
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  const missed: any = (await all(`${T}/transactions`)).find((x: any) => x.appointmentId === 'v1' && x.type === 'income' && x.category === 'Service Revenue');
  await db.doc(`${T}/transactions/refund_${missed.id}`).set({ id: `refund_${missed.id}`, type: 'reversal', category: 'Refunds', amount: 40, reversalOf: missed.id, date: iso(Date.now()) });
  await db.doc(`${T}/transactions/${missed.id}`).set({ refundedAt: iso(Date.now()), refundTransactionId: `refund_${missed.id}` }, { merge: true });
  const { sweepMoneyOnTheWay } = await import('../../src/lib/money-sweep');
  const sw: any = await sweepMoneyOnTheWay(db, 't1', await get(T), {});
  check('a refund the screen never said it recorded: the five-minute check catches it', sw.byKind.releasedRefunds?.recorded >= 1 && sum(live(await credits())) === 25, sw.byKind.releasedRefunds);
  await sweepMoneyOnTheWay(db, 't1', await get(T), {});
  check('…and running it again changes nothing', sum(live(await credits())) === 25 && (await get(`${T}/appointments/v1`))?.revenueRefunded === 40);
  check('the screen asks the server once the refund is recorded, and refunds paid out another way count too', /action: 'recorded'/.test(src('src/app/(app)/money/page.tsx')) && /if \(b\.action === 'recorded'\)/.test(src('src/app/api/money/refund/route.ts'))
    && (src('src/lib/refund-payouts.ts').match(/takeBackForRefund\(db, tenantId,/g) || []).length === 2);

  console.log('Where it’s written down');
  const srcs = ['src/lib/fee-pay.ts', 'src/app/api/clients/balance/route.ts', 'src/app/api/portal/pay-balance/route.ts', 'src/lib/cancellation-events.ts', 'src/app/api/checkout/complete/route.ts'].map(src);
  check('every place a fee is paid writes it down: a card, link or automatic collection, the desk marking it paid, a gift card online, a card at cancellation, the desk sale',
    srcs.every((x) => /noteFeesCollected\(db, tenantId,/.test(x)) && /collectedFromFees\(paid, `feepay_\$\{pi\}`\)/.test(srcs[0]) && /collectedFromFees\(paidInFull, lineRef\.id\)/.test(srcs[2]) && /key: feePi \? `pi_\$\{feePi\}` : `cancelfee_\$\{safeId\}`/.test(srcs[3]) && /actor !== 'no_show'/.test(srcs[3]));
  check('a refund from Money is taken into account once it’s recorded, and again whenever it’s asked (it counts once)', /if \(refunded\) \{ const \{ takeBackForRefund \}/.test(src('src/lib/money-refund.ts')));
  check('what a visit paid counts every discount, a loyalty reward included', /paidDiscountShare/.test(src('src/app/api/checkout/complete/route.ts')) && /const paidDiscountShare = discountable > 0 \? Math\.min\(1, discount \/ discountable\) : 0;/.test(src('src/lib/checkout-calc.ts')));
  check('…never a waive (it writes nothing down)', !/noteFeesCollected/.test(src('src/app/api/clients/balance/route.ts').split("if (action === 'waive')")[1] || ''));

  console.log('When her credit ends up lower than she was told');
  const { sweepMoneyOnTheWay: sweep } = await import('../../src/lib/money-sweep');
  const lowered = () => mails.filter((m) => /has changed/.test(String(m.subject)));
  await fresh(); await maiCancelled(); await cardAtCancel(); await db.doc(`${T}/transactions/${feeLine.id}`).set(feeLine); await rosaPays();
  await recordSaleRefund(db, 't1', feeLine.id, { sent: [{ pi: 'pi_fee1', cents: 2000 }], record: { reason: 'Half back' }, by: 'Ana Ruiz' });
  await sweep(db, 't1', await get(T), { now: Date.now() + 10 * 60000 });
  check('half her fee refunded: nothing is said straight away', lowered().length === 0 && !!(await get(`${T}/private/released_a1_cancel`)).loweredAt);
  let sw2: any = await sweep(db, 't1', await get(T), { now: Date.now() + 61 * 60000 });
  const lm = lowered()[0];
  check('…an hour on, still $20: one email in the business’s words, never asking for anything back', sw2.byKind.releasedLowered?.recorded === 1 && lowered().length === 1 && /you now have \$20\.00 of it to use, because a payment it came from was refunded/.test(String(lm?.html)) && /Anything you’ve already used stays yours/.test(String(lm?.html)), lm?.subject);
  await sweep(db, 't1', await get(T), { now: Date.now() + 120 * 60000 });
  check('…once, and what she’s been told about is now $20', lowered().length === 1 && (await get(`${T}/private/released_a1_cancel`)).toldCents === 2000 && audits.some((e) => e.action === 'credit.released_time_lowered'));
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  await voidSale(req({ tenantId: 't1', receiptId: (await all(`${T}/receipts`))[0].id, reason: 'Wrong amount' }));
  await payVisit(complete, 'v1', 65);
  await sweep(db, 't1', await get(T), { now: Date.now() + 2 * 3600e3 });
  check('a void fixed straight away (rung up again): she hears nothing more', lowered().length === 0 && mails.filter((m) => /service credit/.test(String(m.subject))).length === 1 && !(await get(`${T}/private/released_a1_cancel`)).loweredAt);
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  await voidSale(req({ tenantId: 't1', receiptId: (await all(`${T}/receipts`))[0].id, reason: 'Wrong client' }));
  await sweep(db, 't1', await get(T), { now: Date.now() + 2 * 3600e3 });
  check('a void that stays: an hour on she’s told it’s now $0.00', lowered().length === 1 && /you now have \$0\.00 of it to use, because a payment it came from was voided/.test(String(lowered()[0]?.html)));
  await fresh(); await maiCancelled(); await cardAtCancel(); await rosaPays();
  await useCredit(db, 't1', 'c1', 15, { checkoutSessionId: 'later3', servicesDue: 15 });
  const vline: any = (await all(`${T}/transactions`)).find((x: any) => x.appointmentId === 'v1' && x.type === 'income' && x.category === 'Service Revenue');
  await recordSaleRefund(db, 't1', vline.id, { sent: [{ pi: 'pi_x', cents: 4000 }], record: { reason: 'Partly redone' }, by: 'Ana Ruiz' });
  await sweep(db, 't1', await get(T), { now: Date.now() + 2 * 3600e3 });
  check('she used $15, then Rosa was refunded $40: she’s told what’s left to use ($10), not $25', /you now have \$10\.00 of it to use/.test(String(lowered()[0]?.html)), lowered()[0]?.html);
  await fresh(rules(), { }); await db.doc(T).set({ messagePolicy: { released_credit: { emailEnabled: false } } }, { merge: true });
  await maiCancelled(); await cardAtCancel(); await rosaPays();
  await voidSale(req({ tenantId: 't1', receiptId: (await all(`${T}/receipts`))[0].id, reason: 'Wrong client' }));
  await sweep(db, 't1', await get(T), { now: Date.now() + 2 * 3600e3 });
  check('with the first message turned off, she’s never told it changed either', lowered().length === 0 && mails.every((m) => !/service credit/i.test(String(m.subject))));
  const mk: any = MP0.MESSAGE_KIND_BY_ID.released_credit_lowered;
  check('…a message the business can reword or turn off, email only', !!mk && mk.channels.join() === 'email' && mk.canDisable === true && mk.requiredTokens.includes('{{amount}}'));

  console.log('Settings and screens');
  check('how a refund or void changes it is said plainly to clients: in the policies and in the credit email', /If a payment it came from is later refunded or canceled, the credit is adjusted to match, and anything you’ve already used stays yours\./.test(R.releasedPolicyLine({ bookingPolicies: { releasedCredit: rules() } }))
    && /If a payment it came from is later refunded or canceled, it’s adjusted to match, and anything you’ve already used stays yours\./.test(MP0.MESSAGE_KIND_BY_ID.released_credit.defaultBody));
  const pol = src('src/app/(app)/settings/policies/page.tsx');
  check('…and to the owner, in Settings, Policies: taken back if unused, used stays used and shows in the activity log, the email an hour on, never asked to pay back', /If a payment is refunded or voided later/.test(pol) && /taken back if they haven’t used it, and worked out again from what’s still paid/.test(pol)
    && /It shows in your activity log, so you can decide whether anything is owed\. The app never asks them to pay it back\./.test(pol) && /A void you fix straight away \(rung up again\) sends nothing/.test(pol));
  const hist = src('src/components/clients/StoreCreditHistory.tsx');
  check('the client’s credit history shows a credit taken back as taken back, with why, never as available', /voided:    \{ label: 'Taken back'/.test(hist) && /st0 === 'voided' \|\| st0 === 'refunded' \|\| st0 === 'refunding' \? st0/.test(hist) && /the payment it came from was refunded/.test(hist) && /It wasn’t used, so nothing is owed\./.test(hist));
  const page = src('src/app/(app)/settings/policies/page.tsx');
  check('Settings, Policies: off until turned on, which changes, how much, when it ends', /field="bookingPolicies\.releasedCredit\.on"/.test(page) && /'Give a service credit'/.test(page) && /field="bookingPolicies\.releasedCredit\.earnedBy"/.test(page)
    && /field="bookingPolicies\.releasedCredit\.pct"/.test(page) && /field="bookingPolicies\.releasedCredit\.endsMonths"/.test(page) && /never for a missed appointment/.test(page));
  check('…counted only from when it’s turned on', /policyWrite\(t, field, value\)/.test(page) && /'bookingPolicies\.releasedCredit\.since': value === true \? nowIso : null/.test(src('src/lib/policy-write.ts')));
  const pc = src('src/lib/policy-copy.ts');
  check('clients read it in the policies (booking page and messages), only when it’s on', /Rebooked time: \$\{rc\}/.test(pc) && /title: 'When your time is rebooked'/.test(pc));
  const MP = await import('../../src/lib/message-policy');
  const k: any = MP.MESSAGE_KIND_BY_ID.released_credit;
  check('the email is the business’s to reword in Settings, Messages, and it’s email only', !!k && k.channels.join() === 'email' && k.canDisable === true && k.requiredTokens.includes('{{amount}}'));
  check('the desk’s sale never waits on it, and only when it’s on', /if \(releasedRulesOf\(tenant\)\.on\) \{/.test(src('src/app/api/checkout/complete/route.ts')));
  const words = [page.match(/label="When released time is filled"[\s\S]*?<\/Row>/)?.[0] || '', k.defaultBody, k.defaultSubject, k.label, k.when, R.releasedPolicyLine({ bookingPolicies: { releasedCredit: rules({ endsMonths: 12 }) } })].join(' ');
  check('the words: curly apostrophes, no capitals styling, no dashes for pauses, no “min”', !/[A-Za-z]'[a-z]/.test(words.replace(/className="[^"]*"/g, '')) && !/uppercase|font-black| — | · |\bmin\b/.test(words) && !/salon|stylist|booth|chair|studio/i.test(words.replace(/\{\{studio\}\}/g, '')));

  console.log('When the desk approves each one');
  const { POST: desk } = await import('../../src/app/api/released-credit/route');
  const { releasedItems } = await import('../../src/lib/today-released');
  await fresh(rules({ approve: true })); await maiCancelled(); await cardAtCancel(); await rosaPays();
  let w: any = await desk(req({ tenantId: 't1', action: 'waiting' }));
  check('Rosa pays: nothing is added or emailed yet, it waits for the desk with what it would give', (await credits()).length === 0 && !mails.some((m) => /service credit/.test(String(m.subject)))
    && w.body.ok && w.body.items.length === 1 && w.body.items[0].id === 'released_a1_cancel' && w.body.items[0].cents === 4000 && w.body.items[0].clientName === 'Mai Tran', w.body);
  const card = releasedItems(w.body.items)[0];
  check('…on Today it asks plainly, with Give it and Not this time', card.title === 'Give Mai Tran a $40.00 service credit?' && card.action.kind === 'undo' && card.action.label === 'Give it' && card.dismiss?.label === 'Not this time' && card.stream === 'money' && card.share === true, card);
  deskActor = { ...deskActor, role: 'staff', isManager: false, caps: [] };
  w = await desk(req({ tenantId: 't1', action: 'waiting' }));
  check('…only for the owner, managers and the front desk', w.status === 403);
  deskActor = { ...deskActor, role: 'front_desk', caps: ['bookings.all'] };
  w = await desk(req({ tenantId: 't1', action: 'approve', recordId: 'released_a1_cancel' }));
  mine = await credits();
  check('the front desk gives it: $40 on her account now, as service credit, worked out from what’s paid', w.body.ok && w.body.cents === 4000 && sum(live(mine)) === 40 && mine[0].appliesTo === 'services', { b: w.body, mine });
  check('…with her email and the activity log naming who gave it', mails.some((m) => /\$40\.00 service credit/.test(String(m.subject))) && audits.some((e) => e.action === 'credit.released_time_approved' && e.amount === 40 && e.actor?.name === 'Ana Ruiz'));
  check('…nothing waits any more, and giving it twice gives nothing more', (await get(`${T}/private/released_a1_cancel`))?.waitingCents === 0
    && (await desk(req({ tenantId: 't1', action: 'approve', recordId: 'released_a1_cancel' }))).status === 409 && sum(live(await credits())) === 40);
  await S.settleReleasedTime(db, 't1', { visits: [{ id: 'v1', staffId: 'st1', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }], feeAppointmentIds: ['a1'] });
  check('…and checked again later, still counted once', sum(live(await credits())) === 40);

  await fresh(rules({ approve: true })); await maiCancelled(); await cardAtCancel(); await rosaPays();
  w = await desk(req({ tenantId: 't1', action: 'decline', recordId: 'released_a1_cancel' }));
  check('not this time: nothing is added, nothing waits, and it’s in the activity log', w.body.ok && (await credits()).length === 0 && (await get(`${T}/private/released_a1_cancel`))?.waitingCents === 0
    && audits.some((e) => e.action === 'credit.released_time_declined' && e.amount === 40), w.body);
  await S.settleReleasedTime(db, 't1', { visits: [{ id: 'v1', staffId: 'st1', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }], feeAppointmentIds: ['a1'] });
  check('…checked again: never offered again for Rosa’s visit', (await credits()).length === 0 && !((await get(`${T}/private/released_a1_cancel`))?.waitingCents > 0));
  await db.doc(T).set({ bookingPolicies: { releasedCredit: rules({ approve: false }) } }, { merge: true });
  await S.settleReleasedTime(db, 't1', { visits: [{ id: 'v1', staffId: 'st1', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }], feeAppointmentIds: ['a1'] });
  check('…not even once the business stops approving each one', (await credits()).length === 0);

  await fresh(rules({ approve: true })); await maiCancelled(); await cardAtCancel(); await rosaPays();
  const rosaSale: any = (await all(`${T}/receipts`)).find((x: any) => x.clientId === 'c2');
  await voidSale(req({ tenantId: 't1', receiptId: rosaSale.id, reason: 'Rung up wrong' }));
  w = await desk(req({ tenantId: 't1', action: 'approve', recordId: 'released_a1_cancel' }));
  check('Rosa’s sale voided before the desk got to it: approving gives nothing, and says so', w.body.ok && w.body.cents === 0 && (await credits()).filter((x) => x.status === 'available').length === 0
    && audits.some((e) => e.action === 'credit.released_time_approved' && /nothing was left to give/.test(String(e.summary))), w.body);
  w = await desk(req({ tenantId: 't1', action: 'waiting' }));
  check('…and the card is gone, not declined: Rosa’s visit rung up again can still earn it', w.body.ok && w.body.items.length === 0 && !(await get(`${T}/private/released_a1_cancel`))?.declined, w.body);

  await fresh(rules({ approve: true })); await maiCancelled(); await cardAtCancel(); await rosaPays();
  await db.doc(T).set({ bookingPolicies: { releasedCredit: rules({ approve: true, on: false }) } }, { merge: true });
  const off: any = await desk(req({ tenantId: 't1', action: 'waiting' }));
  check('turned off altogether: nothing waits on Today', off.body.items?.length === 0);
  await db.doc(T).set({ bookingPolicies: { releasedCredit: rules({ approve: false }) } }, { merge: true });
  w = await desk(req({ tenantId: 't1', action: 'waiting' }));
  check('the business stops approving each one: what was waiting is given on its own, and no longer listed', w.body.ok && w.body.items.length === 0 && sum(live(await credits())) === 40, { b: w.body, c: await credits() });

  await fresh(rules({ approve: true }), owed); await maiCancelled(); await cardAtCancel();
  await db.doc(`${T}/clients/c1`).set({ unpaidFees: [] }, { merge: true }); await rosaPays();
  check('waiting for the desk', (await get(`${T}/private/released_a1_cancel`))?.waitingCents === 4000);
  await db.doc(`${T}/clients/c1`).set({ unpaidFees: [{ feeId: 'late-a1', appointmentId: 'a1', feeAmount: 10, reason: 'Late fee' }] }, { merge: true });
  await S.settleReleasedTime(db, 't1', { visits: [{ id: 'v1', staffId: 'st1', startTime: iso(base + 3 * H), endTime: iso(base + 4 * H) }], feeAppointmentIds: ['a1'] });
  check('…then something for that visit is owed again: nothing waits until it’s paid', (await get(`${T}/private/released_a1_cancel`))?.waitingCents === 0);
  check('the setting is in Policies, in plain words', /How it’s added\. When the desk approves each one, it waits on Today for the owner, managers and the front desk, and nothing is added or emailed until it’s given:/.test(src('src/app/(app)/settings/policies/page.tsx'))
    && /\[\[false, 'On its own'\], \[true, 'The desk approves each one'\]\]/.test(src('src/app/(app)/settings/policies/page.tsx')));
  check('Today lists them and carries out both buttons', /releasedItems\(\(w\.released \|\| \[\]\) as any\[\]\)/.test(src('src/components/today/useNeedsYou.ts')) && /action: give \? 'approve' : 'decline'/.test(src('src/components/today/useNeedsYou.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

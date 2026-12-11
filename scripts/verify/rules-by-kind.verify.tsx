// scripts/verify/rules-by-kind.verify.tsx — WHAT IT TAKES TO CONFIRM, BY KIND OF CLIENT (RX-01 S3c).
// - Two new choices, both today's behaviour until changed: a returning client's deposit (the same, or none) and what
//   extra caution pays (a deposit, or the whole price when booking).
// - No deposit for returning clients only for someone known to have been in: never for a poor history or a manager's
//   flag, a video or phone visit paid in full, a service paid in full, or a service set to take a deposit itself.
// - Extra caution paid in full: only with online payments and Guardian on, worded as a payment, and a request is still a
//   request (charged on acceptance); never a renter's service.
// - The booking route looks up whether a known client has been in before when the rule needs it; unknown is new.
// - Settings › Booking shows every rule for new, returning and extra caution in one table, worked out from the settings
//   that decide them, with the two choices beside it, for managers only.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/rules-by-kind.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const D = await import('../../src/lib/deposit-policy');
  const R = await import('../../src/lib/booking-rules');
  check('both choices start as today', JSON.stringify(R.bookingRulesOf({})) === JSON.stringify({ returningDeposit: 'same', cautionPaysInFull: false, groupAlwaysPays: 4, groupDepositPercent: 0 })
    && R.bookingRulesOf({ bookingRules: { returningDeposit: 'none', cautionPaysInFull: true } }).returningDeposit === 'none' && R.bookingRulesOf({ bookingRules: { returningDeposit: 'x', cautionPaysInFull: 'yes' } }).cautionPaysInFull === false
    && R.bookingRulesOf === D.bookingRulesOf);

  const svc = { id: 's', name: 'Gel fill', price: 60, depositType: 'deposit', depositSubType: 'fixed', depositAmount: 20 };
  const t = (rules: any = {}, extra: any = {}) => ({ depositsLive: true, bookingMode: { mode: 'instant' }, bookingRules: rules, ...extra });
  const plan = (tenant: any, isNewClient: boolean | null, client: any = { id: 'c' }, service: any = svc, price = 60, byStaff = false) => D.resolveBookingPlan({ tenant, service, price, client, isNewClient, byStaff });
  const none = t({ returningDeposit: 'none' });
  check('today: everyone pays the service’s deposit', plan(t(), false).depositCents === 2000 && plan(t(), true).depositCents === 2000);
  const back = plan(none, false);
  check('no deposit for a returning client, confirmed straight away, and said why', back.depositCents === 0 && back.status === 'confirmed' && /Returning client: no deposit/.test(back.reason) && back.clientNotice === 'Your time is confirmed.', back);
  check('someone new, or not known to have been in, still pays it', plan(none, true).depositCents === 2000 && plan(none, null).depositCents === 2000 && plan(none, true).status === 'pending_payment');
  check('a poor history or a manager’s flag still pays',
    plan(none, false, { id: 'c', noShowCount: 2, cancellationCount: 1 }).depositCents === 2000 && plan(none, false, { id: 'c', requireDeposit: true }).depositCents === 2000);
  check('a service set to take a deposit, or paid in full when booked, still takes it',
    plan(none, false, { id: 'c' }, { ...svc, bookingMode: 'deposit_required' }).depositCents === 2000 && plan(none, false, { id: 'c' }, { ...svc, depositType: 'full' }).depositCents === 6000);
  check('a video visit is still paid in full', plan(none, false, { id: 'c' }, { ...svc, where: 'online' }).depositCents === 6000 && plan(none, false, { id: 'c' }, { ...svc, where: 'online' }).fullPayment === true);

  const caution = { id: 'c', noShowCount: 3 };
  const full = t({ cautionPaysInFull: true });
  const cf = plan(full, false, caution);
  check('extra caution pays the whole price when the business chose it, worded as a payment', cf.depositCents === 6000 && cf.status === 'pending_payment' && cf.mode === 'deposit_required' && cf.fullPayment === true
    && /Extra caution: paid in full/.test(cf.reason) && /payment/.test(cf.clientNotice) && !/deposit/.test(cf.clientNotice), cf);
  check('today extra caution pays the deposit; a client in good standing never pays in full', plan(t(), false, caution).depositCents === 2000 && plan(full, false, { id: 'c' }).depositCents === 2000 && !plan(full, false, { id: 'c' }).fullPayment);
  check('a manager’s flag counts as extra caution; a service with no deposit is paid in full too', plan(full, false, { id: 'c', requireDeposit: true }).depositCents === 6000 && plan(full, false, caution, { ...svc, depositType: 'none' }).depositCents === 6000);
  check('only with online payments and Guardian on, and never at no price',
    plan(t({ cautionPaysInFull: true }, { depositsLive: false }), false, caution).depositCents === 0 && plan(t({ cautionPaysInFull: true }, { guardianProtocolEnabled: false }), false, caution).depositCents === 2000
    && plan(full, false, caution, { ...svc, price: 0 }, 0).depositCents === 2000 && !plan(full, false, caution, { ...svc, price: 0 }, 0).fullPayment);
  const req = plan(t({ cautionPaysInFull: true }, { bookingMode: { mode: 'approval' } }), false, caution);
  check('a request stays a request, charged in full on acceptance; a service’s own “leave a card” doesn’t lift it',
    req.status === 'requested' && req.depositCents === 6000 && req.chargeTiming === 'on_approval' && plan(full, false, caution, { ...svc, bookingMode: 'card_on_file' }).depositCents === 6000);
  check('extra caution follows the business’s own “strikes allowed”',
    plan(t({ cautionPaysInFull: true }, { guardianPolicy: { riskThreshold: 5 } }), false, caution).depositCents === 2000 && plan(t({ cautionPaysInFull: true }, { guardianPolicy: { riskThreshold: 5 } }), false, { id: 'c', noShowCount: 6 }).depositCents === 6000
    && plan(t({ returningDeposit: 'none' }, { guardianPolicy: { riskThreshold: 5 } }), false, caution).depositCents === 0);
  const pay = plan(t({ returningDeposit: 'none' }, { bookingMode: { mode: 'deposit_required' } }), false);
  check('the reason kept on the visit says only why', pay.depositCents === 0 && pay.reason === 'Returning client: no deposit, by your rules', pay.reason);
  check('a renter’s service is never touched', plan(full, false, caution, { ...svc, collectsOwnPayment: true }).depositCents === 0 && plan(none, false, { id: 'c' }, { ...svc, collectsOwnPayment: true, renterChargesEnabled: true, renterDepositAmount: 15 }).depositCents === 1500);
  check('deposit-policy stays free of imports', !/^import /m.test(src('src/lib/deposit-policy.ts')));

  const route = src('src/app/api/appointments/book/route.ts');
  check('the booking route looks up whether a known client has been in before only when the rule needs it; unknown is new',
    /let beenIn: boolean \| null = !clientRecord \|\| clientNew \? false : clientRecord\.beenBefore === true \? true : null; let lookedUp = false;/.test(route)
    && /if \(beenIn === null && clientId && bookingRulesOf\(tenant\)\.returningDeposit === 'none'\)/.test(route)
    && /beenIn = !\(await isFirstVisit\(db, tenantId, String\(clientId\), \{ id: null, startTime: placedStart\.toISOString\(\) \}, \{ remember: false \}\)\)/.test(route)
    && /isNewClient: beenIn === null \? null : !beenIn,/.test(route));
  check('inside the booking it leaves the client record alone (the booking holds it), and keeps “been in” once it’s made; the card check doesn’t look again',
    /\{ id: null, startTime: placedStart\.toISOString\(\) \}, \{ remember: false \}\)\); lookedUp = true;/.test(route) && /if \(been && opts\?\.remember !== false\) await db\.doc/.test(src('src/lib/forms-server.ts'))
    && /if \(r\.lookedUp && r\.beenIn === true && r\.clientId\) await db\.doc\(`tenants\/\$\{tenantId\}\/clients\/\$\{r\.clientId\}`\)\.update\(\{ beenBefore: true \}\)/.test(route)
    && /&& !r\.lookedUp\) \{/.test(route) && /fullPayment: !!r\.plan\?\.fullPayment,/.test(route));
  const desk = src('src/components/pos/desk/StaffBookSheet.tsx'); const pl = src('src/components/planner/AddAppointmentDialog.tsx');
  check('the desk’s booking sheet shows what the plan takes, and after booking goes by what the server asked: nothing taken or sent when nothing’s due',
    /const planNow = svc \? resolveBookingPlan\(\{ tenant, service: svc,/.test(desk) && /const hasDeposit = depCentsNow > 0;/.test(desk) && !/computeDepositCents/.test(desk)
    && /const depDue = mode === 'one' \|\| mode === 'group' \? Math\.max\(0, Number\(out\.depositCents\) \|\| 0\) : null;/.test(desk) && /if \(owesDep && deposit !== 'link' && dueNow\.length && chose\)/.test(desk)
    && /No deposit was due for them, by your rules, so nothing was taken or sent\./.test(desk) && /They pay the whole price, \$\{money\(depCentsNow \/ 100\)\}, to book/.test(desk));
  check('a desk pay link always asks for the day’s hold (the server keeps it only when something’s to pay); a repeat booking asks for a card only when this client owes a deposit',
    /\.\.\.\(deposit === 'link' \? \{ holdUntil: new Date\(Date\.now\(\) \+ 24 \* 3600000\)\.toISOString\(\) \} : \{\}\),/.test(desk)
    && /const needsDeposit = await seriesTakesDeposit\(db, T, tenantId, tenant, items\[0\]\?\.serviceId, cid, cl\);/.test(src('src/app/api/appointments/book-many/route.ts'))
    && /const client = cid \? await listedClient\(db, tenantId, cid, cl\) : null;/.test(src('src/app/api/appointments/book-many/route.ts'))
    && /return resolveBookingPlan\(\{ tenant, service: \{ id: serviceId, \.\.\.s \}, price: Number\(s\.price\) \|\| 0, client, byStaff: true, isNewClient: isNew \}\)\.depositCents > 0;/.test(src('src/app/api/appointments/book-many/route.ts')));
  check('the planner’s booking does the same, a rebook too unless its own rule takes or skips the deposit (the whole price still wins), keeping a rebook’s own deposit when it takes one',
    /if \(!isRebook \|\| rebook\.mode === 'same' \|\| plan\.fullPayment \|\| onNoDepositList\(selectedClient\)\) \{/.test(pl) && /const plan = resolveBookingPlan\(\{ tenant: selectedTenant, service: selectedService,/.test(pl) && /else if \(depositDetails && !depositDetails\.rebookForced && !\(Number\(out\.depositCents\) > 0\)\)/.test(pl)
    && /const settleCents = depositDetails\.rebookForced \? Math\.round\(depositDetails\.amount \* 100\) : Math\.round\(Number\(out\.depositCents\) \|\| 0\);/.test(pl) && /'Paid in full to book'/.test(pl));

  const base = { mode: 'instant', cardFor: 'new' as const, depositsLive: true, guardianOn: true, guardianPercent: 50, remotePayInFull: true, holdMinutes: 10, unpaidFeeRule: 'before_booking', rules: R.DEFAULT_BOOKING_RULES };
  const v = (rows: any[], key: string) => rows.find((r) => r.key === key).values;
  const r0 = R.rulesByKind(base);
  check('the table, today: card for new clients only, the service’s deposit for all with Guardian’s percent for caution, video and phone in full, 10 minutes',
    JSON.stringify(v(r0, 'card')) === JSON.stringify({ new: 'Needed', returning: 'Not asked', caution: 'Saved when they pay online', list: 'Not asked' })
    && v(r0, 'deposit').returning === 'The service’s deposit' && v(r0, 'deposit').caution === 'The service’s, or 50% when it has none'
    && v(r0, 'full').new === 'Video and phone, online' && v(r0, 'owed').caution === 'Paid before booking' && v(r0, 'hold').returning === '10 minutes' && r0.length === 9);
  const r1 = R.rulesByKind({ ...base, cardFor: 'everyone', rules: { returningDeposit: 'none', cautionPaysInFull: true } });
  check('the table follows the choices', v(r1, 'card').returning === 'Needed' && v(r1, 'deposit').returning === 'None' && v(r1, 'deposit').caution === 'The whole price' && v(r1, 'full').caution === 'Every booking');
  const r2 = R.rulesByKind({ ...base, depositsLive: false });
  const r3 = R.rulesByKind({ ...base, mode: 'card_on_file', unpaidFeeRule: 'with_deposit' });
  check('“They leave a card”: no deposit for anyone but a client a manager added, and an unpaid fee goes on the visit',
    v(r3, 'deposit').new === 'None, they leave a card' && v(r3, 'deposit').caution === 'None, unless a manager added them' && v(r3, 'card').returning === 'Needed' && v(r3, 'owed').new === 'With the next deposit' && v(r3, 'owed').returning === 'Added to the next visit');
  const r4 = R.rulesByKind({ ...base, unpaidFeeRule: 'with_deposit', rules: { returningDeposit: 'none', cautionPaysInFull: false } });
  check('with no deposit for returning clients, their unpaid fee goes on the visit', v(r4, 'owed').returning === 'Added to the next visit' && v(r4, 'owed').new === 'With the next deposit');
  check('with online payments off, no deposit and nothing paid in full for anyone', Object.values(v(r2, 'deposit')).every((x) => x === 'Off') && Object.values(v(r2, 'full')).every((x) => x === 'No') && v(r2, 'card').caution === 'Not asked');

  const { RulesByKind } = await import('../../src/components/settings/RulesByKind');
  const html = (tenant: any, isMgr: boolean) => renderToStaticMarkup(<RulesByKind tenant={tenant} firestore={null} isMgr={isMgr} />);
  const mgr = html({ id: 't1', depositsLive: true, bookingMode: { mode: 'instant', cardFor: 'new' }, bookingRules: { returningDeposit: 'none' } }, true);
  check('Settings › Booking: one table with a column for each kind of client and a row for each rule',
    /What it takes to confirm, by kind of client/.test(mgr) && /<th scope="col"[^>]*>New clients<\/th>/.test(mgr) && /<th scope="col"[^>]*>Returning<\/th>/.test(mgr) && /<th scope="col"[^>]*>Extra caution<\/th>/.test(mgr)
    && (mgr.match(/<th scope="row"/g) || []).length === 9 && /<th scope="col"[^>]*>On your list<\/th>/.test(mgr) && /A card on file, for incidentals/.test(mgr) && /<td[^>]*>None<\/td>/.test(mgr));
  check('the two choices beside it, with today’s picked, 44px, for a manager only',
    /role="radio" aria-checked="true"[^>]*>No deposit</.test(mgr) && /role="radio" aria-checked="true"[^>]*>A deposit</.test(mgr) && /min-h-\[44px\]/.test(mgr)
    && !/disabled=""[^>]*>No deposit/.test(mgr) && /disabled=""[^>]*>No deposit/.test(html({ id: 't1', depositsLive: true }, false)));
  check('with online payments off, the choices wait and it says why', /Online payments are off, so no deposit is taken from anyone/.test(html({ id: 't1' }, true)) && /disabled=""[^>]*>The same as new clients/.test(html({ id: 't1' }, true)));
  check('it saves the two choices where the plan reads them', /save\('bookingRules\.returningDeposit', v,/.test(src('src/components/settings/RulesByKind.tsx')) && /save\('bookingRules\.cautionPaysInFull', v === 'full',/.test(src('src/components/settings/RulesByKind.tsx'))
    && /<RulesByKind tenant=\{selectedTenant\}/.test(src('src/app/(app)/settings/booking/page.tsx')));
  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b/.test(x.replace(/^\/\/.*$/gm, '').replace(/min-h-|min-w-/g, ''));
  check('house rules', house(src('src/components/settings/RulesByKind.tsx')) && house(src('src/lib/booking-rules.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

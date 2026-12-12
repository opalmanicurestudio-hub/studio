// scripts/verify/downgrade.verify.ts — A SERVICE DOWNGRADE IS A PARTIAL CANCELLATION (board RP-01, step 1).
// - Off until the business turns it on; then only bookings made after, only the client's own change, only above the
//   minimum, only inside the cancellation window, and through the same cancellation rule the cancel dialog uses.
// - The policy clients agree to says so, and a courtesy waiver for a late cancellation can cover it.
// - The wording clients and the team see: courtesy waivers, and an adjusted service (never a "shorter visit").
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/downgrade.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

(async () => {
  const D = await import('../../src/lib/downgrade');
  const src = (p: string) => readFileSync(p, 'utf8');
  const since = '2026-12-01T00:00:00.000Z';
  const on = { cancellationWindowHours: 48, defaultCancellationMode: 'percentage', bookingPolicies: { downgrades: { on: true, since } } };
  const gel = { id: 'gel', name: 'Gel full set', price: 110, minutes: 90, mode: 'percentage' as const, value: 50 };
  const art = { id: 'art', name: 'Advanced nail art', price: 80, minutes: 60, mode: 'percentage' as const, value: 50 };
  const hand = { id: 'hand', name: 'Luxury hand treatment', price: 50, minutes: 30, mode: 'percentage' as const, value: 50 };
  const shine = { id: 'shine', name: 'Shine', price: 5, minutes: 5, mode: 'percentage' as const, value: 50 };
  const before = [gel, art, hand];
  const ask = (t: any, o: any = {}) => D.downgradeAdjustment(t, { before, after: [gel, hand], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 20, ...o });

  console.log('When it applies');
  let a = ask(on);
  check('Mai removes $80 of nail art 20 hours before: a partial cancellation, 50% of what’s removed, $40', a.applies && a.amount === 40 && a.releasedValue === 80 && a.releasedMinutes === 60 && a.removed.map((s) => s.id).join() === 'art', a);
  check('off until the business turns it on', ask({ ...on, bookingPolicies: {} }).why === 'off' && !D.downgradeRulesOf({}).on);
  check('…and only for bookings made after it was turned on', ask(on, { bookedAt: '2026-11-20T10:00:00.000Z' }).why === 'booked_before' && ask(on, { bookedAt: null }).why === 'booked_before');
  check('never a change the business made or a provider recommended', ask(on, { byBusiness: true }).why === 'business');
  check('changed in time: nothing owed', ask(on, { hoursUntil: 72 }).why === 'in_time');
  check('a small change under the minimum never counts (a $5, 5-minute shine)', D.downgradeAdjustment(on, { before: [gel, shine], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 5 }).why === 'under_minimum');
  check('…the business sets the minimum', D.downgradeAdjustment({ ...on, bookingPolicies: { downgrades: { on: true, since, minMinutes: 0, minDollars: 0 } } }, { before: [gel, shine], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 5 }).amount === 2.5);
  check('adding services is not a downgrade', ask(on, { after: [gel, art, hand, shine] }).why === 'not_smaller');
  check('a service set not to protect its time never counts', ask(on, { before: [gel, { ...art, protect: false }, hand] }).why === 'not_protected');
  const mani = { id: 'mani', name: 'Gel manicure', price: 45, minutes: 45, mode: 'percentage' as const, value: 50 };
  a = D.downgradeAdjustment(on, { before: [gel], after: [mani], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 10 });
  check('changing to a smaller service counts only the difference: $110 to $45 releases $65, so 50% of it', a.applies && a.releasedValue === 65 && a.amount === 32.5, a);
  a = D.downgradeAdjustment({ ...on, defaultCancellationMode: 'flat', cancellationFee: 100 }, { before: [gel, art], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 10 });
  check('never more than what was released, whatever the fee', a.amount === 0 || a.amount <= a.releasedValue, a);
  a = D.downgradeAdjustment({ ...on, defaultCancellationMode: 'flat', cancellationFee: 100 }, { before: [gel, { ...art, mode: 'inherit' as const }], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 10 });
  check('…a $100 flat fee on removing $80 is $80 at most', a.amount === 80, a);
  a = D.downgradeAdjustment({ ...on, defaultCancellationMode: 'matrix' }, { before: [gel, { ...art, mode: 'inherit' as const }], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 10 });
  check('a matrix service with no cost basis given counts nothing (it can only undercharge), and says why', !a.applies && a.why === 'no_basis' && /couldn’t work out/.test(D.downgradeWhy('no_basis')), a);
  a = D.downgradeAdjustment({ ...on, defaultCancellationMode: 'matrix' }, { before: [gel, { ...art, mode: 'inherit' as const, matrixBasis: 30 }], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 10 });
  check('…with the cost basis, the matrix fee for what’s removed', a.applies && a.amount === 30, a);
  check('no cancellation window: free, as the policy says', ask({ ...on, cancellationWindowHours: 0 }).why === 'no_window');
  check('the business’s window, the one the policy line quotes, for every service', ask(on, { hoursUntil: 47 }).applies && ask(on, { hoursUntil: 49 }).why === 'in_time');
  check('no cancellation fee set: nothing owed, and it says so', D.downgradeAdjustment({ ...on, defaultCancellationMode: 'flat', cancellationFee: 0 }, { before: [gel, { ...art, mode: 'inherit' as const }], after: [gel], bookedAt: '2026-12-02T10:00:00.000Z', hoursUntil: 10 }).why === 'no_fee');
  check('the same cancellation rule as the cancel dialog', /resolveAppointmentCancellationFee\(/.test(src('src/lib/downgrade.ts')) && !/firebase/.test(src('src/lib/downgrade.ts')));
  check('why it doesn’t apply, said plainly', /We made or recommended the change/.test(D.downgradeWhy('business')) && /Booked before the downgrade policy/.test(D.downgradeWhy('booked_before')));

  console.log('What clients agree to');
  const PC = await import('../../src/lib/policy-copy');
  const words = 'Removing a service, or changing to a smaller one, within 2 days of your visit is a partial cancellation, so the cancellation fee applies to what’s removed.';
  const lines = PC.bookingPolicyLines(on, null, {});
  check('the policy they agree to when booking says it when it’s on', lines.includes(`Service downgrade policy: ${words}`), lines);
  const page = PC.pagePolicies(on, []);
  check('…and the booking page’s policies show it', page.some((l: any) => l.title === 'Service downgrades' && l.text === words), page);
  check('…and neither does when it’s off', !PC.bookingPolicyLines({ cancellationWindowHours: 48 }, null, {}).some((l: string) => /Service downgrade/.test(l)) && !PC.pagePolicies({ cancellationWindowHours: 48 }, []).some((l: any) => l.title === 'Service downgrades'));
  const G = await import('../../src/lib/grace');
  const grace = { bookingPolicies: { grace: { late_cancellation: { enabled: true, allowance: 1, periodMonths: 6, permits: 'waive_fee' }, emergency: { enabled: true, allowance: 2, periodMonths: 12, permits: 'transfer_deposit' } } } };
  const gl = G.graceLines(grace);
  check('courtesy waivers, in clear words', gl[0] === 'We understand that life happens. Each client has one courtesy waiver for a late cancellation every 6 months, which waives the fee.' && gl[1] === 'We understand that life happens. Each client has 2 courtesy waivers for an emergency every 12 months, which moves your deposit to a new booking.', gl);
  check('…a late cancellation’s waiver also covers a partial one, when downgrades count', /It can also cover a partial cancellation\.$/.test(G.graceLines({ bookingPolicies: { ...grace.bookingPolicies, downgrades: { on: true, since } } })[0]));

  console.log('Settings and wording');
  const pol = src('src/app/(app)/settings/policies/page.tsx');
  check('Settings, Policies: Service downgrades, off until turned on, with the minimum, and the start time saved when it’s turned on', /<Row label="Service downgrades"/.test(pol) && /field="bookingPolicies\.downgrades\.on"/.test(pol) && /bookingPolicies\.downgrades\.minMinutes/.test(pol)
    && /field === 'bookingPolicies\.downgrades\.on' && \(value !== true \|\| !downgradeRulesOf\(t\)\.on\)/.test(pol) && /'bookingPolicies\.downgrades\.since': value === true \? new Date\(\)\.toISOString\(\) : null/.test(pol) && /Courtesy waivers, for the occasional slip/.test(pol));
  const said = ['src/lib/late-choices.ts', 'src/lib/policy-copy.ts', 'src/components/booking/DayOfView.tsx', 'src/app/api/appt/route.ts', 'src/components/ops/OpsBoard.tsx', 'src/components/planner/AppointmentDetailsSheet.tsx', 'src/components/staff/ClientStatusCard.tsx', 'src/app/api/appointments/late-decision/route.ts', 'src/app/(app)/settings/policies/page.tsx']
    .map((p) => src(p)).join('\n');
  check('no “shorter visit” or “shorten your service” anywhere a client or the team reads it: an adjusted service', !/shorter visit|shorten your service|be shortened/i.test(said) && /an adjusted service today/.test(src('src/lib/late-choices.ts')) && /Adjusted service today/.test(src('src/components/booking/DayOfView.tsx')));
  check('no “as a courtesy” or “use a courtesy” left', !/as a courtesy\. When you use it|Use a courtesy \(|use a courtesy \(/.test(src('src/lib/grace.ts') + src('src/app/practice/register/page.tsx') + src('src/app/practice/register/phone-panel.tsx')));

  console.log('Changing services in the planner (step 1b)');
  const pc = src('src/components/planner/PartialCancellation.tsx'); const ed = src('src/components/planner/EditAppointmentDialog.tsx'); const cd = src('src/components/planner/CancelAppointmentDialog.tsx');
  const CB = await import('../../src/lib/cancel-basis');
  const b = CB.cancelBasis({ id: 'art', name: 'Art', price: 80, duration: 60 }, { tenant: { cancellationWindowHours: 48 }, inventory: [], staff: [{ id: 'linh', payStructure: 'commission', commissionRate: 40 }], appointment: { staffId: 'linh' } });
  check('one cancellation math for the cancel dialog and downgrades', b.price === 80 && b.minutes === 60 && b.laborProtection > 0 && b.window === 48 && /cancelBasis\(s, \{ tenant, inventory, staff, appointment \}\)/.test(cd) && !/planCost\(s, inventory\)/.test(cd));
  const dsv = CB.downgradeServices([{ id: 'art', name: 'Art', price: 80, duration: 60, protectReservedTime: false }], { tenant: {}, inventory: [], staff: [], appointment: {} });
  check('…and a service can say its time isn’t protected', dsv[0].protect === false && dsv[0].matrixBasis >= 0);
  check('the edit screen shows the partial cancellation before saving, and records the team’s choice first (a waiver that fails stops the save)', /<PartialCancellation tenantId=\{selectedTenant\.id\}/.test(ed) && /const r = await recordPartialCancellation\(/.test(ed) && /if \(!r\.ok\) \{ toast\(/.test(ed)
    && /if \(!r\?\.ok\) return \{ ok: false, error: r\?\.error/.test(pc) && pc.indexOf("action: 'use'") < pc.indexOf('b.commit()'));
  check('…choices: add it to what they owe, a courtesy waiver, we recommended it, or waive with a reason; nothing charged on its own', /option\('charge'/.test(pc) && /option\('waiver'/.test(pc) && /option\('recommended', 'We recommended this change, so nothing is owed'\)/.test(pc) && /option\('waive', 'Waive it'\)/.test(pc)
    && /choice === 'waive' && !!reason\.trim\(\)/.test(pc) && /unpaidFees: arrayUnion\(\{ feeId: nanoid\(\)/.test(pc) && /const charging = d\.choice === 'charge'/.test(pc));
  check('…nothing chosen until the team chooses (a save without a choice is refused, never charged)', /useState<PartialChoice \| null>\(null\)/.test(pc) && /Choose what happens with the partial cancellation/.test(pc));
  check('…the change, its record and any charge in one write; a waiver used for a change that didn’t save is given back', /\{ \.\.\.change, serviceChanges: arrayUnion\(/.test(pc) && /action: 'void', useId/.test(pc) && /role: role \|\| null \}, changed\);/.test(ed));
  check('…and saving the booking never writes back an old change record over the new one', /const \{ serviceChanges: _kept, \.\.\.rest \} = appointment as any;/.test(ed) && /\{ \.\.\.rest, \.\.\.changed \}/.test(ed));
  check('…the booking keeps what changed, by whom, and the choice', /serviceChanges: arrayUnion\(\{ at, by: by\.name/.test(pc) && /kind: 'partial_cancellation'/.test(pc));
  check('…a repeating booking without its own agreement counts as before the policy', /a\?\.seriesId \? null/.test(pc));
  check('“Save changes” on the edit screen saves (it used to point at a form that wasn’t there)', /document\.getElementById\('edit-appointment-form-container'\)/.test(ed) && /el\?\.addEventListener\('submit', go\)/.test(ed) && !/getElementById\('edit-appointment-form'\)/.test(ed));
  const staffSaid = ['src/components/planner/RescheduleAppointmentDialog.tsx', 'src/components/pos/desk/DeskDelay.tsx', 'src/components/pos/desk/DeskReschedule.tsx', 'src/components/pos/desk/DeskCancel.tsx', 'src/app/api/grace/route.ts'].map(src).join('\n');
  check('the team’s screens say courtesy waiver too, without separators', !/Use grace for this|approves grace|Grace allowance|No grace left|Courtesy waivers?<\/b> ·|None left —/.test(staffSaid) && /Apply a courtesy waiver/.test(staffSaid));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

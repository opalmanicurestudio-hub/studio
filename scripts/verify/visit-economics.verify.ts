// Checks a visit's money for the owner (board PL-09, "Owner appointment profitability & average visit spend"):
//  - the visit's booked price, products, the provider's pay, the running cost and card fees, each saying where it came
//    from; the contribution (signed), the margin and one status: loss, break-even, below target, on target, check the
//    costs, or pending
//  - anything not known is pending (no pay set, no running cost worked out, no price), never a guessed profit
//  - an owner's own time isn't a cost; a renter's booking shows only whose it is
//  - the day's average visit spend, booked and taken at checkout, each with what it's out of; each person is a visit,
//    someone coming along isn't; each payment counted once, refunds off, tips not spend
//  - the layer is the owner's per-person "Sees money" choice, switched from More; off, no money shows anywhere
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-economics.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { visitEconomics, dayAvs, guestAvs, bookedPriceOf, signed, targetOf, isRenterVisit, offVisit, pctText, moneyText } from '../../src/lib/visit-economics';

const read = (p: string) => readFileSync(p, 'utf8');
const svc = { id: 'g', name: 'Gel manicure', price: 60, duration: 60 };
const nailArt = { id: 'n', name: 'Nail art', price: 20, duration: 15 };
const tenant = { tmhr: 30, userId: 'own' };
const appt = { id: 'a', serviceId: 'g', status: 'confirmed', addOnIds: ['n'] };

console.log('One visit');
const ok = visitEconomics({ appointment: appt, service: svc, addOns: [nailArt], staffMember: { id: 's', name: 'Linh Tran', payStructure: 'commission', commissionRate: 40 }, tenant });
check('booked at the service and its add-ons, each cost with where it came from', ok.revenue.value === 80 && /with 1 add-on/.test(ok.revenue.source)
  && ok.lines.map((l) => l.label).join('|') === 'Products|Provider’s pay|Running cost|Card fees' && ok.lines[1].value === 32 && ok.lines[1].source === '40% commission' && /\$30 an hour, from your bills/.test(ok.lines[2].source) && /estimate/.test(ok.lines[3].source));
check('the contribution, signed, and the margin against the target', ok.contribution !== null && Math.abs(ok.contribution - (80 - ok.cost!)) < 0.001 && ok.marginPct !== null && targetOf({}) === 0.25 && signed(12.4) === '+$12' && signed(-8.2) === '−$8');
const own = visitEconomics({ appointment: { ...appt, price: 100 }, service: svc, addOns: [nailArt], staffMember: { id: 'own', name: 'Rae Morgan' }, tenant });
check('the visit’s own price for its service, and its add-ons on top (a booking’s price leaves them out)', own.revenue.value === 120 && bookedPriceOf({ price: 100, addOnIds: ['n'] }, [svc, nailArt]) === 120);
check('the owner (the business’s userId) isn’t a cost to themselves', own.lines[1].value === 0 && /your pay is what’s left/.test(own.lines[1].source) && visitEconomics({ appointment: appt, service: svc, staffMember: { id: 'o2' }, tenant: { tmhr: 30, ownerId: 'o2' } }).lines[1].value === 0);
check('add-ons count in the costs too: their time and their commission', own.lines[2].value! > visitEconomics({ appointment: { ...appt, addOnIds: [], price: 100 }, service: svc, staffMember: { id: 'own' }, tenant }).lines[2].value!
  && ok.lines[1].value === 32);

console.log('Never a guessed profit');
const noPay = visitEconomics({ appointment: appt, service: svc, addOns: [nailArt], staffMember: { id: 's', name: 'Linh Tran' }, tenant });
check('pay not set: pending, with no profit shown', noPay.status === 'pending' && noPay.contribution === null && noPay.cost === null && noPay.pending.includes('Provider’s pay not set'));
const noRate = visitEconomics({ appointment: appt, service: svc, staffMember: { id: 'own' }, tenant: { ownerId: 'own' } });
check('a running cost not worked out (no assumed $50): pending', noRate.status === 'pending' && noRate.pending.includes('Running cost not worked out') && noRate.lines[2].value === null);
const noRateSet = visitEconomics({ appointment: appt, service: svc, staffMember: { id: 's', payStructure: 'commission' }, tenant });
const blankRate = visitEconomics({ appointment: appt, service: svc, staffMember: { id: 's', payStructure: 'commission', commissionRate: '' }, tenant });
check('a commission that was never set (or left blank) isn’t assumed: pending', noRateSet.status === 'pending' && noRateSet.pending.includes('Provider’s commission not set') && blankRate.status === 'pending');
const salary = visitEconomics({ appointment: { ...appt, addOnIds: [] }, service: svc, staffMember: { id: 's', name: 'Linh', payStructure: 'salary' }, tenant });
const mixed = visitEconomics({ appointment: { ...appt, addOnIds: [] }, service: svc, staffMember: { id: 's', payStructure: 'hourly_plus_commission', hourlyRate: 20, commissionRate: 10 }, tenant });
check('a salary isn’t counted per visit; an hourly rate plus commission is both', salary.lines[1].value === 0 && /on a salary/.test(salary.lines[1].source) && Math.abs(mixed.lines[1].value! - (20 + 6)) < 0.001);
const hidden = visitEconomics({ appointment: appt, service: svc, staffMember: { id: 's', payStructure: 'commission' }, tenant, canSeePay: false });
check('someone who can’t see the team’s pay is told so, not that it isn’t set', hidden.pending.includes('Provider’s pay not visible to you') && /isn’t shown to you/.test(hidden.lines[1].source));
const free = visitEconomics({ appointment: { ...appt, addOnIds: [] }, service: { ...svc, price: 0 }, staffMember: { id: 'own' }, tenant });
check('no price: pending', free.status === 'pending' && free.pending.includes('No price on this visit'));

console.log('The statuses');
const pc = visitEconomics({ appointment: { ...appt, addOnIds: [], price: 100 }, service: svc, staffMember: { id: 's', payStructure: 'commission', commissionRate: 40 }, tenant: { tmhr: 30, payRules: { productCharge: { mode: 'pct', amount: 10 } } } });
check('commission on the price less the product charge, as payroll pays it', pc.lines[1].value === 36 && /after the product charge/.test(pc.lines[1].source));
const custom = visitEconomics({ appointment: { ...appt, addOnIds: ['n'], customLength: true, durationMinutes: 60 }, service: svc, addOns: [nailArt], staffMember: { id: 's', payStructure: 'hourly', hourlyRate: 30 }, tenant });
check('a length the team set already covers its add-ons', custom.lines[1].value === 30);
const st = (price: number, pay = 0) => visitEconomics({ appointment: { ...appt, addOnIds: [], price }, service: svc, staffMember: pay ? { id: 's', payStructure: 'hourly', hourlyRate: pay } : { id: 'own' }, tenant }).status;
check('loss, break-even, below target and on target', st(20) === 'loss' && st(Math.round(30 + 0.3 + 30 * 0.029 + 0.4)) === 'break_even' && st(42) === 'below_target' && st(120) === 'on_target');
const gap = visitEconomics({ appointment: { ...appt, addOnIds: [] }, service: { ...svc, products: [{ id: 'i1' }] }, staffMember: { id: 'own' }, tenant, inventory: [{ id: 'i1', name: 'Base coat' }] });
check('a product without a cost asks for the costs to be checked, by name', gap.status === 'cost_review' && gap.review[0] === 'Base coat has no cost' && /1 without a cost/.test(gap.lines[0].source));
const renter = visitEconomics({ appointment: appt, service: svc, staffMember: { id: 'r', role: 'renter', name: 'Bea Cruz' }, tenant });
check('a renter’s booking is theirs, however it’s marked', renter.renter === true && isRenterVisit({ isRenterBooking: true }) && isRenterVisit({ renterProviderId: 'x' }) && isRenterVisit({}, { isRenter: true }) && !isRenterVisit({}, { role: 'staff' }));

console.log('Average visit spend');
const visits = [
  { id: 'v1', status: 'completed', price: 80, checkoutSessionId: 's1' }, { id: 'v2', status: 'completed', price: 60, checkoutSessionId: 's1' }, { id: 'v3', status: 'confirmed', price: 100, companions: 2 },
  { id: 'v4', status: 'cancelled', price: 500 }, { id: 'v5', status: 'completed', price: 40, groupId: 'g' }, { id: 'v6', status: 'completed', price: 90, isRenterBooking: true, checkoutSessionId: 's3' },
  { id: 'v7', status: 'expired', price: 200 }, { id: 'v8', status: 'confirmed', price: 70, checkInStatus: 'auto_cancelled' },
];
const pays = [
  { id: 't1', appointmentId: 'v1', type: 'income', amount: 70, checkoutSessionId: 's1', description: 'Service: French Tip Manicure' }, { id: 't1', appointmentId: 'v1', type: 'income', amount: 70, checkoutSessionId: 's1' },
  { id: 't2', appointmentId: 'v1', type: 'income', amount: 15, checkoutSessionId: 's1' }, { id: 't3', appointmentId: 'v1', type: 'income', amount: 12, category: 'Tips', checkoutSessionId: 's1' },
  { id: 'tx', appointmentId: 'v1', type: 'income', amount: 8, category: 'Sales Tax', taxBucket: 'tax', checkoutSessionId: 's1' },
  { id: 't4', appointmentId: 'v2', type: 'income', amount: 60, checkoutSessionId: 's1' }, { id: 'tr', type: 'income', amount: 25, checkoutSessionId: 's1', category: 'Retail' },
  { id: 't5', appointmentId: 'v2', type: 'reversal', amount: 10, category: 'Refunds', reversalOf: 't4' }, { id: 't5c', appointmentId: 'v2', type: 'reversal', amount: 20, category: 'Refunds', reversalOf: 'tdep' },
  { id: 'tdep', appointmentId: 'v2', type: 'income', amount: 20, category: 'Retainers', checkoutSessionId: 'cs_stripe_1' }, { id: 't8', appointmentId: 'v2', type: 'income', amount: 25, category: 'Deposits', description: 'Deposit' },
  { id: 't9', type: 'expense', category: 'Discounts', amount: 17, checkoutSessionId: 's1' },
  { id: 'tv', appointmentId: 'v1', type: 'income', amount: 30, checkoutSessionId: 's1', voided: true }, { id: 'tvv', appointmentId: 'v1', type: 'income', amount: -30, checkoutSessionId: 's1', voidOf: 'tv' },
  { id: 't6', appointmentId: 'v4', type: 'income', amount: 500, checkoutSessionId: 's2' }, { id: 't7', appointmentId: 'v2', type: 'expense', amount: 5 }, { id: 'ta', appointmentId: 'v6', type: 'income', amount: 90, checkoutSessionId: 's3' },
];
const d = dayAvs(visits, (a) => a.price, pays);
check('booked: each person a visit (no one coming along counted); canceled, expired, let-go and renters’ left out', d.booked.visits === 4 && d.booked.total === 280 && d.booked.avg === 70 && offVisit({ status: 'expired' }) && offVisit({ checkInStatus: 'auto_cancelled' }));
// s1 sold 85 (v1) + 60 (v2) + 25 retail = 170 (tax and tips aside); the 17 discount is shared by that: v1 8.5, v2 6, retail 2.5.
check('taken at checkout: what the visit’s own checkout sold (a service named “tip” too; voided lines, deposits paid online, tax and tips aren’t), less refunds of those lines, less a share of the discount by everything sold',
  d.takenAtCheckout.visits === 2 && Math.abs(d.takenAtCheckout.total - ((85 - 8.5) + (60 - 10 - 6))) < 0.001 && d.stillToCheckOut === 2);
const hist = [{ status: 'completed', startTime: '2026-11-01T10:00:00Z', revenuePaid: 90, revenue: 100 }, { status: 'completed', startTime: '2026-10-01T10:00:00Z', revenue: 70 },
  { status: 'cancelled', startTime: '2026-09-01T10:00:00Z', revenue: 500 }, { status: 'completed', startTime: '2026-08-01T10:00:00Z' }, { status: 'completed', startTime: '2027-02-01T10:00:00Z', revenue: 300 }];
check('what a client usually spends: the average of what their own checked-out visits came to (after discounts), never an imported total', guestAvs(hist, Date.parse('2026-12-18T00:00:00Z'))!.avg === 80 && guestAvs(hist, Date.parse('2026-12-18T00:00:00Z'))!.visits === 2
  && guestAvs(hist.slice(0, 1)) === null && /guest=\{guestAvs\(allClientVisits\.filter\(\(x: any\) => x\.clientId === client\?\.id && !isRenterVisit\(x, /.test(read('src/components/planner/AppointmentDetailsSheet.tsx')));
check('a real minus sign in money and percents', pctText(-1.04) === '−104%' && pctText(0.38) === '38%' && moneyText(-41.456) === '−$41.46' && moneyText(12) === '$12.00');
check('a visit’s booked price: its own, else its service and add-ons', bookedPriceOf({ price: 45 }, []) === 45 && bookedPriceOf({ serviceId: 'g', addOnIds: ['n'] }, [svc, nailArt]) === 80);

console.log('Where it shows');
const card = read('src/components/planner/AppointmentCard.tsx'), sheet = read('src/components/planner/AppointmentDetailsSheet.tsx'), page = read('src/app/(app)/planner/page.tsx'), ve = read('src/components/visit/VisitEconomics.tsx');
check('the layer is allowed for the owner and anyone the owner lets see money, switched by each for themselves on their device, never writing the owner’s choice', /const canLayer = role === 'owner' \|\| showProfitability;/.test(read('src/hooks/useProfitabilityVisibility.ts')) && /localStorage\.setItem\(layerKey\(user\.uid\), on \? 'on' : 'off'\)/.test(read('src/hooks/useProfitabilityVisibility.ts'))
  && /\[layerOn \? 'Hide visit profit' : 'Show visit profit', \(\) => setLayerOn\(!layerOn\)\]/.test(page) && !/setShowProfitability\(/.test(page) && /const \{ layerOn: showProfitability \} = useProfitabilityVisibility\(\);/.test(card) && /const \{ layerOn: showProfitability \} = useProfitabilityVisibility\(\);/.test(sheet));
check('on the card: the contribution and margin, or pending, or whose booking it is; a loss is said first; the summary says why', /econ\.renter \? \{ Icon: Users, text: 'Renter’s booking'/.test(card) && /text: 'Profit pending'/.test(card) && /text: `\$\{signed\(econ\.contribution\)\}, \$\{pctText\(econ\.marginPct\)\}`/.test(card) && /const total = bookedPriceOf\(appointment, allServices \|\| \[\]\);/.test(card)
  && /alert\.push\(\{ Icon: TrendingDown, text: `A loss, \$\{signed\(econ\.contribution\)\}` \}\)/.test(card) && /`Profit pending: \$\{econ\.pending\.join/.test(card) && /if \(!showProfitability \|\| isDeadAppointment\(appointment\) \|\| renterVisit\) return null;/.test(card));
check('in the visit: each line with its source, the cost in all, what’s left, what’s pending and how to set it (for those who may), and what they usually spend', /'Cost in all'/.test(ve) && /'Left over'/.test(ve) && /Pending until it’s set:/.test(ve) && /canSetUp && fixes\.length > 0/.test(ve) && /usually spends about/.test(ve)
  && /Their prices, costs and takings are theirs, so they aren’t shown here\./.test(ve));
check('off, nothing financial shows: the cards, the visit, the day’s numbers', /const moneyLayer = !!layerOn;/.test(page) && (page.match(/\.\.\.moneyToggle,/g) || []).length === 2 && /if \(!layerOn\) return null;/.test(page)
  && /const econ = showProfitability && !offVisit\(appointment\)/.test(sheet) && /canSetUp=\{\['owner', 'admin', 'manager'\]\.includes\(String\(role\)\)\}/.test(sheet)
  && /function priceOf\(a: any, services: any\[\], staff: any\[\] = \[\]\) \{ return isRenterVisit\(a, staff\.find\(\(m: any\) => m\.id === a\.staffId\)\) \? 0 : bookedPriceOf\(a, services\); \}/.test(read('src/components/planner/RangeViews.tsx')) && /!isRenterVisit\(a, \(allStaff \|\| \[\]\)\.find/.test(page)
  && /\(isMobile \? \['now', 'grid', 'list'\]\.includes\(phoneView\) : \['board', 'agenda'\]\.includes\(plannerView\)\)/.test(page));
check('the day’s average visit, booked and taken at checkout, with what each is out of and what’s still to check out', /average visit booked, across \{avs\.booked\.visits\}/.test(page) && /taken at checkout, across \{avs\.takenAtCheckout\.visits\}/.test(page) && /still to check out/.test(page));
check('house style', ![ve].some((f) => /\buppercase\b|font-black|· |\{\/\*/.test(f)));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);

// scripts/verify/group-deposit.verify.tsx — ONE DEPOSIT FOR A GROUP (board RX-02, round R2; her answers, Dec 10).
// - At the desk the organizer pays one deposit that adds up each person's own, by each person's rules.
// - A group of 4 or more (the business can change the number, or turn it off) always pays, whoever books: a returning
//   client's and a no-deposit-list client's deposit count too. Under that size, each person's own rules.
// - The organizer's booking keeps each person's share, so at checkout each share comes off that person's own bill,
//   whoever is checked out first, and nothing is credited twice. Online groups and waitlist parties keep shares too.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/group-deposit.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const D = await import('../../src/lib/deposit-policy');
  const G = await import('../../src/lib/group-deposit');
  const R = await import('../../src/lib/booking-rules');

  // ── The rule ──
  const rulesOf = (g: any) => D.bookingRulesOf({ bookingRules: { groupAlwaysPays: g } }).groupAlwaysPays;
  check('a group of 4 or more always pays unless changed; 0 turns it off; kept between 2 and 20',
    D.bookingRulesOf({}).groupAlwaysPays === 4 && rulesOf(0) === 0 && rulesOf(3) === 3 && rulesOf(6.4) === 6 && rulesOf(1) === 2 && rulesOf(50) === 20 && rulesOf(-3) === 4 && rulesOf('x') === 4 && rulesOf(null) === 4);

  // ── The plan ──
  const svc = { id: 's', name: 'Gel fill', price: 60, depositType: 'deposit', depositSubType: 'fixed', depositAmount: 20 };
  const t = (rules: any = {}, mode = 'instant') => ({ depositsLive: true, bookingMode: { mode }, bookingRules: rules });
  const plan = (tenant: any, client: any, groupSize: number, isNewClient: boolean | null = false, byStaff = true) => D.resolveBookingPlan({ tenant, service: svc, price: 60, client, isNewClient, byStaff, groupSize });
  const none = t({ returningDeposit: 'none' });
  const listed = { id: 'c', noDeposit: { on: true, at: '2026-11-02T00:00:00.000Z', by: 'Jo', byId: 'u1' } };
  check('a returning client pays nothing on their own or in a group of 3, and their deposit in a group of 4',
    plan(none, { id: 'c' }, 0).depositCents === 0 && plan(none, { id: 'c' }, 3).depositCents === 0 && plan(none, { id: 'c' }, 4).depositCents === 2000);
  const big = plan(none, { id: 'c' }, 4);
  check('the visit says why', big.reason === 'A group of 4 or more pays the deposit' && big.status === 'pending_payment', big);
  check('someone on the no-deposit list pays in a group of 4, and nothing in a group of 3',
    plan(t(), listed, 4).depositCents === 2000 && plan(t(), listed, 3).depositCents === 0 && plan(t(), listed, 4).reason === 'A group of 4 or more pays the deposit');
  const lr = plan(t({}, 'approval'), listed, 5, false, false);
  check('in a big group they still don’t wait for a yes: they pay to confirm', lr.mode === 'instant' && lr.status === 'pending_payment' && lr.depositCents === 2000, lr);
  check('the business’s own size counts, and off means each person’s own rules',
    plan(t({ returningDeposit: 'none', groupAlwaysPays: 6 }), { id: 'c' }, 5).depositCents === 0 && plan(t({ returningDeposit: 'none', groupAlwaysPays: 6 }), { id: 'c' }, 6).depositCents === 2000
    && plan(t({ returningDeposit: 'none', groupAlwaysPays: 0 }), { id: 'c' }, 12).depositCents === 0 && plan(t({ groupAlwaysPays: 0 }), listed, 12).depositCents === 0);
  check('a new client pays as before, whatever the size, and so does extra caution', plan(t(), { id: 'c' }, 4, true).depositCents === 2000 && plan(t(), { id: 'c' }, 0, true).depositCents === 2000
    && plan(t(), { id: 'c', noShowCount: 5 }, 4).depositCents === 2000);
  const poor = D.resolveBookingPlan({ tenant: t(), service: { ...svc, depositType: 'none' }, price: 60, client: { ...listed, noShowCount: 5 }, isNewClient: false, byStaff: true, groupSize: 4 });
  check('on the list with a poor history, in a big group: the deposit their history asks for', poor.depositCents === 3000 && poor.mode === 'deposit_required', poor);
  check('with online payments off, or “They leave a card”, a big group pays nothing', plan({ ...t(), depositsLive: false }, { id: 'c' }, 8).depositCents === 0 && plan(t({}, 'card_on_file'), { id: 'c' }, 8).depositCents === 0);
  check('deposit-policy stays free of imports, and so does group-deposit', !/^import /m.test(src('src/lib/deposit-policy.ts')) && !/^import /m.test(src('src/lib/group-deposit.ts')));

  // ── The organizer pays for everyone ──
  const g4 = G.organizerDeposit([{ appointmentId: 'a0', depositCents: 2000, organizerPays: true }, { appointmentId: 'a1', depositCents: 2000, organizerPays: true },
    { appointmentId: 'a2', depositCents: 2500, organizerPays: true }, { appointmentId: 'a3', depositCents: 0, organizerPays: true }], 'group_x');
  check('one deposit adds up each person’s own, on the organizer’s booking, with each share kept',
    g4.total === 6500 && JSON.stringify(g4.lead) === JSON.stringify({ depositAmountCents: 6500, groupDepositCents: 6500, depositShares: { a0: 2000, a1: 2000, a2: 2500 } })
    && JSON.stringify(g4.covered.a1) === JSON.stringify({ depositAmountCents: 0, depositShareCents: 2000, depositCoveredBy: 'group_x', depositPaidBy: 'organizer', depositLeadId: 'a0' }) && !g4.covered.a3, g4);
  const g3 = G.organizerDeposit([{ appointmentId: 'a0', depositCents: 0, organizerPays: true }, { appointmentId: 'a1', depositCents: 2000, organizerPays: true }], 'group_y');
  check('an organizer with nothing of their own still pays the group’s', g3.total === 2000 && g3.lead?.depositAmountCents === 2000 && g3.lead?.depositShares?.a0 === 0);
  const each = G.organizerDeposit([{ appointmentId: 'a0', depositCents: 2000, organizerPays: true }, { appointmentId: 'a1', depositCents: 2000, organizerPays: false }], 'grp_z');
  check('a guest paying their own (online, by the business’s choice) is left alone; nothing to move, nothing written', each.lead === null && each.total === 2000 && !Object.keys(each.covered).length);

  // ── Checkout: each share off that person's bill ──
  const lead = { id: 'a0', groupId: 'group_x', groupRole: 'organizer', depositStatus: 'paid', depositAmountCents: 6500, depositShares: { a0: 2000, a1: 2000, a2: 2500 } };
  const guest = (id: string, share: number) => ({ id, groupId: 'group_x', groupRole: 'guest', depositStatus: 'covered', depositAmountCents: 0, depositShareCents: share, depositCoveredBy: 'group_x', depositPaidBy: 'organizer', depositLeadId: 'a0' });
  const a1 = guest('a1', 2000), a2 = guest('a2', 2500), a3 = { id: 'a3', groupId: 'group_x', groupRole: 'guest', depositStatus: 'none', depositAmountCents: 0 };
  const find = G.leadFinder([lead, a1, a2, a3]);
  check('the organizer’s booking is found by the id each guest keeps', find('a0') === lead && find('a1') === a1 && find('nope') === null);
  const on = (...apts: any[]) => G.depositCredit(apts.map((appointment) => ({ appointment, service: {} })), find);
  check('the whole group on one bill: the whole deposit', on(lead, a1, a2, a3) === 65);
  check('the organizer alone: only their own share', on(lead) === 20 && on(lead, a3) === 20);
  check('a guest alone: their share, from the organizer’s booking; two guests together, both', on(a1) === 20 && on(a2) === 25 && on(a1, a2) === 45 && on(a3) === 0);
  check('nothing twice: every way of splitting the group adds up to what was paid', on(lead) + on(a1) + on(a2) === 65 && on(lead, a1) + on(a2) === 65 && on(lead, a2) + on(a1) === 65);
  const unpaid = G.leadFinder([{ ...lead, depositStatus: 'pending' }]);
  check('nothing comes off until the organizer has paid, nor once her cancellation settled it some other way',
    G.depositCredit([{ appointment: a1, service: {} }], unpaid) === 0 && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, depositStatus: 'refunded' }])) === 0
    && ['forfeited', 'refunded', 'refund_pending', 'rolled_over', 'store_credit'].every((x) => G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, depositDisposition: x }])) === 0)
    && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, depositRefunded: true }])) === 0 && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, depositForfeited: true }])) === 0
    && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, depositDisposition: 'moved' }])) === 20
    && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, depositSettledAt: '2026-12-11T00:00:00.000Z' }])) === 0
    && G.stillHeld(lead) && !G.stillHeld({ ...lead, depositDisposition: 'rolled_over' }) && G.stillHeld({ ...lead, depositDisposition: 'moved', depositSettledAt: 'x' }));
  check('the server uses the same test before a guest’s share comes off their bill',
    /const \{ shareCap, stillHeld \} = await import\('@\/lib\/group-deposit'\);/.test(src('src/app/api/checkout/complete/route.ts'))
    && /if \(!apptIds\.includes\(src\) && !\(lead && stillHeld\(lead\)\)\) c\.shareCapCents = 0;/.test(src('src/app/api/checkout/complete/route.ts')));
  check('the server’s limit is the same: the shares of the bookings on the bill, and none without shares',
    G.shareCap(lead, ['a0']) === 2000 && G.shareCap(lead, ['a1', 'a2']) === 4500 && G.shareCap(lead, ['zz']) === 0 && G.shareCap({ ...lead, depositAmountCents: 5000 }, ['a1']) === null && G.shareCap({ id: 'x', depositAmountCents: 100 }, ['x']) === null);
  const short = { ...lead, depositAmountCents: 5000 };
  check('a deposit settled for a different amount comes off the organizer’s bill whole, as before, and a guest’s doesn’t',
    G.depositCredit([{ appointment: short, service: {} }]) === 50 && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([short])) === 0);
  const fee = (id: string) => (id === 'svc_fee' ? { depositAppliesToBalance: false } : {});
  check('a group deposit paid for a service whose deposit doesn’t come off the bill never does, on anyone’s bill (as the server judges it, by the organizer’s service)',
    G.depositCredit([{ appointment: lead, service: { depositAppliesToBalance: false } }, { appointment: a1, service: {} }], find) === 0
    && G.depositCredit([{ appointment: a1, service: {} }], G.leadFinder([{ ...lead, serviceId: 'svc_fee' }]), fee) === 0
    && G.depositCredit([{ appointment: a1, service: { depositAppliesToBalance: false } }], G.leadFinder([{ ...lead, serviceId: 'svc_ok' }]), fee) === 20);
  check('a booking on its own, and an older group without shares, as before',
    G.depositCredit([{ appointment: { id: 'b', depositStatus: 'paid', depositAmountCents: 1500 }, service: {} }]) === 15
    && G.depositCredit([{ appointment: { id: 'old', groupId: 'g_old', groupRole: 'organizer', depositStatus: 'paid', depositAmountCents: 4000, groupDepositCents: 4000 }, service: {} }]) === 40
    && G.depositCredit([{ appointment: { id: 'og', depositCoveredBy: 'g_old', depositPaidBy: 'organizer', depositAmountCents: 0, depositShareCents: 2000, depositLeadId: 'old' }, service: {} }], G.leadFinder([{ id: 'old', groupId: 'g_old', groupRole: 'organizer', depositStatus: 'paid', depositAmountCents: 4000 }])) === 0);
  const co = src('src/app/api/checkout/complete/route.ts');
  check('the checkout server applies the same shares: the organizer’s deposit found for a guest on the bill, and limited to the shares on it',
    /const leadIds = \[\.\.\.new Set\(visits\.map\(\(v: any\) => v\.appointment\)\.filter\(\(a: any\) => a\?\.depositPaidBy === 'organizer' && typeof a\.depositLeadId === 'string'/.test(co)
    && /where\('sourceAppointmentId', 'in', \[\.\.\.apptIds, \.\.\.leadIds\]\.slice\(0, 30\)\)/.test(co) && /\|\| leadIds\.includes\(String\(c\.sourceAppointmentId \|\| ''\)\)\);/.test(co)
    && /const cap = lead \? shareCap\(lead, apptIds\) : null;/.test(co) && /if \(cap !== null\) c\.shareCapCents = cap; else if \(!apptIds\.includes\(src\)\) c\.shareCapCents = 0;/.test(co)
    && /left: Math\.min\(creditLeftCents\(c\), typeof c\.shareCapCents === 'number' \? c\.shareCapCents : Infinity\) \}\)\)\.filter\(\(x\) => x\.left > 0\);/.test(co));
  const hub = src('src/components/pos/CheckoutHub.tsx'); const eng = src('src/components/pos/usePosEngine.tsx');
  check('checkout credits deposits this way, with the organizer’s booking found among the visits at hand',
    /const totalPaidDeposits = useMemo\(\(\) => depositCredit\(appointmentsData \|\| \[\], groupLeadOf, \(id: string\) => \(services \|\| \[\]\)\.find\(\(x: any\) => x\.id === id\)\), \[appointmentsData, groupLeadOf, services\]\);/.test(hub) && /^  groupLeadOf,$/m.test(hub)
    && /const groupLeadOf = useMemo\(\(\) => leadFinder\(\(appointmentsFromInventory \|\| \[\]\) as any\[\]\), \[appointmentsFromInventory\]\);/.test(eng) && /groupLeadOf: groupLeadOf,/.test(eng));

  // ── Where groups are booked ──
  const book = src('src/app/api/appointments/book/route.ts'); const many = src('src/app/api/appointments/book-many/route.ts'); const online = src('src/app/api/appointments/book-group/route.ts');
  check('the booking engine hears the group’s size, from anyone (it only asks for more), and keeps it on a desk group',
    /const groupSizeOf = \(body: any\) => Math\.max\(0, Math\.min\(50, Math\.round\(Number\(body\?\.groupSize\) \|\| 0\)\)\);/.test(book) && /        groupSize: groupSizeOf\(body\), groupRole: groupRoleOf\(body\),\n      \}\);/.test(book)
    && /isNewClient: false, groupSize: groupSizeOf\(body\), groupRole: groupRoleOf\(body\) \}\)\.clientNotice/.test(book) && /\.\.\.\(groupSizeOf\(body\) \? \{ groupSize: groupSizeOf\(body\) \} : \{\}\)/.test(book));
  check('the desk: every person booked with the group’s size, then the organizer’s booking holds everyone’s deposit',
    /groupName: b\.groupName \|\| null, groupSize: items\.length \}/.test(many) && /depositCents: Math\.max\(0, Math\.round\(Number\(r\.data\.depositCents\) \|\| 0\)\) \}\);/.test(many)
    && /const g = organizerDeposit\(made\.map\(\(m\) => \(\{ appointmentId: m\.appointmentId, depositCents: m\.depositCents, organizerPays: true \}\)\), linkId\);/.test(many)
    && /\['none', 'covered'\]\.includes\(String\(cur\.depositStatus \|\| 'none'\)\) \? \{ depositStatus: 'pending' \} : \{\}/.test(many)
    && /batch\.set\(db\.doc\(`appointmentCheckIns\/\$\{m\.checkInToken\}`\), \{ depositAmountCents: 0 \}, \{ merge: true \}\)/.test(many)
    && /appointments: made, depositCents: groupDepositCents \}\);/.test(many) && /if \(kind === 'group' && made\.length > 1\) \{/.test(many));
  check('online: the group’s size goes to each person’s booking, and the organizer’s booking keeps the shares when they pay for others',
    /\.\.\.\(isGroup \? \{ groupSize: guests \+ 1, groupRole: g \? 'guest' : 'organizer' \} : \{\}\) \}\) \}\);/.test(online) && /organizerPays: i > 0 && \(pol\.deposits === 'organizer' \|\| !m\.hasContact \|\| !m\.guest\)/.test(online)
    && /batch\.set\(db\.doc\(`\$\{T\}\/appointments\/\$\{lead\.appointmentId\}`\), \{ \.\.\.g\.lead, \.\.\.st \}, \{ merge: true \}\);/.test(online) && !/movedCents \+=/.test(online));
  check('a waitlist party too', /quiet: i > 0, groupSize: opsAll\.length, groupRole: i === 0 \? 'organizer' : 'guest' \}\);/.test(src('src/lib/waitlist-server.ts')) && /organizerDeposit\(made\.map/.test(src('src/lib/waitlist-server.ts')));

  // ── The desk's booking sheet ──
  const desk = src('src/components/pos/desk/StaffBookSheet.tsx');
  check('the desk sheet shows each person’s deposit and the organizer’s total, by the group’s size',
    /const groupN = mode === 'group' \? guests\.length \+ 1 : mode === 'one' && joinGroup \? joinGroup\.size \+ 1 : 0;/.test(desk) && /groupSize: groupN \} as any\) : null;/.test(desk)
    && /const depCentsNow = groupDeps \? groupDeps\.total : planNow\?\.depositCents \|\| 0;/.test(desk) && /\$\{payerFirst\} pays for the group/.test(desk)
    && /A group of \$\{groupDeps\.gMin\} or more always pays, whoever they are\./.test(desk) && /Each share comes off that person’s bill at checkout\./.test(desk));
  check('after booking it goes by the server’s total, and takes it only the way the desk chose on the sheet',
    /const chose = mode !== 'group' \|\| hasDeposit;/.test(desk) && /else if \(owesDep && !chose\) depositNote = `Booked, with \$\{money\(\(depDue \|\| 0\) \/ 100\)\} due for the group\. Take it from \$\{payerFirst\}’s booking\.`;/.test(desk)
    && /One deposit for everyone, \$\{money\(\(depDue \|\| 0\) \/ 100\)\}, on \$\{payerFirst\}’s booking\./.test(desk) && !/One deposit covers the whole \$\{mode === 'group'/.test(desk));

  // ── Settings › Booking ──
  const base = { mode: 'instant', cardFor: 'new' as const, depositsLive: true, guardianOn: true, guardianPercent: 50, remotePayInFull: true, holdMinutes: 10, unpaidFeeRule: 'before_booking', rules: D.DEFAULT_BOOKING_RULES };
  const row = (o: any) => R.rulesByKind({ ...base, ...o }).find((r) => r.key === 'group')!;
  const orCard = 'The service’s, or the organizer’s card when it has none';
  check('the table’s group row: the service’s deposit for everyone, or the organizer’s card when it has none (Dec 11); caution as their own',
    row({}).label === 'In a group of 4 or more' && JSON.stringify(row({}).values) === JSON.stringify({ new: orCard, returning: orCard, caution: 'The service’s, or 50% when it has none', list: orCard })
    && row({ rules: { ...D.DEFAULT_BOOKING_RULES, groupDepositPercent: 25 } }).values.new === 'The service’s, or 25% when it has none');
  check('it follows the size, “off”, online payments and “They leave a card”',
    row({ rules: { ...D.DEFAULT_BOOKING_RULES, groupAlwaysPays: 6 } }).label === 'In a group of 6 or more' && Object.values(row({ rules: { ...D.DEFAULT_BOOKING_RULES, groupAlwaysPays: 0 } }).values).every((x) => x === 'As on their own')
    && Object.values(row({ depositsLive: false }).values).every((x) => x === 'Off') && row({ mode: 'card_on_file' }).values.list === 'None, they leave a card');
  const { RulesByKind } = await import('../../src/components/settings/RulesByKind');
  const html = (rules: any, isMgr = true) => renderToStaticMarkup(<RulesByKind tenant={{ id: 't1', depositsLive: true, bookingMode: { mode: 'instant' }, bookingRules: rules }} firestore={null} isMgr={isMgr} />);
  const h4 = html({});
  check('Settings: the choice, with the size, 44px, for a manager', /Groups always pay a deposit/.test(h4) && /role="radio" aria-checked="true"[^>]*>From a group size</.test(h4)
    && /id="group-size"[^>]*value="4"/.test(h4) && /people or more/.test(h4) && /At the desk, the organizer pays one deposit that adds up everyone’s own, and each share comes off that person’s bill\. If a guest doesn’t come or cancels late, you keep their share, as you would their own deposit\. Cancelled in time, it stays with the organizer’s deposit\./.test(h4) && /h-11 w-16/.test(h4));
  const off = html({ groupAlwaysPays: 0 });
  check('turned off: no size to fill in', /role="radio" aria-checked="true"[^>]*>Never, each person’s own rules</.test(off) && !/id="group-size"/.test(off));
  check('it saves where the plan reads it, kept to 2 to 20', /save\('bookingRules\.groupAlwaysPays', v === 'on' \? \(sizeOk \? sizeN : 4\) : 0,/.test(src('src/components/settings/RulesByKind.tsx'))
    && /save\('bookingRules\.groupAlwaysPays', sizeN, 'Group size that always pays'\)/.test(src('src/components/settings/RulesByKind.tsx')) && D.GROUP_SIZE_MIN === 2 && D.GROUP_SIZE_MAX === 20
    && /disabled=""[^>]*>From a group size/.test(html({}, false)));

  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓|hsl\(var\(--card\)\)|hsl\(var\(--muted\)\)/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|min-w\[|Math\.min|\bmin=/g, ''));
  check('house rules', house(src('src/lib/group-deposit.ts')) && house(src('src/components/settings/RulesByKind.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// scripts/verify/today-items.verify.ts — the Today page, worked out (lib/today-items; design board D): the greeting and
// the line under it, the day as a timeline (done, Now with how far over, the Now line, what waits on you, the rest),
// the week ahead, one format for every item with its stream, the top few with See N more, and the page wiring.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-items.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const L = await import('../../src/lib/today-items');
  const now = new Date('2026-11-27T17:12:00'); const at = (h: number, m = 0, d = 0) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };

  console.log('The greeting');
  check('by the time of day', L.greetingFor(at(9)) === 'Good morning' && L.greetingFor(at(13)) === 'Good afternoon' && L.greetingFor(at(18)) === 'Good evening');
  check('the date, what is left and what came in', L.dayLine(now, 3, 1284.5) === 'Friday, November 27. Three visits left, and $1,284.50 in so far.');
  check('no money for someone who may not see it', L.dayLine(now, 1, null) === 'Friday, November 27. One visit left.' && L.dayLine(now, 0, null) === 'Friday, November 27. No more visits today.');

  console.log('The day');
  const v = [
    { id: 'd1', clientName: 'Ivy Ng', serviceName: 'Manicure', staffName: 'Jo Park', staffId: 'jo', startTime: at(9), endTime: at(9, 45), status: 'completed', total: 45 },
    { id: 'd2', clientName: 'Bo Li', serviceName: 'Pedicure', staffName: 'Sam Diaz', staffId: 'sam', startTime: at(10), endTime: at(11), status: 'confirmed', price: 60 },
    { id: 'x', clientName: 'Gone', startTime: at(12), endTime: at(13), status: 'cancelled' },
    { id: 'n1', clientName: 'Ana Ruiz', serviceName: 'Gel manicure', staffName: 'Jo Park', staffId: 'jo', startTime: at(16, 40), endTime: at(17, 40), status: 'servicing' },
    { id: 'n2', clientName: 'Rae Lin', serviceName: 'Spa pedicure', staffName: 'Sam Diaz', staffId: 'sam', startTime: at(16), endTime: at(17, 2), status: 'servicing' },
    { id: 'u1', clientName: 'Mia Chen', serviceName: 'Polish change', staffName: 'Jo Park', staffId: 'jo', startTime: at(17, 45), endTime: at(18, 15), status: 'confirmed' },
    { id: 'u2', clientName: 'Lena Ortiz', serviceName: 'Gel fill', staffName: 'Sam Diaz', staffId: 'sam', startTime: at(18, 45), endTime: at(19, 45), status: 'pending' },
    { id: 'u3', clientName: 'Kim Tran', serviceName: 'Pedicure', staffName: 'Jo Park', staffId: 'jo', startTime: at(19), status: 'requested' },
  ];
  const rows = L.dayRows(v as any, now.getTime());
  const kinds = rows.map((r) => r.kind).join(',');
  check('done, Now, the Now line, what waits on you, then the rest in order', kinds === 'done,now,now,line,waiting,visit,visit,visit', kinds);
  const done: any = rows[0];
  check('only finished visits count as done, with what they came to; one never checked in or out is said separately; a canceled one never counts', done.count === 1 && done.amount === 45 && done.open === 1, done);
  check('a request weeks away still reaches Today', L.requestItems([{ id: 'far', clientName: 'Far Away', startTime: at(10, 0, 21), status: 'requested' }] as any, now.getTime()).length === 1);
  const rae: any = rows.find((r: any) => r.id === 'n2');
  check('a visit running over says by how much and who is next for that provider', rae.over === 10 && rae.sub === 'With Sam Diaz, 10 minutes over. Lena Ortiz is next for Sam at 6:45 PM.');
  const ana: any = rows.find((r: any) => r.id === 'n1');
  check('a visit in progress says until when', ana.over === 0 && ana.sub === 'With Jo Park, until 5:40 PM.' && ana.title === 'Ana Ruiz, gel manicure');
  const ahead = rows.filter((r: any) => r.kind === 'visit') as any[];
  check('the rest of the day says where each stands', ahead[0].sub === 'With Jo Park. Confirmed.' && ahead[1].sub === 'With Sam Diaz. Not confirmed yet.' && ahead[2].request && ahead[2].sub === 'With Jo Park. Booking request, not accepted yet.');
  check('visits left today (a request waiting for an answer isn’t one)', L.visitsLeft(v as any, now.getTime()) === 4);
  const st = (status: string, extra: any = {}) => L.dayRows([{ id: 'z', clientName: 'Zoe', serviceName: 'Pedicure', staffName: 'Jo Park', staffId: 'jo', startTime: at(14), endTime: at(15), status, ...extra }] as any, now.getTime())[0] as any;
  check('a client checked in late stays Now, not done', st('checked_in').kind === 'now' && st('arrived').sub === 'Here, booked for 2:00 PM with Jo Park.' && st('confirmed', { checkInStatus: 'arrived' }).kind === 'now');
  check('waiting and ready to pay stay Now after their time', st('waiting').sub === 'Waiting for Jo Park, booked for 2:00 PM.' && st('ready_for_checkout').sub === 'Finished with Jo Park. Ready to pay.');
  check('paid or checked out by check-in counts as done', st('paid').kind === 'done' && st('confirmed', { checkInStatus: 'completed' }).kind === 'done');
  const dep: any = L.dayRows([{ id: 'p', clientName: 'Pia', staffName: 'Jo Park', startTime: at(19), endTime: at(20), status: 'pending_payment' }] as any, now.getTime()).find((r: any) => r.kind === 'visit');
  check('a deposit not yet paid says so', dep.sub === 'With Jo Park. Deposit due.');
  check('brand names keep their capitals; a plain service name reads lowercase after a name', L.soft('Gel manicure') === 'gel manicure' && L.soft('OPI Gel Top Coat') === 'OPI Gel Top Coat' && L.soft('Brow Lamination') === 'Brow Lamination');
  check('an empty day still has the Now line and the place for what waits', L.dayRows([], now.getTime()).map((r) => r.kind).join() === 'line,waiting');

  console.log('The week ahead');
  const wk = L.weekAhead([...Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, startTime: at(10 + i, 0, 1), status: 'confirmed' })), { id: 'c', startTime: at(10, 0, 1), status: 'cancelled' }] as any, [{ dueDate: '2026-12-01' }, { dueDate: '2026-12-01' }], now);
  check('seven days from tomorrow', wk.length === 7 && wk[0].day === 'Saturday' && wk[6].day === 'Friday');
  check('how many are booked (not canceled), nothing booked, and rent due with the day’s bookings', wk[0].line === '3 booked' && wk[1].line === 'Nothing booked' && wk[3].line === 'Rent due from 2 renters. Nothing booked.' && wk[3].soon);

  console.log('One format for every item');
  const req = L.requestItems(v as any, now.getTime());
  check('booking requests as one item, with who and when, to where requests are answered', req.length === 1 && req[0].title === 'A booking request' && req[0].sub === 'Kim Tran, Friday 7:00 PM.' && req[0].action.kind === 'link' && (req[0].action as any).href === '/appointments/requests');
  const notes = L.noteItems([{ id: 'n1', type: 'offboard_attempt', message: 'Rob Vance tried to book online.', link: '/clients/rob' }, { id: 'n2', type: 'offboard_attempt', read: true }, { id: 'n3', type: 'something_else' }]);
  check('notes for you that belong on Today, unread only, can be cleared with Done', notes.length === 1 && notes[0].title === 'An online booking was declined' && notes[0].dismiss?.key === 'n1' && (notes[0].action as any).href === '/clients/rob');
  check('a decline is titled by what it was', L.noteItems([{ id: 'a', type: 'offboard_attempt', scope: 'tables' }, { id: 'b', type: 'offboard_attempt', scope: 'shop' }]).map((x) => x.title).join(' | ') === 'A table reservation was declined | An online shop order was declined');
  const cases = L.caseItems([{ id: 'c1', status: 'heard', clientName: 'Dana Fox', reasonLabel: 'Polish chipped early', replyDueAt: at(19).toISOString() }, { id: 'c2', status: 'closed' }, { id: 'c3', status: 'owned', renterCase: true, clientName: 'Renter client' }]);
  check('Making it right: one client waiting, by name, with the reason and when to answer (a renter’s case is the renter’s)', cases.length === 1 && cases[0].title === 'Make it right with Dana Fox' && cases[0].sub === 'Polish chipped early. Answer by Friday 7:00 PM.' && cases[0].soon === true);
  check('several clients waiting, counted, the soonest named', L.caseItems([{ id: 'a', status: 'owned', clientName: 'A', replyDueAt: at(20).toISOString() }, { id: 'b', status: 'heard', clientName: 'B', replyDueAt: at(18).toISOString() }])[0].sub === 'The soonest is B. Answer by Friday 6:00 PM.');
  const opps = [{ id: 'o1', status: 'open', assigneeId: 'jo', clientName: 'Nia Brooks', label: 'A regular who’s due' }, { id: 'o2', status: 'open', assigneeId: null, clientName: 'Ed Lane', label: 'Long gone' }, { id: 'o3', status: 'open', assigneeId: null, clientName: 'Fay' }, { id: 'o4', status: 'done', assigneeId: 'jo' }];
  check('opportunities: at most two, for the person they belong to', L.opportunityItems(opps, 'jo', false).map((x) => x.id).join() === 'opp_o1' && L.opportunityItems(opps, 'own', true).length === 2);
  const pulse = L.pulseItems({ applications: [{ id: 'a1', status: 'new', name: 'Lee Wong', position: 'Front desk' }], rentInvoices: [{ id: 'r1', status: 'late', amountCents: 30000, lateFeeCents: 2500, renterName: 'Kim Tran' }], tasks: [{ id: 't', status: 'open', dueDate: '2026-11-20', title: 'Order towels' }] }, now);
  check('an overdue task’s date in words', pulse.find((x) => x.id === 'tasks')?.sub === 'It was due November 20.');
  check('the team, rentals and tasks in plain words, no symbols', pulse.map((x) => x.title).join(' | ') === 'A new application from Lee Wong | A task is overdue: Order towels | Rent is late from Kim Tran' && !pulse.some((x) => /[\u{1F300}-\u{1FAFF}☀-➿]/u.test(`${x.title}${x.sub}`)));
  check('rent late says the amount with the fee', pulse.find((x) => x.id === 'rlate_r1')?.sub === '$325.00 with the late fee.');
  const all = [...req, ...notes, ...cases, ...pulse];
  check('one chip per stream that has something waiting', L.streamCounts(all).map((x) => `${x.stream}:${x.n}`).join() === 'bookings:3,rentals:1,team:2');
  const s1 = L.shown(all, 'all', 3);
  check('the top few, soon first, and how many more', s1.list.length === 3 && s1.more === 3 && s1.list.every((x) => x.soon));
  check('one stream at a time', L.shown(all, 'team').list.every((x) => x.stream === 'team') && L.shown(all, 'team').more === 0);
  check('later this week in one line, brand names as written', L.laterLine([{ name: 'Gel top coat' }, { name: 'OPI Base Coat' }]) === 'And for later this week: gel top coat running low and OPI Base Coat running low.' && L.laterLine([]) === null);

  console.log('The page');
  const page = src('app/(app)/dashboard/page.tsx'); const view = src('components/today/TodayView.tsx');
  check('the page is built from these pieces', /<Greeting /.test(page) && /<Numbers /.test(page) && /<StreamChips /.test(page) && /<TheDay /.test(page) && /<WeekAhead /.test(page) && /<MotionChoice /.test(page));
  check('money only for people allowed to see it; a team member sees their own visits', /const showMoney = canSeeFinancials\(selectedTenant, role\)/.test(page) && /const mine = \(a: any\) => isManager \|\| \(staffId && a\.staffId === staffId\)/.test(page));
  check('the kitchen’s order up and the lounge keep their place', /<ReadyToRun /.test(page) && /<RefreshmentQueue /.test(page));
  check('Done waits six seconds and can be undone, then marks the note read', /setTimeout\(\(\) => \{ pending\.current = false; if \(document\.activeElement === undoBtn\.current\) focusDay\(undoBtn\.current\); setApplied\(true\); latest\.current\.onDone\?\.\(latest\.current\.it\); \}, 6000\)/.test(view) && /if \(pending\.current\) \{ pending\.current = false; latest\.current\.onDone/.test(view) && />Undo</.test(view) && /notifications`, it\.dismiss\.key\), \{ read: true/.test(page));
  check('motion: lively, calm or off, remembered on this device, and reduced motion always respected', /cf\.today\.motion/.test(view) && /prefers-reduced-motion:reduce/.test(view) && /td-off \.td-rise\{animation:none\}/.test(view));
  check('no symbols, shorthand or old house style on the page', !/[\u{1F300}-\u{1FAFF}]/u.test(page + view) && !/ · |&middot;/.test(page + view) && !/\{\/\*/.test(page + view) && !/\buppercase\b|font-black/.test(page + view) && !/ min`|cancelled'/.test(page));
  check('opportunities come from the server, which shows each person theirs', /payPost\('\/api\/opportunities', \{ tenantId, action: 'list' \}\)/.test(page) && !/col\('opportunities'/.test(page));
  check('rows keep their place while the day changes, and Done isn’t restarted by other updates', /key="done"/.test(view) && /key="line"/.test(view) && /key="waiting"/.test(view) && /\}, \[undo\]\);/.test(view));
  check('requests come from the whole window, not only the week the page draws', /requestItems\(\(\(appointments \|\| \[\]\) as any\[\]\)\.filter/.test(page));
  check('after the six seconds the card goes at once and focus moves on', /if \(applied\) return null;/.test(view) && /document\.activeElement === undoBtn\.current\) focusDay\(undoBtn\.current\)/.test(view));
  check('the header can still stick, and the lounge follows the motion choice', /absolute inset-0 overflow-hidden/.test(page) && !/overflow-x-clip/.test(page) && /<MotionConfig reducedMotion=\{motionPref === 'off' \? 'always' : 'user'\}>/.test(page));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

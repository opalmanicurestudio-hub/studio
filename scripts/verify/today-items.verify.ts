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
    { id: 'u1', clientName: 'Mia Chen', serviceName: 'Polish change', staffName: 'Jo Park', staffId: 'jo', startTime: at(17, 45), endTime: at(18, 15), status: 'confirmed', clientConfirmedAt: at(9).toISOString() },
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
  check('the rest of the day says where each stands', ahead[0].sub === 'With Jo Park. Guest confirmed.' && ahead[1].sub === 'With Sam Diaz. Not confirmed yet.' && ahead[2].request && ahead[2].sub === 'With Jo Park. Booking request, not accepted yet.');
  check('visits left today (a request waiting for an answer isn’t one)', L.visitsLeft(v as any, now.getTime()) === 4);
  const st = (status: string, extra: any = {}) => L.dayRows([{ id: 'z', clientName: 'Zoe', serviceName: 'Pedicure', staffName: 'Jo Park', staffId: 'jo', startTime: at(14), endTime: at(15), status, ...extra }] as any, now.getTime())[0] as any;
  check('a client checked in late stays Now, not done', st('checked_in').kind === 'now' && st('arrived').sub === 'Here, booked for 2:00 PM with Jo Park.' && st('confirmed', { checkInStatus: 'arrived' }).kind === 'now');
  check('waiting and ready to pay stay Now after their time', st('waiting').sub === 'Waiting for Jo Park, booked for 2:00 PM.' && st('ready_for_checkout').sub === 'Finished with Jo Park. Ready to pay.');
  check('paid or checked out by check-in counts as done', st('paid').kind === 'done' && st('confirmed', { checkInStatus: 'completed' }).kind === 'done');
  const dep: any = L.dayRows([{ id: 'p', clientName: 'Pia', staffName: 'Jo Park', startTime: at(19), endTime: at(20), status: 'pending_payment' }] as any, now.getTime()).find((r: any) => r.kind === 'visit');
  check('a deposit not yet paid says so', dep.sub === 'With Jo Park. Deposit due.');
  const unconf: any = L.dayRows([{ id: 'q', clientName: 'Quinn', staffName: 'Jo Park', startTime: at(19), endTime: at(20), status: 'confirmed' }] as any, now.getTime()).find((r: any) => r.kind === 'visit');
  check('confirmed means the client said so, not the status every booking starts with', unconf.sub === 'With Jo Park. Not confirmed yet.');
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
  check('notes for you that belong on Today, unread only, can be cleared with Done', notes.length === 1 && notes[0].title === 'An online booking was declined' && (notes[0].dismiss?.op as any)?.key === 'n1' && notes[0].dismiss?.label === 'Done' && (notes[0].action as any).href === '/clients/rob');
  check('a decline is titled by what it was', L.noteItems([{ id: 'a', type: 'offboard_attempt', scope: 'tables' }, { id: 'b', type: 'offboard_attempt', scope: 'shop' }]).map((x) => x.title).join(' | ') === 'A table reservation was declined | An online shop order was declined');
  const cases = L.caseItems([{ id: 'c1', status: 'heard', clientName: 'Dana Fox', reasonLabel: 'Polish chipped early', replyDueAt: at(19).toISOString() }, { id: 'c2', status: 'closed' }, { id: 'c3', status: 'owned', renterCase: true, clientName: 'Renter client' }]);
  check('Making it right: one client waiting, by name, with the reason and when to answer (a renter’s case is the renter’s)', cases.length === 1 && cases[0].title === 'Make it right with Dana Fox' && cases[0].sub === 'Polish chipped early. Answer by Friday 7:00 PM.' && cases[0].soon === true);
  check('several clients waiting, counted, the soonest named', L.caseItems([{ id: 'a', status: 'owned', clientName: 'A', replyDueAt: at(20).toISOString() }, { id: 'b', status: 'heard', clientName: 'B', replyDueAt: at(18).toISOString() }])[0].sub === 'The soonest is B. Answer by Friday 6:00 PM.');
  const opps = [{ id: 'o1', status: 'open', assigneeId: 'jo', clientName: 'Nia Brooks', label: 'A regular who’s due' }, { id: 'o2', status: 'open', assigneeId: null, clientName: 'Ed Lane', label: 'Long gone' }, { id: 'o3', status: 'open', assigneeId: null, clientName: 'Fay' }, { id: 'o4', status: 'done', assigneeId: 'jo' }];
  check('opportunities: at most two, for the person they belong to', L.opportunityItems(opps, 'jo', false).map((x) => x.id).join() === 'opp_o1' && L.opportunityItems(opps, 'own', true).length === 2);
  const pulse = L.pulseItems({ applications: [{ id: 'a1', status: 'new', name: 'Lee Wong', position: 'Front desk' }], rentInvoices: [{ id: 'r1', status: 'late', amountCents: 30000, lateFeeCents: 2500, renterName: 'Kim Tran' }], tasks: [{ id: 't', status: 'open', dueDate: '2026-11-20', title: 'Order towels' }] }, now);
  check('an overdue task’s date in words', pulse.find((x) => x.id.startsWith('tasks:'))?.sub === 'It was due November 20.');
  check('the team, rentals and tasks in plain words, no symbols', pulse.map((x) => x.title).join(' | ') === 'A new application from Lee Wong | A task is overdue: Order towels | Rent is late from Kim Tran' && !pulse.some((x) => /[\u{1F300}-\u{1FAFF}☀-➿]/u.test(`${x.title}${x.sub}`)));
  check('rent late says the amount with the fee', pulse.find((x) => x.id === 'rlate_r1')?.sub === '$325.00 with the late fee.');
  const all = [...req, ...notes, ...cases, ...pulse];
  check('one chip per stream that has something waiting', L.streamCounts(all).map((x) => `${x.stream}:${x.n}`).join() === 'bookings:3,rentals:1,team:2');
  const s1 = L.shown(all, 'all', 3);
  check('the top few, soon first, and how many more', s1.list.length === 3 && s1.more === 3 && s1.list.every((x) => x.soon));
  const r1 = L.requestItems([{ id: 'a', startTime: at(10, 0, 1), status: 'requested' }] as any, now.getTime())[0].id;
  const r2 = L.requestItems([{ id: 'a', startTime: at(10, 0, 1), status: 'requested' }, { id: 'b', startTime: at(11, 0, 1), status: 'requested' }] as any, now.getTime())[0].id;
  check('a card that rolls several things into one is a new card when something new arrives', r1.startsWith('requests:') && r1 !== r2 && r1 === L.requestItems([{ id: 'a', startTime: at(10, 0, 1), status: 'requested' }] as any, now.getTime())[0].id && L.rolled('x', ['b', 'a']) === L.rolled('x', ['a', 'b']));
  check('cards someone else is on go after your own', L.shown(all, 'all', 10, (it) => it.soon === true).list.slice(-3).every((x) => x.soon));
  check('one stream at a time', L.shown(all, 'team').list.every((x) => x.stream === 'team') && L.shown(all, 'team').more === 0);
  check('later this week in one line, brand names as written', L.laterLine([{ name: 'Gel top coat' }, { name: 'OPI Base Coat' }]) === 'And for later this week: gel top coat running low and OPI Base Coat running low.' && L.laterLine([]) === null);

  console.log('Telling a client their visit starts late');
  const { delayMessage } = await import('../../src/lib/delay');
  const words = { providerFirst: (id?: string) => (({ jo: 'Jo', sam: 'Sam' } as any)[String(id)] || null), choiceFromMin: 15, credit: 0 };
  const late = [
    { id: 'm1', clientName: 'Mia Chen', staffId: 'jo', startTime: at(17, 45), endTime: at(18, 15), status: 'confirmed', expectedStartAt: at(18).toISOString(), delayToConfirm: true },
    { id: 'm2', clientName: 'Told Already', staffId: 'jo', startTime: at(18, 15), endTime: at(19), status: 'confirmed', expectedStartAt: at(18, 30).toISOString(), delayToConfirm: false, delayTold: { min: 15 } },
    { id: 'm3', clientName: 'Here Now', staffId: 'sam', startTime: at(17, 30), endTime: at(18), status: 'confirmed', checkInStatus: 'arrived', expectedStartAt: at(17, 50).toISOString(), delayToConfirm: true },
  ];
  const di = L.delayItems(late as any, now.getTime(), words);
  const msg = delayMessage({ first: 'Mia', provider: 'Jo', startMs: at(17, 45).getTime(), expectedMs: at(18).getTime(), choiceFromMin: 15, credit: 0 });
  check('one item for each visit the front desk still has to confirm (not one already told, not one already here)', di.length === 1 && di[0].id === 'delay_m1' && di[0].soon === true);
  check('it says whose visit, by how much, and who is running behind', di[0].title === 'Mia Chen’s 5:45 PM visit will start about 15 minutes late' && di[0].sub === 'Jo is running behind. Not told yet.');
  const da: any = di[0].action;
  check('Tell Mia asks first, showing the exact message the server sends, and how it goes', da.kind === 'confirm' && da.label === 'Tell Mia' && da.yes === 'Send it' && da.says.endsWith(`“${msg}”`) && /It goes by text, or by email when a text can’t reach them, with the link to their visit\./.test(da.says) && da.op.type === 'delay-tell' && da.op.expectedStartAt === at(18).toISOString());
  check('from 15 minutes late the message offers to reschedule or cancel at no charge', /reschedule or cancel at no charge/.test(msg) && !/reschedule/.test(delayMessage({ first: 'Mia', provider: 'Jo', startMs: 0, expectedMs: 10 * 60000, choiceFromMin: 15 })));
  check('Don’t tell clears it after the six seconds to undo, and says it won’t be sent', di[0].dismiss?.label === 'Don’t tell' && di[0].dismiss?.pending === 'Not telling Mia' && di[0].dismiss?.op.type === 'delay-skip');
  const tick = fs.readFileSync(path.resolve(__dirname, '../../src/lib/delay-tick.ts'), 'utf8'); const tell = fs.readFileSync(path.resolve(__dirname, '../../src/app/api/appointments/delay-tell/route.ts'), 'utf8');
  check('the server words it the same way: the same message, names and time zone', /const message = String\(said \|\| ''\)\.trim\(\) \|\| delayWordsFor\(tenant, ap, expectedMs, providerFirst\);/.test(tick) && /return delayMessage\(\{ \.\.\.delayFacts\(tenant, ap, expectedMs, providerFirst\), tenant \}\);/.test(tick) && /first: String\(ap\.clientName \|\| ''\)\.split\(' '\)\[0\] \|\| 'there', provider: providerFirst, startMs: Date\.parse\(String\(ap\.startTime \|\| ''\)\) \|\| 0, expectedMs, timeZone: tenantTimeZone\(tenant\), choiceFromMin: delaySettings\(tenant\)\.choiceFromMin, credit: Number\(tenant\?\.bookingPolicies\?\.providerDelayCredit\) \|\| 0/.test(tick) && /prov\?\.name \? String\(prov\.name\)\.split\(' '\)\[0\] : null/.test(tell));

  console.log('The day by provider');
  const team = [{ id: 'jo', name: 'Jo Park' }, { id: 'sam', name: 'Sam Diaz' }, { id: 'dani', name: 'Dani Cole' }, { id: 'kai', name: 'Kai Moss' }];
  const day = [
    { id: 'r1', clientName: 'Rae Lin', staffId: 'jo', startTime: at(12), endTime: at(13), status: 'completed' },
    { id: 'a1', clientName: 'Ana Ruiz', serviceName: 'Gel set', staffName: 'Jo Park', staffId: 'jo', startTime: at(16, 15), endTime: at(17), status: 'servicing', delay: { clientEndAt: at(17, 30).toISOString() } },
    { id: 'm1', clientName: 'Mia Chen', staffId: 'jo', startTime: at(17, 45), endTime: at(18, 15), status: 'confirmed', clientConfirmedAt: at(9).toISOString(), expectedStartAt: at(18).toISOString(), delayToConfirm: true },
    { id: 'p1', clientName: 'Priya Shah', staffId: 'jo', startTime: at(18, 15), endTime: at(19, 15), status: 'pending_payment' },
    { id: 'j1', clientName: 'Jade Moss', staffId: 'sam', startTime: at(15, 30), endTime: at(17), status: 'completed' },
    { id: 'n1', clientName: 'Noor Haddad', serviceName: 'Pedicure', staffId: 'sam', startTime: at(17, 45), endTime: at(18, 45), status: 'confirmed', checkInStatus: 'arrived', arrivedAt: at(17, 8).toISOString() },
    { id: 'e1', clientName: 'Eve Lang', staffId: 'dani', startTime: at(17), endTime: at(18), status: 'confirmed' },
    { id: 'g1', clientName: 'Gia Ford', staffId: 'dani', startTime: at(18, 15), endTime: at(19), status: 'confirmed', clientConfirmedAt: at(9).toISOString() },
    { id: 'k0', clientName: 'Owen Bell', staffId: 'kai', startTime: at(16), endTime: at(17), status: 'completed' },
    { id: 'k1', clientName: 'Lena Ortiz', staffId: 'kai', startTime: at(19), endTime: at(20), status: 'confirmed', clientConfirmedAt: at(9).toISOString() },
    { id: 'gone', clientName: 'Gone', staffId: 'kai', startTime: at(14), endTime: at(15), status: 'cancelled' },
  ];
  const forms = { g1: 1 };
  const lanes = L.providerLanes(day as any, team, now.getTime(), forms)!;
  const lane = (id: string) => lanes.lanes.find((l) => l.staffId === id)!; const blk = (id: string) => lanes.lanes.flatMap((l) => l.blocks).find((b) => b.id === id)!;
  check('a lane for each provider with visits today, in the team’s order', lanes.lanes.map((l) => l.staffId).join() === 'jo,sam,dani,kai' && lane('jo').name === 'Jo Park');
  check('one provider’s day reads better as one list', L.providerLanes(day.filter((v) => v.staffId === 'jo') as any, team, now.getTime()) === null);
  check('the day runs from the first visit to the last, with the Now line in place', lanes.hours[0].label === '12 PM' && lanes.hours[lanes.hours.length - 1].label === '8 PM' && Math.abs((lanes.nowLeft || 0) - 65) < 0.01);
  const early = L.providerLanes([{ id: 'x', staffId: 'jo', startTime: at(19), endTime: at(19, 30), status: 'confirmed' }, { id: 'y', staffId: 'sam', startTime: at(19), endTime: at(20), status: 'confirmed' }] as any, team, now.getTime())!;
  check('before the first visit the day starts at now, and shows six hours at least', early.hours[0].label === '5 PM' && early.hours[early.hours.length - 1].label === '11 PM' && early.nowLeft !== null);
  check('a visit running over says so, and reaches to when it should now finish', blk('a1').state === 'now' && blk('a1').line === 'Running 12 minutes over' && blk('a1').tone === 'warn' && blk('a1').end === at(17, 30).getTime());
  check('the provider’s line says who they are with and until about when', lane('jo').note === 'Running over, with Ana until about 5:30 PM' && lane('jo').tone === 'warn');
  check('a visit pushed back sits at its new time, not told yet', blk('m1').start === at(18).getTime() && blk('m1').line === 'Now about 6:00 PM' && blk('m1').tone === 'warn');
  check('not confirmed is dashed', blk('p1').line === '6:15 PM, not confirmed' && blk('p1').dashed);
  check('here since when; here early, the provider is free now, but not for a walk-in', blk('n1').state === 'here' && blk('n1').line === 'Here since 5:08 PM' && lane('sam').note === 'Free now. Noor is here early, for 5:45 PM' && !lane('sam').free);
  check('no opening offered before a client who is already here', !lane('sam').blocks.some((b) => b.state === 'open'));
  const due = L.providerLanes([...day, { id: 'z', clientName: 'Zed Ames', staffId: 'kai', startTime: at(17), endTime: at(17, 45), status: 'confirmed', checkInStatus: 'arrived' }] as any, team, now.getTime(), forms)!;
  check('here for a visit already due: the provider’s line says so, and they aren’t free', due.lanes.find((l) => l.staffId === 'kai')?.note === 'Zed is here' && !due.lanes.find((l) => l.staffId === 'kai')?.free);
  check('no opening before a visit the delay check has moved', !lane('jo').blocks.some((b) => b.state === 'open'));
  const gap = lane('kai').blocks.find((b) => b.state === 'open')!;
  check('an opening of 30 minutes or more, from now, before the next visit', !!gap && gap.start === at(17, 10).getTime() && gap.end === at(19).getTime() && gap.line === '1 hour 50 minutes' && gap.name === 'Open' && gap.before?.name === 'Lena Ortiz');
  const long = L.providerLanes([{ id: 'big', staffId: 'jo', startTime: at(13), endTime: at(20), status: 'servicing' }, { id: 'mid', staffId: 'jo', startTime: at(13, 30), endTime: at(14), status: 'completed' }, { id: 'late1', staffId: 'jo', startTime: at(19), endTime: at(19, 30), status: 'confirmed' }, { id: 'o', staffId: 'sam', startTime: at(19), endTime: at(20), status: 'confirmed' }] as any, team, now.getTime())!;
  check('no opening inside a visit still running', !long.lanes[0].blocks.some((b) => b.state === 'open'));
  check('late and not here: by how much, and the provider is waiting on them', blk('e1').state === 'late' && blk('e1').line === '12 minutes late' && lane('dani').note === 'Waiting on Eve');
  check('what a visit still needs shows on it', blk('g1').line === '6:15 PM, needs a form');
  check('free until the next visit; a canceled visit isn’t drawn', lane('kai').note === 'Free until 7:00 PM' && lane('kai').free && !lanes.lanes.some((l) => l.blocks.some((b) => b.id === 'gone')));
  const tried = L.providerLanes(day.map((v) => (v.id === 'm1' ? { ...v, delayToConfirm: false, delayTold: { min: 15, via: 'none' } } : v)) as any, team, now.getTime(), forms)!;
  const triedB = tried.lanes[0].blocks.find((b) => b.id === 'm1')!;
  check('a message that couldn’t be sent isn’t shown as told', triedB.line === 'About 6:00 PM, not reached' && triedB.tone === 'warn' && /couldn’t be sent by text or email, so call them/.test(L.visitPanel(triedB, { ...(day[2] as any), delayToConfirm: false, delayTold: { min: 15, via: 'none' } }, 'Jo Park', now.getTime()).status));
  const toldB = L.providerLanes(day.map((v) => (v.id === 'm1' ? { ...v, delayToConfirm: false, delayTold: { min: 15, via: 'sms' } } : v)) as any, team, now.getTime(), forms)!.lanes[0].blocks.find((b) => b.id === 'm1')!;
  check('one that was sent is', toldB.line === 'Told: about 6:00 PM' && toldB.tone === 'good');

  console.log('The visit panel');
  const pnl = (id: string, prov: string) => L.visitPanel(blk(id), (day as any[]).find((v) => v.id === id) || null, prov, now.getTime(), forms, words);
  const eve = pnl('e1', 'Dani Cole');
  check('late: by how much, check them in with six seconds to undo, or open the visit', eve.status === '12 minutes late, not here yet.' && eve.actions[0].kind === 'undo' && eve.actions[0].label === 'Check Eve in' && (eve.actions[0] as any).pending === 'Checking Eve in' && (eve.actions[0] as any).op.type === 'check-in' && (eve.actions[1] as any).href === '/planner?visit=e1');
  const mia = pnl('m1', 'Jo Park');
  check('pushed back and not told: Tell Mia, the same confirm as on Needs you', mia.status === 'Starts about 15 minutes late, not told yet.' && mia.actions[0].kind === 'confirm' && (mia.actions[0] as any).says === da.says && mia.when === '6:00 PM to 6:30 PM, booked for 5:45 PM');
  const opn = L.visitPanel(gap, null, 'Sam Diaz', now.getTime());
  check('an opening: free now, before whom, and book a walk-in', opn.title === 'An opening with Sam' && opn.status === 'Free now, before Lena at 7:00 PM.' && (opn.actions[0] as any).href === '/pos?open=walkin');
  const anaP = pnl('a1', 'Jo Park');
  check('in the works: check out, and tell the next clients when running over', (anaP.actions[0] as any).href === '/pos?checkout=a1' && (anaP.actions[1] as any).href === '/pos?attention=1' && anaP.status === 'Running about 12 minutes over.');
  const pri = pnl('p1', 'Jo Park');
  check('what is missing shows as flags, with no check-in before the hour', pri.status === 'Not confirmed yet.' && pri.flags.map((f) => f.text).join() === 'Deposit not paid' && !pri.actions.some((a) => a.kind === 'undo'));
  check('only a booked visit due within the hour can be checked in from here', L.canCheckIn(day[6] as any, now.getTime()) && !L.canCheckIn(day[5] as any, now.getTime()) && !L.canCheckIn(day[8] as any, now.getTime()));

  console.log('The front desk’s quick actions');
  const qa = L.quickActions(day as any, now.getTime(), lanes, forms); const q = (k: string) => qa.find((x) => x.key === k)!;
  check('in order, with counts', qa.map((x) => x.label).join(' | ') === 'Check in | Walk-in | Forms | Deposits | Running late | Take a payment');
  check('check in: who is here and who is late', q('checkin').note === '1 here, 1 late' && q('checkin').warn && q('checkin').list?.join() === 'n1,e1');
  check('walk-in: who is free now; forms and deposits still missing; who is behind', q('walkin').note === 'Kai is free now' && q('forms').note === '1 not filled in' && q('deposits').note === '1 not paid' && q('late').note === 'Jo is behind');
  check('free for a walk-in goes by who is working now, where people clock in', L.quickActions(day as any, now.getTime(), lanes, forms, [{ id: 'jo', name: 'Jo Park' }, { id: 'sam', name: 'Sam Diaz' }, { id: 'dani', name: 'Dani Cole' }]).find((x) => x.key === 'walkin')?.note === 'No one free right now' && L.quickActions(day as any, now.getTime(), lanes, forms, [{ id: 'pat', name: 'Pat Lee' }]).find((x) => x.key === 'walkin')?.note === 'Pat is free now');
  check('the rest open the front desk where they are done', q('walkin').href === '/pos?open=walkin' && q('pay').href === '/pos?open=pay' && q('late').href === '/pos?attention=1');
  const rowsCI = L.quickRows('checkin', q('checkin').list!, day as any, now.getTime(), (id) => (team.find((m) => m.id === id)?.name || ''), forms);
  check('the check-in list: each visit with where it stands, and Check in for those not here yet', rowsCI[0].sub === 'With Sam at 5:45 PM. Here, waiting for Sam.' && !rowsCI[0].actions.some((a) => a.kind === 'undo') && rowsCI[1].sub === 'With Dani at 5:00 PM. 12 minutes late, not here yet.' && rowsCI[1].actions[0].label === 'Check Eve in');
  check('nothing to do says so plainly', L.quickActions([], now.getTime(), null).map((x) => x.note).join(' | ') === 'No one waiting | Opens the front desk | All filled in | All paid | Tell clients | Opens the front desk');

  console.log('Tidy my day on Today');
  const gi = L.gapItems([{ id: 'op1', staffId: 'jo', staffName: 'Jo', when: '2:00 PM', date: at(14).toISOString(), minutes: 60, until: '12:00 PM', plans: 1, finish: '5:00 PM' }, { id: 'op2', staffId: 'sam', staffName: 'Sam', when: 'tomorrow at 10:00 AM', date: at(10, 0, 1).toISOString(), minutes: 45, until: '6:00 PM' }]);
  check('an opening a cancellation left, for whoever sees the calendar: whose, when, until when, and whether tidying closes it', gi[0].title === 'An opening with Jo at 2:00 PM' && gi[0].sub === 'A cancellation left 1 hour free. It goes to the waitlist at 12:00 PM unless someone chooses. Jo could tidy the day and finish at 5:00 PM.' && gi[1].title === 'An opening with Sam tomorrow at 10:00 AM' && gi[0].share === true);
  check('Tidy the day opens that provider’s day on the Calendar; Leave it free waits six seconds to undo', (gi[0].action as any).href === '/planner?tidy=jo&date=2026-11-27' && gi[0].dismiss?.label === 'Leave it free' && (gi[0].dismiss?.op as any).type === 'gap-leave' && (gi[0].dismiss?.op as any).what === 'Jo’s opening at 2:00 PM' && (gi[1].dismiss?.op as any).what === 'Sam’s opening tomorrow at 10:00 AM' && L.gapItems([{ id: 'x', staffName: 'Jo', when: '2:00 PM', minutes: 90, until: '1:00 PM' }])[0].sub?.startsWith('A cancellation left 1 hour 30 minutes free.'));
  const tidy = src('components/tidy/TidyPanel.tsx'); const tidyPage = src('app/(app)/tidy/page.tsx');
  check('your own day’s Tidy my day sits on Today (a provider, or one person running the business)', /\{tenantId && !seesAll && <TidyPanel tenantId=\{tenantId\} compact/.test((src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'))) && /<SoloNextCard v=\{soloView\} run=\{run\} \/>\n\s+\{tenantId && <TidyPanel/.test((src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'))));
  check('openings for whoever sees the calendar, and Leave it free goes through Tidy my day', /payPost\('\/api\/tidy', \{ tenantId, action: 'asks' \}\)/.test((src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'))) && /action: 'decide', openingId: op\.openingId, choice: 'leave'/.test((src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'))) && /logDone\('left_free', op\.what\)/.test((src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'))));
  check('Tidy my day asks once more before texting anyone, saying who and what happens next', /<AskFirst label=\{`Ask \$\{names\(p\.moves\)\}`\}/.test(tidy) && /<AskFirst label="Offer it to the waitlist"/.test(tidy) && /a yes is final/.test(tidy) && !/onClick=\{\(\) => act\(\{ action: 'ask'/.test(tidy) && !/onClick=\{\(\) => act\(\{ action: 'decide', openingId: g\.id, choice: 'waitlist'/.test(tidy));
  check('offering to the waitlist says what really happens, by how far away the time is', /offerModeFor\(start, now\)/.test(tidy) && /too close for texts/.test(tidy) && /It’s on the waitlist for the front desk\./.test(tidy) && /waitlistWords\(g\.when, g\.date\)\.done/.test(tidy) && /theirs for \$\{HOLD_ONE_MIN\} minutes/.test(tidy) && /first to tap gets it/.test(tidy));
  check('openings for a manager, who can tidy anyone’s day', /useWaiting\(tenantId, staffId \|\| null, isManager && fullAccount, isManager && !solo, seesAll && fullAccount, seesAll && !screen, shopper, moneyFlags, academyOn\)/.test((src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'))));
  check('Tidy my day opens on one provider’s day from a link, and keeps red for deleting only', /q\.get\('staff'\)/.test(tidyPage) && !/#b42318|RED/.test(tidy) && !/#b42318|RED/.test(tidyPage) && !/Cancelled/.test(tidy));

  console.log('The page');
  const page = (src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts')); const view = src('components/today/TodayView.tsx');
  check('the page is built from these pieces', /<Greeting /.test(page) && /<Numbers /.test(page) && /<StreamChips /.test(page) && /<TheDay /.test(page) && /<WeekAhead /.test(page) && /<MotionChoice /.test(page));
  check('money only for people allowed to see it; a team member sees their own visits', /const showMoney = canSeeFinancials\(selectedTenant, role\)/.test(page) && /const mine = \(a: any\) => seesAll \|\| \(staffId && a\.staffId === staffId\)/.test(page));
  check('the kitchen’s order up and the lounge keep their place', /<ReadyToRun /.test(page) && /<RefreshmentQueue /.test(page));
  check('Done waits six seconds and can be undone, then marks the note read', /setTimeout\(\(\) => \{ pending\.current = false; if \(document\.activeElement === undoBtn\.current\) focusDay\(undoBtn\.current\); setApplied\(true\); clear\(\); \}, 6000\)/.test(view) && /if \(pending\.current\) \{ pending\.current = false; clear\(\); \}/.test(view) && />Undo</.test(view) && /notifications`, op\.key\), \{ read: true/.test(page));
  check('an undo button waits six seconds before it happens, and still happens if you leave', /\}, 6000\);\n    return \(\) => clearTimeout\(id\);\n  \}, \[phase\]\);/.test(view) && /if \(pending\.current\) \{ pending\.current = false; void latest\.current\.run\(latest\.current\.a\.op\)/.test(view));
  check('a confirm shows the words, sends only on its own button, and can be canceled', /\{a\.says\}/.test(view) && /onClick=\{send\}/.test(view) && />Cancel</.test(view) && /phase === 'busy' \? 'Sending…' : a\.yes/.test(view));
  check('checking in writes what the front desk writes, tells the provider, and is logged', /arrivalFields\(apt, 'front desk', at\)/.test(page) && /publicVisitCopy\(\{ \.\.\.fields, tenantId \}\)/.test(page) && /arrivalCall\(\{ tenantId, appointmentId: id, action: 'tell', via: 'front desk' \}\)/.test(page) && /action: 'checkin\.front_desk'/.test(page) && /if \(stageOf\(apt\) !== 'booked'\)/.test(page));
  check('telling or not telling goes through the front desk’s own step', /payPost\('\/api\/appointments\/delay-tell', \{ tenantId, appointmentId: op\.visitId, \.\.\.\(skip \? \{ skip: true \} : \{ expectedStartAt: op\.expectedStartAt, \.\.\.\(op\.type === 'delay-tell' && typeof op\.text === 'string' \? \{ text: op\.text, keep: op\.keep === true \} : \{\}\) \}\) \}\)/.test(page) && /\.\.\.delayItems\(visits\.todays as any\[\], now, words\)/.test(page));
  check('lanes and quick actions for managers; the day by provider replaces the one list when shown', /const lanes = seesAll \? providerLanes\(/.test(page) && /const quick = seesAll \? quickActions\(/.test(page) && /const seesAll = isManager \|\| can\(selectedTenant, \{ role \}, 'bookings\.all'\)/.test(page) && /\.\.\.\(isManager \? caseItems/.test(page) && /\.\.\.\(isManager \? pulseItems/.test(page) && /view\.lanes \? \(\n\s+<NeedsYou /.test(page) && /<NeedsYou /.test(page) && /<ProviderLanes /.test(page) && /<VisitPanelView key=/.test(page));
  check('forms are counted only once the clients are read', /if \(!seesAll \|\| clientsLoading\) return out;/.test(page) && /if \(a\.clientId && !c\) continue;/.test(page));
  const desk = src('components/pos/desk/DeskPOS.tsx');
  check('free for a walk-in counts only people who see clients, clocked in and not on a break', /m\.active === true && !m\.onBreak && !m\.isStudent && sees\.has\(String\(m\.id\)\)/.test(page));
  check('nothing sent is said in amber, not as a success', /return \{ ok: true, said, warn: r\.via === 'none' \};/.test(page) && /color: warn \? amber : green/.test(view));
  check('a chosen visit’s panel takes focus, and closing it puts focus back on the visit', /title\.current\?\.focus\(\)/.test(view) && /el\.dataset\.block === prev\)\?\.focus\(\)/.test(view) && /minWidth: 44/.test(view));
  check('the front desk opens a walk-in or a payment from Today', /if \(o === 'walkin'\) setWalkInOpen\(true\); else if \(o === 'pay'\) setPayOpen\(true\);/.test(desk));
  check('every lane block is a button that says what it is', /aria-pressed=\{on\}/.test(view) && /aria-label=\{`\$\{b\.state === 'open'/.test(view));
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

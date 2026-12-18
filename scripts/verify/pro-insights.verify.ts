// Checks a professional's numbers on the planner (the planner brief, "Professional KPI dashboard"):
//  - the periods (this day, today, yesterday, this week Monday to Sunday, last week, this month, last month)
//  - how full: time booked inside the hours left to book (working hours less time off and breaks), overlapping visits
//    counted once; with no hours set it says so instead of a number
//  - visits done, to come, waiting, canceled, no-shows; ran over; the next visit and the next opening
//  - money: booked (projected), taken at checkout from each visit's own kept amount (so deposits and gift cards never
//    count twice), add-ons, retail with their name on it, tips, the average visit (each visit once), per booked hour;
//    the business's estimate only for those who see its numbers, labeled an estimate
//  - clients: new and returning, an imported client isn't new for having no earlier visit here, and early on it can't tell
//  - who sees what, decided on the server: the desk sees flow but not money; a provider sees their own numbers only; a
//    renter's business is theirs (the owner sees how booked, never their money or their clients); never a second turn count
//  - on the planner: names open the numbers (hover, click, tap), switch people inside, the planner stays where it was
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/pro-insights.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { periodDays, unionMinutes, subtract, scheduleOf } from '../../src/lib/pro-insights';
import { proInsights, scopeOf } from '../../src/lib/pro-insights-server';

const read = (p: string) => readFileSync(p, 'utf8');
(async () => {
  console.log('Periods');
  const w = periodDays('week', '2026-12-18', '2026-12-18'); const lm = periodDays('lastMonth', '2026-12-18', '2026-12-18');
  check('this week runs Monday to Sunday around the planner’s day; last month is the whole of it', w.from === '2026-12-14' && w.to === '2026-12-20' && w.days.length === 7 && lm.from === '2026-11-01' && lm.to === '2026-11-30');
  check('…today and yesterday are the business’s days, whatever day the planner shows', periodDays('today', '2026-12-01', '2026-12-18').from === '2026-12-18' && periodDays('yesterday', '2026-12-01', '2026-12-18').from === '2026-12-17');

  console.log('Time');
  const h = (x: number) => Date.parse(`2026-12-18T${String(x).padStart(2, '0')}:00:00Z`); const hm = (x: number, m: number) => Date.parse(`2026-12-18T${String(x).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  check('overlapping time counts once', unionMinutes([[h(10), h(11)], [hm(10, 30), hm(11, 30)], [h(13), h(14)]]) === 150);
  check('…time off comes out of the hours', unionMinutes(subtract([[h(9), h(17)]], [[h(12), h(13)]])) === 420);
  const noHours = scheduleOf({ visits: [], plans: [{ day: '2026-12-18', hours: null, off: false, blocks: [] }], now: h(8) });
  check('no working hours set: how full can’t be worked out, and it says why', noHours.utilization === null && /No working hours/.test(noHours.why || ''));

  // A business on UTC, so the hours read plainly.
  const db: any = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', userId: 'u-owner', tmhr: 30, createdAt: '2025-01-01T00:00:00Z', turns: { on: false } });
  const week = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { enabled: true, start: '09:00', end: '17:00' }]));
  await db.doc(`${T}/staff/own`).set({ name: 'Rae Morgan', role: 'owner', availability: { week } });
  await db.doc(`${T}/staff/mia`).set({ name: 'Mia Lee', role: 'staff', payStructure: 'commission', availability: { week } });
  await db.doc(`${T}/staff/kim`).set({ name: 'Kim Vo', role: 'staff', availability: { week } });
  await db.doc(`${T}/staff/rent`).set({ name: 'Bea Cruz', role: 'renter', isRenter: true, availability: { week } });
  // Lena works the business's hours, kept as "09:00 AM" to "05:00 PM" (the signup default and the hours editor's form).
  await db.doc(`${T}/staff/lena`).set({ name: 'Lena Cho', role: 'staff' });
  await db.doc(`${T}/scheduleProfiles/main`).set({ isActive: true, week: Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { enabled: true, start: '09:00 AM', end: '05:00 PM' }])) });
  await db.doc(`${T}/staffBlocks/callout_lena`).set({ staffId: 'lena', startTime: '2026-12-19T10:00:00Z', duration: 60, reason: 'callout' });
  await db.doc(`${T}/staffBlocks/gone`).set({ staffId: 'lena', startTime: '2026-12-19T11:00:00Z', duration: 60, status: 'released' });
  await db.doc(`${T}/events/closed`).set({ staffIds: [], type: 'business', startTime: '2026-12-19T15:00:00Z', endTime: '2026-12-19T16:00:00Z' });
  await db.doc(`${T}/events/away`).set({ staffId: 'lena', type: 'time_off', startTime: '2026-12-14T00:00:00', endTime: '2026-12-19T23:59:59', allDay: true, status: 'approved' });
  await db.doc(`${T}/shifts/lena-mon`).set({ staffId: 'lena', date: '2026-12-21', startTime: '09:00', endTime: '17:00', breakStart: '12:00', breakMinutes: 30 });
  await db.doc(`${T}/staffPay/mia`).set({ payStructure: 'commission', commissionRate: 40 });
  await db.doc(`${T}/services/g`).set({ name: 'Gel manicure', price: 60, duration: 60 });
  await db.doc(`${T}/services/art`).set({ name: 'Nail art', price: 20, duration: 15, type: 'addon' });
  const ap = (id: string, x: any) => db.doc(`${T}/appointments/${id}`).set({ staffId: 'mia', serviceId: 'g', ...x });
  await ap('a1', { clientId: 'c1', clientName: 'Ana Ruiz', startTime: '2026-12-18T10:00:00Z', endTime: '2026-12-18T11:00:00Z', status: 'completed', revenue: 80, revenuePaid: 72, addOnIds: ['art'], actualStartTime: '2026-12-18T10:00:00Z', actualEndTime: '2026-12-18T11:20:00Z' });
  await ap('a2', { clientId: 'c2', clientName: 'Hana Kim', startTime: '2026-12-18T10:30:00Z', endTime: '2026-12-18T11:30:00Z', status: 'completed', revenue: 60, revenuePaid: 60 });
  await ap('a3', { clientId: 'c3', clientName: 'Dee Park', startTime: '2026-12-18T14:00:00Z', endTime: '2026-12-18T15:00:00Z', status: 'confirmed' });
  await ap('a4', { clientId: 'c4', clientName: 'Kai Lee', startTime: '2026-12-18T15:00:00Z', endTime: '2026-12-18T16:00:00Z', status: 'cancelled' });
  await ap('a5', { clientId: 'c5', clientName: 'Rosa Lee', startTime: '2026-12-18T09:00:00Z', endTime: '2026-12-18T09:30:00Z', status: 'no_show' });
  await ap('a6', { clientId: 'c6', clientName: 'Mai Tran', startTime: '2026-12-18T16:00:00Z', endTime: '2026-12-18T16:30:00Z', status: 'requested', approvalStatus: 'pending' });
  await ap('old1', { clientId: 'c1', clientName: 'Ana Ruiz', startTime: '2026-10-01T10:00:00Z', endTime: '2026-10-01T11:00:00Z', status: 'completed' });
  await ap('r1', { staffId: 'rent', clientId: 'c9', clientName: 'Lena Cho', startTime: '2026-12-18T10:00:00Z', endTime: '2026-12-18T11:00:00Z', status: 'completed', revenue: 90, revenuePaid: 90, isRenterBooking: true });
  await db.doc(`${T}/clients/c2`).set({ name: 'Hana Kim', importedAt: '2026-01-01T00:00:00Z', importId: 'imp1' });
  await db.doc(`${T}/events/lunch`).set({ staffId: 'mia', type: 'blocked', startTime: '2026-12-18T12:00:00Z', endTime: '2026-12-18T13:00:00Z' });
  await db.doc(`${T}/transactions/t-retail`).set({ staffId: 'mia', category: 'Retail', type: 'income', amount: 24, date: '2026-12-18T11:35:00Z', appointmentId: 'a1' });
  await db.doc(`${T}/transactions/t-tip`).set({ staffId: 'mia', category: 'Tips', type: 'income', amount: 15, date: '2026-12-18T11:35:00Z' });
  await db.doc(`${T}/transactions/t-dep`).set({ appointmentId: 'a3', category: 'Retainers', type: 'income', amount: 20, date: '2026-12-17T10:00:00Z', description: 'Deposit' });
  await db.doc(`${T}/transactions/t-rent`).set({ staffId: 'rent', renterStaffId: 'rent', category: 'Tips collected for renter', type: 'income', amount: 30, date: '2026-12-18T11:00:00Z' });

  const owner = { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false, caps: [] };
  const desk = { staffId: 'kim', name: 'Kim Vo', role: 'front_desk', isManager: false, isOwner: false, portal: false, caps: ['bookings.all', 'bookings.manage'] };
  const mia = { staffId: 'mia', name: 'Mia Lee', role: 'staff', isManager: false, isOwner: false, portal: false, caps: ['bookings.own'] };
  const renter = { staffId: 'rent', name: 'Bea Cruz', role: 'renter', isManager: false, isOwner: false, portal: false, caps: ['bookings.own'] };
  const now = new Date('2026-12-18T13:30:00Z');
  const all = ['schedule', 'money', 'turns', 'clients'];
  const r: any = await proInsights(db, 't1', owner as any, { staffId: 'mia', period: 'day', date: '2026-12-18', sections: all }, now);

  console.log('Schedule');
  const s = r.schedule;
  check('how full: booked inside the hours left to book (a request waiting for an answer holds its time too), overlaps once, the break taken out', r.ok && s.publishedMin === 480 && s.offMin === 60 && s.eligibleMin === 420 && s.reservedMin === 90 + 60 + 30 && Math.round(s.utilization * 100) === 43 && s.openMin === 120, s);
  check('…visits done, to come, waiting, canceled, no-shows', s.done === 2 && s.remaining === 1 && s.pending === 1 && s.canceled === 1 && s.noShows === 1, s);
  check('…ran over, the next visit and the next opening (from now on, in their hours)', s.overruns === 1 && s.overrunMin === 20 && s.next?.first === 'Dee' && s.opening?.at === '2026-12-18T13:30:00.000Z' && s.opening?.minutes === 30, [s.next, s.opening]);

  console.log('Money');
  const m = r.money;
  check('booked is projected from each visit’s own price; taken at checkout is what each visit came to (deposits never added)', m.booked === 60 + 80 + 60 + 60 && m.recorded === 132 && m.recordedVisits === 2, m);
  check('…add-ons, retail with their name, tips; the average visit counts each visit once', m.addOns === 20 && m.retail === 24 && m.tips === 15 && m.avgVisit === 66, m);
  check('…the business’s estimate for the owner, labeled an estimate, with pay for those who see it (from the private pay record)', typeof m.contribution === 'number' && m.pay === 104 && /Not profit/.test(m.estimate), m);

  console.log('Clients');
  check('new and returning: someone with an earlier visit came back; an imported client isn’t new', r.clients.guests === 4 && r.clients.returning === 2 && r.clients.newGuests === 2, r.clients);

  console.log('Who sees what');
  const lena: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-22', sections: ['schedule'] }, now);
  check('the business’s hours written "09:00 AM" to "05:00 PM" are a full working day, not "no hours"', lena.ok && lena.schedule.publishedMin === 480 && lena.schedule.utilization === 0, lena.schedule);
  const away: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-19', sections: ['schedule'] }, now);
  await db.doc(T).update({ timezone: 'America/Los_Angeles' });
  const after: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-13', sections: ['schedule'] }, now);
  // One made on the planner: the browser's midnight to 23:59 in Los Angeles, saved as UTC.
  await db.doc(`${T}/events/planner-day`).set({ staffId: 'lena', type: 'personal', allDay: true, startTime: '2026-12-23T08:00:00.000Z', endTime: '2026-12-24T07:59:00.000Z' });
  const pd: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-23', sections: ['schedule'] }, now);
  const pdNext: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-24', sections: ['schedule'] }, now);
  await db.doc(`${T}/events/planner-day`).delete();
  await db.doc(T).update({ timezone: 'UTC' });
  check('…by its dates as written, whatever the business’s time zone (the day before it is still open)', after.ok && after.schedule.offMin === 0 && after.schedule.publishedMin === 480, after.schedule);
  check('…one made on the planner (saved as UTC) takes its own day in the business’s zone, not the next', pd.ok && pd.schedule.offMin === 480 && pdNext.ok && pdNext.schedule.offMin === 0, [pd.schedule?.offMin, pdNext.schedule?.offMin]);
  check('…time away that began days earlier still takes the whole day (an all-day event)', away.ok && away.schedule.offMin === 480 && away.schedule.eligibleMin === 0, away.schedule);
  await db.doc(`${T}/events/away`).delete();
  const held: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-19', sections: ['schedule'] }, now);
  check('…a hold (a part-day call-out) and a closure for everyone are blocked time; a released hold isn’t', held.ok && held.schedule.offMin === 120 && held.schedule.eligibleMin === 360, held.schedule);
  const brk: any = await proInsights(db, 't1', owner as any, { staffId: 'lena', period: 'day', date: '2026-12-21', sections: ['schedule'] }, now);
  check('…a shift’s timed break isn’t time to book', brk.ok && brk.schedule.publishedMin === 480 && brk.schedule.offMin === 30, brk.schedule);
  const d: any = await proInsights(db, 't1', desk as any, { staffId: 'mia', period: 'day', date: '2026-12-18', sections: all }, now);
  check('the desk sees the flow, never the money or the business’s estimates', d.ok && d.schedule && !d.money && d.scope.money === false && d.scope.profit === false);
  const self: any = await proInsights(db, 't1', mia as any, { staffId: 'mia', period: 'day', date: '2026-12-18', sections: all }, now);
  check('a provider sees their own money and pay, not the business’s estimate', self.ok && self.money && !('contribution' in self.money) && self.scope.pay === true && self.scope.profit === false);
  const nope: any = await proInsights(db, 't1', mia as any, { staffId: 'kim', period: 'day', date: '2026-12-18', sections: all }, now);
  check('…and nobody else’s', !nope.ok && /own numbers only/.test(nope.error));
  const host: any = await proInsights(db, 't1', owner as any, { staffId: 'rent', period: 'day', date: '2026-12-18', sections: all }, now);
  check('a renter’s business is theirs: the owner sees how booked, never their money, clients or who', host.ok && !host.money && !host.clients && host.scope.turns === false && host.schedule.done === 1 && (host.schedule.next === null || host.schedule.next.first === 'Booked'));
  const own: any = await proInsights(db, 't1', renter as any, { staffId: 'rent', period: 'day', date: '2026-12-18', sections: all }, now);
  check('…the renter sees their own, tips included', own.ok && own.money?.recorded === 90 && own.money?.tips === 30);
  const peek: any = await proInsights(db, 't1', renter as any, { staffId: 'mia', period: 'day', date: '2026-12-18', sections: all }, now);
  check('…and nobody else’s', !peek.ok);
  check('turns come only from the turn engine, while turns are on and the team isn’t one person', !('turns' in r) || r.turns.none === true || Array.isArray(r.turns.cells));
  const solo = scopeOf(owner as any, { id: 'own', role: 'owner' }, { turns: { on: true } }, [{ id: 'own', role: 'owner' }]) as any;
  check('…a solo business never sees turns', solo.solo === true && solo.turns === false);

  console.log('On the planner');
  const ui = read('src/components/planner/ProInsights.tsx'); const page = read('src/app/(app)/planner/page.tsx'); const grid = read('src/components/planner/DayTimeline.tsx'); const api = read('src/lib/pro-insights-server.ts');
  check('names open the numbers: a preview after a short pause on a computer, a click or tap opens them', /setTimeout\(\(\) => setShow\(true\), 550\)/.test(ui) && /\(hover: hover\) and \(pointer: fine\)/.test(ui) && /onClick=\{\(\) => \{ setShow\(false\); onOpen\(column\.id\); \}\}/.test(ui));
  check('…the preview stays on screen, closes when the pointer leaves unless it’s been pressed', /Math\.max\(8, Math\.min\(vw - W - 8/.test(ui) && /if \(pin\) return;/.test(ui) && /onPointerDown=\{onPin\}/.test(ui));
  check('…a drawer on a wide screen, a sheet from the bottom on a narrow one that grows, scrolls and closes', /fixed bottom-0 right-0 top-0 z-\[60\] w-\[440px\]/.test(ui) && /height: tall \? '92dvh' : '62dvh'/.test(ui) && /if \(dy > 60\)/.test(ui));
  check('…switch people inside it, choose the days, and tabs only for what they may see', /aria-label="Switch to someone else"/.test(ui) && /PERIODS\.map/.test(ui) && /\.\.\.\(sc\?\.turns \? \[\['turns', 'Turns'\]\] : \[\]\)/.test(ui) && /\.\.\.\(sc\?\.money \? \[\['money', 'Money'\]\] : \[\]\)/.test(ui));
  check('…what shows on hover, the tab and the days are remembered for each person on this device', /const k = `cf_pro_\$\{tenantId \|\| 'x'\}_\$\{uid \|\| 'me'\}`/.test(ui) && /What shows when you point at a name/.test(ui));
  check('…on the board and on a phone; the planner never moves (the drawer sits beside it)', /proHead=\{proHead\}/.test(page) && /proHead && 'role' in column \? proHead\(column, \{ compact: false, sub:/.test(grid) && /sideBySide && proHead && 'role' in column \? proHead\(column, \{ compact: true, sub: null \}\)/.test(grid) && /\{proFor && tenantId && <DebugErrorBoundary><ProPanel/.test(page));
  check('…people someone may not look at show their name as before; the turn place beside each name opens the turn chart', /onOpen=\{seeEveryone \|\| column\.id === myId \? setProFor : null\}/.test(page) && /if \(!onOpen\) return \(/.test(ui) && /Open the turn chart/.test(ui));
  check('…estimates are marked as estimates; numbers past or ahead say who’s on the clock is as of now', /margin, an estimate` : 'An estimate'/.test(ui) && /Not profit/.test(read('src/lib/pro-insights-server.ts')) && /Who’s on the clock and turns show right now/.test(ui));
  check('nothing the person may not see is sent (decided on the server)', /if \(want\.has\('money'\) && scope\.money\)/.test(api) && /if \(want\.has\('clients'\) && scope\.clients\)/.test(api) && /computeTurnDay/.test(api) && !/turnsOf|countTurns/.test(api));
  check('house style', ![ui].some((f) => /\buppercase\b|font-black|· |\{\/\*/.test(f)) && /min-h-11|h-11/.test(ui));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();

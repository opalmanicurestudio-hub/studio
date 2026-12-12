// Turns, part one (canvas TM-01 to TM-04; lib/turns, lib/turns-server, api/turns, the Turns page): the rules, the turns
// each visit uses (by the ticket in bands, one each, or by the dollar; a client who asked for someone by name uses none
// unless the rules say so), the day's sheet from every visit however it came in, who's next, and changes by hand.
// Example: Juniper Nails, Saturday, December 12, 2026, five on the team.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/turns.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, FV, check, failures } from './fake-db';

const db: any = makeDb();
let who: any = { ok: true, actor: { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false } };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/request-actor') return { requestActor: async () => who };
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  return load.call(this, request, ...rest);
};
const src = (f: string) => readFileSync(f, 'utf8');

(async () => {
  const T = await import('../../src/lib/turns');
  const S = await import('../../src/lib/turns-server');
  const { POST } = await import('../../src/app/api/turns/route');
  const call = async (body: any) => (await POST({ json: async () => ({ tenantId: 't1', ...body }), headers: { get: () => 'Bearer x' } } as any)) as any;
  const R = { ...T.DEFAULT_TURN_RULES, on: true };

  console.log('Turns each visit uses');
  check('by the ticket, the usual bands: under $25 is half, $25 to $74.99 one, $75 to $124.99 one and a half, $125 and up two, free none',
    T.turnsFor(24.99, R) === 0.5 && T.turnsFor(25, R) === 1 && T.turnsFor(74.99, R) === 1 && T.turnsFor(105, R) === 1.5 && T.turnsFor(125, R) === 2 && T.turnsFor(0, R) === 0);
  check('a client who asked for someone by name: no turn, unless the rules say half or full', T.turnsFor(105, R, true) === 0 && T.turnsFor(105, { ...R, asked: 0.5 }, true) === 0.5 && T.turnsFor(20, { ...R, asked: 1 }, true) === 1);
  check('one each, or by the dollar to the nearest quarter (never less than a quarter for a paid visit)', T.turnsFor(105, { ...R, method: 'each' }) === 1 && T.turnsFor(0, { ...R, method: 'each' }) === 0
    && T.turnsFor(105, { ...R, method: 'dollar', dollarPerTurn: 50 }) === 2 && T.turnsFor(10, { ...R, method: 'dollar', dollarPerTurn: 50 }) === 0.25);
  check('the band in words', T.bandWords(105, R) === '$75 to $124.99' && T.bandWords(20, R) === 'Under $25' && T.bandWords(130, R) === '$125 and up' && T.bandWords(0, R) === 'Free or a fix-up' && T.bandWords(40, R) === '$25 to $74.99');
  check('bands that don’t hold are refused: amounts must rise, turns in quarter steps up to 4, the last open-ended', T.cleanBands([{ upTo: 50, turns: 1 }, { upTo: 40, turns: 2 }, { upTo: null, turns: 2 }]) === null
    && T.cleanBands([{ upTo: 50, turns: 0.3 }, { upTo: null, turns: 1 }]) === null && T.cleanBands([{ upTo: 50, turns: 5 }, { upTo: null, turns: 1 }]) === null
    && T.cleanBands([{ upTo: 50, turns: 1 }, { upTo: 9999, turns: 2 }])![1].upTo === null && T.rulesOf({ bands: 'x', method: 'odd', asked: 3 }).method === 'ticket' && T.rulesOf({}).asked === 0 && T.rulesOf({}).on === false);
  const prices = { gel: 65, art: 30, rep: 10, ped: 45 };
  check('the ticket: what was paid for the service and add-ons once done; what’s booked until then; add-ons left out if the rules say', T.ticketOf({ status: 'completed', revenue: 105, price: 65 }, prices, R).ticket === 105
    && T.ticketOf({ status: 'confirmed', serviceId: 'gel', addOnIds: ['art', 'rep'] }, prices, R).ticket === 105 && T.ticketOf({ status: 'confirmed', price: 65, addOnIds: ['art'] }, prices, { ...R, addOnsCount: false }).ticket === 65
    && T.ticketOf({ status: 'completed', revenue: 105, price: 65 }, prices, { ...R, addOnsCount: false }).ticket === 65);
  check('asked for by name: who the visit says they asked for, only while it’s that person’s (moved to someone else, it’s a turn given); older walk-ins by how they were seated',
    T.askedOf({ staffId: 'l', askedForStaffId: 'l' }) && !T.askedOf({ staffId: 'k', askedForStaffId: 'l' }) && !T.askedOf({ staffId: 'k', askedForStaffId: null, isRequested: true })
    && T.askedOf({ staffId: 'l', requestedStaffId: 'l' }) && !T.askedOf({ staffId: 'k', requestedStaffId: 'l' }) && T.askedOf({ staffId: 'l', isRequested: true }) && !T.askedOf({ staffId: 'l' }));
  const cell = (x: any) => T.cellOf({ id: x.id || 'a', staffId: 'linh', startTime: '2026-12-12T16:00:00.000Z', serviceId: 'gel', ...x }, prices, R);
  check('a cancelled visit, a no-show, a walk-in still waiting or a visit with nobody on it isn’t a turn (its turn goes back)', cell({ status: 'cancelled' }) === null && cell({ status: 'no_show' }) === null && cell({ status: 'waiting' }) === null && cell({ status: 'confirmed', staffId: '' }) === null);
  check('nor one that was never accepted or ran out: waiting on payment or the provider, a request, expired, released, turned down (one list with the reminders, lib/visit-status)',
    ['pending_payment', 'pending', 'requested', 'asking_provider', 'expired', 'released', 'rejected', 'provider_declined'].every((st) => cell({ status: st }) === null)
    && /from '@\/lib\/visit-status'/.test(src('src/app/api/cron/reminders/route.ts')));
  const split = T.cellsOf({ id: 's1', staffId: 'linh', startTime: '2026-12-12T16:00:00.000Z', status: 'completed', revenue: 95, serviceId: 'gel', addOnIds: ['art'], checkoutState: { serviceStaffOverrides: { art: 'kim' } } }, prices, R, { art: 'Nail art' });
  check('an add-on someone else did is their turn, with its share of the ticket; whoever did the service has the rest',
    split.length === 2 && split[0].staffId === 'linh' && split[0].ticket === 65 && split[0].turns === 1 && split[1].staffId === 'kim' && split[1].ticket === 30 && split[1].turns === 1 && split[1].addOn && split[1].service === 'Nail art' && !split[1].asked, split);
  const eachSplit = T.cellsOf({ id: 's2', staffId: 'linh', startTime: '2026-12-12T16:00:00.000Z', status: 'servicing', price: 65, serviceId: 'gel', addOnIds: ['art'], checkoutState: { serviceStaffOverrides: { art: 'kim' } } }, prices, { ...R, method: 'each' });
  const helper = T.sheetOf([{ id: 'linh', name: 'Linh' }, { id: 'kim', name: 'Kim' }], eachSplit);
  check('under one each, a helper’s add-on adds no turn; helping with an add-on doesn’t make them busy for the whole visit', eachSplit[0].turns === 1 && eachSplit[1].turns === 0 && helper[0].busy && !helper[1].busy);
  check('missed-call bookings are the team’s', cell({ status: 'confirmed', source: 'missed_call' })!.source === 'booked');
  check('done, with a client, or booked (the turn held); a walk-in, online, or booked by the team', cell({ status: 'completed', revenue: 45 })!.kind === 'done' && cell({ status: 'servicing' })!.kind === 'with' && cell({ status: 'confirmed' })!.kind === 'held'
    && cell({ status: 'confirmed', isWalkIn: true, source: 'walk-in' })!.source === 'walk-in' && cell({ status: 'confirmed', source: 'online' })!.source === 'online' && cell({ status: 'confirmed', source: 'planner' })!.source === 'booked');

  console.log('The day’s sheet and who’s next');
  const people = [{ id: 'linh', name: 'Linh' }, { id: 'kim', name: 'Kim' }, { id: 'vy', name: 'Vy' }];
  const at = (h: number, m = 0) => `2026-12-12T${String(h + 6).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
  const cells = [
    T.cellOf({ id: 'k1', staffId: 'kim', startTime: at(9, 30), status: 'completed', revenue: 20 }, prices, R)!,
    T.cellOf({ id: 'k2', staffId: 'kim', startTime: at(10, 5), status: 'completed', revenue: 20 }, prices, R)!,
    T.cellOf({ id: 'l1', staffId: 'linh', startTime: at(9, 15), status: 'completed', revenue: 45 }, prices, R)!,
    T.cellOf({ id: 'l2', staffId: 'linh', startTime: at(11, 40), status: 'completed', revenue: 65, askedForStaffId: 'linh' }, prices, R)!,
    T.cellOf({ id: 'v1', staffId: 'vy', startTime: at(10), status: 'servicing', price: 105 }, prices, R)!,
  ];
  const rows = T.sheetOf(people, cells);
  const row = (id: string) => rows.find((r) => r.staffId === id)!;
  check('two half turns make one; a client who asked for Linh adds to her pay figures but not her turns', row('kim').turns === 1 && row('linh').turns === 1 && row('linh').askedFor === 65 && row('linh').services === 45 && row('vy').turns === 1.5 && row('vy').busy);
  const nx = T.nextUp(rows, [{ id: 'linh', since: at(9, 2) }, { id: 'kim', since: at(9, 10) }, { id: 'vy', since: at(9, 30) }]);
  check('who’s next: the fewest turns among those free; a tie goes to whoever was given one longest ago (Linh at 9:15, not her asked-for client); busy people after', nx[0].staffId === 'linh' && nx[1].staffId === 'kim' && nx[2].staffId === 'vy' && nx[2].busy && /given one longest ago/.test(nx[0].why), nx);
  const nx2 = T.nextUp(T.sheetOf([...people, { id: 'thu', name: 'Thu' }], cells), [{ id: 'kim', since: at(9) }, { id: 'thu', since: at(9, 5) }]);
  const nx3 = T.nextUp(T.sheetOf([{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bea' }], []), [{ id: 'b', since: at(9) }, { id: 'a', since: at(9, 5) }]);
  check('someone not given a turn yet today goes first; only those working are in it; with nobody given one, who clocked in first', nx2[0].staffId === 'thu' && nx2.length === 2 && nx3[0].staffId === 'b' && /not given one yet/.test(nx3[0].why), { nx2, nx3 });
  const later = T.sheetOf(people, [...cells, T.cellOf({ id: 'k3', staffId: 'kim', startTime: at(17), status: 'confirmed', price: 20 }, prices, R)!], [], at(12, 20));
  check('a visit booked for later holds its turn but isn’t when they were last given one', later.find((r) => r.staffId === 'kim')!.turns === 1.5 && later.find((r) => r.staffId === 'kim')!.lastAt === at(10, 5));
  const adj = T.sheetOf(people, cells, [{ id: 'x', staffId: 'kim', delta: 0.5, reason: 'Added a repair at checkout', by: 'Ana Ruiz', at: at(12) }]);
  check('a change by hand counts, and is kept with who and why', adj.find((r) => r.staffId === 'kim')!.turns === 1.5 && adj.find((r) => r.staffId === 'kim')!.adjustments[0].by === 'Ana Ruiz');
  check('a change by hand: someone on the team, quarter steps up to 2 either way, and a reason', !T.cleanAdjustment({ staffId: 'zz', delta: 1, reason: 'abc' }, ['kim']).ok && !T.cleanAdjustment({ staffId: 'kim', delta: 0.3, reason: 'abc' }, ['kim']).ok
    && !T.cleanAdjustment({ staffId: 'kim', delta: 3, reason: 'abc' }, ['kim']).ok && !T.cleanAdjustment({ staffId: 'kim', delta: 1, reason: '' }, ['kim']).ok && T.cleanAdjustment({ staffId: 'kim', delta: -0.5, reason: 'Counted twice' }, ['kim']).ok);

  console.log('On the server, from every visit, as the app writes them');
  await db.doc('tenants/t1').set({ userId: 'own', timezone: 'America/Chicago', turns: { on: true } });
  const sat = { saturday: { enabled: true, start: '09:00', end: '18:00' } };
  const team: any = { linh: 'Linh', thu: 'Thu', kim: 'Kim', vy: 'Vy' };
  for (const [id, name] of Object.entries(team)) await db.doc(`tenants/t1/staff/${id}`).set({ name, role: 'staff', active: id !== 'thu', availability: { week: sat } });
  await db.doc('tenants/t1/staff/ana').set({ name: 'Ana Ruiz', role: 'front_desk', availability: { week: sat } });
  await db.doc('tenants/t1/staff/dee').set({ name: 'Dee', role: 'staff', isActive: false, availability: { week: sat } });
  await db.doc('tenants/t1/staff/pat').set({ name: 'Pat', role: 'staff', availability: { week: { saturday: { enabled: true, start: '2:00 PM', end: '6:00 PM' } } } });
  await db.doc('tenants/t1/staff/ren').set({ name: 'Renter Rosa', role: 'renter', isRenter: true });
  await db.doc('tenants/t1/staff/old').set({ name: 'Gone', role: 'staff', archived: true });
  for (const [id, p] of Object.entries(prices)) await db.doc(`tenants/t1/services/${id}`).set({ name: id, price: p });
  const visit = async (id: string, x: any) => db.doc(`tenants/t1/appointments/${id}`).set({ id, startTime: at(10), status: 'confirmed', serviceId: 'gel', ...x });
  // (As the booking route, the kiosk and the desk write them: who was asked for, not a turn field.)
  await visit('a1', { staffId: 'linh', startTime: at(9, 15), status: 'completed', revenue: 45, source: 'online', askedForStaffId: null });
  await visit('a2', { staffId: 'linh', startTime: at(10, 20), status: 'completed', revenue: 105, isWalkIn: true, source: 'walk-in', askedForStaffId: null });
  await visit('a3', { staffId: 'linh', startTime: at(11, 40), status: 'completed', revenue: 65, source: 'online', askedForStaffId: 'linh' });
  await visit('a4', { staffId: 'kim', startTime: at(9, 30), status: 'completed', revenue: 25, isWalkIn: true, source: 'walk-in', askedForStaffId: null });
  await visit('a5', { staffId: 'kim', startTime: at(10, 5), status: 'completed', revenue: 20, source: 'planner', askedForStaffId: null });
  await visit('a12', { staffId: 'kim', startTime: at(11, 10), status: 'completed', revenue: 45, isWalkIn: true, source: 'walk-in', askedForStaffId: 'kim', requestedStaffId: null });
  await visit('a6', { staffId: 'vy', startTime: at(10), status: 'completed', revenue: 45, source: 'online' });
  await visit('a7', { staffId: 'vy', startTime: at(14), status: 'confirmed', serviceId: 'ped', source: 'online', askedForStaffId: null });
  await db.doc('tenants/t1/appointments/apt-walkin-w1').set({ id: 'apt-walkin-w1', staffId: null, startTime: at(12, 5), status: 'servicing', serviceId: 'rep', isWalkIn: true, source: 'walk-in', askedForStaffId: null });
  await db.doc('tenants/t1/walkIns/w1').set({ staffId: 'vy', status: 'in_service', checkInTime: at(12, 5) });
  await visit('a8', { staffId: 'thu', startTime: at(9, 20), status: 'completed', revenue: 65, isWalkIn: true, source: 'walk-in' });
  await visit('a13', { staffId: 'thu', startTime: at(10, 30), status: 'cancelled', revenue: 65 });
  await visit('a14', { staffId: 'kim', startTime: at(15), status: 'expired', source: 'online' });
  await visit('a15', { staffId: 'linh', startTime: at(16), status: 'pending_payment', source: 'online' });
  await visit('a9', { staffId: 'ren', startTime: at(11), status: 'completed', revenue: 90 });
  await visit('a10', { staffId: 'kim', startTime: '2026-12-13T16:00:00.000Z', status: 'confirmed' });   // the next day
  await db.doc('tenants/t1/activityLogs/c1').set({ staffId: 'linh', type: 'clock_in', timestamp: at(9, 2) });
  await db.doc('tenants/t1/activityLogs/c2').set({ staffId: 'kim', type: 'clock_in', timestamp: at(9, 10) });
  await db.doc('tenants/t1/activityLogs/c3').set({ staffId: 'vy', type: 'clock_in', timestamp: at(9, 30) });
  await db.doc('tenants/t1/activityLogs/c4').set({ staffId: 'thu', type: 'clock_in', timestamp: at(9, 5) });
  await db.doc('tenants/t1/activityLogs/c5').set({ staffId: 'thu', type: 'clock_out', timestamp: at(11) });
  const NOW = new Date(at(12, 20));
  const owner = { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true };
  const day: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  const dr = (id: string) => day.rows.find((r: any) => r.staffId === id);
  check('every visit counts, however it came in; asked for by name online or at the kiosk uses none; cancelled, expired, unpaid, a renter’s and the next day’s don’t',
    day.ok && dr('linh').turns === 2.5 && dr('kim').turns === 1.5 && dr('linh').cells.length === 3 && dr('kim').cells.length === 3 && !dr('ren'), day.rows?.map((r: any) => [r.staffId, r.turns]));
  check('a walk-in a tech started from the line counts for them while it’s going, and they’re with a client', dr('vy').turns === 2.5 && dr('vy').busy && dr('vy').going === 1.5, dr('vy'));
  check('someone who clocked out (their record says not active) keeps their row and turns, and isn’t working', dr('thu') && dr('thu').turns === 1 && !day.working.includes('thu'));
  check('working, person by person: clocked in; not the front desk, not someone switched off, not someone whose hours start later', day.working.slice().sort().join() === 'kim,linh,vy' && !dr('ana') && !dr('dee') && !dr('pat'), day.working);
  check('who’s next: Kim, then Linh; Vy is with a client', day.timeClock && day.next.map((n: any) => n.staffId).join() === 'kim,linh,vy' && day.next[2].busy, day.next);
  check('the tickets and money show for the owner, and whether they manage', day.money && day.canManage && dr('linh').services === 150 && dr('linh').askedFor === 65 && dr('linh').cells[1].ticket === 105 && day.zone === 'America/Chicago');
  await db.doc('tenants/t1/activityLogs/c6').set({ staffId: 'kim', type: 'break_start', timestamp: at(12, 10) });
  const brk: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('someone on a break isn’t offered', !brk.working.includes('kim') && brk.next[0].staffId === 'linh', brk.next);
  const desk = await S.readTurnDay(db, 't1', '2026-12-12', { staffId: 'fd', name: 'Ana', role: 'front_desk', isManager: false, caps: ['bookings.all'] }, NOW) as any;
  check('the front desk sees the sheet and the turns, never the tickets nor the dollar amounts the rules count by', desk.ok && !desk.money && !desk.canManage && desk.rows.every((r: any) => r.services === 0 && r.cells.every((c: any) => c.ticket === 0))
    && desk.rows.find((r: any) => r.staffId === 'linh').turns === 2.5 && desk.rules.bands.length === 0 && desk.rules.dollarPerTurn === 0);
  const tech = await S.readTurnDay(db, 't1', '2026-12-12', { staffId: 'kim', name: 'Kim', role: 'staff', isManager: false, caps: ['bookings.manage'] }, NOW);
  check('someone who only sees their own bookings can’t open the sheet', !tech.ok);
  await db.collection('tenants/t1/activityLogs').get().then(async (s: any) => { for (const x of s.docs) await x.ref.delete(); });
  const sched: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('with nobody clocked in, working is whoever’s hours are now (not Pat, from 2), less the front desk', !sched.timeClock && sched.working.slice().sort().join() === 'kim,linh,thu,vy', sched.working);
  // (Hours written the 12-hour way, as signup and some team records keep them: Pat 2 to 6, Sam on the business hours, 9 to 5.)
  await db.doc('tenants/t1/staff/sam').set({ name: 'Sam', role: 'staff' });
  await db.doc('tenants/t1/scheduleProfiles/p1').set({ isActive: true, week: { saturday: { enabled: true, start: '09:00 AM', end: '05:00 PM' } } });
  const w12 = async (h: number, m = 0) => ((await S.readTurnDay(db, 't1', '2026-12-12', owner, new Date(at(h, m)))) as any).working;
  const [noon, two, half5, eight] = [await w12(12, 20), await w12(14, 5), await w12(17, 30), await w12(8)];
  check('hours written the 12-hour way: Sam on the business’s 9 to 5 is in at noon, not at 5:30 or 8; Pat from 2 PM is in at 2:05, not at noon',
    noon.includes('sam') && !half5.includes('sam') && !eight.includes('sam') && two.includes('pat') && !noon.includes('pat'), { noon, two, half5, eight });
  await db.doc('tenants/t1/staff/sam').delete(); await db.doc('tenants/t1/scheduleProfiles/p1').delete();
  await db.doc('tenants/t1/shifts/s1').set({ staffId: 'kim', date: '2026-12-12', startTime: '09:00', endTime: '13:00', status: 'published' });
  await db.doc('tenants/t1/shifts/s2').set({ staffId: 'linh', date: '2026-12-12', startTime: '13:00', endTime: '18:00', status: 'published' });
  const rost: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('with shifts published, only who’s on a shift now', rost.working.join() === 'kim', rost.working);
  for (const id of ['s1', 's2']) await db.doc(`tenants/t1/shifts/${id}`).delete();
  await db.doc('tenants/t1/shiftDayOffBlocks/o1').set({ staffId: 'kim', date: '2026-12-12', status: 'approved' });
  const off: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('someone with the day off approved isn’t working', !off.working.includes('kim') && off.working.includes('linh'), off.working);
  await db.doc('tenants/t1').set({ modules: { kiosk: false } }, { merge: true });
  const gated: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('with Front desk and walk-ins off, there’s no turn sheet', !gated.ok && /Front desk & walk-ins/.test(gated.error));
  await db.doc('tenants/t1').set({ modules: { kiosk: true } }, { merge: true });

  console.log('Rules and changes by hand');
  const bad = await call({ action: 'rules', rules: { bands: [{ upTo: 50, turns: 1 }, { upTo: 10, turns: 2 }, { upTo: null, turns: 2 }] } });
  const good = await call({ action: 'rules', rules: { on: true, method: 'ticket', asked: 0.5, bands: [{ upTo: 0, turns: 0 }, { upTo: 49.99, turns: 0.5 }, { upTo: null, turns: 1 }] } });
  const saved = (await db.doc('tenants/t1').get()).data().turns;
  const audits = (await db.collection('tenants/t1/auditLogs').get()).docs.map((d: any) => d.data());
  check('the rules: bands that don’t rise are refused; good ones saved on the business with who, and kept on the record', bad.status === 400 && good.status === 200 && saved.asked === 0.5 && saved.bands.length === 3 && saved.updatedBy === 'Rae Morgan' && audits.some((a: any) => a.action === 'turns.rules'), good.body);
  who = { ok: true, actor: { staffId: 'fd', name: 'Ana', role: 'front_desk', isManager: false, isOwner: false, portal: false, caps: ['bookings.all'] } };
  const deskRules = await call({ action: 'rules', rules: { on: false } }); const deskAdj = await call({ action: 'adjust', date: '2026-12-12', staffId: 'kim', delta: 1, reason: 'Because' });
  check('only a manager changes the rules or turns by hand', deskRules.status === 403 && deskAdj.status === 403 && (await db.doc('tenants/t1').get()).data().turns.on === true);
  who = { ok: true, actor: { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false } };
  const fut = await S.adjustTurns(db, 't1', '2026-12-13', { staffId: 'kim', delta: 1, reason: 'Early' }, owner, NOW);
  const ok1 = await S.adjustTurns(db, 't1', '2026-12-12', { staffId: 'kim', delta: 0.5, reason: 'Added a repair at checkout' }, owner, NOW);
  const kept = (await db.doc('tenants/t1/private/turns_2026-12-12').get()).data();
  const after: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('a change by hand: not for a day still to come; kept beside the day, server only, with who and why; it counts on the sheet', !fut.ok && ok1.ok && kept.adjustments.length === 1 && kept.adjustments[0].by === 'Rae Morgan'
    && after.rows.find((r: any) => r.staffId === 'kim').adjustments.length === 1 && (await db.collection('tenants/t1/auditLogs').get()).docs.some((d: any) => d.data().action === 'turns.adjust'), after.rows.find((r: any) => r.staffId === 'kim'));
  check('the change is server only: never a document a screen can write', /match \/private\/\{docId\}/.test(src('firestore.rules')));

  console.log('Every booking goes to whoever’s next');
  const st = T.standingOf([{ staffId: 'a', turns: 2, lastAt: at(10) } as any, { staffId: 'b', turns: 1, lastAt: at(11) } as any, { staffId: 'c', turns: 1, lastAt: null } as any],
    [{ id: 'a', since: at(9) }, { id: 'b', since: at(9, 30) }, { id: 'c', since: null }, { id: 'd', since: at(9, 45) }]);
  const order = ['a', 'b', 'c', 'd', 'e'].sort((x, y) => T.byTurns(st, x, y));
  check('the order every booking uses: fewest turns, then never given one or given one longest ago, then clocked in first; someone not on the sheet has none yet',
    order.join() === 'd,e,c,b,a' && T.byTurns(null, 'a', 'b') === 0 && st.d.turns === 0, order);
  const A = await import('../../src/lib/availability');
  const week = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((x) => [x, { enabled: true, start: '09:00 AM', end: '07:00 PM' }]));
  const pool = [{ id: 'kim', name: 'Kim', role: 'staff', availability: { week } }, { id: 'linh', name: 'Linh', role: 'staff', availability: { week }, lastBookingAssignedAt: '2026-12-01T10:00:00.000Z' }];
  const eng = { services: [{ id: 'gel', name: 'Gel', duration: 60, price: 65 }], staff: pool, appointments: [], scheduleProfiles: [], tenant: {}, now: new Date(2026, 11, 1, 8, 0), ignoreHeuristics: true, includeUnavailable: false, staffId: 'any', date: '2026-12-10', serviceId: 'gel', time: '11:00' } as any;
  const rot = A.verifyBookable(eng) as any; const byT = A.verifyBookable({ ...eng, turns: { kim: { turns: 2, lastAt: at(10), since: null }, linh: { turns: 0.5, lastAt: at(9), since: null } } }) as any;
  check('anyone available: with turns on, whoever’s next among those free (Linh, fewer turns); without, the usual rotation (Kim, never assigned)', rot.ok && rot.staffId === 'kim' && byT.ok && byT.staffId === 'linh', { rot, byT });
  await db.doc('tenants/t1').set({ turns: { on: true } }, { merge: true });
  const tn: any = await db.doc('tenants/t1').get().then((x: any) => x.data());
  const stand = await S.turnStanding(db, 't1', tn, '2026-12-12', new Date(at(12, 20)));
  const off1 = await S.turnStanding(db, 't1', { ...tn, turns: { on: false } }, '2026-12-12', new Date(at(12, 20)));
  const off2 = await S.turnStanding(db, 't1', { ...tn, modules: { kiosk: false } }, '2026-12-12', new Date(at(12, 20)));
  check('the day’s standing for any booking: each person’s turns; none while turns or Front desk & walk-ins are off', !!stand && stand.linh.turns > 0 && stand.kim.turns > 0 && 'vy' in stand && off1 === null && off2 === null, stand);
  who = { ok: true, actor: { staffId: 'vy', name: 'Vy', role: 'staff', isManager: false, caps: [] } };
  const deskStand = await call({ action: 'standing' });
  who = { ok: true, actor: { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false } };
  await db.doc('tenants/t1/staff/ren2').set({ name: 'Renter Rae', role: 'staff', isRenter: true });
  who = { ok: true, actor: { staffId: 'ren2', name: 'Renter Rae', role: 'staff', isManager: false, caps: [] } };
  const renterStand = await call({ action: 'standing' });
  who = { ok: true, actor: { staffId: 'own', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false } };
  const onDay: any = await S.readTurnStanding(db, 't1', { staffId: 'vy', name: 'Vy', role: 'staff', isManager: false, caps: [] }, new Date(at(12, 20)));
  const body = JSON.stringify(onDay);
  check('the desk and the staff board get today’s line: each person’s place, turns and whether they’re working; never a ticket or a time, never for a renter',
    deskStand.status === 200 && deskStand.body.ok && deskStand.body.on === true && onDay.ok && typeof onDay.ranks?.linh?.rank === 'number' && typeof onDay.ranks?.linh?.working === 'boolean'
    && !/ticket|services|lastAt|since|20\d\d-/.test(body) && !renterStand.body.ok, { body, renter: renterStand.body });
  const rk = T.ranksOf(st, ['a', 'b', 'd']);
  check('a place in line from the standing; anyone not in it goes after everyone who is', rk.d.rank === 0 && rk.a.rank === 3 && rk.d.working && !rk.c.working
    && ['zz', 'a', 'd'].sort((x, y) => T.byRank(rk, x, y)).join() === 'd,a,zz' && T.byRank(null, 'a', 'b') === 0, rk);
  const sheet0 = src('src/components/turns/TurnSheet.tsx');
  const bookR = src('src/app/api/appointments/book/route.ts'); const pub = src('src/app/api/booking/public-data/route.ts'); const walkR = src('src/app/api/walkins/route.ts');
  check('online, the client portal, groups and the team’s sheet: anyone available is picked by turns on the server; the booking page’s pick too',
    /const dayTurns = requestedStaffId === 'any' \? await turnStanding\(db, tenantId, tenant, dateStr\) : null;/.test(bookR) && /turns: dayTurns,/.test(bookR)
    && bookR.indexOf('const dayTurns') < bookR.indexOf('db.runTransaction(') && /const tn = byTurns\(input\.turns, String\(a\.staff\.id\), String\(b\.staff\.id\)\);/.test(src('src/lib/availability.ts'))
    && /staffId: 'any', turns: provider \? null : await pickTurns\(db, tenantId, t, date\)/.test(pub) && /Date\.now\(\) - c\.at < 20000/.test(pub));
  check('walk-ins: the kiosk and the desk’s line hand guests to whoever’s next by turns (the one rule, lib/walkin-line)', /const ranks = turns \? ranksOf\(turns\.standing, turns\.working\) : null;/.test(walkR) && /\.sort\(nextOrder\(\{ ranks, rows \}\)\);/.test(walkR)
    && (walkR.match(/rotate\(providers, rows, busyIds, await todayTurns\(db, tenantId, tenant\)\)/g) || []).length === 1
    && /const turnsToday = await todayTurns\(db, tenantId, tenant\);\n  const free = rotate\(providers, rows, busyIds, turnsToday\);/.test(walkR) && /rotate\(gQualified, rows, busyIds, turnsToday\)/.test(walkR));
  const eng2 = src('src/components/pos/usePosEngine.tsx');
  check('the desk: assign-next, its suggestions and the team list go by turns while they’re on; the staff board’s line too',
    /nextOrder\(\{ ranks: turnStanding, rows: walkIns \}\)/.test(eng2) && (eng2.match(/\.sort\(byNext\)\[0\]/g) || []).length === 2 && /noteTurnGiven\(staffId\);/.test(eng2)
    && /e\.turnStanding\[String\(s\.id\)\]\?\.working === true/.test(src('src/components/pos/desk/DeskPOS.tsx')) && /nextOrder\(\{ ranks: e\.turnStanding, rows: e\.walkIns \|\| \[\] \}\)/.test(src('src/components/pos/desk/DeskPOS.tsx'))
    && /nextOrder\(\{ ranks: turnStanding, rows: walkIns \|\| \[\] \}\)/.test(src('src/components/pos/TeamStatus.tsx'))
    && /\.sort\(nextOrder\(\{ ranks: standing, rows: givenRows \|\| allWalkIns \|\| \[\] \}\)\)/.test(src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx'))
    && /visibilityState === 'hidden'\) return;/.test(src('src/components/turns/useTurnStanding.ts'))
    && /turnStanding=\{__engine\.turnStanding\}/.test(src('src/app/(app)/pos/page.tsx')));
  check('the team’s sheet: "Next in turns", who that is right now, and asked-for or given in every booking mode',
    /turnsOn \? 'Next in turns' : 'Anyone available'/.test(src('src/components/pos/desk/StaffBookSheet.tsx')) && /Right now that’s/.test(src('src/components/pos/desk/StaffBookSheet.tsx'))
    && /\{turnsOn && !solo && staffId !== 'any' && /.test(src('src/components/pos/desk/StaffBookSheet.tsx')) && /standing\[String\(m\.id\)\]\?\.working === true/.test(src('src/components/pos/desk/StaffBookSheet.tsx')));
  const tp = src('src/components/turns/TurnPrint.tsx');
  check('printing: a tapped turn prints its ticket, the sheet prints the day; only the printout shows on paper; dollars only for who sees money',
    /Print ticket/.test(sheet0) && /Print the day/.test(sheet0) && /onPrint=\{\(\) => printTicket\(cell\.c\)\}/.test(src('src/components/turns/TurnsView.tsx'))
    && /body > \*:not\(#cf-turn-print\)\{display:none !important\}/.test(tp) && /\}, \[job\]\);/.test(tp) && /\}, \[shot\]\);/.test(tp) && !/afterprint/.test(tp) && /\{d\.money && line\(/.test(tp) && /\{d\.money && <span className="n">\{W\.services\}/.test(tp) && /\{d\.money && <div className="n">\{usd\(r\.services\)\}/.test(tp) && /\.sheet \.done\{background:#eaf6ef\}/.test(tp) && /@page\{margin:0\}/.test(tp) && !/\buppercase\b|font-black| · /.test(tp));
  check('groups, the waitlist, a recovered request, follow-ups and rebooking say whether the client asked for that person',
    /askedFor: \(restDetails as any\)\.askedFor === true, startTime/.test(src('src/app/(booking)/book/[tenantId]/page.tsx')) && /askedFor: p\.askedFor === true/.test(src('src/app/api/appointments/book-group/route.ts'))
    && (src('src/lib/waitlist-server.ts').match(/askedFor: (i === 0 && )?askedOn\(/g) || []).length === 4
    && /askedFor: !!br\.askedForStaffId/.test(src('src/app/api/appointments/recover-request/route.ts'))
    && /askedFor: !!staffId && staffId !== 'any' && String\(staffId\) === String\(visit\.staffId/.test(src('src/components/pos/desk/DeskFollowUp.tsx'))
    && /askedFor: staffId !== 'any' && !!rb\.staffId && staffId === String\(rb\.staffId\)/.test(src('src/lib/rebook-actions.ts')));
  check('calls: a caller who names no one is offered whoever’s next; a named provider, or one asked for on a reschedule, is kept as asked',
    /const standing = provider \? null : await turnStanding\(db, tenantId, ctx\.tenant, date\);/.test(src('src/lib/voice/server-availability.ts')) && /askedFor: !!provider,/.test(src('src/lib/voice/server-availability.ts'))
    && /askedForStaffId: input\.askedFor === true \? staffMember\.id : null/.test(src('src/app/api/voice/create-booking/route.ts'))
    && /String\(body\.providerId\) === String\(staffMember\.id\) \? \{ askedForStaffId/.test(src('src/app/api/voice/execute-reschedule/route.ts'))
    && /String\(body\.requestedProviderId\) === String\(staffMember\.id\) \? \{ askedForStaffId/.test(src('src/app/api/voice/log-call-intent/route.ts')));

  console.log('What happened: activity, skips');
  const lines = T.activityOf([{ staffId: 'linh', name: 'Linh', cells: [T.cellOf({ id: 'q1', staffId: 'linh', startTime: at(10), status: 'completed', revenue: 45, isWalkIn: true, serviceName: 'Gel polish', clientName: 'Mai T.' }, prices, R)!,
      T.cellOf({ id: 'q2', staffId: 'linh', startTime: at(15), status: 'confirmed', price: 45, serviceName: 'Later' }, prices, R)!] } as any],
    [{ id: 'g1', at: at(10, 1), type: 'given', by: 'Ana Ruiz', staffId: 'kim', nextId: 'linh', guest: 'Rosa' }, { id: 's1', at: at(10, 2), type: 'skip', by: 'Kim', byId: 'kim', staffId: 'kim', reason: 'On a break', delta: 0 },
     { id: 'a1', at: at(10, 3), type: 'adjust', by: 'Rae Morgan', staffId: 'kim', delta: -0.5, reason: 'Counted twice' }, { id: 'r1', at: at(10, 4), type: 'rules', by: 'Rae Morgan', summary: 'counted by the ticket' }],
    [{ staffId: 'kim', type: 'clock_in', timestamp: at(9) }, { staffId: 'kim', type: 'break_start', timestamp: at(9, 30) }], { linh: 'Linh Tran', kim: 'Kim Le' }, at(12));
  const tx = lines.map((l) => l.text);
  check('the activity, newest first: clocking in and breaks, each visit as it was given (not one booked for later), who gave a walk-in to whom and who was next, skips with why, changes and rules, with who did them; no dollars',
    lines[0].kind === 'change' && tx.includes('Kim Le clocked in') && tx.includes('Kim Le went on a break') && tx.some((t) => /^Linh took Gel polish for Mai T\., a walk-in, given as a turn: 1 turn$/.test(t))
    && !tx.some((t) => /Later/.test(t)) && tx.includes('Ana Ruiz gave Rosa to Kim; Linh was next') && tx.includes('Kim skipped a walk-in: On a break; keeps their place')
    && tx.includes('Rae Morgan took off 0.5 turns for Kim: Counted twice') && tx.includes('Rae Morgan changed the turn rules: counted by the ticket') && !tx.some((t) => t.includes('$')), tx);
  check('the rules in words, the skip rule included', T.rulesWords({ ...R, skip: 0.5 }) === 'counted by the ticket; asked for by name uses no turn; a skip counts as half a turn' && T.rulesOf({ skip: 3 }).skip === 0 && T.rulesOf({ skip: 1 }).skip === 1);
  await db.doc('tenants/t1').set({ turns: { ...R, on: true, skip: 0.5 } }, { merge: true });
  await db.doc('tenants/t1/walkIns/wk1').set({ status: 'notified', staffId: 'kim', assignedStaffId: 'kim', clientName: 'Rosa Lee', checkInTime: at(12) });
  await db.doc('tenants/t1/appointments/apt-walkin-wk1').set({ id: 'apt-walkin-wk1', staffId: 'kim', status: 'confirmed', isWalkIn: true, startTime: at(12) });
  const kimV = { staffId: 'kim', name: 'Kim', role: 'staff', isManager: false, caps: [] };
  const badWhy: any = await S.skipTurn(db, 't1', { walkInId: 'wk1', reason: 'x' }, kimV, NOW);
  const notHers: any = await S.skipTurn(db, 't1', { walkInId: 'wk1', reason: 'On a break' }, { staffId: 'vy', name: 'Vy', role: 'staff', isManager: false, caps: [] }, NOW);
  const sk: any = await S.skipTurn(db, 't1', { walkInId: 'wk1', reason: 'Not trained for this service' }, kimV, NOW);
  const wrow: any = (await db.doc('tenants/t1/walkIns/wk1').get()).data(); const wapt: any = (await db.doc('tenants/t1/appointments/apt-walkin-wk1').get()).data();
  const dd: any = (await db.doc('tenants/t1/private/turns_2026-12-12').get()).data();
  check('a skip: the guest goes back in line unassigned, marked so they aren’t offered to Kim again; kept with why and who; under a half-turn rule it counts as half a turn; a reason is needed; someone else’s guest can’t be skipped',
    !badWhy.ok && !notHers.ok && sk.ok && sk.counted === 0.5 && wrow.status === 'waiting' && wrow.staffId === null && wrow.skippedBy.includes('kim') && wapt.staffId === null && wapt.status === 'waiting'
    && dd.events.some((e: any) => e.type === 'skip' && e.staffId === 'kim' && e.reason === 'Not trained for this service' && e.guest === 'Rosa')
    && dd.adjustments.some((x: any) => x.staffId === 'kim' && x.delta === 0.5 && /^Skip: Not trained/.test(x.reason)), { sk, wrow, events: dd.events?.length });
  await db.doc('tenants/t1/walkIns/wk3').set({ status: 'notified', staffId: 'kim', clientName: 'Ana Ruiz', requestedStaffId: 'kim', waitingForRequested: true, waitForPreferred: true, guestNotifiedAt: at(12), checkInTime: at(12) });
  await db.doc('tenants/t1/appointments/apt-walkin-wk3').set({ id: 'apt-walkin-wk3', staffId: 'kim', status: 'confirmed', stage: 'arrived', isWalkIn: true, startTime: at(12), timeline: [] });
  const sk3: any = await S.skipTurn(db, 't1', { walkInId: 'wk3', reason: 'Finishing a client' }, kimV, NOW);
  const w3: any = (await db.doc('tenants/t1/walkIns/wk3').get()).data(); const a3: any = (await db.doc('tenants/t1/appointments/apt-walkin-wk3').get()).data();
  check('a guest who asked for the person skipping isn’t left waiting for them: they go to whoever’s next, the ask stays on record; the visit says why and the guest can be told again',
    sk3.ok && w3.waitingForRequested === false && w3.waitForPreferred === false && w3.requestedStaffId === 'kim' && w3.guestNotifiedAt === null && a3.stage === 'waiting'
    && /^Kim couldn’t take them \(Finishing a client\)\. Back in line for whoever’s next\.$/.test(a3.timeline[0]?.text || ''), { w3, tl: a3.timeline });
  await db.doc('tenants/t1/walkIns/wk4').set({ status: 'held', staffId: 'kim', clientName: 'Mia', checkInTime: at(12) });
  await db.doc('tenants/t1/walkIns/wk5').set({ status: 'notified', staffId: 'kim', clientName: 'Rosa Lee', checkInTime: at(12) });
  await db.doc('tenants/t1/appointments/apt-walkin-wk5').set({ id: 'apt-walkin-wk5', staffId: 'kim', status: 'confirmed', isWalkIn: true, startTime: at(12), timeline: [] });
  await S.skipTurn(db, 't1', { walkInId: 'wk5', reason: 'Finishing a client' }, { staffId: 'fd', name: 'Ana Ruiz', role: 'front_desk', isManager: false, caps: ['bookings.all'] }, NOW);
  const a5: any = (await db.doc('tenants/t1/appointments/apt-walkin-wk5').get()).data();
  check('a skip the desk marks names the provider in the visit’s history, not the desk', /^Kim couldn’t take them/.test(a5.timeline[0]?.text || '') && a5.timeline[0]?.by === 'Ana Ruiz', a5.timeline);
  const held: any = await S.skipTurn(db, 't1', { walkInId: 'wk4', reason: 'On a break' }, kimV, NOW);
  check('a held place in line isn’t a guest waiting for a provider', !held.ok && /isn’t waiting for a provider/.test(held.error));
  const techGv: any = await S.recordGiven(db, 't1', { staffId: 'vy' }, kimV, NOW);
  check('only the front desk or a manager records giving out a walk-in', !techGv.ok);
  const plain = T.activityOf([], [{ id: 'g2', at: at(10), type: 'given', by: 'Ana Ruiz', staffId: 'vy', guest: 'Mia' }, { id: 's3', at: at(10, 1), type: 'skip', by: 'Kim', byId: 'kim', staffId: 'kim', reason: 'On a break', guest: 'Ana', asked: true }], [], { vy: 'Vy', kim: 'Kim' }, at(12)).map((l) => l.text);
  check('a desk record with nobody passed over says only who gave whom; a skip by the person asked for says so; the rules without dollar amounts for the activity',
    plain.includes('Ana Ruiz gave Mia to Vy') && plain.includes('Kim skipped Ana, who asked for Kim: On a break; keeps their place')
    && T.rulesWords({ ...R, method: 'dollar', dollarPerTurn: 50 }, false).startsWith('counted by the dollar;') && T.rulesWords({ ...R, method: 'dollar', dollarPerTurn: 50 }).startsWith('$50 makes a turn;'), plain);
  const again: any = await S.skipTurn(db, 't1', { walkInId: 'wk1', reason: 'On a break' }, kimV, NOW);
  await db.doc('tenants/t1/walkIns/wk2').set({ status: 'in_service', staffId: 'vy', clientName: 'Mia', checkInTime: at(12) });
  const started: any = await S.skipTurn(db, 't1', { walkInId: 'wk2', reason: 'On a break' }, { staffId: 'fd', name: 'Ana Ruiz', role: 'front_desk', isManager: false, caps: ['bookings.all'] }, NOW);
  check('nobody can skip a guest nobody has, nor one whose service has started; the front desk may mark a skip for someone', !again.ok && !started.ok && /started/.test(started.error));
  const gv: any = await S.recordGiven(db, 't1', { staffId: 'vy', nextId: 'linh', guest: 'Rosa', service: 'Gel manicure' }, { staffId: 'fd', name: 'Ana Ruiz', role: 'front_desk', isManager: false, caps: ['bookings.all'] }, NOW);
  const gvR: any = await S.recordGiven(db, 't1', { staffId: 'vy' }, { staffId: 'ren2', name: 'Renter Rae', role: 'staff', isManager: false, caps: [] }, NOW);
  const act: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('the desk’s record of who it gave a walk-in to (and who was next) is kept; never from a renter; the day’s sheet carries the activity',
    gv.ok && !gvR.ok && act.activity.some((l: any) => l.text === 'Ana Ruiz gave Rosa (Gel manicure) to Vy; Linh was next') && act.activity.some((l: any) => /^Kim skipped Rosa: Not trained for this service; counted as 0\.5 turns$/.test(l.text)), act.activity?.slice(0, 6));
  await db.doc('tenants/t1').set({ turns: { ...R, on: true, skip: 0 } }, { merge: true });
  const engS = src('src/components/pos/usePosEngine.tsx'); const portalS = src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('screens: the desk records who it gave each walk-in to and who was next, and never offers a guest to someone who skipped them; the staff board’s Can’t take asks why; the rules say what a skip does; the page shows and prints the activity',
    /void turnsPost\(tenantId, \{ action: 'given', staffId, nextId: nextByTurns\?\.id \|\| null/.test(engS) && /const passed = passedOn\(g\); if \(passed\.length\) qualified = qualified\.filter\(\(s: any\) => !passed\.includes\(String\(s\.id\)\)\)/.test(engS)
    && /!skipped\.includes\(String\(s\.id\)\)/.test(src('src/components/pos/desk/DeskPOS.tsx')) && /turnsOn \? 'Can’t take' : 'Pass'/.test(portalS) && /action: 'skip', walkInId: walkIn\.id, reason/.test(portalS)
    && /Someone who can’t take a client they’re given \(a skip\)/.test(src('src/components/turns/TurnsView.tsx')) && /<ActivityFeed d=\{d\} updatedAt=\{updatedAt\}/.test(src('src/components/turns/TurnsView.tsx'))
    && /className="log"><h2>\{W\.activity\}<\/h2>/.test(src('src/components/turns/TurnPrint.tsx')));

  console.log('Roll call, the board, closing the day, statements, rules by day');
  check('a day goes by the rules it had: each save kept from its day', T.rulesOn({ method: 'each', history: [{ from: '2026-12-01', rules: { method: 'ticket' } }, { from: '2026-12-10', rules: { method: 'dollar' } }] }, '2026-12-05').method === 'ticket'
    && T.rulesOn({ method: 'each', history: [{ from: '2026-12-01', rules: { method: 'ticket' } }, { from: '2026-12-10', rules: { method: 'dollar' } }] }, '2026-12-12').method === 'dollar' && T.rulesOn({ method: 'each' }, '2026-12-12').method === 'each');
  const deskV = { staffId: 'fd', name: 'Ana Ruiz', role: 'front_desk', isManager: false, caps: ['bookings.all'] };
  const rcOut: any = await S.rollCall(db, 't1', { staffId: 'linh', here: false }, deskV, NOW);
  const rcIn: any = await S.rollCall(db, 't1', { staffId: 'pat', here: true }, deskV, new Date(at(12, 10)));
  const rcTech: any = await S.rollCall(db, 't1', { staffId: 'pat', here: true }, kimV, NOW);
  const rcd: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('roll call: marked out today, not in line; marked here, in line from then (even before their hours); only the desk or a manager; kept in the activity and the roll-call list',
    rcOut.ok && rcIn.ok && !rcTech.ok && !rcd.working.includes('linh') && rcd.working.includes('pat') && rcd.activity.some((l: any) => l.text === 'Ana Ruiz marked Pat here at roll call')
    && rcd.rollTeam.find((p: any) => p.id === 'linh').roll.here === false && !rcd.rollTeam.some((p: any) => p.id === 'ana'), { working: rcd.working });
  await S.rollCall(db, 't1', { staffId: 'pat', here: true }, deskV, new Date(at(14)));
  const patRoll: any = ((await db.doc('tenants/t1/private/turns_2026-12-12').get()).data() || {}).roll?.pat;
  check('marked here again, they keep the time they were first marked (their place in line)', !!patRoll && patRoll.at === at(12, 10), patRoll);
  await S.rollCall(db, 't1', { staffId: 'linh', here: true }, deskV, NOW);
  const board: any = await S.readTurnBoard(db, 't1', deskV, NOW); const boardTech: any = await S.readTurnBoard(db, 't1', kimV, NOW);
  check('the board on the wall: who’s next and the line, first names, turns and whether they’re free or with a client; no tickets; only the desk or a manager opens it',
    board.ok && board.on && board.people.length > 0 && board.people.every((p: any) => !/\s/.test(p.name) && typeof p.turns === 'number' && ['free', 'with', 'break'].includes(p.status))
    && !JSON.stringify(board).match(/ticket|services|\$/) && !boardTech.ok, board.people);
  const mineK: any = await S.readMyTurns(db, 't1', kimV, NOW); const mineR: any = await S.readMyTurns(db, 't1', { staffId: 'ren2', name: 'Renter Rae', role: 'staff', isManager: false, caps: [] }, NOW);
  check('their own day for someone on the team: their row and statement only, never a renter', mineK.ok && mineK.on && mineK.row.staffId === 'kim' && typeof mineK.statement.turns === 'number' && !('rows' in mineK) && !mineR.ok);
  const st0 = T.statementOf({ staffId: 'kim', name: 'Kim', turns: 2.5, finished: 2.5, going: 0, services: 150, askedFor: 45, lastAt: null, busy: false, adjustments: [], cells: [
    { id: 'x', staffId: 'kim', at: at(10), kind: 'done', source: 'walk-in', asked: false, ticket: 105, estimated: false, turns: 1.5, service: 'Set', client: '', addOn: false },
    { id: 'y', staffId: 'kim', at: at(11), kind: 'done', source: 'online', asked: true, ticket: 45, estimated: false, turns: 0, service: 'Fill', client: '', addOn: false }] } as any,
    [{ id: 'k', at: at(10, 30), type: 'skip', by: 'Kim', staffId: 'kim', reason: 'On a break' }, { id: 'k2', at: at(10, 40), type: 'skip', by: 'Vy', staffId: 'vy', reason: 'x' }]);
  check('a statement: turns, visits, given and asked for by name, services, their own skips', st0.turns === 2.5 && st0.visits === 2 && st0.given === 1 && st0.asked === 1 && st0.services === 150 && st0.skips.length === 1);
  const opened: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  const closeTech: any = await S.closeDay(db, 't1', '2026-12-12', deskV, NOW);
  const closeFuture: any = await S.closeDay(db, 't1', '2026-12-13', owner, NOW);
  const cl: any = await S.closeDay(db, 't1', '2026-12-12', owner, NOW);
  await db.doc('tenants/t1/appointments/a6').set({ status: 'cancelled' }, { merge: true });
  const shut: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  const adjClosed: any = await S.adjustTurns(db, 't1', '2026-12-12', { staffId: 'vy', delta: 0.5, reason: 'Late add' }, owner, NOW);
  const again2: any = await S.closeDay(db, 't1', '2026-12-12', owner, NOW);
  check('closing the day: a manager, once it has started; what doesn’t add up is said first; the sheet is kept as it was, so a visit changed later doesn’t move it; no changes by hand until reopened',
    !closeTech.ok && !closeFuture.ok && cl.ok && typeof cl.check.open === 'number' && shut.closed && shut.closed.by === 'Rae Morgan' && JSON.stringify(shut.rows) === JSON.stringify(opened.rows)
    && !adjClosed.ok && /closed/.test(adjClosed.error) && !again2.ok && shut.activity.some((l: any) => /^Rae Morgan closed the day: /.test(l.text)) && opened.check && shut.check === null, { cl, closed: shut.closed });
  const dayAfter: any = (await db.doc('tenants/t1/private/turns_2026-12-12').get()).data() || {}; const keptSnap: any = await db.doc('tenants/t1/private/turns_2026-12-12_closed').get();
  const tSkip: any = (await db.doc('tenants/t1').get()).data(); await db.doc('tenants/t1').set({ turns: { ...tSkip.turns, skip: 1 } }, { merge: true });
  await db.doc('tenants/t1/walkIns/wk9').set({ status: 'notified', staffId: 'kim', assignedStaffId: 'kim', clientName: 'Rosa Lee', checkInTime: at(13) });
  const adjN = (dayAfter.adjustments || []).length;
  const skClosed: any = await S.skipTurn(db, 't1', { walkInId: 'wk9', reason: 'On a break' }, kimV, new Date(NOW.getTime() + 60000));
  const dayAfter2: any = (await db.doc('tenants/t1/private/turns_2026-12-12').get()).data() || {};
  await db.doc('tenants/t1').set({ turns: { ...tSkip.turns, skip: tSkip.turns?.skip ?? 0 } }, { merge: true });
  const rcClosed: any = await S.rollCall(db, 't1', { staffId: 'linh', here: false }, deskV, NOW);
  const shut2: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  check('a statement printed for a closed day lists only the skips made before it closed', dayAfter2.events.some((e: any) => e.type === 'skip' && e.at > shut2.closed.at) && !shut2.skips.some((k: any) => k.reason === 'On a break' && k.staffId === 'kim' && k.at > shut2.closed.at), shut2.skips);
  check('closed today, the line goes on: who’s next and roll call stay live; a skip is kept but changes nobody’s turns; the sheet as it was is kept in its own document',
    shut.next.length > 0 && shut.next.every((n: any) => typeof n.name === 'string' && n.name.length > 0) && shut.rollTeam.length > 0 && skClosed.ok && skClosed.counted === 0 && (dayAfter2.adjustments || []).length === adjN
    && dayAfter2.events.some((e: any) => e.type === 'skip' && e.staffId === 'kim' && e.delta === 0 && e.reason === 'On a break') && rcClosed.ok
    && !('rows' in dayAfter.closed) && dayAfter.closed.by === 'Rae Morgan' && keptSnap.exists && Array.isArray(keptSnap.data().rows), { next: shut.next.length, roll: shut.rollTeam.length, skClosed });
  const reNo: any = await S.reopenDay(db, 't1', '2026-12-12', { reason: '' }, owner, NOW);
  const re: any = await S.reopenDay(db, 't1', '2026-12-12', { reason: 'A visit was cancelled after closing' }, owner, NOW);
  const live2: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  const keptGone: any = await db.doc('tenants/t1/private/turns_2026-12-12_closed').get();
  check('reopening: a manager with why; the sheet is worked out from the visits again', !keptGone.exists && !reNo.ok && re.ok && !live2.closed && JSON.stringify(live2.rows) !== JSON.stringify(opened.rows)
    && live2.activity.some((l: any) => l.text === 'Rae Morgan reopened the day: A visit was cancelled after closing'));
  await db.doc('tenants/t1/appointments/a6').set({ status: 'completed' }, { merge: true });
  await db.doc('tenants/t1').set({ turns: { ...R, on: true, method: 'ticket', history: [] } }, { merge: true });
  const sv1: any = await S.saveTurnRules(db, 't1', { method: 'each' }, owner);
  const tnow: any = (await db.doc('tenants/t1').get()).data();
  check('saving the rules keeps the earlier ones for the days before', sv1.ok && Array.isArray(tnow.turns.history) && tnow.turns.history.length >= 2 && T.rulesOn(tnow.turns, '2001-01-01').method === 'ticket' && T.rulesOn(tnow.turns, '2099-01-01').method === 'each', tnow.turns.history);
  await db.doc('tenants/t1').set({ turns: { ...R, on: true, method: 'ticket', history: [] } }, { merge: true });
  const pg = src('src/components/turns/TurnsView.tsx'); const bd = src('src/app/(app)/turns/board/page.tsx');
  check('screens: roll call, close and reopen the day, a statement for each person, the wall board in English and Vietnamese, and their own turns on the staff board',
    /Roll call/.test(pg) && /Close the day/.test(pg) && /Reopen the day/.test(pg) && /setPrintJob\(\{ kind: 'person', row/.test(pg) && /href="\/turns\/board"/.test(pg)
    && /const W = staffWords\(lang\);/.test(bd) && /STAFF_LANGS\.map/.test(bd) && /action: 'board'/.test(bd) && /window\.localStorage\.setItem\(LANG_KEY, l\)/.test(bd) && !/\buppercase\b|font-black| · /.test(bd)
    && /Your turns today:/.test(src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx')) && /function Statement\(/.test(src('src/components/turns/TurnPrint.tsx')));

  console.log('One ticket: the visit’s own ticket with whose turn it is, one barcode, five languages');
  const SW: any = await import('../../src/lib/staff-words'); const AT: any = await import('../../src/lib/appointment-ticket');
  const keysEn = Object.keys(SW.STAFF_WORDS.en).sort();
  check('every language has every word, and each one works (English, Spanish, Vietnamese, Korean, Chinese)',
    ['en', 'es', 'vi', 'ko', 'zh'].every((l) => JSON.stringify(Object.keys(SW.STAFF_WORDS[l]).sort()) === JSON.stringify(keysEn)
      && Object.entries(SW.STAFF_WORDS[l]).every(([k, v]: any) => k === 'lang' || (typeof v === 'function' ? typeof v(2) === 'string' && v(2).length > 0 : typeof v === 'string' && v.length > 0)))
    && SW.staffLangOf('fr') === 'en' && SW.staffLangOf('vi') === 'vi' && SW.STAFF_WORDS.vi.turns(1.5) === '1,5 lượt' && SW.STAFF_WORDS.en.turns(0.5) === 'Half a turn'
    && !/\buppercase\b| · /.test(src('src/lib/staff-words.ts')));
  const tkApt = { id: 'l2', clientName: 'Mai T.', startTime: at(10, 20), endTime: at(11, 20), status: 'completed', shortCode: 'jnl27', checkInToken: 'sampletokenjnl27abc', notes: 'Short and square' };
  const tkCtx = { studioName: 'Juniper Nails', clientName: 'Mai T.', serviceName: 'Structured gel manicure', staffName: 'Linh', origin: 'https://juniper.example.com' };
  const viStudio = AT.appointmentTicketHtml(tkApt, { ...tkCtx, size: 'studio', lang: 'vi', bare: true, turn: { person: 'Linh', n: 2, turns: 1.5, asked: false, givenBy: 'Ana', wasNext: 'Vy' } });
  const enLetter = AT.appointmentTicketHtml(tkApt, { ...tkCtx, turn: { person: 'Linh', n: 3, turns: 0, asked: true } });
  const tkPlain = AT.appointmentTicketHtml(tkApt, tkCtx);
  const enLetterGiven = AT.appointmentTicketHtml(tkApt, { ...tkCtx, turn: { person: 'Linh', n: 2, turns: 1, asked: false, givenBy: 'Ana', wasNext: 'Vy' } });
  const stubOnly = AT.appointmentTicketHtml(tkApt, { ...tkCtx, size: 'receipt', turn: { person: 'Linh', n: 2, turns: 1, asked: false } });
  const oldVisit = AT.appointmentTicketHtml({ ...tkApt, shortCode: '' }, { ...tkCtx, size: 'studio' });
  const P2: any = await import('../../src/lib/print-here');
  const sl = P2.slipStyles('body{a:1}@media print{@page{margin:0.45in}}@page receipt{margin:3mm}@page studio{margin:3mm}body.studio .stub-wrap{display:none}', 'studio');
  const sneaky = AT.appointmentTicketHtml(tkApt, { ...tkCtx, turn: { person: '<b>Linh</b>', n: 1, turns: 1, asked: false } });
  check('the studio copy says whose turn it is, in the team’s language: which of theirs, what it counts as, given or asked for, who gave it and who was next; the barcode is the visit’s one code',
    /<body class="team">/.test(viStudio) && /<html lang="vi">/.test(viStudio) && /Linh, lượt 2/.test(viStudio) && /1 giờ/.test(viStudio) && /1,5 lượt/.test(viStudio) && /Tính theo lượt/.test(viStudio)
    && /Người giao: Ana/.test(viStudio) && /Vy là người kế tiếp/.test(viStudio) && /Quét ở quầy để mở lượt khách này\./.test(viStudio) && /aria-label="Barcode JNL27"/.test(viStudio)
    && !/class="toolbar"/.test(viStudio) && /class="toolbar"/.test(tkPlain)
    && /class="turn asked"/.test(enLetter) && /Linh, turn 3/.test(enLetter) && /Asked for by name/.test(enLetter) && /No turn/.test(enLetter)
    && !/class="turn/.test(tkPlain.replace(/\.turn[^{]*\{[^}]*\}/g, '')) && /&lt;b&gt;Linh&lt;\/b&gt;, turn 1/.test(sneaky));
  check('the team copy printed alone carries no guest stub and no check-in link (an older visit with only a check-in token prints no code), and the guest stub alone carries no team copy; who gave the turn and who was next only on the team copy alone; on a phone the slip keeps its size',
    !/check-in\/|class="stub-wrap"|<div class="stub">/.test(viStudio.replace(/<style>[\s\S]*?<\/style>/, '')) && !/<div class="ticket"/.test(stubOnly) && /check-in\/sampletokenjnl27abc/.test(stubOnly)
    && !/sampletokenjnl27abc|aria-label="Barcode/.test(oldVisit) && !/Given by Ana|Vy was next/.test(enLetterGiven) && /Linh, turn 2/.test(enLetterGiven)
    && sl.page === '@page{margin:0.45in}@page{margin:3mm}' && sl.own.includes('.cf-slip.studio .stub-wrap{display:none}') && !/@page/.test(sl.own)
    && /<div class="cf-slip\$\{cls \? ` \$\{cls\}` : ''\}"/.test(src('src/lib/print-here.ts')) && !/size:80mm auto/.test(tkPlain));
  check('the guest’s half stays in English, and the paper has no dots between words, no “min”, no dashes for pauses',
    /Tear here for the guest’s copy/.test(enLetter) && /Scan the code to follow your visit/.test(AT.appointmentTicketHtml(tkApt, { ...tkCtx, lang: 'ko' }))
    && /1 hour/.test(tkPlain) && ![viStudio, enLetter, tkPlain].some((h) => / · |\b\d+ min\b| — /.test(h.replace(/<style>[\s\S]*?<\/style>/, ''))));
  console.log('Any receipt printer, everything a provider needs, and the day as a live feed');
  const fullD = { lines: [{ name: 'Structured gel manicure', minutes: 60, priceCents: 7500, by: null, addOn: false }, { name: 'Gel removal', minutes: 15, priceCents: 1500, by: null, addOn: true }, { name: 'Nail art', minutes: 10, priceCents: 1500, by: 'Kim', addOn: true }],
    totalMinutes: 85, totalCents: 10500, depositPaidCents: 2000, partySize: 2, stations: ['Table 3'], visitNumber: 1, lastVisit: null, teamNotes: [{ text: 'Prefers a softer file', by: 'Ana', at: at(12) }], safety: true, zone: 'America/Chicago' };
  const team80 = AT.appointmentTicketHtml(tkApt, { ...tkCtx, size: 'studio', details: fullD, turn: { person: 'Linh', n: 2, turns: 1.5, asked: false } });
  const team4 = AT.appointmentTicketHtml(tkApt, { ...tkCtx, size: 'studio', details: { ...fullD, visitNumber: 4, partySize: null, safety: false, teamNotes: [], lastVisit: { service: 'Gel manicure', staff: 'Kim', at: '2026-11-14T16:00:00.000Z' } } });
  const letterD = AT.appointmentTicketHtml(tkApt, { ...tkCtx, details: fullD });
  const teamBody = team80.replace(/<style>[\s\S]*?<\/style>/, '');
  check('the team copy fits any receipt printer: the roll’s own width, no page margins, no fixed width, black on white, and a barcode drawn a quarter millimetre a bar',
    /@page \{ margin:0; \}/.test(team80) && !/72mm|max-width:300px/.test(team80.replace(/max-width:80mm/, '')) && /\.t \{ width:100%; max-width:80mm;/.test(team80) && !/#6d7075|#9a9ca1|color-mix/.test(team80.split('</style>')[0].replace(/\.toolbar[^}]*\}/g, ''))
    && /width="\d+\.\d{2}mm" height="11mm" preserveAspectRatio="none"/.test(team80) && /\.turn \{ background:#000; color:#fff;/.test(team80));
  check('…with everything a provider needs: each service and add-on with its time, price and who does it, the total time and amount, the deposit paid, station, party, first visit or what they had last, the team’s notes, a safety flag (never the answers)',
    /Structured gel manicure/.test(teamBody) && /\+ Gel removal/.test(teamBody) && /10 minutes, by Kim/.test(teamBody) && /Total, 1 hour 25 minutes/.test(teamBody) && /\$105/.test(teamBody) && /Deposit paid<\/span><span>\$20/.test(teamBody)
    && /Table 3/.test(teamBody) && /First visit, Party of 2/.test(teamBody) && /Prefers a softer file/.test(teamBody) && /Notes for the team/.test(teamBody) && /A safety answer came in before this visit/.test(teamBody)
    && /Visit 4/.test(team4) && /Last time: Gel manicure with Kim, Nov 14/.test(team4) && !/Notes for the team|safety answer/.test(team4.replace(/<style>[\s\S]*?<\/style>/, ''))
    && /<h2>Services<\/h2>/.test(letterD) && /\+ Gel removal/.test(letterD) && !/Prefers a softer file/.test(letterD));
  await db.doc('tenants/t1/services/svA').set({ name: 'Structured gel manicure', duration: 60, price: 75 }); await db.doc('tenants/t1/services/svB').set({ name: 'Gel removal', duration: 15, price: 15 });
  await db.doc('tenants/t1/services/svC').set({ name: 'Nail art', duration: 10, price: 15 }); await db.doc('tenants/t1/resources/rs1').set({ name: 'Table 3' });
  await db.doc('tenants/t1/appointments/tkd0').set({ clientId: 'cl9', status: 'completed', startTime: '2026-11-14T16:00:00.000Z', serviceName: 'Gel manicure', staffId: 'kim' });
  await db.doc('tenants/t1/appointments/tkd00').set({ clientId: 'cl9', status: 'cancelled', startTime: '2026-11-28T16:00:00.000Z', serviceName: 'Pedicure', staffId: 'vy' });
  await db.doc('tenants/t1/appointments/tkd1').set({ clientId: 'cl9', clientName: 'Mia', serviceId: 'svA', addOnIds: ['svB', 'svC'], staffId: 'vy', checkoutState: { serviceStaffOverrides: { svC: 'kim' } }, startTime: '2026-12-13T19:00:00.000Z', endTime: '2026-12-13T20:25:00.000Z',
    status: 'confirmed', depositAmountCents: 2000, depositStatus: 'paid', requiredResourceIds: ['rs1'], partySize: 2, prep: { status: 'safety', answers: { meds: 'private' } }, notes: 'Short and square', internalNotes: 'never on paper',
    timeline: [{ kind: 'note', text: 'Prefers a softer file', by: 'Ana Ruiz', at: at(12) }, { kind: 'note', text: 'For the client to see', forClient: true, by: 'Ana Ruiz', at: at(12, 5) }], shortCode: 'qq7', checkInToken: 'privatetokenqq7xyz' });
  const VT: any = await import('../../src/lib/visit-ticket-server');
  const td: any = await VT.ticketDetails(db, 't1', 'tkd1'); const tdBad: any = await VT.ticketDetails(db, 't1', '../tkd1');
  check('what a visit’s ticket carries, from the server: the service and add-ons with times, prices and who does each; total, deposit, station, party; visit number and last time; staff-only notes; the safety flag without the answers; never the private notes',
    !!td && td.details.lines.length === 3 && td.details.lines[0].name === 'Structured gel manicure' && td.details.lines[0].minutes === 60 && td.details.lines[1].addOn && td.details.lines[1].by === null && td.details.lines[2].by === 'Kim'
    && td.details.totalMinutes === 85 && td.details.totalCents === 10500 && td.details.depositPaidCents === 2000 && td.details.partySize === 2 && JSON.stringify(td.details.stations) === '["Table 3"]'
    && td.details.visitNumber === 2 && td.details.lastVisit?.service === 'Gel manicure' && td.details.lastVisit?.staff === 'Kim' && td.details.teamNotes.length === 1 && td.details.teamNotes[0].by === 'Ana'
    && td.details.safety === true && !/private|never on paper/.test(JSON.stringify(td.details)) && !/never on paper|meds/.test(JSON.stringify(td.visit)) && tdBad === null
    && /action === 'ticket'/.test(src('src/app/api/visits/route.ts')) && /if \(!maySeeTicket\(auth\.actor, \[auth\.actor\.uid, sid\], a0\.staffId\)\) return bad\(/.test(src('src/app/api/visits/route.ts'))
    && VT.maySeeTicket({ isManager: true }, [], 'vy') && VT.maySeeTicket({ caps: ['bookings.all'] }, [], 'vy') && VT.maySeeTicket({ caps: [] }, ['vy'], 'vy') && !VT.maySeeTicket({ caps: [] }, ['kim'], 'vy')
    && !VT.maySeeTicket({ caps: [] }, [null, ''], '') && /mine\.select\('status', 'startTime'/.test(src('src/lib/visit-ticket-server.ts')) && /action: 'ticket', appointmentId \}\),\n    post\('\/api\/turns'/.test(src('src/lib/visit-ticket-print.ts')), td?.details);
  for (const x of ['svA', 'svB', 'svC']) await db.doc(`tenants/t1/services/${x}`).delete(); for (const x of ['tkd0', 'tkd00', 'tkd1']) await db.doc(`tenants/t1/appointments/${x}`).delete();
  const actL = T.activityOf([{ staffId: 'kim', name: 'Kim Tran', turns: 1, finished: 1, going: 0, services: 45, askedFor: 0, lastAt: null, busy: false, adjustments: [], cells: [{ id: 'a9', staffId: 'kim', at: at(10), kind: 'done', source: 'walk-in', asked: false, ticket: 45, estimated: false, turns: 1, service: 'Gel manicure', client: 'Mia', addOn: false }] }] as any,
    [{ id: 'g1', at: at(9, 58), type: 'given', by: 'Ana Ruiz', staffId: 'kim', nextId: 'vy', guest: 'Mia', service: 'Gel manicure', appointmentId: 'a9' }, { id: 's1', at: at(11), type: 'skip', by: 'Kim Tran', byId: 'kim', staffId: 'kim', reason: 'On a break', delta: 0.5, guest: 'Rosa' }] as any,
    [], { kim: 'Kim Tran', vy: 'Vy Le' }, at(12));
  const lt: any = actL.find((l: any) => l.kind === 'turn'); const lg: any = actL.find((l: any) => l.kind === 'given'); const lk: any = actL.find((l: any) => l.kind === 'skip');
  check('each line of the activity says it in a headline, what else, and small tags, and the visit it’s about (so the feed can open it)',
    lt.head === 'Kim took Gel manicure' && lt.sub === 'for Mia, a walk-in, given as a turn' && lt.chips[0] === '1 turn' && lt.cellId === 'a9' && lt.who === 'Kim Tran'
    && lg.head === 'Ana gave Mia to Kim' && lg.chips[0] === 'Vy was next' && lg.cellId === 'a9' && lk.head === 'Kim skipped Rosa' && lk.chips[0] === 'Counts as 0.5 turns' && lk.sub === 'On a break'
    && /^Ana Ruiz gave Mia \(Gel manicure\) to Kim; Vy was next$/.test(lg.text), actL);
  const shS = src('src/components/turns/TurnSheet.tsx'); const pgF = src('src/components/turns/TurnsView.tsx'); const tpF = src('src/components/turns/TurnPrint.tsx');
  check('the feed sits beside the chart: live, grouped by the hour, new lines glow and new turns are ringed (not for anyone who asked for less motion), pointing at a line marks that person or turn, a line about a visit opens it; skips show on each person',
    /xl:grid-cols-\[minmax\(0,1fr\)_340px\]/.test(pgF) && /onPoint=\{setHi\}/.test(pgF) && /hi=\{hi\}/.test(pgF) && /export function ActivityFeed\(/.test(shS) && /cf-live-dot/.test(shS) && /cf-fresh/.test(shS) && /cf-cell-new/.test(shS)
    && /prefers-reduced-motion:reduce\)\{\.cf-turns \.cf-live-dot,\.cf-turns \.cf-fresh,\.cf-turns \.cf-cell-new,\.cf-turns \.cf-hero\{animation:none\}/.test(shS) && /'Just now' : `\$\{m\} \$\{m === 1 \? 'minute' : 'minutes'\} ago`/.test(shS)
    && /hi === c\.id \? 'cf-cell-hi'/.test(shS) && /hi === r\.staffId \? 'cf-row-hi'/.test(shS) && /skipsOf\(r\.staffId\) === 1 \? 'skip' : 'skips'/.test(shS) && /onOpenCell!\(l\.cellId!\)/.test(shS) && /<p role="status" className="sr-only">\{said\}<\/p>/.test(shS) && !/aria-live/.test(shS) && /<span aria-hidden="true">\{whenOf\(l\.at, d, now\)\}<\/span><span className="sr-only">\{timeOf\(l\.at, d\.zone\)\}<\/span>/.test(shS)
    && !/\buppercase\b|font-black| · |\{\/\*/.test(shS));
  check('the day and each statement print on any receipt printer too: the roll’s width, no margins, black on white, each visit with its code',
    /function DaySlip\(/.test(tpF) && /dayslip: '@media print\{@page\{margin:0\}\}'/.test(tpF) && /person: '@media print\{@page\{margin:0\}\}'/.test(tpF) && !/max-width:72mm/.test(tpF) && /\.slip \.muted\{color:#000\}/.test(tpF)
    && /\.slip\{width:100%;padding:1\.5mm 3\.5mm 3mm;/.test(tpF) && /\.t \{ max-width:none; margin:0; padding:1\.5mm 3\.5mm 3mm; \}/.test(team80)
    && /setPrintJob\(\{ kind: 'dayslip', lang \}\)/.test(pgF) && /On a receipt printer/.test(shS) && /c\.code && !c\.addOn \? c\.code : ''/.test(tpF));
  await db.doc('tenants/t1/appointments/tk1').set({ staffId: 'vy', startTime: at(11, 5), status: 'completed', revenue: 45, isWalkIn: true, serviceName: 'Gel manicure', clientName: 'Mia', shortCode: 'jnq4' });
  await S.recordGiven(db, 't1', { staffId: 'vy', nextId: 'kim', appointmentId: 'tk1', guest: 'Mia' }, deskV, NOW);
  await db.doc('tenants/t1/staff/kim').set({ chatLanguage: 'vi' }, { merge: true }); await db.doc('tenants/t1/staff/vy').set({ chatLanguage: 'fr' }, { merge: true });
  const vyV = { staffId: 'vy', name: 'Vy', role: 'staff', isManager: false, caps: [] };
  const tkDesk: any = await S.ticketTurn(db, 't1', { appointmentId: 'tk1' }, deskV, NOW); const tkVy: any = await S.ticketTurn(db, 't1', { appointmentId: 'tk1' }, vyV, NOW);
  const tkKim: any = await S.ticketTurn(db, 't1', { appointmentId: 'tk1' }, kimV, NOW); const tkBad: any = await S.ticketTurn(db, 't1', { appointmentId: '../x' }, deskV, NOW);
  const dayL: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW);
  const vyRow = dayL.rows.find((r: any) => r.staffId === 'vy'); const tkCell = vyRow?.cells.find((c: any) => c.id === 'tk1');
  check('a visit’s turn for its ticket: whose and which, what it counts as, given by whom and who was next; for the desk, a manager or whose turn it is, nobody else',
    tkDesk.ok && tkDesk.on && tkDesk.turn && tkDesk.turn.person === 'Vy' && tkDesk.turn.n === vyRow.cells.findIndex((c: any) => c.id === 'tk1') + 1 && tkDesk.turn.givenBy === 'Ana' && tkDesk.turn.wasNext === 'Kim'
    && tkDesk.turn.asked === false && typeof tkDesk.turn.turns === 'number' && tkVy.ok && tkVy.turn && tkKim.ok && tkKim.turn === null && !tkBad.ok, { tkDesk, tkKim });
  check('each visit on the sheet carries its ticket’s code (what its barcode carries), and each person’s statement language is the one they chose when paper prints in it',
    tkCell && tkCell.code === 'JNQ4' && dayL.langs && dayL.langs.kim === 'vi' && !('vy' in dayL.langs), { code: tkCell?.code, langs: dayL.langs });
  await db.doc('tenants/t1/appointments/tk1').delete();
  const tpS = src('src/components/turns/TurnPrint.tsx'); const pgS = src('src/components/turns/TurnsView.tsx'); const vtS = src('src/components/visit/VisitTicket.tsx'); const vpS = src('src/lib/visit-ticket-print.ts');
  check('screens: a turn prints its visit’s ticket (the team copy), scanning or typing a ticket’s code opens that visit, the desk picks the language it prints in, a statement prints in its person’s; the day sheet carries each visit’s code and barcode; the visit screen prints the same ticket; no slip of its own',
    /printVisitTicket\(String\(tenantId\), visitId\(c\), \{ size: 'studio', lang \}\)/.test(pgS) && /useWedgeScanner\(\(v\) => \{ find\(v\); \}, scan && !!d && d\.rules\.on && !rules && !sheet, \{ layer: 'background' \}\)/.test(pgS)
    && /parseScan\(raw\)/.test(pgS) && /data-scan-field placeholder="Ticket code"/.test(pgS) && /setDeviceStaffLang\(l\)/.test(pgS) && /lang: dd\.langs\?\.\[row\.staffId\] \|\| lang/.test(pgS)
    && /<VisitTicket tenantId=\{tenantId\} appointmentId=\{visit\.id\}/.test(pgS) && /setPrintJob\(\{ kind: 'day', lang \}\)/.test(pgS)
    && !/kind: 'turn'|TurnSlip/.test(tpS) && /dangerouslySetInnerHTML=\{\{ __html: tileCode\(c\.code\) \}\}/.test(tpS) && /W=\{staffWords\(shot\.job\.lang\)\}/.test(tpS)
    && /printVisitTicket\(tenantId, v\.id, \{ size \}\)/.test(vtS) && !/printAppointmentTicket/.test(vtS) && /\['letter', 'studio', 'receipt'\]/.test(vtS)
    && /const slot = printSlot\('Ticket'\);\n  const \[vr, tr\] = await Promise\.all/.test(vpS) && /action: 'ticket', appointmentId/.test(vpS)
    && ![tpS, pgS, vpS, src('src/app/(app)/turns/board/page.tsx')].some((x) => /\buppercase\b|font-black| · |\{\/\*/.test(x)));

  console.log('The team, live: photos, timers, when each will be free');
  const R0 = { ...T.DEFAULT_TURN_RULES, on: true };
  const cW = T.cellsOf({ id: 'w1', staffId: 'kim', status: 'servicing', startTime: at(12), endTime: at(12, 45), actualStartTime: at(12, 5), clientName: 'Jo Park', price: 45 }, {}, R0)[0];
  const cD = T.cellsOf({ id: 'd1', staffId: 'kim', status: 'ready_for_checkout', startTime: at(10), endTime: at(10, 45), serviceEndedAt: at(10, 50), completedAt: at(10, 52), revenue: 45 }, {}, R0)[0];
  const cH = T.cellsOf({ id: 'h1', staffId: 'kim', status: 'confirmed', startTime: at(13, 15), endTime: at(14), price: 45 }, {}, R0)[0];
  check('each visit knows when it ends: when it finished, once done; its booked length from when it started; or when it’s booked to',
    cW.endAt === new Date(new Date(at(12, 5)).getTime() + 45 * 60000).toISOString() && cW.startedAt === at(12, 5) && cW.at === at(12) && cD.endAt === at(10, 50) && cH.endAt === at(14) && !cH.startedAt, { w: cW, d: cD.endAt, h: cH.endAt });
  const rowsL = T.sheetOf([{ id: 'kim', name: 'Kim Tran' }, { id: 'vy', name: 'Vy' }, { id: 'pat', name: 'Pat' }, { id: 'linh', name: 'Linh' }], [cW, cD, cH,
    T.cellsOf({ id: 'd2', staffId: 'vy', status: 'completed', startTime: at(11), endTime: at(11, 30), completedAt: at(11, 40), revenue: 30 }, {}, R0)[0]], [], at(12, 20));
  const L = T.liveOf(rowsL, [{ id: 'kim', since: at(9) }, { id: 'vy', since: at(9, 30) }, { id: 'pat', since: at(8) }], { pat: at(12, 10) }, at(12, 20));
  check('each person now: with a client (since it started, until it’s due, who), on a break (since when), free (since their last visit ended or they started), not in; their next booking',
    L.kim.state === 'with' && L.kim.since === at(12, 5) && L.kim.until === cW.endAt && L.kim.client === 'Jo' && L.kim.nextAt === at(13, 15)
    && L.vy.state === 'free' && L.vy.since === at(11, 40) && L.pat.state === 'break' && L.pat.since === at(12, 10) && L.linh.state === 'off', L);
  const TL: any = await import('../../src/components/turns/TurnLive');
  const nowMs = new Date(at(12, 20)).getTime();
  const wWith = TL.liveWords(L.kim, nowMs, 'America/Chicago'); const wOver = TL.liveWords({ ...L.kim, until: at(12, 10) }, nowMs, 'America/Chicago');
  const wFree = TL.liveWords(L.vy, nowMs, 'America/Chicago'); const wBreak = TL.liveWords(L.pat, nowMs, 'America/Chicago');
  check('in words: with whom and for how long, free about when (or running over), free since, on a break for how long; and how far through the service the ring is',
    wWith.state === 'With Jo' && wWith.timer === '15:00' && /^Free about 12:50 PM, booked at 1:15 PM$/.test(wWith.free) && wOver.free.startsWith('Running 10 minutes over') && wOver.tone === 'warn'
    && wFree.free === 'Free since 11:40 AM' && wFree.tone === 'ok' && wBreak.state === 'On a break' && wBreak.timer === '10:00' && TL.elapsed(at(11), nowMs) === '1:20:00'
    && Math.abs(TL.progressOf(L.kim, nowMs) - 15 / 45) < 0.001 && TL.progressOf(L.vy, nowMs) === null, { wWith, wOver, wFree, wBreak });
  await db.doc('tenants/t1/staff/kim').set({ avatarUrl: 'https://cdn.example.com/kim.jpg' }, { merge: true }); await db.doc('tenants/t1/staff/vy').set({ avatarUrl: 'javascript:alert(1)' }, { merge: true });
  const dayLive: any = await S.readTurnDay(db, 't1', '2026-12-12', owner, NOW); const boardLive: any = await S.readTurnBoard(db, 't1', deskV, NOW); const mineLive: any = await S.readMyTurns(db, 't1', kimV, NOW);
  const pastLive: any = await S.readTurnDay(db, 't1', '2026-12-11', owner, NOW);
  check('the screens get each person’s photo (a real web address only), their state now and the server’s clock; the board never says who they’re with; their own day has their own state; a past day has none',
    dayLive.photos.kim === 'https://cdn.example.com/kim.jpg' && !('vy' in dayLive.photos) && typeof dayLive.now === 'string' && Object.keys(dayLive.live).length > 0 && Object.values(dayLive.live).every((x: any) => ['free', 'with', 'break', 'off'].includes(x.state))
    && boardLive.people.every((p: any) => 'photo' in p && 'since' in p && 'until' in p && !('client' in p)) && !JSON.stringify(boardLive).includes('"client"') && typeof boardLive.now === 'string'
    && mineLive.live && ['free', 'with', 'break', 'off'].includes(mineLive.live.state) && JSON.stringify(pastLive.live) === '{}', { photos: dayLive.photos, live: dayLive.live });
  await db.doc('tenants/t1/staff/kim').set({ avatarUrl: FV.delete() }, { merge: true }); await db.doc('tenants/t1/staff/vy').set({ avatarUrl: FV.delete() }, { merge: true });
  const shL = src('src/components/turns/TurnSheet.tsx'); const bdL = src('src/app/(app)/turns/board/page.tsx'); const tlS = src('src/components/turns/TurnLive.tsx');
  check('phones and tablets: a big “next up” card and a card for each person on a phone (the whole chart a tap away), faces with a ring that fills as the service runs and live timers in the chart, people sliding to their new places; the wall board the same; nothing moves for anyone who asked for less motion',
    /role="region" className="cf-hero flex items-center gap-4 rounded-\[24px\] px-4 py-4 md:hidden"/.test(shL) && /d\.rows\.length > 0 && !wide && !chartOnPhone && <div ref=\{cardRef\} role="region"/.test(shL) && /Show the whole chart/.test(shL) && /\(wide \|\| chartOnPhone\) && <div className="overflow-x-auto rounded-2xl"/.test(shL)
    && /<LiveFace name=\{r\.name\} photo=\{photo\(r\.staffId\)\} live=\{l\} size=\{42\}/.test(shL) && /<ServerClock serverNow=\{d\.now\}>/.test(shL) && !/useServerNow\(/.test(shL) && /const Cell = React\.memo\(/.test(shL)
    && /aria-label=\{`\$\{liveLabel\(r\.name, l, d\.zone\) \|\| r\.name\}/.test(shL) && /<span className="tabular-nums" aria-hidden="true">, \{w\.timer\}<\/span>/.test(tlS) && /referrerPolicy="no-referrer" decoding="async"/.test(tlS)
    && /if \(!was\.width \|\| !was\.height \|\| !is\.width \|\| !is\.height\) continue;/.test(tlS) && /Math\.abs\(k - skew\.current\) > 2000/.test(tlS) && /useFlip\(cardRef,/.test(shL) && /useFlip\(nextRef,/.test(shL) && /\.cf-turns \.cf-cell-new,\.cf-turns \.cf-hero\{animation:none\}/.test(shL)
    && /<Face name=\{first\.name\} photo=\{first\.photo\} size=\{112\}/.test(bdL) && /data-flip=\{p\.id\}/.test(bdL) && /W\.freeAbout\(tm\(p\.until\)\)/.test(bdL) && /elapsed\(p\.since, now\)/.test(bdL)
    && /if \(!reduced && typeof \(els\[0\] as any\)\?\.animate === 'function'\)/.test(tlS) && /style=\{reduced \? undefined : \{ transition: 'stroke-dashoffset 1s linear, stroke \.4s' \}\}/.test(tlS)
    && ![shL, bdL, tlS].some((x) => /\buppercase\b|font-black| · |\{\/\*/.test(x)));

  {
    const C = (id: string, staffId: string, at: string, kind: string, addOn = false, givenAt = '') => ({ id, staffId, at, kind, addOn, source: 'walk-in', asked: false, ticket: 0, estimated: false, turns: 1, service: '', client: '', ...(givenAt ? { givenAt } : {}) });
    const rows: any = [
      { staffId: 'linh', name: 'Linh', cells: [C('a', 'linh', '2026-12-12T15:00:00.000Z', 'done'), C('b:linh', 'linh', '2026-12-12T15:40:00.000Z', 'done', true), C('e', 'linh', '2026-12-12T16:10:00.000Z', 'held'), C('f', 'linh', '2026-12-12T19:00:00.000Z', 'held')] },
      { staffId: 'kim', name: 'Kim', cells: [C('b', 'kim', '2026-12-12T15:20:00.000Z', 'done'), C('c', 'kim', '2026-12-12T15:50:00.000Z', 'with', false, '2026-12-12T15:10:00.000Z')] },
    ];
    const o = T.dayOrderOf(rows, '2026-12-12T16:30:00.000Z'); const atClose = T.dayOrderOf(rows, '2026-12-12T16:00:00.000Z');
    const started = T.cellsOf({ id: 'z', staffId: 'linh', status: 'servicing', isWalkIn: true, startTime: '2026-12-12T16:00:00.000Z', serviceStartedAt: '2026-12-12T16:25:00.000Z', serviceId: 'gel' }, prices, R)[0];
    const waiting = T.cellsOf({ id: 'y', staffId: 'linh', status: 'confirmed', startTime: '2026-12-12T16:00:00.000Z', serviceId: 'gel' }, prices, R)[0];
    const sheetO = src('src/components/turns/TurnSheet.tsx'); const printO = src('src/components/turns/TurnPrint.tsx');
    check('each turn on the sheet says whose turn it is (Turn 2 is that person’s second) and its place in the day’s order across the team (#4 is the fourth visit given out today), by when each was given so a number doesn’t move when the service starts; a walk-in handed to someone counts from then, a later booking and a helper’s add-on get no number; a closed day keeps its numbers; the printed day says the same; screen readers hear both',
      o.get('a') === 1 && o.get('c') === 2 && o.get('b') === 3 && o.get('e') === 4 && !o.has('f') && !o.has('b:linh') && o.size === 4
      && atClose.size === 3 && !atClose.has('e') && started?.givenAt === '2026-12-12T16:00:00.000Z' && started?.at === '2026-12-12T16:25:00.000Z' && waiting && !('givenAt' in waiting)
      && /export function dayOrderOf\(rows: TurnRow\[\], now: string = new Date\(\)\.toISOString\(\)\)/.test(src('src/lib/turns.ts'))
      && /const order = React\.useMemo\(\(\) => dayOrderOf\(d\.rows, closedAt \|\| d\.now \|\| undefined\), \[d\.rows, d\.now, closedAt\]\);/.test(sheetO)
      && (sheetO.match(/r\.cells\.map\(\(c, i\) => <Cell key=\{c\.id\} c=\{c\} n=\{i \+ 1\} order=\{order\.get\(c\.id\) \|\| 0\}/g) || []).length === 2
      && /<span>\{n > 0 \? `Turn \$\{n\}` : ''\}<\/span>\{order > 0 && <span className="tabular-nums">#\{order\}<\/span>\}/.test(sheetO)
      && /aria-label=\{`\$\{n \? `Turn \$\{n\}, ` : ''\}\$\{order \? `number \$\{order\} today, ` : ''\}/.test(sheetO) && /min-h-\[92px\] w-\[118px\]/.test(sheetO) && !/min-h-\[78px\]/.test(sheetO)
      && /const order = dayOrderOf\(d\.rows, d\.closed\?\.at \|\| d\.now \|\| undefined\);/.test(printO) && /\{order\.get\(c\.id\) \? ` \(#\$\{order\.get\(c\.id\)\}\)` : ''\}/.test(printO)
      && !/from '@\/components\/turns\/TurnSheet'/.test(printO), [...o.entries()]);
  }

  console.log('Screens');
  const page = src('src/components/turns/TurnsView.tsx'); const sheet = src('src/components/turns/TurnSheet.tsx');
  check('Turns go with Front desk and walk-ins, for a business that takes bookings: opened from the desk’s Tools and found by the search', /kiosk: \{ label: 'Front desk & walk-ins', pages: \['\/walk-in', '\/lobby', '\/turns'\]/.test(src('src/lib/modules.ts'))
    && /pages: \['\/planner', '\/pos'\] \}/.test(src('src/lib/nav.ts')) && /'\/tidy', '\/turns'\] \}/.test(src('src/lib/nav.ts')) && /'\/book', '\/turns'\]/.test(src('src/lib/nav.ts'))
    && /href: '\/turns',\s+icon: ListOrdered,\s+label: 'Turns'/.test(src('src/components/shared/AppSidebar.tsx'))
    && /books && kioskOn && \{ label: 'Turns', icon: 'list'/.test(src('src/components/pos/desk/DeskPOS.tsx')));
  check('the sheet: a row each, a cell each with the ticket (only for who sees money), the turns, when and how it came in; who’s next; asked for by name marked in words', /\{money \? usd\(c\.ticket\) : \(c\.service \|\| 'Visit'\)\}/.test(sheet) && /'Asked for by name'/.test(sheet) && /Next up/.test(sheet) && /sticky left-0/.test(sheet));
  check('managers set the rules and change turns by hand with a reason; refreshed every half minute', /Save the rules/.test(page) && /Save the change/.test(page) && /reason\.trim\(\)\.length < 3/.test(page) && /30000/.test(page));
  check('who manages is the server’s answer (custom manager roles too); times are where the business is', /const canManage = !!d\?\.canManage;/.test(page) && /timeZone: zone/.test(sheet));
  const book = src('src/components/pos/desk/StaffBookSheet.tsx'); const bookRoute = src('src/app/api/appointments/book/route.ts'); const walk = src('src/app/api/walkins/route.ts');
  check('who was asked for is kept: online only when the client chose someone (anyone available, settled on the page, isn’t, nor an assistant’s hold for anyone), the team’s sheet when it says so, a walk-in who asked for someone; the portal puts the tech on the visit',
    /askedForStaffId: requestedStaffId !== 'any' && body\.askedFor === true \? staffId : null/.test(bookRoute)
    && /staffId: finalStaffId, askedFor: selectedStaffId !== 'any' && staffAsked/.test(src('src/components/booking/BookingSheet.tsx'))
    && /setSelectedStaffId\(staffId\); setStaffAsked\(staffId !== 'any'\);/.test(src('src/components/booking/BookingSheet.tsx'))
    && /setStaffAsked\(!!lockedStaffId \|\| initialSlot\.staffAsked === true\)/.test(src('src/components/booking/BookingSheet.tsx'))
    && /staffId, providerAsked: !!providerId, addOnIds/.test(src('src/app/api/agents/[tenantId]/hold/route.ts')) && /staffAsked: agentHold\.providerAsked/.test(src('src/app/(booking)/book/[tenantId]/page.tsx'))
    && /askedFor: \(restDetails as any\)\.askedFor === true/.test(src('src/app/(booking)/book/[tenantId]/page.tsx')) && /askedFor: d\.askedFor === true/.test(src('src/lib/booking/engine-confirm.ts'))
    && /askedForStaffId: seat\.isRequested && seat\.holder \? String\(seat\.holder\.id\) : null/.test(walk)
    && /\.\.\.\(turnsOn && staffId !== 'any' \? \{ askedFor \} : \{\}\)/.test(book) && /Asked for \$\{first\} by name/.test(book) && /min-h-\[44px\] rounded-full px-4/.test(book)
    && /status: 'servicing', actualStartTime: now, staffId: who/.test(src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx')));
  check('house style and dark mode: no shouting labels, no heavy type, no dots between words, no comments in the markup, theme colors, 44px taps',
    ![page, sheet].some((s) => /\buppercase\b|font-black|tracking-widest| · |\{\/\*|hsl\(var\(--(card|muted)\)\)/.test(s)) && /min-h-\[44px\]/.test(page) && /\.dark \.cf-turns/.test(sheet));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();

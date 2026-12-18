// Family calendars (canvas PL-09), the part under the screens: a team, league or school calendar link is read on the
// server on the business's clock, again every hour; a coach moving one practice is the same practice, moved; a held
// plan puts one "Away" block on the team's calendar (nothing else about it), with drive time before and after; and the
// link can't be pointed inside our own network. Plans are yours alone to read; only the server writes them.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/family-calendars.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { parseIcs } from '../../src/lib/event-schedule';
import { isPrivateAddress, normalizeLink, ipv6Bytes } from '../../src/lib/public-fetch';
import { schoolDayOff, holdFor, plansFromRows, diffPlans, awayBlockDoc, awayBlockId, planIdFor, ymdIn, type LifeCalendar } from '../../src/lib/life';
import { addCalendar, updateCalendar, removeCalendar, refreshCalendar, savePerson, removePerson, refreshDue, holdsAllowed, previewCalendar, refreshMine } from '../../src/lib/life-server';

const src = (f: string) => readFileSync(f, 'utf8');
const ICS = (extra = '') => `BEGIN:VCALENDAR
VERSION:2.0
${extra}BEGIN:VEVENT
UID:practice-1
DTSTART;TZID=America/Chicago:20261208T173000
DTEND;TZID=America/Chicago:20261208T183000
RRULE:FREQ=WEEKLY;BYDAY=TU,TH;COUNT=8
SUMMARY:Practice
LOCATION:Lincoln Field
BEGIN:VALARM
TRIGGER:-PT30M
END:VALARM
END:VEVENT
BEGIN:VEVENT
UID:game-7
DTSTART:20261212T230000Z
DTEND:20261213T001500Z
SUMMARY:Game vs Tigers
LOCATION:Riverside Park\\, field 3
END:VEVENT
BEGIN:VEVENT
UID:tourney
DTSTART;VALUE=DATE:20270115
DTEND;VALUE=DATE:20270117
SUMMARY:Winter tournament
END:VEVENT
END:VCALENDAR
`.replace(/\n/g, '\r\n');
const MOVED = `BEGIN:VEVENT
UID:practice-1
RECURRENCE-ID;TZID=America/Chicago:20261210T173000
DTSTART;TZID=America/Chicago:20261210T190000
DTEND;TZID=America/Chicago:20261210T200000
SUMMARY:Practice
LOCATION:Gym B
END:VEVENT
BEGIN:VEVENT
UID:practice-1
RECURRENCE-ID;TZID=America/Chicago:20261215T173000
DTSTART;TZID=America/Chicago:20261215T173000
STATUS:CANCELLED
SUMMARY:Practice
END:VEVENT
`;

(async () => {
  console.log('Reading a calendar on the business’s clock');
  const r = parseIcs(ICS(), { today: '2026-12-05', zone: 'America/Chicago' });
  const game = r.rows.find((x) => x.label === 'Game vs Tigers');
  const prac = r.rows.filter((x) => x.label === 'Practice');
  check('a game at 11 PM UTC is 5 PM in Chicago, wherever the server is', game?.date === '2026-12-12' && game.start === '17:00' && game.end === '18:15' && game.location === 'Riverside Park, field 3', game);
  check('a weekly practice keeps its own clock time, and each date has its own identity', prac.length === 8 && prac.every((x) => x.start === '17:30') && new Set(prac.map((x) => x.key)).size === 8 && prac.every((x) => /^practice-1\|\d+$/.test(String(x.key))));
  check('a two-day tournament is a row a day, each with its own identity', r.rows.filter((x) => x.label === 'Winter tournament').map((x) => x.key).join(',') === 'tourney,tourney|d1');
  const m = parseIcs(ICS(MOVED), { today: '2026-12-05', zone: 'America/Chicago' });
  const p2 = m.rows.filter((x) => x.label === 'Practice');
  const k10 = prac.find((x) => x.date === '2026-12-10')!.key; const moved = p2.find((x) => x.key === k10);
  check('the coach moving one practice is the same practice, moved (not a new one beside the old)', moved?.start === '19:00' && moved.location === 'Gym B' && p2.filter((x) => x.date === '2026-12-10').length === 1, moved);
  check('a practice called off on its own is gone, the rest stay', p2.length === 7 && !p2.some((x) => x.date === '2026-12-15'));
  const wrap = (x: string) => `BEGIN:VCALENDAR\nVERSION:2.0\n${x}END:VCALENDAR\n`;
  const weekly = `BEGIN:VEVENT\nUID:p1\nDTSTART;TZID=America/Chicago:20261208T173000\nDTEND;TZID=America/Chicago:20261208T183000\nRRULE:FREQ=WEEKLY;COUNT=6\nSUMMARY:Practice\nLOCATION:Lincoln Field\nEND:VEVENT\n`;
  const future = `BEGIN:VEVENT\nUID:p1\nRECURRENCE-ID;RANGE=THISANDFUTURE;TZID=America/Chicago:20261222T173000\nDTSTART;TZID=America/Chicago:20261222T180000\nDTEND;TZID=America/Chicago:20261222T193000\nSUMMARY:Practice\nLOCATION:Gym B\nEND:VEVENT\n`;
  const fa = parseIcs(wrap(weekly), { today: '2026-12-05', zone: 'America/Chicago' }).rows; const fb = parseIcs(wrap(future + weekly), { today: '2026-12-05', zone: 'America/Chicago' }).rows;
  check('a change to one date and every one after it moves those dates, keeping each one’s identity', fb.length === 6 && fb.slice(0, 2).every((x) => x.start === '17:30') && fb.slice(2).every((x) => x.start === '18:00' && x.end === '19:30' && x.location === 'Gym B') && JSON.stringify(fa.map((x) => x.key)) === JSON.stringify(fb.map((x) => x.key)));
  const monthly = parseIcs(wrap(`BEGIN:VEVENT\nUID:m1\nDTSTART:20261215T190000Z\nRRULE:FREQ=MONTHLY\nSUMMARY:Parents meeting\nEND:VEVENT\nBEGIN:VEVENT\nUID:m1\nRECURRENCE-ID:20261215T190000Z\nDTSTART:20261216T190000Z\nSUMMARY:Parents meeting\nEND:VEVENT\n`), { today: '2026-12-05', zone: 'America/Chicago' }).rows;
  check('a monthly event whose first date moved shows only the moved one', monthly.length === 1 && monthly[0].date === '2026-12-16');
  const reused = parseIcs(wrap(`BEGIN:VEVENT\nUID:same\nDTSTART:20261212T180000Z\nSUMMARY:Game 1\nEND:VEVENT\nBEGIN:VEVENT\nUID:same\nDTSTART:20261219T180000Z\nSUMMARY:Game 2\nEND:VEVENT\n`), { today: '2026-12-05', zone: 'America/Chicago' }).rows;
  check('a feed that gives two games the same identity keeps both', reused.length === 2 && reused[0].key !== reused[1].key);
  const many = wrap(Array.from({ length: 40 }, (_, i) => `BEGIN:VEVENT\nUID:d${i}\nDTSTART;TZID=America/New_York:20261206T${String(8 + (i % 10)).padStart(2, '0')}0000\nDTEND;TZID=America/New_York:20261206T${String(9 + (i % 10)).padStart(2, '0')}0000\nRRULE:FREQ=DAILY\nSUMMARY:Thing ${i}\nEND:VEVENT\n`).join(''));
  const t0 = Date.now(); parseIcs(many, { today: '2026-12-05', zone: 'America/Chicago' }); const took = Date.now() - t0;
  const es = src('src/lib/event-schedule.ts');
  // (About a quarter second alone; the bound is loose because the full check run reads six at once.)
  check('a big feed reads quickly on the server’s clock: one clock formatter per zone, made once', took < 5000 && /const ZONE_FMT = new Map<string, Intl\.DateTimeFormat>\(\);/.test(es) && /const OFFSET_FMT = new Map<string, Intl\.DateTimeFormat>\(\);/.test(es), took);
  const phone = parseIcs(ICS(), { today: '2026-12-05' });
  check('the phone still reads on its own clock when no zone is given (the New page’s calendar file)', phone.rows.length === r.rows.length);

  console.log('A pasted link can’t reach inside our network');
  check('private, loopback, link-local and metadata addresses are refused', ['10.0.0.5', '127.0.0.1', '169.254.169.254', '172.20.1.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'].every(isPrivateAddress) && !isPrivateAddress('8.8.8.8') && !isPrivateAddress('2606:4700::1111'));
  const ok = normalizeLink('webcal://calendar.example.org/team.ics');
  check('every IPv6 spelling of a private IPv4 address is refused, and public ones aren’t', ['::ffff:7f00:1', '::ffff:127.0.0.1', '::ffff:a9fe:a9fe', '::127.0.0.1', '::ffff:0:7f00:1', 'fec0::1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2001:0:4136:e378::1', '0:0:0:0:0:ffff:7f00:1'].every(isPrivateAddress)
    && !isPrivateAddress('2606:4700:4700::1111') && !isPrivateAddress('2002:808:808::1') && ipv6Bytes('::ffff:127.0.0.1')!.slice(10).join('.') === '255.255.127.0.0.1');
  check('a link written as a number address is refused outright, in any spelling', ['https://[::ffff:127.0.0.1]/', 'https://[::ffff:169.254.169.254]/latest', 'https://[::127.0.0.1]/', 'https://[fec0::1]/', 'https://[2606:4700::1111]/a.ics', 'https://8.8.8.8/a.ics', 'https://2130706433/', 'https://0x7f.1/'].every((u) => !normalizeLink(u).ok));
  check('a webcal link is read over https', ok.ok && ok.url.toString() === 'https://calendar.example.org/team.ics');
  check('plain http, localhost, a private address, a sign-in in the link and odd ports are refused, each with a sentence', ['http://example.org/a.ics', 'https://localhost/a.ics', 'https://10.1.2.3/a.ics', 'https://me:pw@example.org/a.ics', 'https://example.org:8443/a.ics', 'https://intranet/a.ics', 'https://box.internal/a.ics', 'not a link'].every((u) => { const x = normalizeLink(u); return !x.ok && /\.$/.test(x.error); }));
  const pf = src('src/lib/public-fetch.ts');
  check('the address is checked when the connection is made, and each redirect is checked again, with size and time limits', /lookup: guardedLookup/.test(pf) && /isPrivateAddress\(a\.address\)/.test(pf) && /const checked = normalizeLink\(next\.toString\(\)\)/.test(pf) && /MAX_BYTES = 3 \* 1024 \* 1024/.test(pf) && /TIMEOUT_MS = 10000/.test(pf) && /DEADLINE_MS = 15000/.test(pf) && /setTimeout\(\(\) => req\.destroy\(new Error\('timeout'\)\), DEADLINE_MS\)/.test(pf));

  console.log('What a plan does to your time');
  const cal: LifeCalendar = { id: 'c1', name: 'Maya’s soccer', personId: 'maya', kind: 'team', hold: true, driveThere: 25, driveBack: 15, tenantId: 't1', staffId: 'rae', zone: 'America/Chicago', status: 'ok', createdAt: '' };
  const plans = plansFromRows(r.rows, cal, '2026-12-05T12:00:00.000Z');
  const g = plans.find((p) => p.title === 'Game vs Tigers')!;
  check('a held game holds from the drive there to the drive back, and says when to leave', g.holds && g.start === '2026-12-12T23:00:00.000Z' && g.holdStart === '2026-12-12T22:35:00.000Z' && g.holdEnd === '2026-12-13T00:30:00.000Z' && g.leaveBy === '2026-12-12T22:35:00.000Z', g);
  const t = plans.find((p) => p.title === 'Winter tournament')!;
  check('an all-day plan holds the whole day on the business’s clock', t.allDay && t.holdStart === '2027-01-15T06:00:00.000Z' && t.holdEnd === '2027-01-16T05:59:00.000Z', t);
  check('a school calendar holds only days off and early pickups, not picture day', schoolDayOff('No School: Winter Break') && schoolDayOff('Early dismissal 12:30') && schoolDayOff('Teacher In-Service') && !schoolDayOff('Picture day') && !schoolDayOff('Book fair')
    && holdFor({ title: 'Picture day', allDay: true, date: '2026-12-10', start: '', end: '' }, { ...cal, kind: 'school' }).holds === false && holdFor({ title: 'No school', allDay: true, date: '2026-12-10', start: '', end: '' }, { ...cal, kind: 'school' }).holds === true);
  check('a calendar that doesn’t hold time holds nothing', holdFor(g, { ...cal, hold: false }).holds === false);
  const away = awayBlockDoc(g, cal, { uid: 'u1', nowIso: 'now' })!;
  check('your team sees “Away”, from leaving to getting back, and nothing else about it', away.title === 'Away' && away.type === 'blocked' && away.blockType === 'personal' && away.startTime === g.holdStart && away.endTime === g.holdEnd && away.notes === '' && away.location === ''
    && JSON.stringify(away.staffIds) === '["rae"]' && !JSON.stringify(away).includes('Tigers') && !JSON.stringify(away).includes('Riverside') && !JSON.stringify(away).includes('maya') && away.id === awayBlockId('u1', g.id) && !('blockReason' in away));
  const fresh2 = plansFromRows(m.rows, cal, '2026-12-06T12:00:00.000Z');
  const d = diffPlans(plans, fresh2, { today: '2026-12-06', nowIso: '2026-12-06T12:00:00.000Z' });
  check('reading it again: the moved practice changes (with what it was), the called-off one goes, nothing else is touched', d.moved.length === 1 && d.moved[0].was.location === 'Lincoln Field' && d.moved[0].plan.location === 'Gym B' && d.put.length === 1 && d.remove.length === 1 && d.put[0].changed?.was.start === d.moved[0].was.start);
  const past = { ...plans[0], date: '2026-11-01', id: 'old' }; const recent = { ...plans[0], date: '2026-12-01', id: 'recent' };
  const d2 = diffPlans([past, recent], [], { today: '2026-12-06', nowIso: '' });
  check('past plans stay for two weeks, then go', d2.remove.join(',') === 'old');
  check('the same game always gets the same id', planIdFor('c1', { date: '2026-12-12', label: 'x', key: 'game-7' }) === planIdFor('c1', { date: '2026-12-19', label: 'y', key: 'game-7' }) && planIdFor('c1', { date: '2026-12-12', label: 'x' }) !== planIdFor('c2', { date: '2026-12-12', label: 'x' }));
  check('the day on a clock', ymdIn(new Date('2026-12-06T03:00:00Z'), 'America/Chicago') === '2026-12-05');

  console.log('On the server: adding, reading again, changing, removing');
  const db = makeDb(); const now = new Date('2026-12-05T18:00:00Z');
  await db.doc('tenants/t1').set({ name: 'Studio', timezone: 'America/Chicago', userId: 'u1' });
  await db.doc('tenants/t1/staff/rae').set({ name: 'Rae', role: 'owner' });
  await db.doc('tenants/t1/staff/lee').set({ name: 'Lee', role: 'staff', userId: 'u2' });
  await db.doc('tenants/t1/appointments/a1').set({ staffId: 'rae', status: 'booked', startTime: '2026-12-12T22:00:00.000Z', endTime: '2026-12-12T23:00:00.000Z' });
  const owner = { staffId: 'rae', name: 'Rae', role: 'owner', isManager: true, isOwner: true, portal: false } as any;
  const feed = { text: ICS() };
  const fetchText = async () => ({ ok: true as const, text: feed.text, finalUrl: 'https://calendar.example.org/team.ics' });
  const person = await savePerson(db, 'u1', { name: 'Maya', tone: 'green' }, { newId: () => 'maya' });
  check('you can add the people in your life', person.ok && (await db.doc('users/u1/lifePeople/maya').get()).data().name === 'Maya');
  const bad = await addCalendar(db, 'u1', 't1', owner, { name: 'Soccer', personId: 'maya', url: 'x' }, { now, fetchText: async () => ({ ok: false as const, error: 'That doesn’t look like a link.' }) });
  check('a link that can’t be read is said straight away, and nothing is kept', !bad.ok && (await db.collection('users/u1/lifeCalendars').get()).size === 0);
  const notCal = await addCalendar(db, 'u1', 't1', owner, { name: 'Soccer', personId: 'maya', url: 'x' }, { now, fetchText: async () => ({ ok: true as const, text: '<html>sign in</html>', finalUrl: 'x' }) });
  check('a page that isn’t a calendar is said too', !notCal.ok && /isn’t a calendar/.test(notCal.error));
  const add = await addCalendar(db, 'u1', 't1', owner, { name: 'Maya’s soccer', personId: 'maya', kind: 'team', hold: true, driveThere: 25, driveBack: 15, url: 'webcal://calendar.example.org/team.ics' }, { now, fetchText, newId: () => 'c1' });
  const planDocs = (await db.collection('users/u1/lifePlans').get()).docs.map((x: any) => x.data());
  const blocks = (await db.collection('tenants/t1/events').get()).docs.map((x: any) => x.data());
  check('adding a calendar reads it at once: its plans under your account, one Away block per held plan', add.ok && add.found === 11 && planDocs.length === 11 && blocks.length === 11 && blocks.every((b: any) => b.title === 'Away' && b.lifeOwner === 'u1'), add);
  check('it says how many held plans run into visits already booked (they stay booked)', add.ok && add.overlaps === 1);
  const link = (await db.doc('tenants/t1/private/lifeLink_c1').get()).data(); const calDoc = (await db.doc('users/u1/lifeCalendars/c1').get()).data();
  check('the link itself is kept server only, never on the calendar you read', link.url === 'https://calendar.example.org/team.ics' && link.uid === 'u1' && !JSON.stringify(calDoc).includes('example.org') && calDoc.zone === 'America/Chicago' && calDoc.status === 'ok');
  feed.text = ICS(MOVED);
  const again = await refreshCalendar(db, 'u1', 'c1', { now: new Date('2026-12-05T18:01:00Z'), fetchText });
  check('a second read within two minutes is skipped (a refresh tapped twice reads once)', again.ok && again.added === 0 && again.moved.length === 0);
  const later = await refreshCalendar(db, 'u1', 'c1', { now: new Date('2026-12-05T19:30:00Z'), fetchText });
  const movedPlan = (await db.collection('users/u1/lifePlans').get()).docs.map((x: any) => x.data()).find((p: any) => p.location === 'Gym B');
  const movedBlock = movedPlan && (await db.doc(`tenants/t1/events/${awayBlockId('u1', movedPlan.id)}`).get()).data();
  check('reading it later: the moved practice and its Away block move together; the called-off one and its block go', later.ok && later.moved.length === 1 && movedPlan?.changed?.was.location === 'Lincoln Field' && movedBlock?.startTime === movedPlan.holdStart
    && (await db.collection('users/u1/lifePlans').get()).size === 10 && (await db.collection('tenants/t1/events').get()).size === 10, later);
  const up = await updateCalendar(db, 'u1', owner, 'c1', { driveThere: 40 });
  const g2 = (await db.collection('users/u1/lifePlans').get()).docs.map((x: any) => x.data()).find((p: any) => p.title === 'Game vs Tigers');
  check('changing the drive time moves every hold without reading the link again', up.ok && g2.holdStart === '2026-12-12T22:20:00.000Z' && (await db.doc(`tenants/t1/events/${awayBlockId('u1', g2.id)}`).get()).data().startTime === '2026-12-12T22:20:00.000Z');
  await updateCalendar(db, 'u1', owner, 'c1', { hold: false });
  check('turning holding off takes every Away block away; the plans stay', (await db.collection('tenants/t1/events').get()).size === 0 && (await db.collection('users/u1/lifePlans').get()).size === 10);
  await updateCalendar(db, 'u1', owner, 'c1', { hold: true });
  const rp = await removePerson(db, 'u1', owner, 'maya');
  check('removing a person keeps their calendar, as yours', rp.ok && (await db.doc('users/u1/lifeCalendars/c1').get()).data().personId === 'me' && !(await db.doc('users/u1/lifePeople/maya').get()).exists);
  await removeCalendar(db, 'u1', 'c1');
  check('removing a calendar takes its plans, its Away blocks and its link', (await db.collection('users/u1/lifePlans').get()).size === 0 && (await db.collection('tenants/t1/events').get()).size === 0 && !(await db.doc('tenants/t1/private/lifeLink_c1').get()).exists && !(await db.doc('users/u1/lifeCalendars/c1').get()).exists);

  console.log('Still on the team, still allowed');
  {
    const db2 = makeDb(); const T2 = 'tenants/t2';
    await db2.doc(T2).set({ name: 'B', timezone: 'America/Chicago', userId: 'boss' });
    await db2.doc(`${T2}/staff/s9`).set({ name: 'Sky', role: 'manager', userId: 'u9' });
    const sky = { staffId: 's9', name: 'Sky', role: 'manager', isManager: true, isOwner: false, portal: false } as any;
    const a2 = await addCalendar(db2, 'u9', 't2', sky, { name: 'Soccer', url: 'x', hold: true }, { now, fetchText, newId: () => 'c9' });
    const held = (await db2.collection(`${T2}/events`).get()).size;
    await db2.doc(`${T2}/staff/s9`).set({ name: 'Sky', role: 'staff', userId: 'u9' });
    const r2 = await refreshCalendar(db2, 'u9', 'c9', { now: new Date('2026-12-05T21:00:00Z'), fetchText });
    check('a business that starts asking for a yes on personal time stops the holds at the next read; the plans stay', a2.ok && held > 0 && r2.ok && (await db2.collection(`${T2}/events`).get()).size === 0 && (await db2.doc('users/u9/lifeCalendars/c9').get()).data().hold === false && (await db2.collection('users/u9/lifePlans').get()).size > 0);
    await db2.doc(`${T2}/staff/s9`).set({ name: 'Sky', role: 'manager', userId: 'u9' });
    await updateCalendar(db2, 'u9', sky, 'c9', { hold: true });
    const back = (await db2.collection(`${T2}/events`).get()).size;
    await db2.doc(`${T2}/staff/s9`).set({ name: 'Sky', role: 'manager', userId: 'u9', archived: true });
    const r3 = await refreshCalendar(db2, 'u9', 'c9', { now: new Date('2026-12-05T23:00:00Z'), fetchText });
    const c9 = (await db2.doc('users/u9/lifeCalendars/c9').get()).data();
    check('someone who left the team stops holding time there at once, and is told why', back > 0 && !r3.ok && (await db2.collection(`${T2}/events`).get()).size === 0 && c9.hold === false && c9.status === 'error' && /no longer on this business’s team/.test(c9.lastError));
    check('only the calendar’s own ids are accepted', !(await refreshCalendar(db2, 'u9', '../x')).ok && !(await updateCalendar(db2, 'u9', sky, 'a/b', {})).ok);
  }

  console.log('Following the business’s rules for personal time');
  const lee = { staffId: 'lee', name: 'Lee', role: 'staff', isManager: false, isOwner: false, portal: false } as any;
  check('owners, managers and people who run their own book hold time; a team member hold time unless personal time needs a yes', holdsAllowed({}, owner, {}) && !holdsAllowed({}, lee, {}) && holdsAllowed({}, lee, { employmentModel: 'renter' }) && holdsAllowed({ blockPolicy: { personal: { permission: 'free' } } }, lee, {}));
  const leeAdd = await addCalendar(db, 'u2', 't1', lee, { name: 'Swim', url: 'x', hold: true }, { now, fetchText, newId: () => 'c2' });
  check('where personal time needs a yes, the plans show but hold nothing (no request for every game)', leeAdd.ok && leeAdd.holdsAllowed === false && (await db.doc('users/u2/lifeCalendars/c2').get()).data().hold === false && (await db.collection('tenants/t1/events').get()).size === 0);
  const due = await refreshDue(db, { now: new Date('2026-12-05T20:30:00Z'), fetchText });
  check('the hourly job reads each calendar not read in the last hour', due.read === 1 && due.failed === 0);
  const ls = src('src/lib/life-server.ts');
  check('the hourly job reads the longest-unread first, five at a time, stops starting new ones before its time is up, and one failure doesn’t stop the rest', /\.sort\(\(a: any, b: any\) => \(a\.last < b\.last \? -1/.test(ls) && /await pool\(due, 5, Date\.now\(\) \+ \(o\.budgetMs \?\? 200000\)/.test(ls) && /\} catch \{ failed\+\+; \}/.test(ls)
    && /export const maxDuration = 300;/.test(src('src/app/api/cron/family-calendars/route.ts')));
  const flaky = makeDb(); await flaky.doc('users/z/lifeCalendars/a').set({ name: 'A', tenantId: 'nope', staffId: 's', zone: 'UTC', status: 'ok' }); await flaky.doc('users/z/lifeCalendars/b').set({ name: 'B', tenantId: 'nope', staffId: 's', zone: 'UTC', status: 'ok' });
  const fd = await refreshDue(flaky, { now, fetchText: async () => { throw new Error('boom'); } });
  check('a calendar that throws is counted and the job carries on', fd.failed === 2 && fd.read === 0);
  check('overlaps are counted only when a calendar is added, over the next two months', /checkOverlaps: true/.test(ls) && /const overlaps = o\.checkOverlaps \? await countOverlaps/.test(ls) && /where\('startTime', '>=', from\)\.where\('startTime', '<', to\)/.test(ls) && !/where\('staffId', '==', cal\.staffId\)/.test(ls));
  const pv = await previewCalendar(db, 't1', owner, 'x', { now, fetchText: async () => ({ ok: true as const, text: ICS().replace('VERSION:2.0', 'VERSION:2.0\r\nX-WR-CALNAME:Maya U10\\, Blue'), finalUrl: 'x' }) });
  check('checking a link keeps nothing and says what it found, from when to when, and its name', pv.ok && pv.found === 11 && pv.first === '2026-12-08' && pv.last === '2027-01-16' && pv.name === 'Maya U10, Blue' && pv.holdsAllowed === true, pv);
  const mine = await refreshMine(db, 'u2', { fetchText });
  check('reading all of yours at once reads each', mine.ok && mine.read === 1);

  console.log('Who can read it');
  const rules = src('firestore.rules'); const route = src('src/app/api/life/route.ts'); const vercel = JSON.parse(src('vercel.json'));
  check('people, calendars and plans: yours alone to read, written only by the server', /match \/users\/\{userId\}\/\{lifeCol\}\/\{docId\} \{\n\s+allow read: if isSignedIn\(\) && request\.auth\.uid == userId && lifeCol in \['lifePeople', 'lifeCalendars', 'lifePlans', 'lifeNotes', 'lifeSettings', 'lifeSpend', 'lifeBills'\];\n\s+allow write: if false;/.test(rules));
  check('the team’s shared sign-in can’t keep family plans, and reading links is limited per person', /if \(who\.actor\.portal\) return NextResponse\.json\(\{ ok: false, error: 'Family calendars need your own sign-in/.test(route) && /limitByKey\('life_read', uid/.test(route));
  check('the hourly job is scheduled and guarded', vercel.crons.some((c: any) => c.path === '/api/cron/family-calendars' && c.schedule === '20 * * * *') && /process\.env\.CRON_SECRET/.test(src('src/app/api/cron/family-calendars/route.ts')));
  check('no capitals, dots or dashes in what people read', ![src('src/lib/life.ts'), src('src/lib/life-server.ts'), route, pf].some((f) => /error: '[^']*( · | — )[^']*'/.test(f)));

  console.log('On the planner');
  const card = src('src/components/planner/EventCard.tsx'); const list = src('src/components/planner/DayList.tsx'); const page = src('src/app/(app)/planner/page.tsx');
  const sheet = src('src/components/planner/FamilySheet.tsx'); const plan = src('src/components/planner/FamilyPlanCard.tsx'); const grid = src('src/components/planner/DayTimeline.tsx'); const agenda = src('src/components/planner/AgendaView.tsx');
  check('your team sees Away and when you’re back, and can’t change it (it follows your calendar)', /const family = \(event as any\)\.source === 'family_calendar';/.test(card) && /family \? \(\(event as any\)\.soft \? `\$\{backAt\}, still bookable` : backAt\) : 'Nobody can book this'/.test(card) && /\{!family && <SheetFooter/.test(card)
    && /x\.source === 'family_calendar' \? \(x\.allDay \? 'Away all day' : `Back at/.test(list) && /const inert = x\.itemType === 'block' \|\| x\.source === 'family_calendar'/.test(list) && /x\.source !== 'family_calendar'\) \{ setSelectedEvent/.test(page));
  check('you see your own plan in your column instead of the Away block', /if \(\(e as any\)\.lifeOwner && \(e as any\)\.lifeOwner === currentUser\?\.uid\) return;/.test(page) && /itemType: 'life', staffId: myStaffId/.test(page) && /collection\(firestore, `users\/\$\{currentUser\.uid\}\/lifePlans`\), where\('date', '>=', lifeFrom\)/.test(page));
  check('on the grid: drive time, then Leave by, then the plan in green; all day, a band at the top', /if \(item\.itemType === 'life'\)/.test(grid) && /<FamilyPlanBlock/.test(grid) && /Drive, \$\{drive\} minutes/.test(plan) && /Leave by \{t\(item\.leaveBy\)\}/.test(plan));
  check('its page says what your team sees, and what the calendar changed', /Your team sees Away from \$\{t\(item\.holdStart\)\} to \$\{t\(item\.holdEnd\)\}/.test(plan) && /The calendar changed this\. It was/.test(plan) && /This shows on your planner only\. It doesn’t hold your booking time\./.test(plan));
  check('the phone list shows family in green, and held family time and planner blocks aren’t offered as open', /if \(x\.itemType === 'life'\)/.test(list) && /x\.itemType === 'life' && x\.holds && x\.staffId === s\.id/.test(agenda) && /x\.itemType === 'event' && \['blocked', 'business', 'personal'\]\.includes\(x\.type\) && x\.status !== 'pending'/.test(agenda) && /\(x\.staffIds \|\| \[\]\)\.includes\('all'\)/.test(agenda));
  check('someone on two teams sees their family plans in both, but only the business they linked it from holds the time', /const elsewhere = !!p\.tenantId && p\.tenantId !== tenantId;/.test(page) && /\.\.\.\(elsewhere \? \{ holds: false, elsewhere: true \} : \{\}\)/.test(page)
    && /It holds your time in the business you linked it from\. Here it shows on your planner only\./.test(plan) && plans.every((p) => p.tenantId === 't1'));
  check('Family is in More, on the phone and the computer', (page.match(/\['Family', \(\) => openFamily\(\)\]/g) || []).length === 2 && /<FamilySheet open=\{familyOpen\}/.test(page));
  check('linking: check the link first (it says what it found), then whose, what kind, holding and drive time; private by default', /action: 'calendar\.preview'/.test(sheet) && /Found \{preview\.found\}/.test(sheet) && /It keeps itself up to date: when the coach changes a time, it changes here\./.test(sheet)
    && /role="radiogroup" aria-label="Your time"/.test(sheet) && /\[\['hold', 'Hold my time'\], \['soft', 'Show my team'\], \['mine', 'Just for me'\]\]/.test(sheet) && /label="Drive there"/.test(sheet) && /Private by default\. Your team sees “Away” and when you’re back\. Clients just see fewer times\. Only you see what it is\./.test(sheet));
  check('where personal time needs a yes, holding isn’t offered and it says so (showing the team is, since it holds nothing)', /disabled=\{t === 'hold' && !holdsAllowed\}/.test(sheet) && /Your business asks for a yes on personal time, so holding it isn’t offered here\./.test(sheet) && /if \(r\.ok && r\.holdsAllowed === false\) setTreat\('soft'\);/.test(sheet));
  check('removing asks first, and says what happens', /Its plans come off your planner, and the time they held opens back up for booking\./.test(sheet) && /calendars stay`\}, as yours\. Nothing is lost\./.test(sheet));
  check('the reminders shown are the ones built (lib/life-reminders), and they say they come only to your phone', /label="Morning note"/.test(sheet) && /label="The night before"/.test(sheet) && /label="Time to go"/.test(sheet) && /label="When plans change"/.test(sheet)
    && /They come only to the phones you choose here, never to your team, and your quiet hours apply\./.test(sheet) && /action: 'reminders\.save'/.test(sheet));
  check('what to bring is kept on each calendar, for the night-before note', /label htmlFor="life-bring">What to bring each time/.test(sheet.replace(/<Label /g, '<label ')) || /What to bring each time/.test(sheet));
  const ui = [sheet, plan].join('\n').replace(/^\s*\/\/.*$/gm, '');
  check('the words: no capitals classes, black weight, dots, dashes, “min” or emojis', !/uppercase|font-black| · | — |(?<!Math\.)\bmin\b(?!-)|✓/.test(ui) && !/[\u{1F300}-\u{1FAFF}]/u.test(ui));
  check('the taps are at least 44 pixels', !/\bh-(8|9|10)\b|min-h-(8|9|10)\b/.test(ui));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

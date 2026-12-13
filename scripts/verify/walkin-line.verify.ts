// scripts/verify/walkin-line.verify.ts — ONE LINE FOR WALK-INS, UNDERNEATH (WK-03, round W2a).
// - One line the server keeps and every screen reads: anyone called with no answer (held) first, then arrival order, a
//   party together at its first guest's arrival, each guest in their own place.
// - One rule for who's next: by turns when they're on; otherwise whoever has waited longest since their last walk-in
//   (an asked-for visit isn't the house giving a turn). One tie-break everywhere: the id.
// - One word for "with a client": every screen writes 'servicing'; 'in_service' is still read.
// - The server, the desk (assign next, its suggestions, the line, the team panel), the staff app and the lobby read it
//   from lib/walkin-line rather than each keeping their own copy.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-line.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const L = await import('../../src/lib/walkin-line');
  const T = await import('../../src/lib/turns');
  const at = (h: number, m = 0) => `2026-12-11T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;

  console.log('Who’s in line, and who’s with a client');
  check('in line: waiting, called, here, held; no status reads as waiting', ['waiting', 'notified', 'arrived', 'held', undefined, ''].every(L.isOpenWalkIn)
    && !['servicing', 'in_service', 'completed', 'cancelled', 'no_show'].some(L.isOpenWalkIn));
  check('with a client: both words read, one written', L.isWorkingWalkIn('servicing') && L.isWorkingWalkIn('in_service') && !L.isWorkingWalkIn('waiting') && !L.isWorkingWalkIn(undefined)
    && L.WALKIN_STARTED === 'servicing');
  check('times from text, numbers, dates and stored timestamps', L.msOf(at(12)) === Date.parse(at(12)) && L.msOf(5) === 5 && L.msOf(new Date(at(12))) === Date.parse(at(12))
    && L.msOf({ seconds: 10 }) === 10000 && L.msOf({ toDate: () => new Date(at(12)) }) === Date.parse(at(12)) && L.msOf('nope') === 0 && L.msOf(null) === 0);

  console.log('The line');
  const rows = [
    { id: 'ana', status: 'waiting', checkInTime: at(12, 10) },
    { id: 'mai', status: 'waiting', checkInTime: at(12, 5), groupId: 'g1', groupIndex: 0 },
    { id: 'rosa', status: 'arrived', checkInTime: at(12, 1) },
    { id: 'kim', status: 'held', checkInTime: at(12, 20) },
    { id: 'tam', status: 'waiting', checkInTime: at(12, 12), groupId: 'g1', groupIndex: 1 },
    { id: 'jo', status: 'notified', checkInTime: at(12, 7) },
  ];
  const order = L.lineOrder(rows).map((r) => r.id).join();
  check('held first, then arrival; the party together at its first guest’s arrival, in seat order', order === 'kim,rosa,mai,tam,jo,ana', order);
  check('…no matter the order rows come in', L.lineOrder([...rows].reverse()).map((r) => r.id).join() === order);
  check('…a party guest who’s held goes first on their own; the rest keep the party’s place',
    L.lineOrder([{ id: 'a', checkInTime: at(12), groupId: 'g', groupIndex: 0, status: 'held' }, { id: 'b', checkInTime: at(12), groupId: 'g', groupIndex: 1 }, { id: 'c', checkInTime: at(11, 59) }]).map((r) => r.id).join() === 'a,c,b');
  check('…ties by arrival break by id', L.lineOrder([{ id: 'b', checkInTime: at(12) }, { id: 'a', checkInTime: at(12) }]).map((r) => r.id).join() === 'a,b');
  check('…wrapped rows (the desk’s guests) read through a getter', L.lineOrder(rows.map((w) => ({ key: w.id, walkIn: w })), (g) => g.walkIn).map((g) => g.key).join() === order);
  check('…arrival falls back to when the row was made', L.lineOrder([{ id: 'x', createdAt: at(13) }, { id: 'y', createdAt: at(12) }]).map((r) => r.id).join() === 'y,x');

  console.log('Who’s next');
  const vy = { id: 'vy', lastWalkInCompletedAt: at(11) }, kim = { id: 'kim', lastWalkInCompletedAt: at(10) }, thu = { id: 'thu' }, linh = { id: 'linh', lastWalkInCompletedAt: at(9) };
  const team = [vy, kim, thu, linh];
  const today = [{ id: 'w1', staffId: 'linh', status: 'servicing', serviceStartTime: at(12, 30) }, { id: 'w2', staffId: 'kim', isRequested: true, status: 'servicing', serviceStartTime: at(12, 40) }];
  check('turns off: never given one first, then longest since their last walk-in', [...team].sort(L.nextOrder()).map((p) => p.id).join() === 'thu,linh,kim,vy');
  check('…today’s rows count: a walk-in just given to Linh puts her last; an asked-for one doesn’t move Kim', [...team].sort(L.nextOrder({ rows: today })).map((p) => p.id).join() === 'thu,kim,vy,linh');
  check('…the last given is the later of their last finished and today’s rows', L.lastGivenMs(linh, today) === Date.parse(at(12, 30)) && L.lastGivenMs(kim, today) === Date.parse(at(10)) && L.lastGivenMs(thu) === 0
    && L.lastGivenMs({ id: '' }, [{ staffId: '', serviceStartTime: at(12) }]) === 0);
  check('…one tie-break: the id', [{ id: 'b' }, { id: 'a' }].sort(L.nextOrder()).map((p) => p.id).join() === 'a,b');
  const standing = { vy: { turns: 1, lastAt: at(11), since: at(9) }, kim: { turns: 2, lastAt: at(10), since: at(9) }, linh: { turns: 1, lastAt: at(10, 30), since: at(9) } };
  const ranks = T.ranksOf(standing, ['vy', 'kim', 'linh']);
  check('turns on: by turns (the same ranks every screen reads), anyone not in them after, by their last walk-in',
    [...team, { id: 'bea' }].sort(L.nextOrder({ ranks, rows: today })).map((p) => p.id).join() === 'linh,vy,kim,bea,thu', [...team, { id: 'bea' }].sort(L.nextOrder({ ranks, rows: today })).map((p) => p.id));
  check('…empty or missing ranks read as turns off', [...team].sort(L.nextOrder({ ranks: {} })).map((p) => p.id).join() === 'thu,linh,kim,vy' && [...team].sort(L.nextOrder({ ranks: null })).map((p) => p.id).join() === 'thu,linh,kim,vy');

  console.log('Every screen reads it');
  const walkR = src('src/app/api/walkins/route.ts');
  check('the server: the line, who’s in it and who’s next come from lib/walkin-line; by turns, only people working now, as the desk offers', ['atWorkToday', 'isOpenWalkIn', 'isWorkingWalkIn', 'lineOrder', 'nextOrder'].every((n) => new RegExp(`import \\{[^}]*\\b${n}\\b[^}]*\\} from '@/lib/walkin-line';`).test(walkR))
    && /const isOpenRow = isOpenWalkIn;/.test(walkR) && /const isWorking = isWorkingWalkIn;/.test(walkR)
    && /const queue = lineOrder\(rows\.filter\(\(r: any\) => isOpenRow\(r\.status\)\)\);/.test(walkR)
    && /const ranks = turns \? ranksOf\(turns\.standing, turns\.working\) : null;\n  const on = turns \? new Set\(turns\.working\) : null;\n  return providers\.filter\(\(p: any\) => !busyIds\.has\(String\(p\.id\)\) && \(!on \|\| on\.has\(String\(p\.id\)\)\)\)\.sort\(nextOrder\(\{ ranks, rows \}\)\);/.test(walkR)
    && (walkR.match(/rotate\(providers, rows, busyIds, await todayTurns\(db, tenantId, tenant\)\)/g) || []).length === 1 && /const free = rotate\(providers, rows, busyIds, turnsToday\);/.test(walkR)
    && /const l = await turnLine\(db, tenantId, tenant, ymdIn\(new Date\(\), zoneOf\(tenant\)\)\); return l \? \{ standing: l\.standing, working: l\.working \} : null;/.test(walkR)
    && /working: t\.working\.map\(\(w\) => w\.id\), next:/.test(src('src/lib/turns-server.ts'))
    && !/OPEN_STATUSES|WORKING_STATUSES|turnKey|byTurns/.test(walkR));
  check('…a guest who taps twice is told their place in the same line', /const at = queue\.findIndex\(\(q: any\) => String\(q\.id\) === String\(dupe\.id\)\);\n    const ahead = at >= 0 \? queue\.slice\(0, at\)/.test(walkR));
  check('…the lobby feed carries each guest’s seat in their party (a number, nothing personal)', /groupIndex: Number\.isFinite\(Number\(r\.groupIndex\)\) \? Number\(r\.groupIndex\) : null,/.test(walkR));
  const eng = src('src/components/pos/usePosEngine.tsx');
  check('the desk’s assign next: the line in the server’s order and the one rule for who, with no other order to pick',
    /const waitingQueue = lineOrder\(\[\.\.\.walkIns\]\.filter\(w => w\.status === 'waiting'\)\);/.test(eng)
    && /const byNext = nextOrder\(\{ ranks: turnStanding, rows: walkIns \}\);\n      const selected = \[\.\.\.qualified\]\.sort\(byNext\)\[0\];/.test(eng) && /const mSelected = \[\.\.\.mPool\]\.sort\(byNext\)\[0\];/.test(eng)
    && !/overrideRank|lastServedTimestamp\)|turnOrder \?\?|turnOrder \|\|/.test(eng));
  const desk = src('src/components/pos/desk/DeskPOS.tsx');
  check('the desk’s rotation and its line', /\.sort\(nextOrder\(\{ ranks: e\.turnStanding, rows: e\.walkIns \|\| \[\] \}\)\);/.test(desk) && !/assignmentMode|turnOrder/.test(desk)
    && /const walkQueue = lineOrder\(active\.filter\(\(g\) => g\.kind === 'walkin' && g\.stage === 'waiting'\), \(g\) => g\.walkIn\);/.test(desk)
    && /e\.turnStanding\[String\(s\.id\)\]\?\.working === true/.test(desk) && !/lastServedTimestamp|byRank\(/.test(desk));
  const team2 = src('src/components/pos/TeamStatus.tsx');
  check('the team panel’s next up, with today’s rows; it says the rule in plain words and offers no other order (the old one only reached that one tab, until a reload)',
    /\.sort\(nextOrder\(\{ ranks: turnStanding, rows: walkIns \|\| \[\] \}\)\);/.test(team2)
    && /walkIns=\{__engine\.walkIns \|\| \[\]\}/.test(src('src/app/(app)/pos/page.tsx')) && /'Next up is whoever’s waited longest since their last walk-in'/.test(team2) && /assignmentMode="fair_play"/.test(team2)
    && /\(turnStanding \? enrichedStaff\.filter\(s => turnStanding\[String\(s\.id\)\]\?\.working === true\) : activeStaff\)\n\s+\.filter\(s => !s\.onBreak && s\.status !== 'busy' && \(s as any\)\.acceptingWalkIns !== false\)/.test(team2)
    && !/FAIR PLAY|ORDERED LIST|lastServedTimestamp|<Select|onAssignmentModeChange as any/.test(team2));
  check('the assign dialog', /\.sort\(nextOrder\(\)\);/.test(src('src/components/pos/AssignStaffDialog.tsx')) && !/lastWalkInCompletedAt\n?\s*\?/.test(src('src/components/pos/AssignStaffDialog.tsx')));
  const portal = src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('the staff app: the same line (held included), the same who’s next from the same people, and it writes ‘servicing’',
    ['WALKIN_OPEN', 'WALKIN_WORKING', 'WALKIN_STARTED', 'atWorkToday', 'isWorkingWalkIn', 'lineOrder', 'nextOrder'].every((n) => new RegExp(`import \\{[^}]*\\b${n}\\b[^}]*\\} from '@/lib/walkin-line';`).test(portal))
    && /const WALKIN_ACTIVE: string\[\] = \[\.\.\.WALKIN_OPEN, \.\.\.WALKIN_WORKING\];/.test(portal) && /where\('status','in',WALKIN_ACTIVE\)/.test(portal)
    && /const queue = useMemo\(\(\) => lineOrder<any>\(/.test(portal) && /\.sort\(nextOrder\(\{ ranks: standing, rows: givenRows \|\| allWalkIns \|\| \[\] \}\)\);/.test(portal)
    && /where\('checkInTime','>=',walkInsSince\)/.test(portal)
    && /\.filter\(\(t: any\) => t\.acceptingWalkIns !== false && \(standing \? standing\[String\(t\.id\)\]\?\.working === true : \(atWork as Set<string> \| undefined\)\?\.has\(String\(t\.id\)\) === true\)\)/.test(portal)
    && /const walkInsAtWork = useMemo\(\(\) => atWorkToday\(\(allStaff as any\[\]\) \|\| \[\], allShiftsRaw \|\| \[\], \{ day: bizKey\(\), tz: bizTz \|\| null, now: atWorkMinute \* 60000,/.test(portal)
    && (portal.match(/atWork=\{walkInsAtWork\}/g) || []).length === 2 && (portal.match(/givenRows=\{givenWalkIns\}/g) || []).length === 2
    && /status: WALKIN_STARTED, serviceStartTime: now,/.test(portal) && !/status: 'in_service'/.test(portal) && /Called, no answer/.test(portal) && /color: 'var\(--warn-ink\)'/.test(portal));
  const lobby = src('src/app/lobby/[tenantId]/page.tsx');
  check('the lobby: held included, in the server’s order', /const queue = lineOrder\(live\.filter\(r=>isOpenWalkIn\(r\?\.status\)\)\);/.test(lobby) && /const working = live\.filter\(r=>isWorkingWalkIn\(r\?\.status\)\);/.test(lobby)
    && !/OPEN_STATUSES|WORKING_STATUSES/.test(lobby));
  check('…its numbers are each guest’s place in that line, called guests included, as the kiosk quoted and the server’s board shows',
    /for \(let idx = 0; idx < queue\.length; idx\+\+\) \{ const r = queue\[idx\];/.test(lobby) && /position: idx \+ 1,/.test(lobby) && !/position: openSeq/.test(lobby) && /position: i \+ 1,/.test(walkR)
    && /nextRank: waitingNow \? \+\+upNext : 0,/.test(lobby) && !/Number\(q\.position\)(<=2|===1|===2)/.test(lobby));
  check('the desk shows called-with-no-answer guests in their place, tagged, with what to do', /if \(!\(isOpenWalkIn\(st\) \|\| isWorkingWalkIn\(st\)\) \|\| \(mirror && !queued\(mirror\)\)\) continue;/.test(desk)
    && /walkIn: w, held: st === 'held',/.test(desk) && /stage: isWorkingWalkIn\(st\) \? 'service' : 'waiting'/.test(desk) && !/stays out of sight/.test(desk)
    && (desk.match(/Called, no answer/g) || []).length === 4 && /\{g\.held \? 'Called, no answer' : heroLabel\[g\.stage\]\}/.test(desk) && /g\.held && \{ label: 'They’re here'/.test(desk) && /g\.held && \{ label: 'Call them again'/.test(desk)
    && /setWalkIn\(g, \{ status: 'notified', notifiedAt: t, notifiedTimestamp: t, guestNotifiedAt: null, offerTo: null, offerUntil: null, \.\.\.\(open \? \{ guestMessagePending: t \} : \{\}\),[\s\S]{0,140}?updatedAt: t \}\)/.test(desk)
    && /buildHereNow\(\{ guests: guests\.filter\(\(g: Guest\) => !g\.held\), door:/.test(desk)
    && /facts\.push\(\['In line', `\$\{walkQueue\.findIndex\(\(x\) => x\.key === g\.key\) \+ 1\} of \$\{walkQueue\.length\}`\]\)/.test(desk));
  check('no screen writes ‘in_service’ to a walk-in any more', !/walkIns[^\n]{0,200}status: 'in_service'/.test(portal + desk + eng + walkR));
  console.log('The desk’s team, now (W2b)');
  const TN = await import('../../src/components/pos/desk/TeamNow');
  const t = (h: number, m: number) => new Date(2026, 11, 11, h, m);
  const base = { photo: null, nextUp: false, withName: null, guests: 0, startedAt: null, progress: 0, freeAt: null, freeSince: null, breakSince: null, bookedNext: null, turnsLabel: null, turnsTitle: null, taking: true } as any;
  const tVy = { ...base, id: 'vy', name: 'Vy Lam', state: 'free', nextUp: true, freeSince: t(12, 8) };
  const kim2 = { ...base, id: 'kim', name: 'Kim Vo', state: 'busy', withName: 'Jo', guests: 1, startedAt: t(11, 50), freeAt: t(12, 30) };
  const tThu = { ...base, id: 'thu', name: 'Thu', state: 'busy', withName: 'Lan', guests: 1, freeAt: t(12, 35), bookedNext: t(13, 15) };
  const linh2 = { ...base, id: 'linh', name: 'Linh', state: 'busy', withName: 'Bea', guests: 2, freeAt: t(12, 45) };
  const tam = { ...base, id: 'tam', name: 'Tâm', state: 'break', breakSince: t(12, 0) };
  const kai = { ...base, id: 'kai', name: 'Kai', state: 'free', taking: false };
  const dee = { ...base, id: 'dee', name: 'Dee', state: 'free', freeSince: t(11, 0) };
  check('each line in plain words', TN.teamLine(tVy) === 'Next up, free since 12:08' && TN.teamLine(kim2) === 'With Jo, free about 12:30'
    && TN.teamLine(tThu) === 'With Lan, free about 12:35, booked 1:15' && TN.teamLine(linh2) === 'With Bea and 1 more, free about 12:45' && TN.teamLine(tam) === 'On a break'
    && TN.teamLine(kai) === 'Free now' && TN.teamLine(dee) === 'Free since 11:00', [tVy, kim2, tThu, linh2, tam, kai, dee].map(TN.teamLine));
  const ord = TN.teamOrder([tam, linh2, kai, tThu, dee, kim2, tVy], ['vy', 'dee', 'kim', 'thu', 'linh']).map((p: any) => p.id).join();
  check('in the order walk-ins go to them: free by the one rule, anyone not taking them after, then whoever frees up soonest, then breaks', ord === 'vy,dee,kai,kim,thu,linh,tam', ord);
  const tn = src('src/components/pos/desk/TeamNow.tsx');
  check('…with photos, a ring while they work, and a timer that ticks on its own', /const now = useSeconds\(\);/.test(tn) && /<Ring progress=\{p\.progress\}/.test(tn) && /p\.photo \? <img src=\{p\.photo\}/.test(tn)
    && /role="timer"/.test(tn) && !/[~—]| · /.test(tn.replace(/^\/\/.*$/gm, '')));
  check('the desk builds it from what it already knows and shows it as its team strip', /const teamStrip = !solo && <TeamNow people=\{teamPeople\}/.test(desk) && /return teamOrder\(people, rotation\.map\(\(s: any\) => String\(s\.id\)\)\);/.test(desk)
    && /nextUp: !!nextUp && String\(nextUp\.id\) === id/.test(desk) && /breakSince: s\.onBreak \? toDate\(s\.breakStartTime \|\| s\.lastBreakStart\) : null/.test(desk));
  check('the desk’s line: each walk-in’s place, party, who they asked for, a live wait and the suggestion with a face', /const lineSpot = \(g: Guest\) => walkQueue\.findIndex\(\(x\) => x\.key === g\.key\) \+ 1;/.test(desk)
    && /party > 1 \? `party of \$\{party\}` : ''/.test(desk) && /asked \? `asked for \$\{first\(staffName\(asked\)\) \|\| 'someone'\}` : 'anyone'/.test(desk)
    && /\{queued \? <CountUp since=\{arrivedAt\(g\)\} \/>/.test(desk) && /<Face sid=\{sug\.staff\.id\} size=\{18\} \/>/.test(desk) && /e\.turnStanding \? 'next by turns' : 'next in line'/.test(desk));
  console.log('Who’s at work today, with turns off (one test everywhere, person by person)');
  const D = '2026-12-11', NOW = Date.parse('2026-12-11T17:00:00Z'), TZ = 'America/New_York';   // noon in New York
  const W = (staff: any[], shifts: any[] = []) => [...L.atWorkToday(staff, shifts, { day: D, tz: TZ, now: NOW })].sort().join();
  const sh = (staffId: string, date: string, status = 'published') => ({ staffId, date, status });
  const inAt = '2026-12-11T14:00:00Z', outAt = '2026-12-11T16:30:00Z';
  check('…someone who clocked in seconds after the screen last ticked is on the clock', W([{ id: 'ana', active: true, clockInTime: new Date(NOW + 20000).toISOString() }, { id: 'ben', active: true, clockInTime: inAt }]) === 'ana,ben');
  check('clocked in now: at work; clocked out today: not', W([{ id: 'ben', active: true, clockInTime: inAt }, { id: 'ana', active: false, lastClockIn: inAt, lastClockOut: outAt }]) === 'ben');
  check('…a forgotten clock-out from yesterday doesn’t count (past the 12-hour window)', W([{ id: 'cal', active: true, clockInTime: '2026-12-10T14:00:00Z', lastClockIn: '2026-12-10T14:00:00Z' }, { id: 'ben', active: true, clockInTime: inAt }]) === 'ben');
  check('…a team on the clock: whoever stayed home isn’t at work; with a roster, rostered people who don’t clock in are',
    W([{ id: 'ben', active: true, clockInTime: inAt }, { id: 'ana', lastClockIn: '2026-12-10T14:00:00Z' }]) === 'ben'
    && W([{ id: 'desk', active: true, clockInTime: inAt }, { id: 'ana' }, { id: 'cal' }], [sh('ana', D), sh('cal', '2026-12-11T09:00:00'), sh('cal', D, 'cancelled')]) === 'ana,cal,desk');
  check('…with no roster, people who never use the clock still count when someone else clocks in; a clock user who stayed home doesn’t',
    W([{ id: 'desk', active: true, clockInTime: inAt }, { id: 'ana' }, { id: 'ben' }, { id: 'cal', lastClockIn: '2026-12-09T14:00:00Z', lastClockOut: '2026-12-09T22:00:00Z' }]) === 'ana,ben,desk'
    && W([{ id: 'ana' }, { id: 'cal', lastClockIn: '2026-12-09T14:00:00Z', lastClockOut: '2026-12-09T22:00:00Z' }]) === 'ana,cal');
  check('…today’s roster (cancelled, draft, denied and other days don’t count)', W([{ id: 'ana' }, { id: 'ben' }, { id: 'cal' }], [sh('ana', D), sh('ben', D, 'draft'), sh('ben', D, 'denied'), sh('cal', '2026-12-12')]) === 'ana');
  check('…with no roster and no clock, the whole active team, so walk-ins still get given', W([{ id: 'ana' }, { id: 'ben' }, { id: 'old', isActive: false }]) === 'ana,ben' && W([]) === '');
  { const late = Date.parse('2026-12-12T04:00:00Z');   // 11pm in New York, still December 11 there
    const crew2 = [{ id: 'ana', active: false, lastClockIn: '2026-12-11T14:00:00Z', lastClockOut: '2026-12-12T03:30:00Z' }, { id: 'ben' }];
    check('…the day is the business’s: someone who clocked out at 10:30pm there clocked out today',
      [...L.atWorkToday(crew2, [], { day: D, tz: TZ, now: late })].join() === 'ben'); }
  check('the kiosk and the wall use it, worked out once per read on the business’s day and clock', /const atWork = atWorkToday\(staff, shifts, \{ day: ymdIn\(new Date\(nowMs\), tz\), tz, now: nowMs, autoOutHours: Number\(tn\.autoClockOutHours\) \|\| 12 \}\);/.test(walkR)
    // (eligibleProviders lives in lib/walkin-capacity since round W2i, one rule with rejoining.)
    && /export function eligibleProviders\(staff: any\[\], atWork: Set<string>, service: any\)/.test(src('src/lib/walkin-capacity.ts')) && /const providers = eligibleProviders\(staff, atWork, service\);/.test(walkR) && /if \(!atWork\.has\(String\(s\.id\)\)\) return false;/.test(src('src/lib/walkin-capacity.ts'))
    && /\.filter\(\(s: any\) => s\.isActive !== false && atWork\.has\(String\(s\.id\)\)\)/.test(walkR) && !/onShiftIds|published && !onShift/.test(walkR));
  check('the desk’s assign next and its line use it (by turns, the turn sheet’s working instead)', /where\('date', '>=', shiftDay\), where\('date', '<', `\$\{shiftDay\}~`\)/.test(eng)
    && /const atWork = atWorkToday\(staff as any\[\], shiftsToday, \{ day: shiftDay, tz: shiftTz,/.test(eng) && /const shiftDay = todayIn\(shiftTz\);/.test(eng)
    && /const atWork = atWorkToday\(e\.staff \|\| \[\], e\.shiftsToday \|\| \[\], \{ day: e\.shiftDay \|\| todayIn\(tz\), tz, now: now\.getTime\(\)/.test(desk) && /\(turnStanding \? turnStanding\[String\(s\.id\)\]\?\.working === true : atWork\.has\(String\(s\.id\)\)\) && !s\.onBreak/.test(eng)
    && !/s\.active && !s\.onBreak && \(s\.status === 'idle'/.test(eng)
    && /const onToday = \(s: any\) => \(e\.turnStanding \? e\.turnStanding\[String\(s\.id\)\]\?\.working === true : atWork\.has\(String\(s\.id\)\)\);/.test(desk)
    && /const rotation = staffList\.filter\(\(s\) => s\.acceptingWalkIns !== false && onToday\(s\)\)/.test(desk));
  check('the team panel shows anyone not at work as off today, never free', /state: busy\.length \? 'busy' : s\.onBreak \? 'break' : !onToday\(s\) \? 'off' : 'free'/.test(desk)
    && TN.teamLine({ ...base, id: 'x', name: 'X', state: 'off' }) === 'Not at work today' && TN.teamLine({ ...base, id: 'x', name: 'X', state: 'off', bookedNext: t(14, 0) }) === 'Not in yet, booked 2:00'
    && TN.teamOrder([{ ...base, id: 'a', name: 'A', state: 'off' }, { ...base, id: 'b', name: 'B', state: 'break' }, { ...base, id: 'c', name: 'C', state: 'free' }], []).map((p: any) => p.id).join() === 'c,b,a');
  check('finished times include what the staff board and stage moves write, and the end of a break', /toDate\(g\.appt\?\.actualEndTime \|\| g\.appt\?\.serviceEndedAt \|\| w\.serviceEndTime \|\| w\.completedAt\)/.test(desk)
    && /toDate\(s\.lastBreakEnd\)\]/.test(desk));
  check('screen readers hear the time and the place in line', (src('src/components/pos/desk/TeamNow.tsx').match(/className="sr-only"/g) || []).length === 2
    && /aria-label=\{`\$\{first\(p\.name\)\} takes walk-ins`\}/.test(src('src/components/pos/desk/TeamNow.tsx')) && /aria-label=\{queued \? `Open \$\{g\.name\}, number \$\{lineSpot\(g\)\} in line/.test(desk));
  const lib = src('src/lib/walkin-line.ts');
  check('the library stays pure (no database, no screen)', !/firebase|firestore|from 'react'|fetch\(/.test(lib));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

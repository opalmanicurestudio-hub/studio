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
  check('the server: the line, who’s in it and who’s next come from lib/walkin-line; by turns, only people working now, as the desk offers', /import \{ isOpenWalkIn, isWorkingWalkIn, lineOrder, nextOrder \} from '@\/lib\/walkin-line';/.test(walkR)
    && /const isOpenRow = isOpenWalkIn;/.test(walkR) && /const isWorking = isWorkingWalkIn;/.test(walkR)
    && /const queue = lineOrder\(rows\.filter\(\(r: any\) => isOpenRow\(r\.status\)\)\);/.test(walkR)
    && /const ranks = turns \? ranksOf\(turns\.standing, turns\.working\) : null;\n  const on = turns \? new Set\(turns\.working\) : null;\n  return providers\.filter\(\(p: any\) => !busyIds\.has\(String\(p\.id\)\) && \(!on \|\| on\.has\(String\(p\.id\)\)\)\)\.sort\(nextOrder\(\{ ranks, rows \}\)\);/.test(walkR)
    && (walkR.match(/rotate\(providers, rows, busyIds, await todayTurns\(db, tenantId, tenant\)\)/g) || []).length === 2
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
    /import \{ WALKIN_OPEN, WALKIN_WORKING, WALKIN_STARTED, isWorkingWalkIn, lineOrder, nextOrder \} from '@\/lib\/walkin-line';/.test(portal)
    && /const WALKIN_ACTIVE: string\[\] = \[\.\.\.WALKIN_OPEN, \.\.\.WALKIN_WORKING\];/.test(portal) && /where\('status','in',WALKIN_ACTIVE\)/.test(portal)
    && /const queue = useMemo\(\(\) => lineOrder<any>\(/.test(portal) && /\.sort\(nextOrder\(\{ ranks: standing, rows: givenRows \|\| allWalkIns \|\| \[\] \}\)\);/.test(portal)
    && /where\('checkInTime','>=',walkInsSince\)/.test(portal)
    && /\.filter\(\(t: any\) => t\.acceptingWalkIns !== false && \(standing \? standing\[String\(t\.id\)\]\?\.working === true : onShift\.includes\(t\.id\)\)\)/.test(portal) && (portal.match(/givenRows=\{givenWalkIns\}/g) || []).length === 2
    && /status: WALKIN_STARTED, serviceStartTime: now,/.test(portal) && !/status: 'in_service'/.test(portal) && /Called, no answer/.test(portal) && /color: 'var\(--warn-ink\)'/.test(portal));
  const lobby = src('src/app/lobby/[tenantId]/page.tsx');
  check('the lobby: held included, in the server’s order', /const queue = lineOrder\(live\.filter\(r=>isOpenWalkIn\(r\?\.status\)\)\);/.test(lobby) && /const working = live\.filter\(r=>isWorkingWalkIn\(r\?\.status\)\);/.test(lobby)
    && !/OPEN_STATUSES|WORKING_STATUSES/.test(lobby));
  check('no screen writes ‘in_service’ to a walk-in any more', !/walkIns[^\n]{0,200}status: 'in_service'/.test(portal + desk + eng + walkR));
  const lib = src('src/lib/walkin-line.ts');
  check('the library stays pure (no database, no screen)', !/firebase|firestore|from 'react'|fetch\(/.test(lib));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

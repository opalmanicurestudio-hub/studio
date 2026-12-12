// scripts/verify/where-to-go.verify.ts — WHERE A GUEST GOES (WK-07, round W2c part 1).
// - One station, everywhere: this visit's if the desk set one, else today's from roll call, else their usual one.
// - A station is a room that isn't out of service; the wall shows its number big ("Station 4" → "4") or its whole name,
//   with how guests find it.
// - Set once: a usual station on each person (Edit staff), today's at roll call (the desk or a manager, checked on the
//   server), and how to find each room (Add and Edit room).
// - The team board and the lobby feed carry each person's station; guest-facing screens get only the room's label and
//   how to find it.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/where-to-go.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const W = await import('../../src/lib/where-to-go');

  console.log('A station as the wall shows it');
  const s4 = W.stationInfo({ id: 'r4', name: ' Station  4 ', findIt: '  Second on the left,   past the desk ' })!;
  check('the number big, the word above it, how to find it tidied', s4.short === '4' && s4.word === 'Station' && s4.name === 'Station 4' && s4.findIt === 'Second on the left, past the desk', s4);
  const p1 = W.stationInfo({ id: 'p1', name: 'Pedicure 1' })!, br = W.stationInfo({ id: 'br', name: 'Back room' })!, n7 = W.stationInfo({ id: 'n7', name: '7' })!, h = W.stationInfo({ id: 'h', name: 'Chair #12B' })!;
  check('…any name ending in a number; otherwise the whole name', p1.short === '1' && p1.word === 'Pedicure' && br.short === 'Back room' && br.word === null && n7.short === '7' && n7.word === null && h.short === '12B' && h.word === 'Chair', [p1, br, n7, h]);
  const nm = (n: string) => { const x = W.stationInfo({ id: 'x', name: n })!; return `${x.word}|${x.short}`; };
  check('…the whole number at the end, never part of one; five digits or a number inside the name keep the whole name', nm('Suite 1204') === 'Suite|1204' && nm('Room 1000') === 'Room|1000' && nm('Bay-3') === 'Bay|3'
    && nm('12345') === 'null|12345' && nm('Unit 3 West') === 'null|Unit 3 West' && nm('Front room 2') === 'Front room|2', ['Suite 1204', 'Room 1000', '12345', 'Unit 3 West'].map(nm));
  check('…nothing without an id or a name; how to find it kept to 120 characters', W.stationInfo({ name: 'x' }) === null && W.stationInfo({ id: 'x', name: '  ' }) === null
    && W.stationInfo({ id: 'x', name: 'A', findIt: 'y'.repeat(300) })!.findIt.length === W.FIND_IT_MAX);
  const rooms = W.stationsById([{ id: 'r4', name: 'Station 4', type: 'room' }, { id: 'r2', name: 'Station 2', type: 'room' }, { id: 'r6', name: 'Station 6', type: 'room', isOutOfService: true },
    { id: 'lamp', name: 'UV lamp 2', type: 'equipment' }, { id: 'r5', name: 'Station 5' }]);
  check('stations are rooms that aren’t out of service, never equipment', [...rooms.keys()].sort().join() === 'r2,r4,r5');

  console.log('One station, everywhere');
  check('this visit’s first, then today’s from roll call, then their usual', W.stationFor({ visit: { stationId: 'r2' }, todayId: 'r5', usualId: 'r4' }, rooms)!.id === 'r2'
    && W.stationFor({ visit: { resourceId: 'r2' }, todayId: 'r5', usualId: 'r4' }, rooms)!.id === 'r2'
    && W.stationFor({ visit: {}, todayId: 'r5', usualId: 'r4' }, rooms)!.id === 'r5' && W.stationFor({ todayId: null, usualId: 'r4' }, rooms)!.id === 'r4');
  check('…a station that’s gone or out of service is skipped to the next; none known is none', W.stationFor({ visit: { stationId: 'r6' }, todayId: 'gone', usualId: 'r4' }, rooms)!.id === 'r4'
    && W.stationFor({ visit: { resourceId: 'lamp' }, usualId: 'r2' }, rooms)!.id === 'r2' && W.stationFor({}, rooms) === null);
  check('guest-facing screens get only the label and how to find it', JSON.stringify(W.publicStation(s4)) === JSON.stringify({ short: '4', word: 'Station', name: 'Station 4', findIt: 'Second on the left, past the desk' }) && W.publicStation(null) === null);

  console.log('Today’s station at roll call, on the server');
  const S = await import('../../src/lib/turns-server');
  const db = makeDb();
  await db.doc('tenants/t1').set({ userId: 'own', timezone: 'America/New_York', turns: { on: true } });
  for (const [id, name] of [['linh', 'Linh'], ['vy', 'Vy']]) await db.doc(`tenants/t1/staff/${id}`).set({ name, role: 'staff', usualStationId: id === 'linh' ? 'r4' : '' });
  await db.doc('tenants/t1/staff/ren').set({ name: 'Renter Rosa', role: 'renter', isRenter: true });
  await db.doc('tenants/t1/staff/fd').set({ name: 'Ana Ruiz', role: 'front_desk' });
  for (const r of [{ id: 'r4', name: 'Station 4', type: 'room', findIt: 'Second on the left' }, { id: 'r6', name: 'Station 6', type: 'room' }, { id: 'r9', name: 'Station 9', type: 'room', isOutOfService: true }, { id: 'lamp', name: 'Lamp', type: 'equipment' }])
    await db.doc(`tenants/t1/resources/${r.id}`).set(r);
  const NOW = new Date('2026-12-11T17:00:00Z');
  const deskV = { staffId: 'fd', name: 'Ana Ruiz', role: 'front_desk', isManager: false, caps: ['bookings.all'] };
  const techV = { staffId: 'vy', name: 'Vy', role: 'staff', isManager: false, caps: [] };
  const ok1: any = await S.setTodayStation(db, 't1', { staffId: 'linh', stationId: 'r6' }, deskV, NOW);
  const day: any = (await db.doc('tenants/t1/private/turns_2026-12-11').get()).data();
  check('the desk puts Linh at 6 today, kept with the business’s day', ok1.ok && day?.stations?.linh?.id === 'r6' && day.stations.linh.by === 'Ana Ruiz', day);
  check('…read back for the wall', JSON.stringify(await S.todayStations(db, 't1', '2026-12-11')) === JSON.stringify({ linh: 'r6' }));
  const bad = await Promise.all([S.setTodayStation(db, 't1', { staffId: 'linh', stationId: 'r9' }, deskV, NOW), S.setTodayStation(db, 't1', { staffId: 'linh', stationId: 'lamp' }, deskV, NOW),
    S.setTodayStation(db, 't1', { staffId: 'ren', stationId: 'r4' }, deskV, NOW), S.setTodayStation(db, 't1', { staffId: 'linh', stationId: 'r4' }, techV, NOW),
    S.setTodayStation(db, 't1', { staffId: 'nobody', stationId: 'r4' }, deskV, NOW)]) as any[];
  check('…not a station out of service, a piece of equipment, a renter, someone not on the team, or from someone who isn’t the desk or a manager', bad.every((x) => !x.ok), bad.map((x) => x.error));
  const back: any = await S.setTodayStation(db, 't1', { staffId: 'linh', stationId: '' }, deskV, NOW);
  check('…and back to their usual one', back.ok && back.stationId === null && JSON.stringify(await S.todayStations(db, 't1', '2026-12-11')) === '{}');
  const tnt: any = (await db.doc('tenants/t1').get()).data();
  check('the stations are the business’s rooms; none at a food business (its cooks have kitchen stations)', [...(await S.roomsOf(db, 't1', tnt)).keys()].sort().join() === 'r4,r6'
    && (await S.roomsOf(db, 't1', { ...tnt, businessType: 'hospitality' })).size === 0);

  console.log('Where it’s set, and where it shows');
  const ts = src('src/lib/turns-server.ts'), route = src('src/app/api/turns/route.ts'), tv = src('src/components/turns/TurnsView.tsx');
  check('the turn day keeps today’s stations and each usual one; roll call lists the rooms', /const stations: Record<string, string> = stationsOfDay\(dayData\);/.test(ts) && /stationId: stations\[s\.id\] \|\| null, usualId: usual\[s\.id\] \|\| null,/.test(ts)
    && /const rooms = t\.d === t\.today \? \[\.\.\.\(await roomsOf\(db, tenantId, tenant\)\)\.values\(\)\]\.map\(\(r\) => \(\{ id: r\.id, name: r\.name \}\)\) : \[\];/.test(ts) && /: action === 'station' \? await setTodayStation\(db, tenantId, b, v\)/.test(route));
  check('the team board says where each person is', /station: publicStation\(stationFor\(\{ todayId: t\.stations\[id\], usualId: t\.usual\[id\] \}, rooms\)\)/.test(ts));
  check('roll call: one tap each; “Usual” (or “None”) clears back, and is what shows when today’s is gone or out of service', /rooms=\{dd\.rooms \|\| \[\]\} onStation=\{\(id, stationId\) => void act\(\{ action: 'station', staffId: id, stationId \}, 'Station set for today'\)\}/.test(tv)
    && /const chips: \[string \| null, string\]\[\] = \[\[null, usual \? `Usual, \$\{roomName\(usual\)\}` : 'None'\], \.\.\.rooms\.filter\(\(r\) => r\.id !== usual\)/.test(tv)
    && /const today = p\.stationId && roomName\(p\.stationId\) \? p\.stationId : null;/.test(tv) && /const on = \(today \|\| null\) === id;/.test(tv) && /min-h-\[44px\] min-w-\[44px\]/.test(tv));
  const us = src('src/components/staff/UsualStation.tsx'), ed = src('src/components/staff/EditStaffDialog.tsx');
  check('Edit staff: a usual station, from the business’s rooms (not at a food business, whose cooks have kitchen stations)', /<UsualStation \/>/.test(ed) && /usualStationId: z\.string\(\)\.optional\(\),/.test(ed)
    && /usualStationId: \(staffMember as any\)\.usualStationId \|\| '',/.test(ed) && /if \(isFoodBusiness\(selectedTenant\) \|\| rooms\.length === 0\) return null;/.test(us) && /setValue\('usualStationId', id, \{ shouldDirty: true \}\)/.test(us));
  for (const f of ['src/components/resources/AddResourceDialog.tsx', 'src/components/resources/EditResourceDialog.tsx']) {
    const r = src(f);
    check(`${f.split('/').pop()}: how guests find a room, up to 120 characters, rooms only`, /findIt: z\.string\(\)\.max\(120\)\.optional\(\),/.test(r) && /\{resourceType === 'room' && <div className="space-y-2">/.test(r)
      && /findIt: data\.type === 'room' \? String\(data\.findIt \|\| ''\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)\.slice\(0, 120\) : '',/.test(r) && /How guests find it/.test(r));
  }
  const wr = src('src/app/api/walkins/route.ts');
  check('the lobby feed: each called guest’s station and each team member’s, label and how to find it only', /const whereFor = \(sid: string, visit: any = null\) => publicStation\(stationFor\(\{ visit, todayId: todayAt\[sid\], usualId: usualOf\.get\(sid\) \}, rooms\)\);/.test(wr)
    && /station: \(r\.staffId \|\| r\.assignedStaffId\) \? whereFor\(String\(r\.staffId \|\| r\.assignedStaffId\), r\) : null/.test(wr) && /acceptingWalkIns: m\.acceptingWalkIns, station: whereFor\(String\(m\.id\)\), atWork:/.test(wr)
    && /const todayAt = await todayStations\(db, tenantId, ymdIn\(new Date\(nowMs\), zoneOf\(tenant\)\)\);/.test(wr));
  const wr2 = wr;
  check('no screen promises guests’ links yet (those come with the link round)', !/guests’ links/.test(tv + us + src('src/components/resources/AddResourceDialog.tsx') + src('src/components/resources/EditResourceDialog.tsx')));
  check('the team board shows each person’s station', /\{first\.station && <p className="mt-2 text-\[30px\] font-semibold" style=\{\{ color: 'var\(--ok\)' \}\}>\{first\.station\.name\}<\/p>\}/.test(src('src/app/(app)/turns/board/page.tsx'))
    && /\{p\.station && <span className="ml-2 mt-1 inline-flex min-h-\[32px\]/.test(src('src/app/(app)/turns/board/page.tsx')));

  console.log('The lobby wall: Spotlight when it’s quiet, the arrivals board when it’s busy');
  const WS = await import('../../src/components/walk-in/WallScreen');
  const L = (o: any) => WS.lookFor({ called: 0, waiting: 0, current: 'spotlight', quietSince: null, now: 1_000_000, pick: 'auto', ...o });
  check('quiet: one or two called and three or fewer waiting; busy: three or more called, or four or more waiting', L({ called: 2, waiting: 3 }).look === 'spotlight' && L({ called: 3 }).look === 'board' && L({ waiting: 4 }).look === 'board');
  const b1 = L({ current: 'board', called: 1 }); const b2 = L({ current: 'board', called: 1, quietSince: b1.quietSince, now: 1_000_000 + 119_000 }); const b3 = L({ current: 'board', called: 1, quietSince: b1.quietSince, now: 1_000_000 + 120_000 });
  check('…back to Spotlight only after two quiet minutes, so it doesn’t flicker', b1.look === 'board' && b1.quietSince === 1_000_000 && b2.look === 'board' && b3.look === 'spotlight' && b3.quietSince === null
    && L({ current: 'board', waiting: 5, quietSince: 5 }).quietSince === null);
  check('…a look picked on the screen wins', L({ pick: 'board' }).look === 'board' && L({ pick: 'spotlight', called: 9 }).look === 'spotlight');
  check('waits in words, rounded to fives', WS.waitWords(12) === 'About 10 minutes' && WS.waitWords(3) === 'A few minutes' && WS.waitWords(0) === 'Any moment' && WS.waitWords(null) === 'Any moment' && WS.waitWords(23) === 'About 25 minutes');
  const ws = src('src/components/walk-in/WallScreen.tsx'), lp = src('src/app/lobby/[tenantId]/page.tsx');
  check('Spotlight: the station number is the hero, with who’s ready and how to find it; two called take turns', /g\.station \? <>/.test(ws) && /\{g\.withName \? `\$\{g\.withName\} is ready for you` : 'We’re ready for you'\}/.test(ws)
    && /\{g\.station\?\.findIt && <span/.test(ws) && /setInterval\(\(\) => setI\(\(x\) => \(x \+ 1\) % called\.length\), 6000\)/.test(ws) && /aria-live="polite"/.test(ws));
  check('the arrivals board: guest, with (photo and name), station, when; called stay green at the top', /<span role="columnheader">Guest<\/span><span role="columnheader">With<\/span><span role="columnheader">Station<\/span><span role="columnheader">When<\/span>/.test(ws)
    && /const rows = \[\.\.\.called, \.\.\.waiting\];/.test(ws) && /\{g\.called \? 'Come up now' : g\.held \? 'See the front desk' : waitWords\(g\.waitMin\)\}/.test(ws));
  check('light (white) or dark (true black), the look and the theme chosen on the screen, the dot still when motion is reduced', /'--w-bg': '#ffffff'/.test(ws) && /'--w-bg': '#000000'/.test(ws)
    && /\['auto', 'Switch for me'\], \['spotlight', 'Spotlight'\], \['board', 'Board'\]/.test(ws) && /@media \(prefers-reduced-motion: reduce\)\{\.w-ping\{animation:none\}\}/.test(ws)
    && /minHeight: 44/.test(ws) && !/[~—]| · |uppercase|tracking-/.test(ws.replace(/^\/\/.*$/gm, '')));
  check('the lobby screen shows it, from the server’s feed: first names, the provider’s photo, the station, who’s at work', /return <WallScreen called=\{wallGuests\.called\} waiting=\{wallGuests\.waiting\} team=\{wallTeam\}/.test(lp)
    && /station: q\.station \|\| null, called: !!q\.notified, held: !!q\.held/.test(lp) && /key: String\(r\.id\|\|idx\), station: r\.station\|\|null, staffId,/.test(lp)
    && /\.filter\(s=>s\?\.isActive!==false&&\(typeof s\?\.atWork==='boolean'\?s\.atWork:s\?\.active!==false\)\)/.test(lp) && /localStorage\.setItem\(LOOK_KEY, p\)/.test(lp)
    && /atWork: atWork\.has\(String\(m\.id\)\), onBreak: m\.onBreak === true \}/.test(wr2));
  check('a party: each called guest on their own, to their own provider and station; still waiting, the party shows once with how many',
    /const called = boardQueue\.filter\(\(q: any\) => q\.notified\)\.map\(\(q: any\) => \(\{ \.\.\.toWall\(q\), party: 1 \}\)\);/.test(lp)
    && /const partyKey = \(q: any\) => \(q\.groupId \? `\$\{q\.groupId\}:\$\{q\.held \? 'held' : 'waiting'\}` : ''\);/.test(lp)
    && /waiting\.push\(\{ \.\.\.toWall\(q\), party: g \? Math\.max\(1, waitingRows\.filter\(\(x: any\) => partyKey\(x\) === g && !x\.twin\)\.length\) : 1 \}\);/.test(lp)
    && /key: String\(r\.id\|\|idx\), station: r\.station\|\|null, staffId: staffId2, groupId: g, held: String\(r\.status\)==='held',/.test(lp)
    && /notified: isNotified2 \|\| String\(r\.status\)==='arrived' \|\| String\(r\.checkInStatus\|\|''\)==='arrived',/.test(lp));
  check('waits inside a line read naturally', WS.waitShort(0) === 'any moment' && WS.waitShort(3) === 'a few minutes' && WS.waitShort(12) === '10 minutes' && /\{waitShort\(w\.waitMin\)\}/.test(ws));
  check('said once when who’s called changes, not on every turn; the table holds only rows; honest when nobody’s free; the choices close on Escape or a tap away',
    /<div className="sr-only" aria-live="polite" aria-atomic="true">\{said\}<\/div>/.test(ws) && (ws.match(/aria-live=/g) || []).length === 1
    && /\{rows\.length === 0 \? <p className="flex-1"/.test(ws) && /'Short wait\. Check in at the screen by the door\.'/.test(ws) && /: 'Short wait'\}/.test(ws)
    && /if \(e\.key === 'Escape'\) setOpen\(false\);/.test(ws) && /document\.addEventListener\('pointerdown', tap\);/.test(ws));
  check('the library stays pure', !/firebase|firestore|from 'react'|fetch\(/.test(src('src/lib/where-to-go.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

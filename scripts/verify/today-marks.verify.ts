// scripts/verify/today-marks.verify.ts — whose it is, and what got done (lib/today-marks, lib/today-marks-server,
// api/today; design board G): I'll take it on the team's cards (a manager can take over), Later for you only with
// Bring it back now, and Done today with who did what (everyone's for a manager or the front desk; your own otherwise).
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-marks.verify.ts
import fs from 'fs';
import path from 'path';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const M = await import('../../src/lib/today-marks');
  const S = await import('../../src/lib/today-marks-server');
  const now = new Date('2026-11-27T17:12:00').getTime(); const day = new Date('2026-11-27T00:00:00');
  const jo = { staffId: 'jo', name: 'Jo Park', role: 'stylist', isManager: false, isOwner: false, portal: false, caps: [] as string[] };
  const lee = { staffId: 'lee', name: 'Lee Kim', role: 'front_desk', isManager: false, isOwner: false, portal: false, caps: ['bookings.all'] };
  const alex = { staffId: 'alex', name: 'Alex Moss', role: 'owner', isManager: true, isOwner: true, portal: false, caps: [] as string[] };
  const db = makeDb(); const T = 't1';

  console.log('I’ll take it');
  check('taking a card puts your name on it, and it shows in Done today', (await S.actOnMarks(db, T, lee as any, { action: 'claim', itemId: 'requests', title: '2 booking requests' }, now)).ok);
  let l = await S.listMarks(db, T, jo as any, day.toISOString(), now + 60000);
  const c = l.claims.find((x) => x.itemId === 'requests');
  check('everyone sees whose it is', c?.by === 'lee' && c?.byName === 'Lee Kim' && M.claimLine(c!, 'jo') === 'Lee is on it, since 5:12 PM' && M.claimLine(c!, 'lee') === 'You’re on it, since 5:12 PM');
  const other = await S.actOnMarks(db, T, jo as any, { action: 'claim', itemId: 'requests', title: 'x' }, now + 60000);
  check('someone else can’t take it from them', !other.ok && other.error === 'Lee is already on it.');
  check('nor let it go for them', !(await S.actOnMarks(db, T, jo as any, { action: 'letgo', itemId: 'requests' }, now + 60000)).ok);
  check('a manager can take it over', (await S.actOnMarks(db, T, alex as any, { action: 'claim', itemId: 'requests', title: '2 booking requests' }, now + 120000)).ok && (await S.listMarks(db, T, jo as any, day.toISOString(), now + 130000)).claims.find((x) => x.itemId === 'requests')?.by === 'alex');
  check('you can let your own go', (await S.actOnMarks(db, T, alex as any, { action: 'letgo', itemId: 'requests' }, now + 180000)).ok && !(await S.listMarks(db, T, jo as any, day.toISOString(), now + 190000)).claims.some((x) => x.itemId === 'requests'));
  await S.actOnMarks(db, T, jo as any, { action: 'claim', itemId: 'tasks:abc', title: 'Order towels', since: day.toISOString() }, now);
  const nextDay = new Date('2026-11-28T00:00:00'); const nine = new Date('2026-11-28T09:00:00').getTime();
  check('yesterday’s claim doesn’t stop anyone today', (await S.actOnMarks(db, T, lee as any, { action: 'claim', itemId: 'tasks:abc', title: 'Order towels', since: nextDay.toISOString() }, nine)).ok);
  check('someone else’s card isn’t counted as yours, and goes after your own', (() => { const m = M.marksFor({ claims: [{ itemId: 'a', by: 'jo', byName: 'Jo', at: new Date(now).toISOString() }, { itemId: 'b', by: 'lee', byName: 'Lee', at: new Date(now).toISOString() }], snoozes: [], done: [], me: 'lee', dayStart: day.getTime(), now }); return m.theirs('a') && !m.theirs('b') && !m.theirs('c'); })());
  check('a mark from yesterday no longer counts', (() => { const m = M.marksFor({ claims: [{ itemId: 'a', by: 'jo', byName: 'Jo', at: '2026-11-26T20:00:00' }], snoozes: [], done: [], me: 'lee', dayStart: day.getTime(), now }); return m.claimOf('a') === null; })());
  check('an odd id is refused', !(await S.actOnMarks(db, T, jo as any, { action: 'claim', itemId: '../x', title: 'x' }, now)).ok);

  console.log('Later');
  const ch = M.snoozeChoices(now);
  check('three times to pick from', ch.map((x) => x.label).join(' | ') === 'In 15 minutes, 5:27 PM | In an hour, 6:12 PM | Tomorrow, 9:00 AM');
  check('it hides the card for you only', (await S.actOnMarks(db, T, jo as any, { action: 'snooze', itemId: 'cases', until: ch[1].until, title: 'Make it right with Dana Fox' }, now)).ok
    && (await S.listMarks(db, T, jo as any, day.toISOString(), now)).snoozes.map((z) => z.itemId).join() === 'cases' && (await S.listMarks(db, T, lee as any, day.toISOString(), now)).snoozes.length === 0);
  check('and says when it comes back', M.backAt(ch[1].until, now) === '6:12 PM' && M.backAt(ch[2].until, now) === 'tomorrow at 9:00 AM');
  check('a time in the past or weeks away is refused', !(await S.actOnMarks(db, T, jo as any, { action: 'snooze', itemId: 'cases', until: new Date(now - 60000).toISOString() }, now)).ok && !(await S.actOnMarks(db, T, jo as any, { action: 'snooze', itemId: 'cases', until: new Date(now + 30 * 86400000).toISOString() }, now)).ok);
  check('it comes back on its own once the time passes', (await S.listMarks(db, T, jo as any, day.toISOString(), now + 2 * 3600000)).snoozes.length === 0);
  check('Bring it back now', (await S.actOnMarks(db, T, jo as any, { action: 'unsnooze', itemId: 'cases' }, now)).ok && (await S.listMarks(db, T, jo as any, day.toISOString(), now)).snoozes.length === 0);
  const hid = M.marksFor({ claims: [], snoozes: [{ itemId: 'x', until: new Date(now + 60000).toISOString(), title: 'X' }, { itemId: 'y', until: new Date(now - 60000).toISOString(), title: 'Y' }], done: [], me: 'jo', dayStart: day.getTime(), now });
  check('only snoozes still running hide a card', hid.hiddenIds.has('x') && !hid.hiddenIds.has('y'));

  console.log('Done today');
  await S.actOnMarks(db, T, jo as any, { action: 'log', kind: 'checked_in', what: 'Eve Lang' }, now + 240000);
  await S.actOnMarks(db, T, lee as any, { action: 'log', kind: 'told', what: 'Mia Chen' }, now + 300000);
  check('worded from what was done, never free text', M.doneText('checked_in', 'Eve Lang') === 'checked in Eve Lang' && M.doneText('told', 'Mia Chen') === 'told Mia Chen about the later start' && M.doneText('not_told', 'Mia Chen') === 'chose not to tell Mia Chen about the later start' && M.doneText('took', '2 booking requests') === 'took on “2 booking requests”' && M.doneText('left_free', 'Jo’s opening at 2:00 PM') === 'left Jo’s opening at 2:00 PM free' && !(await S.actOnMarks(db, T, jo as any, { action: 'log', kind: 'anything', what: 'x' }, now)).ok);
  check('text is cleaned', M.cleanText('<b>Eve</b>\n Lang') === 'b Eve /b Lang' && M.cleanText('x'.repeat(300)).length === 120);
  const forLee = (await S.listMarks(db, T, lee as any, day.toISOString(), now + 400000)).done; const forJo = (await S.listMarks(db, T, jo as any, day.toISOString(), now + 400000)).done;
  check('the front desk and managers see everyone’s; anyone else sees their own', forLee.some((d) => d.by === 'jo') && forLee.some((d) => d.by === 'lee') && forJo.every((d) => d.by === 'jo') && forJo.some((d) => d.text === 'checked in Eve Lang'));
  check('taking a card is in the list', forLee.some((d) => d.text === 'took on “2 booking requests”' && d.by === 'lee'));
  check('Just me', M.marksFor({ claims: [], snoozes: [], done: forLee, me: 'lee', dayStart: day.getTime(), now: now + 400000, justMe: true }).done.every((d) => d.by === 'lee'));

  console.log('Where you open');
  check('each person picks Today or the Front desk; it starts as Today', (await S.listMarks(db, T, jo as any, day.toISOString(), now)).startPage === 'today' && (await S.actOnMarks(db, T, lee as any, { action: 'start', page: 'front-desk' }, now)).ok && (await S.listMarks(db, T, lee as any, day.toISOString(), now)).startPage === 'front-desk' && (await S.listMarks(db, T, jo as any, day.toISOString(), now)).startPage === 'today');
  check('anything else is refused, and it is kept apart from the team record', !(await S.actOnMarks(db, T, lee as any, { action: 'start', page: '/admin' }, now)).ok && !db._store.has(`tenants/${T}/staff/lee`) && db._store.has(`tenants/${T}/private/today/people/lee`));

  console.log('The page');
  const page = (src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts')); const view = src('components/today/TodayView.tsx'); const route = src('app/api/today/route.ts'); const items = src('lib/today-items.ts');
  check('kept by the server, in the business’s server-only records', /tenants\/\$\{t\}\/private\/today/.test(src('lib/today-marks-server.ts')) && /requestActor\(db, req\.headers\.get\('authorization'\), tenantId\)/.test(route) && /a\.role === 'renter'/.test(route));
  check('the team’s cards can be taken; a person’s own notes and opportunities can’t', /id: rolled\('requests', req\.map\(\(v\) => v\.id\)\), stream: 'bookings', soon: true, share: true/.test(items) && /id: rolled\('cases', open\.map\(\(c\) => c\.id\)\), stream: 'bookings', soon: true, share: true/.test(items) && /return out\.map\(\(x\) => \(\{ \.\.\.x, share: true \}\)\)/.test(items) && !/id: `note_\$\{n\.id\}`[^\n]*share: true/.test(items));
  check('cards put off with Later leave the page for you, and come back with Bring it back now', /const items = useMemo\(\(\) => rawItems\.filter\(\(it\) => !marks\.hiddenIds\.has\(it\.id\)\)/.test(page) && /<SnoozedForYou /.test(page) && /Bring it back now/.test(view));
  check('what was done on Today goes in Done today', /logDone\('checked_in', name\)/.test(page) && /logDone\('not_told', who\)/.test(page) && /if \(r\.via !== 'none'\) logDone\('told', who\)/.test(page) && /logDone\('done'/.test(page) && /<DoneToday /.test(page));
  check('I’ll take it, Let it go, Take it over (managers) and Later on the cards', /I’ll take it/.test(view) && /Let it go/.test(view) && /m\.canTakeOver \?/.test(view) && />Later</.test(view) && /canTakeOver: isManager/.test(page));
  check('each change is judged on the asker’s own day, and Bring it back now says if it didn’t go', /since: dayStart\.toISOString\(\), \.\.\.body/.test(page) && /That card is still snoozed/.test(page) && /const live = cur && Date\.parse\(String\(cur\.at \|\| ''\)\) >= dayStart;/.test(src('lib/today-marks-server.ts')));
  check('someone else’s cards aren’t counted as waiting on you, and Later works on any card; focus moves on when one is put off', /!\(m && m\.theirs\(x\.id\)\)/.test(view) && /focusDay\(root\.current\); void go\(\(\) => m\.snooze/.test(view));
  const desk = src('components/pos/desk/DeskPOS.tsx') + src('components/pos/desk/DeskNeedsYou.tsx'); const job = src('hooks/use-my-job.ts');
  check('the Front desk shows the same Needs you list as Today, from the same hook', /useNeedsYou\('front desk'\)/.test(desk) && /<NeedsYou items=\{items\}/.test(desk) && /\{mode === 'desk' && <div hidden=\{!needsOn\}><DeskNeedsYou openAttention=\{openAttention\} onCount=\{setNeedsN\} \/><\/div>\}/.test(desk) && /useNeedsYou\('today'\)/.test(page));
  check('a later start to tell stays in the desk’s running-behind strip, not twice', /!it\.id\.startsWith\('delay_'\)/.test(desk));
  check('someone who opens on the Front desk goes there once a visit, unless they have moved around', /if \(!seesAll \|\| solo( \|\| rushing)?\) \{ startTried\.current = true; return; \}/.test(page) && /if \(startPage\) \{ startTried\.current = true; if \(startPage === 'front-desk'\) go\(\); \}/.test(page) && /if \(isInventoryLoading \|\| startTried\.current \|\| !tid\) return;/.test(page) && /if \(ss\.get\(k\) \|\| ss\.get\(MOVED\)\) return;/.test(job) && /<StartChoice value=\{startPage\}/.test(page));
  check('checking in from the desk is logged as the desk', /checked in from \$\{via === 'today' \? 'Today' : 'the front desk'\}/.test(page));
  check('no symbols, shorthand or old house style', !/[\u{1F300}-\u{1FAFF}]/u.test(view + page) && !/ · |&middot;/.test(view) && !/\{\/\*/.test(view + page) && !/\buppercase\b|font-black/.test(view));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

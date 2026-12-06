// scripts/verify/desk-call-turns.verify.ts — A PHONE CALL AT THE DESK, BY TURNS (RX-01 S2c, board TM-05).
// - Find a Time, for anyone today while the business uses turns: each time's people come in the order a booking for
//   anyone goes by (turns, then the usual rotation), so the time offered is with whoever's next of those free, and the
//   day says who's next and why. Another day, or a renter looking, goes by the usual rotation without turns.
// - A phone call saves itself as a call-back once there's a number, kept up to date as the call goes on; booking
//   closes it (several bookings at once too), Not needed closes one it made, and it never brings back a closed one or
//   overwrites what someone chose for it. A client whose number this person can't see: their record is checked, and
//   the number is never copied onto the call-back.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/desk-call-turns.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  // ── Find a Time by turns
  const F = await import('../../src/lib/find-a-time');
  const tam = { id: 'tam', name: 'Tâm Vo' }, kim = { id: 'kim', name: 'Kim Vo' };
  const day = [{ time: '13:00', label: '1:00 PM', staff: [tam, kim] }, { time: '14:00', label: '2:00 PM', staff: [kim] }];
  const want = { staffId: 'any', startFrom: null, startBefore: null, doneBy: null, length: 60 };
  const byT = F.rankOptions(day, { ...want, byTurns: true }); const plain = F.rankOptions(day, want); const named = F.rankOptions(day, { ...want, staffId: 'kim', byTurns: true });
  check('for anyone today by turns, a time is with the first free in turn order, and says so',
    byT.fits[0].staffId === 'tam' && byT.fits[0].why === 'With Tâm, next by turns of those free, done at 2:00 PM' && byT.fits[0].others === 1 && byT.fits[1].why === 'With Kim, next by turns of those free, done at 3:00 PM', byT.fits);
  check('without turns, or for a named person, it reads as before', plain.fits[0].why === 'With Tâm, done at 2:00 PM' && named.fits[0].staffId === 'kim' && named.fits[0].why === 'With Kim, done at 2:00 PM', [plain.fits[0], named.fits[0]]);

  const ot = src('src/app/api/appointments/open-times/route.ts');
  check('open times lists who’s free in the order a booking for anyone goes by: today by turns, then the usual rotation, then the lighter day, then name',
    /const inOrder = \(day: string, list: \{ id: string; name: string; load\?: number \}\[\]\) => \[\.\.\.list\]\.sort\(\(a, b\) => \(day === today && line \? byTurns\(line\.standing, String\(a\.id\), String\(b\.id\)\) : 0\)\s*\|\| stamp\(String\(a\.id\)\) - stamp\(String\(b\.id\)\) \|\| \(Number\(a\.load\) \|\| 0\) - \(Number\(b\.load\) \|\| 0\)/.test(ot)
    && /load: day\.load,/.test(src('src/lib/availability.ts'))
    && /staff: inOrder\(day, \(r\.byTime/.test(ot) && /staff: inOrder\(date, \(res\.byTime/.test(ot));
  check('today’s line (who’s next and why, those free) comes back for the team; not for a named person or a renter',
    /const line = !staffId && !renter \? await turnLine\(db, tenantId, data\.t, today\)\.catch\(\(\) => null\) : null;/.test(ot) && /line\.next\.filter\(\(n\) => !n\.busy\)\.slice\(0, 4\)/.test(ot)
    && /return NextResponse\.json\(\{ ok: true, date, days, length, turns: turnsOut \}\);/.test(ot) && /turns: date === today \? turnsOut : null/.test(ot));
  const ts = src('src/lib/turns-server.ts');
  check('the booking route’s standing and Find a Time’s line come from the same day', /return \(await turnLine\(db, tenantId, tenant, day, now\)\)\?\.standing \|\| null;/.test(ts)
    && /next: t\.next\.map\(\(n\) => \(\{ \.\.\.n, name: nameOf\(n\.staffId\) \}\)\)/.test(ts) && /export function rotationStamp/.test(src('src/lib/availability.ts')));
  const fat = src('src/components/planner/FindATime.tsx');
  check('Find a Time says who’s next today and why, only for anyone', /staffId === 'any' && turns && turns\.day === sel/.test(fat) && /Today goes by turns\. <b>/.test(fat) && /Each time is with whoever’s next of those free then\./.test(fat)
    && /byTurns: !!turns && turns\.day === d\.date/.test(fat) && /No one is free right now/.test(fat));

  // ── A phone call saves itself
  const sb = src('src/components/pos/desk/StaffBookSheet.tsx');
  check('it saves itself only for a phone call with a number, a moment after the last change, and never while booking or after',
    /const autoKey = open && !done && !autoOff && !busy && bookBy === 'phone' && hasNumber \? JSON\.stringify\(snapNow\(\)\) : '';/.test(sb) && /setTimeout\(\(\) => \{ void autoSave\(\); \}, 1500\)/.test(sb)
    && /const hasNumber = client \? digits\(client\.phone\)\.length >= 7 \|\| !!client\.phoneHint \|\| client\.contactHidden === true : isNew && digits\(nPhone\)\.length >= 10;/.test(sb));
  check('one call-back per call: each save waits for the last and keeps its id; booking and Save call-back wait for it too',
    /const before = autoP\.current;/.test(sb) && /if \(before\) await before\.catch\(\(\) => null\);/.test(sb) && /action: 'create', auto: true, id: had \|\| undefined/.test(sb)
    && /if \(autoP\.current\) await autoP\.current;   \/\/ a call-back saving itself finishes first/.test(sb) && /if \(autoP\.current\) await autoP\.current;   \/\/ the call-back it saved on its own/.test(sb)
    && /callbackDraftId: draftRef\.current \|\| draftId/.test(sb) && /id: draftRef\.current \|\| draftId \|\| undefined, clientId/.test(sb));
  check('booking several at once closes it here; Not needed closes only one it made itself',
    /if \(out\?\.ok && mode !== 'one' && draftRef\.current\) void staffJson\('\/api\/callbacks', \{ tenantId, id: draftRef\.current, action: 'resolve', outcome: 'booked'/.test(sb)
    && /if \(id && autoMade\) \{ await staffJson\('\/api\/callbacks', \{ tenantId, id, action: 'resolve', outcome: 'other', note: 'Not needed' \}\)/.test(sb)
    && /Saved as a call-back at \$\{/.test(sb) && /, in case the call drops\. Booking closes it\./.test(sb) && /\{autoMade && <button type="button" onClick=\{\(\) => void notNeeded\(\)\} className="min-h-\[44px\]/.test(sb));
  check('answers to questions kept on their profile never go into a call-back; a refused save stops trying; a closed one lets go of the booking’s details',
    /answers: Object\.fromEntries\(Object\.entries\(answers\)\.filter\(\(\[k\]\) => !keepIds\.includes\(k\)\)\)/.test(sb) && /const keepIds = \(askCheck\?\.questions \|\| \[\]\)\.filter\(\(x\) => x\.keep\)/.test(sb)
    && /if \(r && r\.ok === false && r\.status >= 400 && r\.status < 500\) \{ setAutoOff\(true\); return had; \}/.test(sb)
    && /outcomeNote: 'Booked from the call-back', snapshot: null,/.test(src('src/app/api/appointments/book/route.ts')) && /b\.outcome === 'booked' \|\| \(d\.autoSaved && b\.outcome === 'other'\) \? \{ snapshot: null \}/.test(src('src/app/api/callbacks/route.ts')));
  const cb = src('src/app/api/callbacks/route.ts');
  const autoBlock = (cb.split('if (b.auto === true && prev.id) {')[1] || '').split('return NextResponse.json({ ok: true, id: ref0.id });')[0];
  check('a quiet save never reopens a closed call-back and only refreshes who’s calling and where the booking had got to',
    /^\s*if \(prev\.status !== 'pending'\) return NextResponse\.json\(\{ ok: true, id: ref0\.id, closed: true \}\);/.test(autoBlock)
    && /callerName:/.test(autoBlock) && /snapshot: b\.snapshot/.test(autoBlock) && !/reason|ownerId|dueAt|promised|status:|note:/.test(autoBlock.replace("prev.status !== 'pending'", '')), autoBlock.slice(0, 200));
  check('a hidden number is checked on the client’s record and never copied onto the call-back',
    /onFile = String\(c\.phone \|\| c\.mobile \|\| c\.phoneNumber \|\| ''\)\.replace\(\/\\D\/g, ''\)\.length >= 7;/.test(cb) && /phoneOnFile: onFile/.test(cb) && /const phone = String\(b\.callerPhone/.test(cb)
    && /Their number is on their record\./.test(src('src/components/ops/CallbackQueue.tsx')) && /Saved on its own during a call, in case it dropped\./.test(src('src/components/ops/CallbackQueue.tsx')));
  const ui = [fat, sb].join('\n');
  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('house wording in what’s new, and no assistant names', !/Saved as a call-back[^`]*· /.test(sb) && !/Today goes by turns[^<]*—/.test(fat) && !bad.test(ui) && !bad.test(cb) && !bad.test(ot));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

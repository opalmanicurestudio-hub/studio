// scripts/verify/today-arrange.verify.ts — Arrange your Today page (design board I; lib/today-arrange, api/today
// 'arrange', components/today/ArrangeToday, the dashboard):
// - Each person moves Today's parts up or down, across the top and beside the list, and shows or hides them.
// - Saved for them only, by the server, so it follows them from device to device; Put it back the usual way clears it.
// - What waits on you is never one of the parts: it always shows.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-arrange.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const A = await import('../../src/lib/today-arrange');
  const all = A.PARTS.map((p) => p.id);

  console.log('the parts');
  check('across the top and beside the list, and what waits on you is never one of them', A.PARTS.filter((p) => p.group === 'top').map((p) => p.id).join() === 'day,numbers,quick,lanes' && A.PARTS.filter((p) => p.group === 'side').map((p) => p.id).join() === 'team,repairs,snoozed,done,handled,bookings,week,lounge,working,low' && !all.some((id) => /waiting|need/.test(id)));
  check('the usual way, with nothing saved', A.arranged('top', null, all).join() === 'day,numbers,quick,lanes' && A.arranged('side', null, all).join() === 'team,repairs,snoozed,done,handled,bookings,week,lounge,working,low');
  check('only the parts that apply to the person here', A.arranged('top', null, ['numbers', 'day']).join() === 'day,numbers' && A.arranged('side', null, ['week']).join() === 'week');

  console.log('arranging');
  let a = A.moved(null, 'week', -1, all); for (let i = 0; i < 5; i++) a = A.moved(a, 'week', -1, all);
  check('a part moves up within its group, the rest keep their places', A.arranged('side', a, all).join() === 'week,team,repairs,snoozed,done,handled,bookings,lounge,working,low' && A.arranged('top', a, all).join() === 'day,numbers,quick,lanes');
  check('…not past the top or the bottom', A.arranged('side', A.moved(a, 'week', -1, all), all).join() === 'week,team,repairs,snoozed,done,handled,bookings,lounge,working,low' && A.arranged('side', A.moved(a, 'low', 1, all), all).join() === 'week,team,repairs,snoozed,done,handled,bookings,lounge,working,low');
  const some: any[] = ['snoozed', 'done', 'week', 'working'];
  check('…past a part that doesn’t apply here, never into a place nobody sees', A.arranged('side', A.moved(null, 'working', -1, some), some).join() === 'snoozed,done,working,week');
  const n = A.moved(null, 'numbers', -1, all);
  check('the numbers to the very top', A.arranged('top', n, all).join() === 'numbers,day,quick,lanes');
  const h = A.shownAs(n, 'lanes', false);
  check('hidden: off the page, still in the list to show again', A.arranged('top', h, all).join() === 'numbers,day,quick' && A.sequenceOf('top', h, all).join() === 'numbers,day,quick,lanes' && A.arranged('top', A.shownAs(h, 'lanes', true), all).join() === 'numbers,day,quick,lanes');
  check('how many that apply here are hidden', A.hiddenCount(h, all) === 1 && A.hiddenCount(h, ['day']) === 0);
  check('a part added to Today later goes in after the parts that usually come before it', A.arranged('side', { order: ['week', 'done'], hidden: [] }, all).join() === 'team,repairs,snoozed,week,done,handled,bookings,lounge,working,low' && A.arranged('side', { order: ['done', 'snoozed', 'week', 'lounge', 'working'], hidden: [] }, all).join() === 'team,repairs,done,snoozed,handled,bookings,week,lounge,working,low');
  check('the usual order with nothing hidden is the usual way (saved as nothing)', A.isUsual(null) && A.isUsual(A.USUAL) && A.isUsual(A.moved(A.moved(null, 'week', -1, all), 'week', 1, all)) && !A.isUsual(n) && !A.isUsual(A.shownAs(null, 'low', false)));

  console.log('kept clean');
  check('known parts only, each once', JSON.stringify(A.cleanArrange({ order: ['week', 'week', 'nope', 3, 'done'], hidden: ['lanes', 'x'] })) === JSON.stringify({ order: ['week', 'done'], hidden: ['lanes'] }));
  check('nothing to keep is the usual way', A.cleanArrange(null) === null && A.cleanArrange({ order: [], hidden: [] }) === null && A.cleanArrange('week') === null);

  console.log('kept by the server, for you only');
  const db: any = makeDb();
  const S = await import('../../src/lib/today-marks-server');
  const lee: any = { staffId: 's1', name: 'Lee Park', isManager: false, caps: [], role: 'staff' };
  const dev: any = { staffId: 's2', name: 'Dev Rao', isManager: true, caps: [], role: 'manager' };
  const r1 = await S.actOnMarks(db, 't1', lee, { action: 'arrange', arrange: { order: ['numbers', 'day', 'bogus'], hidden: ['week'] } });
  const l1: any = await S.listMarks(db, 't1', lee, null); const d1: any = await S.listMarks(db, 't1', dev, null);
  check('saved, cleaned, and read back for that person', r1.ok && JSON.stringify(l1.arrange) === JSON.stringify({ order: ['numbers', 'day'], hidden: ['week'] }));
  check('…nobody else’s page changes', d1.arrange === null);
  check('…their start page is kept alongside', (await S.actOnMarks(db, 't1', lee, { action: 'start', page: 'front-desk' })).ok && JSON.stringify((await S.listMarks(db, 't1', lee, null) as any).arrange) === JSON.stringify({ order: ['numbers', 'day'], hidden: ['week'] }));
  const r2 = await S.actOnMarks(db, 't1', lee, { action: 'arrange', arrange: null });
  check('Put it back the usual way clears it', r2.ok && (await S.listMarks(db, 't1', lee, null) as any).arrange === null);
  check('anything else is refused', !(await S.actOnMarks(db, 't1', lee, { action: 'arrange', arrange: ['week'] })).ok && !(await S.actOnMarks(db, 't1', lee, { action: 'arrange' })).ok);
  check('the route says so', /arrange \{ arrange \}\s+→ how you arranged your Today page/.test(src('src/app/api/today/route.ts')));

  console.log('on Today');
  const page = src('src/app/(app)/dashboard/page.tsx'), sheet = src('src/components/today/ArrangeToday.tsx'), hook = src('src/components/today/useNeedsYou.ts');
  check('the parts across the top and beside the list come in your order, less the ones you hid', /\{arranged\('top', arrange, applies\)\.map\(\(id\) => tops\[id\]\)\}/.test(page) && /\{arranged\('side', arrange, applies\)\.map\(\(id\) => sides\[id\]\)\}/.test(page));
  check('what waits on you isn’t one of them: it’s always there', /<TheDay rows=\{view\.rows\}/.test(page) && /<NeedsYou items=\{items\} pick=\{pick\}/.test(page) && !/tops\[|sides\[/.test(page.split('const tops')[0].slice(-200)));
  check('the page says how many are hidden, with Arrange your Today page', /parts of your Today page are hidden\./.test(page) && /One part of your Today page is hidden\./.test(page) && /Arrange your Today page<\/button>/.test(page));
  check('drawn your way at once from this device’s copy, and the button waits for the saved one', /const arrange = arrangeLoaded \? savedArrange : keptArrange;/.test(page) && /cf\.arrange\.\$\{tid\}\.\$\{meId\}/.test(page) && /disabled=\{!arrangeLoaded\}/.test(page) && /back=\{arrangeBtn\}/.test(page));
  check('Done with nothing changed saves nothing', /onSave\(isUsual\(draft\) \? null : draft\)/.test(sheet) && /\(backRef\.current\?\.current \|\| opener\)\?\.focus\?\.\(\)/.test(sheet));
  check('saved at once, and said when it didn’t save', /setMarksData\(\(d\) => \(d \? \{ \.\.\.d, arrange \} : d\)\)/.test(hook) && /action: 'arrange', arrange/.test(hook) && /That didn’t save/.test(hook));
  check('the sheet: up and down, shown or hidden, Done, Put it back the usual way, Cancel', /aria-label=\{`Move \$\{p\.name\} up`\}/.test(sheet) && /aria-label=\{`Move \$\{p\.name\} down`\}/.test(sheet) && /role="switch" aria-checked=\{on\}/.test(sheet) && />Done<\/button>/.test(sheet) && />Put it back the usual way<\/button>/.test(sheet) && />Cancel<\/button>/.test(sheet));
  check('…saved for you only, and says so', /It’s saved for you only\. Everyone else’s Today page keeps its own\./.test(sheet) && /What’s waiting on you always shows, so nothing that needs you is missed\./.test(sheet));
  check('…a dialog that keeps the keyboard in, closes on Escape and gives focus back', /role="dialog" aria-modal="true"/.test(sheet) && /e\.key === 'Escape'/.test(sheet) && /e\.key !== 'Tab'/.test(sheet) && /opener\)\?\.focus\?\.\(\)/.test(sheet) && /role="status" aria-live="polite"/.test(sheet));
  check('…44px buttons, and the writing rules', /h-11 w-11/.test(sheet) && /min-h-\[44px\]/.test(sheet) && !/uppercase|font-black|\{\/\*/.test(sheet) && !/ · /.test(sheet));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

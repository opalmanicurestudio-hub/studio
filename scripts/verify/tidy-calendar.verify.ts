// scripts/verify/tidy-calendar.verify.ts — Tidy my day isn't its own page anymore (design boards L and M): a day is
// tidied from the Calendar (any provider's, for a manager), what happens when a gap opens and the limits are in
// Automations, and old links land on the Calendar with the same provider and day.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/tidy-calendar.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');
const ui = (s: string) => s.split('\n').filter((l) => !/^\s*(\/\/|\/\*\*|\*)/.test(l)).join('\n');

(async () => {
  const planner = src('app/(app)/planner/page.tsx'); const sheet = src('components/tidy/TidySheet.tsx'); const gaps = src('components/tidy/GapSettings.tsx');
  const old = src('app/(app)/tidy/page.tsx'); const auto = src('app/(app)/settings/automations/page.tsx');

  console.log('From the Calendar');
  check('Tidy a day is in the Calendar’s More, on a computer and a phone', (planner.match(/\['Tidy a day', \(\) => setTidyFor\(\{ staffId: 'me', date: format\(currentDate, 'yyyy-MM-dd'\) \}\)\]/g) || []).length === 2);
  check('/planner?tidy=<provider>&date= opens it on that provider and day, and moves the Calendar there', /const tidyParam = searchParams\.get\('tidy'\); const tidyDateParam = searchParams\.get\('date'\)/.test(planner) && /setTidyFor\(\{ staffId: tidyParam, date: day \}\)/.test(planner) && /setCurrentDate\(new Date\(`\$\{day\}T12:00:00`\)\)/.test(planner) && /<TidySheet tenantId=\{tenantId\} staffId=\{tidyFor\.staffId\} date=\{tidyFor\.date\}/.test(planner));
  check('a manager picks any provider; anyone else tidies their own (the server decides who may)', /s\.boss && \(s\.staff \|\| \[\]\)\.length > 1 && <select aria-label="Provider"/.test(sheet) && /staffId !== 'me' && r\.boss/.test(sheet) && /<TidyPanel key=\{`\$\{who\}\$\{day\}`\} tenantId=\{tenantId\} staffId=\{who\} date=\{day\} whose=\{who !== s\.me \?/.test(sheet));
  check('someone else’s day says whose it is: “Jo finishes”, not “You finish”', /\$\{whose \? `\$\{whose\} finishes` : 'You finish'\} at \$\{p\.finishLabel\}/.test(src('components/tidy/TidyPanel.tsx')) && /whose \? `The gap joins \$\{whose\}’s break`/.test(src('components/tidy/TidyPanel.tsx')));
  check('the sheet closes with Escape or Close, and points to Automations', /e\.key === 'Escape' && !e\.defaultPrevented/.test(sheet) && /href="\/settings\/automations#gaps"/.test(sheet));
  check('a real dialog: focus once (not on every Calendar redraw), Tab stays inside, focus goes back on close', /close\.current\?\.focus\(\);\s+return \(\) => \{ if \(prev && document\.contains\(prev\)\) prev\.focus\(\); \}; \}, \[\]\);/.test(sheet) && /onCloseRef\.current = onClose/.test(sheet) && /e\.key !== 'Tab'/.test(sheet) && /onKeyDown=\{keys\}/.test(sheet));
  check('Escape inside a question to a client closes the question, not the sheet', /if \(e\.key === 'Escape' && !busy\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); back\.current = true; setOpen\(false\); \}/.test(src('components/tidy/TidyPanel.tsx')));
  check('nothing says “your” on someone else’s day', /whose \? `Or tidy \$\{whose\}’s day below, and \$\{whose\} finishes at/.test(src('components/tidy/TidyPanel.tsx')) && /gaps on \{whose \? `\$\{whose\}’s` : 'your'\} other days/.test(src('components/tidy/TidyPanel.tsx')));

  console.log('In Automations');
  check('When a gap opens, for a business that takes bookings', /takesBookings\(selectedTenant\) && <section id="gaps"/.test(auto) && /<GapSettings tenantId=\{tenantId\} \/>/.test(auto));
  check('for everyone, for one provider, and the limits; a manager changes them', /action: 'save_settings'/.test(gaps) && /byStaff: \{ \[who\]: \{ gapMode: e\.target\.value \|\| null \} \}/.test(gaps) && /maxEarlierMin/.test(gaps) && /minNoticeMin/.test(gaps) && /lightMax/.test(gaps) && /disabled=\{!boss \|\| busy\}/.test(gaps) && /A manager sets these\./.test(gaps));
  check('says how clients are asked, as it happens: one at a time, each yes final', /Clients are asked one at a time, each new time is held while they decide, and each yes is final\./.test(gaps));
  check('settings search finds it', /gap cancellation tidy my day waitlist move earlier/.test(src('lib/settings-registry.ts')));

  console.log('Old links');
  check('the old page and its notes open the Calendar with the same provider and day', /router\.replace\(`\/planner\?tidy=\$\{encodeURIComponent\(staff\)\}\$\{date \? `&date=\$\{date\}` : ''\}`\)/.test(old) && /q\.get\('staff'\)/.test(old));
  const L = await import('../../src/lib/today-items');
  const g = L.gapItems([{ id: 'o1', staffId: 'jo', staffName: 'Jo', when: 'today at 2:00 PM', date: '2026-11-28T19:00:00.000Z', minutes: 60, until: '1:30 PM', plans: 1, finish: '5:00 PM' }]);
  check('Today’s opening card opens the Calendar on that day', (g[0].action as any).href.startsWith('/planner?tidy=jo&date=2026-11-28'));

  console.log('Plain words, full-size buttons');
  const words = ui(sheet) + ui(gaps) + ui(old);
  check('no dots between words, no dashes for pauses, no uppercase, US spelling', !/ · |—|uppercase|Cancelled/.test(words) && !/ min\b(?!-)/.test(words));
  check('buttons and choices are 44px', !/h-9|h-10/.test(ui(sheet) + ui(gaps)) && /h-11/.test(sheet) && /h-11/.test(gaps));
  check('no red', !/#b42318|RED/.test(words));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

// Checks how the planner reads and moves (board PL-03, "Planner information hierarchy & interaction"):
//  - the time down the side and the people across the top stay in view as the day scrolls either way
//  - a quick summary of a visit on hover or keyboard focus (computers), shut while the quick menu is open and not
//    reopened by the focus the menu hands back
//  - arrow keys move between visits (up and down a column by time, left and right to the nearest in the next column);
//    the header's day keys never fire while you do
//  - the week's card folds away and stays folded on this computer; density and the list view stay one tap away
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-scan.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const read = (p: string) => readFileSync(p, 'utf8');
const grid = read('src/components/planner/DayTimeline.tsx');
const card = read('src/components/planner/AppointmentCard.tsx');
const head = read('src/components/planner/PlannerHeader.tsx');
const page = read('src/app/(app)/planner/page.tsx');

console.log('Always in view');
check('the people across the top and the time down the side stay put while the day scrolls', /className="sticky top-0 z-20 grid col-start-2/.test(grid) && /cn\("sticky left-0 z-10 bg-background"/.test(grid));
check('day, views, filters and Book sit above the day, outside its scroll', /<PlannerHeader date=\{currentDate\}/.test(page) && /viewControls=\{/.test(page) && /onBook=\{/.test(page));

console.log('A visit at a glance');
check('a summary on hover or keyboard focus, from the existing tooltip', /import \{ Tooltip, TooltipContent, TooltipProvider, TooltipTrigger \} from '@\/components\/ui\/tooltip';/.test(card) && /<TooltipTrigger asChild>/.test(card) && /data-visit-card/.test(card));
check('it says what the card may not have room for: the service and add-ons, the time and length, who, and everything that needs you', /, with \$\{andList\(addOnNames\)\}/.test(card) && /const wholeMin = Math\.max\(1, Math\.round\(expectedMinutes\(appointment, service, allServices \|\| \[\]\)\) \|\| safeDuration\);/.test(card) && /const shownEnd = addMinutes\(shownStart, wholeMin\);/.test(card) && /`\$\{timeSpan\(shownStart, shownEnd\)\}, \$\{mins\(wholeMin\)\}/.test(card) && /`With \$\{andList\(involvedStaff\.map/.test(card) && /\.\.\.needs\.all,/.test(card) && /all: \[\.\.\.alert, \.\.\.info\]\.map\(\(x\) => x\.text\)/.test(card));
check('computers only; shut while the quick menu is open; not reopened by the focus the menu gives back', /open=\{!isPhone && tipOpen && !menuOpen\}/.test(card) && /if \(o && tipSkip\.current\) \{ tipSkip\.current = false; return; \}/.test(card) && /tipSkip\.current = true; cardRef\.current\?\.focus\(\);/.test(card));

console.log('Moving with the keyboard');
check('arrow keys move between visits: a column by time, then the nearest in the next column', /const arrowBetweenVisits = \(e: React\.KeyboardEvent\) =>/.test(grid) && /onKeyDown=\{\(e\) => \{ moved\(\); arrowBetweenVisits\(e\); \}\}/.test(grid) && /data-col-index=\{colIndex\}/.test(grid)
  && /Math\.abs\(a\.top - me\.top\) - Math\.abs\(b\.top - me\.top\)/.test(grid) && /to = col\[col\.indexOf\(me\) \+ \(e\.key === 'ArrowDown' \? 1 : -1\)\];/.test(grid) && /e\.preventDefault\(\); to\.el\.focus\(\); to\.el\.scrollIntoView\(\{ block: 'nearest', inline: 'nearest' \}\);/.test(grid));
check('the header’s day keys stay out of it (and out of menus and dialogs)', /if \(e\.defaultPrevented \|\| \(\(e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'\) && el\?\.closest\?\.\('\[data-visit-card\], \[role="menu"\], \[role="dialog"\]'\)\)\) return;/.test(head));
check('Enter still opens the visit, from the card itself only', /onKeyDown=\{\(e\) => \{ if \(e\.target !== e\.currentTarget\) return; if \(e\.key === 'Enter' \|\| e\.key === ' '\)/.test(card));

console.log('Room on the screen');
check('the week’s card folds away, kept on this computer', /localStorage\.setItem\('cf_planner_week_card', n \? 'shut' : 'open'\)/.test(head) && />Show the week<\/button>/.test(head) && /aria-label="Fold the week away"/.test(head));
check('density and the list view stay one tap away', /density === 'compact' \? 'Roomy cards' : 'Compact cards'/.test(page) && /\['board', 'agenda', 'week', 'month'\] as const/.test(page));
check('US spelling on the needs-you line', /canceled today, \$\{showCancelled/.test(page) && !/cancelled today/.test(page));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);

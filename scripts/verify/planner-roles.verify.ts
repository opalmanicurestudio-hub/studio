// Checks the planner by role and its kept place (board PL-01, "Role-specific calendar workspaces"):
//  - what you see is the owner's setting for your role ("See everyone's bookings"), not the role's name: the front desk
//    sees every column; someone without it sees only visits they're on, in every view (day, list, week, month, phone)
//  - the planner keeps your place for the tab (day, person, scroll), so coming back opens where you were, for a few hours
//  - a day opens at now once; a visit changing never throws the grid back to now
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-roles.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { shownFor, readPlace, placeDay, keepSpot, PLACE_KEEPS_MS } from '../../src/lib/planner-place';

const read = (p: string) => readFileSync(p, 'utf8');

console.log('Who sees which visits');
const visits = [
  { id: 'a', staffId: 'me' },
  { id: 'b', staffId: 'kim' },
  { id: 'c', staffId: 'kim', checkoutState: { serviceStaffOverrides: { addon1: 'me' } } },
  { id: 'd', staffId: 'kim', assignedStaffIds: ['me'] },
];
check('everyone, with the setting', shownFor(visits, true, 'me').length === 4);
check('without it, only visits you’re on: as the lead, on an add-on, or on a step', JSON.stringify(shownFor(visits, false, 'me').map((v) => v.id)) === JSON.stringify(['a', 'c', 'd']));
check('nobody signed in yet: nothing is taken away while it loads', shownFor(visits, false, null).length === 4);

const page = read('src/app/(app)/planner/page.tsx');
check('the setting decides, never the role’s name (the front desk is a "staff" role that sees everyone), and nothing is decided until the role is known', /const roleKnown = !isTenantLoading && role != null;\n  const seesAll = roleKnown && can\('bookings\.all'\);/.test(page) && !/role === 'staff'/.test(page)
  && /if \(!seesAll && me\) return real\.filter\(\(s: any\) => s\.id === me\);/.test(page) && /if \(!roleKnown\) return;\n    if \(columns\.length > 0/.test(page));
check('“you” is your staff record (which can differ from your sign-in), as everywhere else', /staffId: myId \} = useTenant\(\);/.test(page) && /const me = myId \|\| currentUser\?\.uid \|\| null;/.test(page) && /shownFor\(appointments \|\| \[\], seesAll, me\)/.test(page));
check('the board (rooms and chairs too), requests waiting, canceled today, the week strip and tomorrow’s unconfirmed count only visits you may see', /const drawn: typeof shownAppointments = pend \? shownAppointments\.map/.test(page) && /drawn\.filter\(a => isSameDay\(safeDate\(a\.startTime\), targetDateStart\)\)/.test(page)
  && /return shownAppointments\n      \.filter\(a => isAwaitingApproval\(a\)/.test(page) && /\(\) => shownAppointments\.filter\(a =>\n      isSameDay/.test(page) && /for \(const a of shownAppointments as any\[\]\)/.test(page) && /unconfirmedOn\(shownAppointments,/.test(page));
check('a visit shows in the column of everyone on it (an add-on given to another provider too)', /\(\(a as any\)\.assignedStaffIds \|\| \[\]\)\.forEach/.test(page));
check('picking a person shows every visit they’re on, not only the ones they lead: the list, the phone’s Now and day, the week, the phone header', [['src/components/planner/AgendaView.tsx', "(providerFilter === 'all' || providersOf(a).includes(providerFilter))"], ['src/components/planner/NowFirst.tsx', "(providerFilter === 'all' || providersOf(a).includes(providerFilter))"],
  ['src/components/planner/RangeViews.tsx', 'c.list.filter((a: any) => providersOf(a).includes(provider))'], ['src/components/planner/PhonePlanner.tsx', 'appointments.filter((a: any) => providersOf(a).includes(provider))'], ['src/app/(app)/planner/page.tsx', "(agendaProvider === 'all' || providersOf(a).includes(agendaProvider))"]].every(([f, t]) => read(f).includes(t)));
check('every view gets the same visits and people: day list, list, week, month, the phone header and the computer header', /const dayAppointments = useMemo\(\(\) => shownAppointments\.filter/.test(page)
  && /<WeekView date=\{currentDate\} appointments=\{shownAppointments\}/.test(page) && /<MonthView date=\{currentDate\} appointments=\{shownAppointments\}/.test(page)
  && /<PhoneHeader date=\{currentDate\} onDate=\{\(d: Date\) => setCurrentDate\(d\)\} appointments=\{shownAppointments\}/.test(page) && /appointments=\{shownAppointments\} staff=\{viewTeam\} events=/.test(page)
  && (page.match(/staff=\{viewTeam\}/g) || []).length >= 6 && /const phoneProviders = viewTeam;/.test(page));
check('without the setting, your own visits open first and "Show first" isn’t offered', /if \(roleKnown && !seesAll && currentUser\?\.uid && me\)/.test(page) && /setAgendaProvider\(me\);/.test(page) && /\{seesAll && <label className="flex items-center justify-between gap-3 text-\[15px\]">Show first/.test(page));

console.log('Your place, kept for the tab');
const now = Date.parse('2026-12-18T15:00:00Z');
const kept = JSON.stringify({ date: '2026-12-21', provider: 'kim', col: 'kim', spots: { '2026-12-21': { min: 630, left: 280 }, 'bad': { min: 1 }, '2026-12-22': { min: 'x' } }, at: now - 3600000 });
const p = readPlace(kept, now);
check('a recent place comes back whole, with only sound spots', !!p && p.date === '2026-12-21' && p.provider === 'kim' && p.spots['2026-12-21'].min === 630 && p.spots['2026-12-21'].left === 280 && Object.keys(p.spots).length === 1 && placeDay(p)!.getDate() === 21 && placeDay(p)!.getMonth() === 11);
let many: any = {}; for (let d = 1; d <= 20; d++) many = keepSpot(many, `2026-12-${String(d).padStart(2, '0')}`, { min: 600 + d, left: 0 });
check('a spot for each day you look at, the last two weeks of them', Object.keys(many).length === 14 && many['2026-12-20'].min === 620 && !many['2026-12-01'] && keepSpot(many, '2026-12-10', { min: 2000, left: -5 })['2026-12-10'].min === 1440);
check('an old one doesn’t (the next morning opens on that day’s today), nor one that’s broken', readPlace(JSON.stringify({ date: '2026-12-21', at: now - PLACE_KEEPS_MS - 1 }), now) === null
  && readPlace('{oops', now) === null && readPlace(JSON.stringify({ date: 'Monday', at: now }), now) === null && readPlace(null, now) === null);
check('the planner starts from your kept day, person and column (kept per person), and writes them back as they change', /const placeKey = `\$\{PLACE_KEY\}_\$\{currentUser\?\.uid \|\| 'me'\}`;/.test(page) && /const \[currentDate, setCurrentDate\] = useState<Date>\(\(\) => placeDay\(place\) \|\| new Date\(\)\);/.test(page)
  && /useState<string>\(place\?\.provider \|\| 'all'\)/.test(page) && /useState<string>\(place\?\.col \|\| ''\)/.test(page) && /sessionStorage\.setItem\(placeKey/.test(page) && /spots=\{spots\.current\} onPlace=\{onGridPlace\} placeAgain=\{placeAgain\}/.test(page));
const grid = read('src/components/planner/DayTimeline.tsx');
check('the day opens where you left it (in minutes, so the first hour moving or density changing don’t shift it), else today at now; placed again as the day settles until you move it; a visit changing never throws it back', /else if \(userMoved\.current && !again\) return;/.test(grid)
  && /el\.scrollTo\(\{ top: Math\.max\(0, \(sp\.min - START_HOUR \* 60\) \* PX_PER_MIN\), left: sp\.left \}\)/.test(grid)
  && /\}, \[spotDay, displayedColumns\.length, START_HOUR, PX_PER_MIN, placeAgain\]\);/.test(grid) && !/\}, \[date, columns, START_HOUR, PX_PER_MIN\]\);/.test(grid)
  && /min: START_HOUR \* 60 \+ t\.scrollTop \/ PX_PER_MIN/.test(grid) && /onWheel=\{moved\} onPointerDown=\{moved\}/.test(grid) && /onKeyDown=\{\(e\) => \{ moved\(\); arrowBetweenVisits\(e\); \}\}/.test(grid));
check('on a phone, closing the visit page puts the day back where you were', /if \(visitWasOpen\.current && !phoneVisitOpen\) setPlaceAgain\(\(n\) => n \+ 1\);/.test(page));
check('opening a visit keeps the planner underneath (a page on phones, a panel on computers)', /the planner stays mounted underneath \(hidden\), so Back returns to the same spot/.test(page));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);

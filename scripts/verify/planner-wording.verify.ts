// Checks the planner's wording (design canvas PL-00, "Wording and look"), across the screens a phone shows and the
// cards and words they share with a computer:
// - "minutes", never "min"; commas and short sentences, never dots between words or dashes for pauses; dates the US way;
//   no capitals for emphasis ("TODAY", "OVER"); US spelling ("color"); "In progress", never "In service" or "in the chair".
// - On a phone the day's list doesn't repeat the bar of people the planner's header already has.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-wording.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');
// What a person reads: string and JSX text, without comments.
const shown = (p: string) => src(p).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '').replace(/\{\/\*.*?\*\/\}/g, '')).join('\n');

(async () => {
  const files = {
    today: shown('src/components/planner/NowFirst.tsx'),
    phone: shown('src/components/planner/PhonePlanner.tsx'),
    ranges: shown('src/components/planner/RangeViews.tsx'),
    agenda: shown('src/components/planner/AgendaView.tsx'),
    grid: shown('src/components/planner/DayTimeline.tsx'),
    card: shown('src/components/planner/AppointmentCard.tsx'),
    page: shown('src/app/(app)/planner/page.tsx'),
    steps: shown('src/components/planner/StepTimeline.tsx'),
  };

  console.log('Words every planner screen shares');
  check('the visit’s state says In progress and how many minutes over', /servicing: 'In progress'/.test(files.agenda) && /`\$\{over\} minute\$\{over === 1 \? '' : 's'\} over`/.test(files.agenda) && !/In service/.test(files.agenda + files.card));
  check('…a request just needs an answer, with no dash', /return \{ word: 'Needs an answer'/.test(files.agenda) && !/Request — needs/.test(files.agenda));
  check('…marks read in full: usually longer, minutes late, on the way', /`Usually \$\{mins\(ex\)\} longer`/.test(files.agenda) && /`\$\{mins\(a\.lateTimeMinutes\)\} late`/.test(files.agenda) && /`On the way, about \$\{mins\(a\.clientTrip\.etaMin\)\}`/.test(files.agenda));
  check('…“1 minute”, never “1 minutes”', /export const mins = \(n: number\) => `\$\{n\} minute\$\{n === 1 \? '' : 's'\}`/.test(files.agenda) && ['card', 'grid', 'steps'].every((k) => /const mins = \(n: number\) =>/.test((files as any)[k])));

  console.log('Today on a phone');
  check('no dots between words', !/· /.test(files.today));
  check('“2 need an answer”; “Up next” and “Done today” with “4 visits, an open stretch” on the right', /\{requests\.length\} need\{requests\.length === 1 \? 's' : ''\} an answer/.test(files.today) && /title="Up next" right=\{`\$\{upNext\.length\} visit\$\{upNext\.length === 1 \? '' : 's'\}\$\{gaps \? `, \$\{gaps === 1 \? 'an open stretch'/.test(files.today) && /title="Done today" right=\{`\$\{done\.length\} visit/.test(files.today));
  check('the current visit reads “40 minutes in, about 50 to go” and “Next: Nora at 4:45”', /`\$\{inMin\} minute\$\{inMin === 1 \? '' : 's'\} in, about \$\{Math\.max\(0, bookedMin - inMin\)\} to go`/.test(files.today) && /`Next: \$\{first\(nx\)\} at \$\{format\(safe\(nx\.startTime\), 'h:mm'\)\}/.test(files.today) && /`\$\{format\(started, 'h:mm'\)\} to about /.test(files.today));
  check('an open stretch says when, who’s free and how long, in hours and minutes', /head=\{`Open \$\{timeSpan\(g\.gap\.at, /.test(files.today) && /\$\{duration\(g\.gap\.minutes\)\} nobody has booked`/.test(files.today) && /export const duration = /.test(files.agenda) && !/\} min\b/.test(files.today));

  console.log('The day, the list, the week and the month');
  check('cards: minutes over, minutes late, on the way, in progress', /`\$\{mins\(clock\.over\)\} over`/.test(files.card) && /`\$\{mins\(late\)\} late`/.test(files.card) && /'On the way'/.test(files.card) && /'In progress'/.test(files.card) && !/En route|Late · |· ~|In service/.test(files.card));
  check('steps: “Set-up, 5 minutes left”, “3 minutes over”, “Now: Processing, …”, times “to”, no dots', /`\$\{s\.label\}, \$\{mins\(lt\.leftMin\)\} left`/.test(files.steps) && /Now: \{cur\.label\}<\/b>, /.test(files.steps) && /\{clock\(s\.fromMs\)\} to \{clock\(s\.toMs\)\}/.test(files.steps) && !/· | min over| min left| min behind| min ahead| min in all| min late|\} min<| more min`/.test(files.steps) && /\{m\} more minutes<\/button>/.test(files.steps));
  check('screen readers hear the same comma, not a dash', !/— book here/.test(files.grid + files.agenda));
  check('the grid: “Over by” in amber (red is for destructive), minutes open, times “to”, no capitals or dots', /style=\{\{ color: 'var\(--warn-ink\)' \}\}>Over by \{fmt\(now - endMs\)\}/.test(files.grid) && /\{mins\(b - a\)\} open/.test(files.grid) && /\$\{fmtT\(startTime\)\} to \$\{fmtT\(endTime\)\}/.test(files.grid) && !/OVER \+|` · |'· /.test(files.grid));
  check('the week: “Dec 7 to 13”, “Today”, “19 visits, 62% full”, 44-pixel arrows', /`\$\{format\(w0, 'MMM d'\)\} to /.test(files.ranges) && /font-semibold" style=\{\{ color: 'var\(--accent\)' \}\}>Today<\/span>/.test(files.ranges) && /% full<\/span>/.test(files.ranges) && /aria-label="Previous week" onClick=\{\(\) => onWeek\(addDays\(w0, -7\)\)\} className="h-11 w-11/.test(files.ranges));
  check('…dates the US way, no capitals, no dots', !/'EEEE d MMMM'|'d MMM'|'d MMMM'|TODAY|` · /.test(files.ranges));
  check('the list: no dots, and on a phone no second bar of people', !/` · |<\/b> · /.test(files.agenda) && /\{!hideProviders && <div className="flex gap-2 overflow-x-auto border-b/.test(files.agenda) && /\{isMobile && phoneView === 'list' && <DayList /.test(files.page) && !/from '@\/components\/planner\/PhonePlanner'/.test(shown('src/components/planner/DayList.tsx')));

  console.log('The planner page and More');
  check('“Running late” offers 10 minutes, not 10 min', /\{m\} minutes<\/button>/.test(files.page) && !/\{m\} min<\/button>/.test(files.page));
  check('view settings: US spelling, no dots, no “in the chair”', />Card color<select/.test(files.page) && !/>[^<{]*colour|in the chair|· just for you/.test(files.page));
  check('More: “Waiting list, 4”, “Bills due, 2”, “Live now:”, no dashes', /`Waiting list, \$\{openWaitlistCount\}`/.test(files.page) && /`Bills due, \$\{billInstancesWithDefinitions\.length\}`/.test(files.page) && /'Live now: '/.test(files.page) && !/cancelled today — /.test(files.page));
  check('the More sheet’s requests read “Gel manicure, Fri, Dec 11 at 2:00 PM, with Mia”', /'EEE, MMM d'\)\} at \{format\(safe\(a\.startTime\), 'h:mm a'\)\}\{prov\(a\) \? `, with \$\{prov\(a\)\}`/.test(files.phone) && !/Needs you · /.test(files.phone));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// Checks the phone planner matches the design canvas boards (PL-01 Today, PL-03 the week, and the header, bottom bar
// and sheets every board shares):
// - One set of rows (components/planner/PlannerRows): a visit with its start and end, a bar in its state's color, the
//   client and service, its marks and an initials circle; an open stretch as a dashed card with Book; a day of the week
//   with its count, money, how full (amber when nearly full) and a line.
// - Today: the visit happening now is one dark card (ink in progress, amber when over, green when here or ready to pay)
//   that stays dark in dark mode, with 50-pixel buttons, how far along it is, and who's next.
// - The week on a phone is a list of days to tap; the header's title, strip and people; the bottom bar with Book in the
//   middle; Book and More as lists with an icon and a line under each.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-design.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');
const shown = (p: string) => src(p).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');

(async () => {
  const rows = src('src/components/planner/PlannerRows.tsx');
  const today = src('src/components/planner/NowFirst.tsx');
  const ranges = src('src/components/planner/RangeViews.tsx');
  const phone = src('src/components/planner/PhonePlanner.tsx');
  const page = src('src/app/(app)/planner/page.tsx');

  console.log('The rows every phone screen shares');
  check('a visit: 68 pixels tall, a 58-pixel column with start and end, a 4-pixel bar in its state’s color', /min-h-\[68px\]/.test(rows) && /w-\[58px\] shrink-0 flex-col tabular-nums/.test(rows) && /format\(safe\(a\.endTime \|\| a\.startTime\), 'h:mm'\)/.test(rows) && /w-1 shrink-0 self-stretch rounded-full" style=\{\{ background: st\.color \}\}/.test(rows));
  check('…the client at 15 pixels, the service at 13, marks as small pills, and a 32-pixel initials circle', /truncate text-\[15px\] font-semibold">\{clientName\}/.test(rows) && /truncate text-\[13px\]/.test(rows) && /text-\[11\.5px\] font-semibold/.test(rows) && /h-8 w-8 shrink-0 items-center justify-center rounded-full/.test(rows));
  check('…a warning or over time is amber, never red', /tag\(st\.word, 'var\(--warn, #b45309\)'\)/.test(rows) && !/#b42318|--bad-ink|--danger/.test(rows.slice(rows.indexOf('export function VisitRow'), rows.indexOf('export function GapCard'))));
  check('an open stretch is a dashed card with Book, 44 pixels to tap', /rounded-2xl border-\[1\.5px\] border-dashed/.test(rows) && /h-11 shrink-0 rounded-full px-4/.test(rows) && /action = 'Book'/.test(rows));
  check('a day of the week: count and money, an 8-pixel bar (amber above 85% full), today on a soft background', /min-h-\[72px\]/.test(rows) && /relative h-2 rounded-full/.test(rows) && /pct > 85 \? 'var\(--warn, #b45309\)'/.test(rows) && /background: today \? 'var\(--soft, #f5f5f7\)'/.test(rows));
  check('…tapping a day says which day it opens', /aria-label=\{`Open \$\{format\(date, 'EEEE, MMMM d'\)\}`\}/.test(rows));

  console.log('Today');
  check('Today uses the shared rows, open stretches and headings', /import \{ VisitRow, GapCard, SectionHead, PLANNER_PAGE, plannerCard, timeSpan \} from '@\/components\/planner\/PlannerRows'/.test(today) && /<GapCard head=/.test(today) && /<SectionHead title="Up next"/.test(today));
  check('the now card: ink in progress, amber when over, green when here or ready to pay', /'bg-\[#7a3e09\]'/.test(today) && /'bg-\[#16171a\] dark:bg-\[#24262b\]'/.test(today) && /'bg-\[#1f4d36\]'/.test(today));
  check('…its colors are classes, so dark mode doesn’t turn it light (globals.css remaps an inline ink or white)', !/style=\{\{ background: tone/.test(today) && !/background: '#fff', color: '#16171a'/.test(today) && /const solid = 'bg-\[#fff\] text-\[#16171a\]'/.test(today) && /rounded-3xl p-4 text-\[#fff\] \$\{tone\}/.test(today));
  check('…the name at 26 pixels, how far along it is, who’s next, and 50-pixel buttons', /text-\[26px\] font-semibold/.test(today) && /in, about \$\{Math\.max\(0, bookedMin - inMin\)\} to go/.test(today) && /chip\(`Next: \$\{first\(nx\)\}/.test(today) && /const main = 'h-\[50px\] rounded-full/.test(today));
  check('…a white button for the next step and an outlined one for the rest', /onFinish\(now\)\} className=\{`\$\{main\} \$\{solid\}`\}>Finished/.test(today) && /onStart\(now\)\} className=\{`\$\{main\} \$\{solid\}`\}>Start/.test(today) && /border: '1px solid rgba\(255,255,255,\.35\)'/.test(today));
  check('the page is light grey behind white cards (and dark in dark mode)', /PLANNER_PAGE = 'bg-\[#f7f7f8\] dark:bg-\[#111214\]'/.test(rows) && /\$\{PLANNER_PAGE\}/.test(today));

  console.log('The day as a list on a phone');
  const list = src('src/components/planner/DayList.tsx');
  check('the page shows the phone list, and the computer keeps its list with the panel', /\{isMobile && phoneView === 'list' && <DayList /.test(page) && /\{!isMobile && plannerView === 'agenda' && \(/.test(page));
  check('…now, later today with open stretches to book, earlier today folded away', /<SectionHead title="Now" right=\{format\(now, 'h:mm a'\)\} \/>/.test(list) && /today \? 'Later today'/.test(list) && /title="Earlier today"/.test(list) && /useState\(false\)/.test(list));
  check('…“Ana is open 5:15 to 6:30 PM” with everyone, “Open …” for one person, and Book', /`\$\{first\(r\.staff\.name\) \|\| 'Someone'\} is open \$\{timeSpan\(r\.at, end\)\}`/.test(list) && /`Open \$\{timeSpan\(r\.at, end\)\}`/.test(list) && /onBookAt\(r\.staff\.id, r\.at\)/.test(list));
  check('…a day that’s gone offers nothing to book', /past \? rows\.filter\(\(r\) => r\.kind !== 'gap'\)/.test(list));
  check('…nor does time that’s gone today: past stretches drop off, and today’s are worked out again each minute', /!\(r\.kind === 'gap' && endOf\(r\) <= now\)/.test(list) && /const minute = isToday\(date\) \? Math\.floor\(Date\.now\(\) \/ 60000\) : 0;/.test(src('src/components/planner/AgendaView.tsx')));
  check('…open stretches leave out blocked time and days off, as the week does', /if \(theirBlocks\.some\(\(x: any\) => x\.allDay\)\) continue;/.test(src('src/components/planner/AgendaView.tsx')) && /\.\.\.blockSpans\]\.sort/.test(src('src/components/planner/AgendaView.tsx')));
  check('…a day ahead with nothing booked says “Open times”, not “Booked”', /visitsIn\(later\) \? 'Booked' : 'Open times'/.test(list));
  check('…tapping a visit opens its page (no select-then-double-tap on a phone)', /onOpen=\{onOpen\} \/>/.test(list) && /onOpen=\{\(a: any\) => \{ setSelectedAppointment\(a\); setIsDetailsOpen\(true\); \}\}/.test(page));
  check('…both lists take their rows from one place', /export function useDayRows\(/.test(src('src/components/planner/AgendaView.tsx')) && /useDayRows\(\{ date, appointments, staff, providerFilter, extras, withGaps: !!onBookAt \}\)/.test(list));
  {
    const { timeSpan } = await import('../../src/components/planner/PlannerRows');
    const { duration } = await import('../../src/components/planner/AgendaView');
    const d = (h: number, m = 0) => { const x = new Date(2026, 11, 10); x.setHours(h, m, 0, 0); return x; };
    check('times: “2:00 to 3:30 PM”, and “11:30 AM to 1:00 PM” across noon', timeSpan(d(14), d(15, 30)) === '2:00 to 3:30 PM' && timeSpan(d(11, 30), d(13)) === '11:30 AM to 1:00 PM');
    {
      const React = await import('react'); const { renderToString } = await import('react-dom/server');
      const { useDayRows } = await import('../../src/components/planner/AgendaView');
      const day = new Date(); day.setDate(day.getDate() + 2); day.setHours(0, 0, 0, 0);
      const at = (h: number, m = 0) => { const x = new Date(day); x.setHours(h, m, 0, 0); return x.toISOString(); };
      const hours = { enabled: true, start: '09:00', end: '13:00' }; const week: any = {}; ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].forEach((k) => (week[k] = hours));
      const ana = { id: 'ana', name: 'Ana Park', availability: { week } }; const cora = { id: 'cora', name: 'Cora Diaz', availability: { week } };
      let got: any[] = [];
      const Probe = () => { got = useDayRows({ date: day, appointments: [{ id: 'v1', staffId: 'ana', startTime: at(9), endTime: at(10), status: 'confirmed' }], staff: [ana, cora], providerFilter: 'all', withGaps: true,
        extras: [{ id: 'b1', itemType: 'block', staffId: 'ana', startTime: at(11), endTime: at(12) }, { id: 'b2', itemType: 'block', staffId: 'cora', startTime: at(0), allDay: true }] }); return null; };
      renderToString(React.createElement(Probe));
      const gaps = got.filter((r) => r.kind === 'gap').map((r) => `${r.staff.id} ${r.at.getHours()}:${String(r.at.getMinutes()).padStart(2, '0')} ${r.minutes}`);
      check('the day’s open stretches go round a lunch block, and someone off all day has none', JSON.stringify(gaps) === JSON.stringify(['ana 10:00 60', 'ana 12:00 60']), gaps);
    }
    check('lengths: “45 minutes”, “1 hour”, “3 hours 20 minutes”, “1 minute”', duration(45) === '45 minutes' && duration(60) === '1 hour' && duration(200) === '3 hours 20 minutes' && duration(1) === '1 minute');
  }

  console.log('The week on a phone');
  check('a list of days in one card, each opening its day', /import \{ DayRow, plannerCard \} from '@\/components\/planner\/PlannerRows'/.test(ranges) && /<DayRow /.test(ranges) && /onOpen=\{\(\) => onOpenDay\(c\.d\)\}/.test(ranges));
  check('…closed days say so; a line for today, events, who’s off, and how full', /'Closed'/.test(ranges) && /is off`\)/.test(ranges) && /'Nearly full'/.test(ranges));
  check('…money only for people who see it', /showMoney=\{!!showProfitability\}/.test(page));
  check('…“3 open times”: an hour or more, person by person, or “Full” and “Nearly full”', /`\$\{opens\} open time\$\{opens === 1 \? '' : 's'\}`/.test(ranges) && /info\.full >= 0\.95 \? 'Full'/.test(ranges));
  {
    const { openTimes } = await import('../../src/components/planner/PlannerHeader');
    const day = new Date(); day.setDate(day.getDate() + 3); day.setHours(0, 0, 0, 0);
    const at = (h: number, m = 0) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString(); };
    const hours = { enabled: true, start: '09:00', end: '19:00' }; const week: any = {}; ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].forEach((k) => (week[k] = hours));
    const mia = { id: 'mia', name: 'Mia Lopez', availability: { week } };
    const visits = [{ staffId: 'mia', startTime: at(10), endTime: at(11), status: 'confirmed' }, { staffId: 'mia', startTime: at(13), endTime: at(14), status: 'confirmed' }, { staffId: 'mia', startTime: at(16), endTime: at(16, 30), status: 'cancelled' }];
    check('open times: 9 to 10, 11 to 1 and 2 to 7 are three; a canceled visit doesn’t fill time', openTimes(day, visits, [mia]) === 3);
    check('…blocked time counts as taken (2 to 7 blocked from 2:30 leaves under an hour)', openTimes(day, visits, [mia], [{ staffId: 'mia', startTime: at(14, 30), endTime: at(19) }]) === 2);
    check('…a day off has none, and nor does a day that’s gone', openTimes(day, visits, [mia], [{ staffId: 'mia', startTime: at(0), allDay: true }]) === 0 && openTimes(new Date(Date.now() - 3 * 86400000), [], [mia]) === 0);
    check('…stretches under an hour don’t count', openTimes(day, [{ staffId: 'mia', startTime: at(9, 30), endTime: at(18, 30), status: 'confirmed' }], [mia]) === 0);
  }

  console.log('Header, bottom bar and sheets');
  check('the title: the day in full, 22 pixels, semibold', /text-\[22px\] font-semibold leading-tight tracking-\[-0\.02em\][^"]*">\{format\(date, 'EEEE, MMMM d'\)\}/.test(phone));
  check('the week strip: 58-pixel days with a dot', /flex min-h-\[58px\] flex-col items-center justify-center gap-0\.5 rounded-\[14px\]/.test(phone) && /h-\[5px\] w-\[5px\] rounded-full/.test(phone));
  check('people: 44-pixel chips with an initials circle, ink outline when chosen', /flex min-h-11 shrink-0 items-center gap-1\.5 rounded-full border/.test(phone) && /flex h-6 w-6 items-center justify-center rounded-full/.test(phone));
  check('the bottom bar: Today, Day, Book as a filled circle, Week, More with an amber count', /aria-label="Book" className="flex h-12 w-12 items-center justify-center rounded-full"/.test(phone) && /h-\[18px\] min-w-\[18px\]/.test(phone));
  check('Today in the bottom bar goes to today, and shows as current only when today is showing', /onView=\{\(v\) => \{ if \(v === 'now'\) setCurrentDate\(startOfDay\(new Date\(\)\)\); choosePhoneView\(v === 'grid' && phoneView !== 'grid' && phoneView !== 'list' \? phoneDayPick : v\); \}\} onToday=\{isToday\(currentDate\)\}/.test(page) && /tab\('now', 'Today', view === 'now' && onToday,/.test(phone));
  check('…a day tapped in the week or month opens as the Day, the grid or the list as last used, not as Today', (page.match(/if \(isMobile\) choosePhoneView\(phoneDayPick\)/g) || []).length === 2 && !/if \(isMobile\) choosePhoneView\('now'\)/.test(page) && /if \(v === 'grid' \|\| v === 'list'\) setPhoneDayPick\(v\)/.test(page) && /localStorage\.getItem\('cf_planner_phone_day'\)/.test(page));
  check('…one person’s day off reads “Mia is off”, not “Closed”', /const personOff = info\.closed && !c\.info\.closed && provider !== 'all';/.test(ranges) && /is off` : 'Closed'\)/.test(ranges));
  check('More is a list: an icon, a name and a line under each (Book opens New straight away, canvas PL-07)', /export function SheetRow\(/.test(rows) && /export \{ Icon, SheetRow \}/.test(phone) && !/BOOK_ROWS|export function BookSheet/.test(phone) && /\[\/\^Find a time\/, 'cal'/.test(phone) && /\[\/\^Classes and events\/, 'list'/.test(phone) && /MORE_ROWS\.find/.test(phone) && /'People waiting for a time'/.test(phone));

  console.log('Wording and look');
  const all = [rows, today, ranges, phone].map((s) => s.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')).join('\n');
  check('no capitals for emphasis, no black weight, no dots between words, no "min"', !/\buppercase\b|font-black|` · |"> · |\} min\b|'min'/.test(all));
  check('no emojis or ticks', !/[\u{1F300}-\u{1FAFF}✅✓✔]/u.test(all));
  check('…and no JSX comments in what was added', !/\{\/\*/.test(shown('src/components/planner/PlannerRows.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

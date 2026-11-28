// scripts/verify/daily-goal.verify.ts — The daily goal, by weekday (design board I; lib/daily-goal): one goal for every
// open day, and a different one on some weekdays if the business wants (Settings, Your daily goal). Today, the planner,
// the month view and the week's goal each use the day's own; Today's pace goes by the last four of that weekday.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/daily-goal.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const G = await import('../../src/lib/daily-goal');
  const t = { dailyGoal: 1600, dailyGoals: { sat: 3200, tue: 900, wed: null, thu: 0, fri: 'x', nope: 5 } };
  console.log('the goal on a day');
  check('a weekday’s own, or the usual one', G.goalOn(t, 6) === 3200 && G.goalOn(t, 2) === 900 && G.goalOn(t, 3) === 1600 && G.goalOn(t, 4) === 1600 && G.goalOn(t, 5) === 1600 && G.goalOn(t, 0) === 1600);
  check('by the business’s own date', G.goalForDay(t, '2026-11-28') === 3200 && G.goalForDay(t, '2026-11-24') === 900 && G.goalForDate(t, new Date(2026, 10, 28, 9)) === 3200);
  check('no goal at all: none', G.goalOn({}, 6) === null && G.goalOn({ dailyGoals: { sat: 500 } }, 6) === 500 && G.goalOn({ dailyGoals: { sat: 500 } }, 1) === null);
  check('only weekdays with a goal over zero are kept', JSON.stringify(G.cleanGoals(t.dailyGoals)) === JSON.stringify({ tue: 900, sat: 3200 }) && G.hasWeekdayGoals(t) && !G.hasWeekdayGoals({ dailyGoals: { mon: null } }));
  check('a week’s goal: each open day’s own, added up', G.weekGoalOf(t, [2, 3, 4, 5, 6]) === 900 + 1600 * 3 + 3200 && G.weekGoalOf({}, [1, 2]) === null);

  console.log('the week on the planner');
  const W = await import('../../src/lib/week-numbers');
  const ws = new Date(2026, 10, 23);
  const base = { weekStart: ws, now: ws.getTime() + 864e5, transactions: [], appointments: [], services: [], billDefinitions: [] };
  check('the week’s goal adds up each open day’s own', W.weekNumbers({ ...base, tenant: t, openDays: 5, openWeekdays: [2, 3, 4, 5, 6] }).weeklyGoal === 8900 && W.weekNumbers({ ...base, tenant: { dailyGoal: 400 }, openDays: 5 }).weeklyGoal === 2000);
  const planner = src('src/app/(app)/planner/page.tsx'), month = src('src/components/planner/RangeViews.tsx');
  check('the planner’s day and the month view use each day’s own', /goal: goalForDate\(selectedTenant, currentDate\)/.test(planner) && /goal=\{\(d: Date\) => goalForDate\(selectedTenant, d\)\}/.test(planner) && /typeof goal === 'function' \? goal\(d\) : goal/.test(month) && /openWeekdays \}\);/.test(planner));

  console.log('on Today');
  const S = await import('../../src/lib/today-sales');
  const g = S.goalPace({ goal: 3200, sales: 1000, lastSoFar: 1200, lastWhole: 4000, lastDay: 'Saturday', weeks: 4 });
  check('the pace goes by the last four of this weekday', g?.note === 'The pace goes by the last 4 Saturdays.' && S.goalPace({ goal: 3200, sales: 1000, lastSoFar: 1200, lastWhole: 4000, lastDay: 'Saturday', weeks: 1 })?.note === 'The pace goes by last Saturday.');
  const D = ['November 21', 'November 14', 'November 7', 'October 31'];
  check('which Saturdays, in words, closed ones left out', S.paceWords('Saturday', [true, true, true, true], D) === 'the last 4 Saturdays' && S.paceWords('Saturday', [true, false, false, false], D) === 'last Saturday'
    && S.paceWords('Saturday', [true, true, false, false], D) === 'the last 2 Saturdays' && S.paceWords('Saturday', [false, true, true, true], D) === '3 of the last 4 Saturdays'
    && S.paceWords('Saturday', [false, false, true, false], D) === 'Saturday, November 7' && S.paceWords('Saturday', [false, false, false, false], D) === null);
  check('…and said in the note', S.goalPace({ goal: 3200, sales: 1000, lastSoFar: 1200, lastWhole: 4000, lastDay: 'Saturday', weeks: 3, paceBy: '3 of the last 4 Saturdays' })?.note === 'The pace goes by 3 of the last 4 Saturdays.');
  const page = src('src/app/(app)/dashboard/page.tsx');
  check('today’s goal is this weekday’s, on the business day', /const goalToday = goalForDay\(selectedTenant, bd\.day\) \|\| 0;/.test(page) && /const dailyGoal = goalToday;/.test(page));
  check('the same weekday two, three and four weeks back are read only when there’s a goal today, and a closed week doesn’t count', /\[14, 21, 28\]\.map/.test(page) && /const paceOn = showMoney && goalToday > 0 && \['unset', 'open', 'late'\]\.includes\(shape\.phase\);/.test(page) && /paceBy: paceWords\(weekday,/.test(page) && /used: w\.whole > 0/.test(page) && /weeks: used\.length/.test(page));

  console.log('in Settings');
  const settings = src('src/app/(app)/settings/page.tsx'), wg = src('src/components/settings/WeekdayGoals.tsx');
  check('a different goal on some weekdays, under the daily goal', /<Row label="Different on some days"/.test(settings) && /<WeekdayGoals value=\{\(tenantData as any\)\.dailyGoals\}/.test(settings) && /unless a weekday has its own below/.test(settings));
  check('…one box a weekday, empty for the usual goal, open when one already has its own', /WEEK_ORDER\.map/.test(wg) && /Leave a day empty to use the usual goal/.test(wg) && /useState\(any\)/.test(wg) && /Set a different goal for some weekdays/.test(wg) && /aria-label=\{`\$\{WEEKDAY_NAME\[d\]\} goal in dollars`\}/.test(wg));
  check('…the writing rules', !/uppercase|font-black|\{\/\*/.test(wg) && !/ · /.test(wg) && /min-h-\[44px\]/.test(wg));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();

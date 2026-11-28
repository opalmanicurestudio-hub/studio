// src/lib/daily-goal.ts — THE DAILY GOAL, BY WEEKDAY (design board I: "Goals are set per weekday"). Pure. One daily goal
// for every open day (Settings, Your daily goal: tenant.dailyGoal), and, if the business wants, a different goal on some
// weekdays (tenant.dailyGoals { mon, tue, … }: a number, or empty for the usual one). Read by Today (the day against its
// goal), the planner (each day's booked total against it, and the days the month view marks), and the week's goal
// (lib/week-numbers: each open day's goal added up).

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_NAME: Record<Weekday, string> = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
/** In the order a week reads in Settings: Monday first. */
export const WEEK_ORDER: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

const pos = (v: unknown): number | null => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : null; };

/** The weekday goals kept, cleaned: known weekdays with a goal over zero. */
export function cleanGoals(v: any): Partial<Record<Weekday, number>> {
  const out: Partial<Record<Weekday, number>> = {};
  if (v && typeof v === 'object') for (const d of WEEKDAYS) { const n = pos(v[d]); if (n !== null) out[d] = n; }
  return out;
}
export const hasWeekdayGoals = (tenant: any) => Object.keys(cleanGoals(tenant?.dailyGoals)).length > 0;

/** The goal on a weekday (0 Sunday to 6 Saturday): that weekday's own, or the usual daily goal; null with neither. */
export function goalOn(tenant: any, weekday: number): number | null {
  const d = WEEKDAYS[((Math.floor(weekday) % 7) + 7) % 7];
  return cleanGoals(tenant?.dailyGoals)[d] ?? pos(tenant?.dailyGoal);
}
/** The goal on a calendar day ("2026-11-27", the business's own date). */
export function goalForDay(tenant: any, day: string): number | null {
  const t = Date.parse(`${String(day).slice(0, 10)}T12:00:00Z`); return Number.isFinite(t) ? goalOn(tenant, new Date(t).getUTCDay()) : pos(tenant?.dailyGoal);
}
/** The goal on a date as the device's calendar reads it (the planner's days). */
export const goalForDate = (tenant: any, d: Date) => goalOn(tenant, d.getDay());

/** A week's goal: each open day's (weekdays 0 to 6) added up; null when no day has one. */
export function weekGoalOf(tenant: any, openWeekdays: number[]): number | null {
  let sum = 0; let any = false;
  for (const w of openWeekdays) { const g = goalOn(tenant, w); if (g !== null) { sum += g; any = true; } }
  return any ? sum : null;
}

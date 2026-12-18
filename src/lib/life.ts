// src/lib/life.ts — YOUR LIFE ON THE SAME CALENDAR (canvas PL-09): the people in it, the calendars that keep their
// plans up to date, and what a plan does to your booking time. Plain functions, the same on the server and the phone.
//
//   • People: the children and others whose plans you keep ("Maya", "Leo"). You are always there as "me".
//   • Calendars: a link from a team, league or school app, read again on its own, so a coach's change arrives by itself.
//   • Plans: each game, practice or day off, kept under your own account where only you can read it.
//   • Holding time: a calendar can hold your booking time, with drive time before and after. Your team sees "Away" and
//     when you're back; clients just see fewer times. What it is stays yours.
import { zonedInstant, type ScheduleRow } from '@/lib/event-schedule';

export type LifeTone = 'green' | 'blue' | 'amber' | 'soft';
export const LIFE_TONES: LifeTone[] = ['green', 'blue', 'amber', 'soft'];
export type LifePerson = { id: string; name: string; tone: LifeTone; order: number };
export const ME = 'me';

export type LifeCalendarKind = 'team' | 'school' | 'other';
export type LifeCalendar = {
  id: string; name: string;
  /** Whose plans these are: a person's id, or "me". */
  personId: string;
  kind: LifeCalendarKind;
  /** Holds your booking time (an all-day plan holds the whole day; from a school, only days off and early pickups). */
  hold: boolean;
  /** With hold: the team sees "Away" but clients can still book you then (board PL-06, "Show my team"). */
  soft?: boolean;
  driveThere: number; driveBack: number;
  /** The business whose calendar the time is held on, the team member it's held for, and that business's clock. */
  tenantId: string; staffId: string; zone: string;
  status: 'new' | 'ok' | 'error';
  lastReadAt?: string; lastError?: string;
  /** Plans found on the last read. */
  found?: number;
  /** What to bring each time ("shin guards", "water bottle"), for the night-before note. */
  bring?: string[];
  createdAt: string;
};
/** A "what to bring" list as typed (commas or new lines), tidied: at most 10 things, each kept short. */
/** How a linked calendar treats your time (board PL-06): holds it (clients can't book you), shows the team only (an
 *  "Away" they can see, still bookable), or stays on your own planner. */
export type Treat = 'hold' | 'soft' | 'mine';
export const treatOf = (c: Pick<LifeCalendar, 'hold' | 'soft'>): Treat => (!c.hold ? 'mine' : c.soft ? 'soft' : 'hold');
/** The calendar fields for a choice. Showing the team only never takes time away from clients, so it needs no yes;
 *  holding does, so where the business asks for a yes on personal time it stays on your planner only, as before (no
 *  request for every game). */
export function treatFields(t: unknown, holdsAllowed: boolean): { hold: boolean; soft: boolean } {
  if (t === 'soft') return { hold: true, soft: true };
  if (t === 'mine' || !holdsAllowed) return { hold: false, soft: false };
  return { hold: true, soft: false };
}
export const cleanBring = (v: unknown): string[] =>
  Array.from(new Set((Array.isArray(v) ? v : String(v || '').split(/[,\n]/)).map((x) => String(x).trim().replace(/\s+/g, ' ').slice(0, 40)).filter(Boolean))).slice(0, 10);
export type LifePlan = {
  id: string; calendarId: string; personId: string;
  /** The business whose calendar it holds time on (a person on two teams sees their plans in both; only this one holds). */
  tenantId?: string;
  title: string; location: string;
  /** yyyy-MM-dd on the business's clock. */
  date: string; allDay: boolean;
  /** Instants, as ISO strings. */
  start: string; end: string;
  holds: boolean;
  /** When the held time starts and ends (drive time included), and when to leave. */
  holdStart?: string; holdEnd?: string; leaveBy?: string;
  /** The last change the calendar made to it, for the "plans changed" note. */
  changed?: { at: string; was: { start: string; end: string; location: string } };
  updatedAt: string;
};

/** Said on a calendar whose person left that business's team (lib/life-server stillHere). */
export const NOT_HERE = 'You’re no longer on this business’s team, so this calendar can’t hold time there. Remove it, or link it again from your new business.';
export const MAX_DRIVE = 180;
export const clampDrive = (n: unknown) => Math.max(0, Math.min(MAX_DRIVE, Math.round(Number(n) || 0)));

/** A school calendar's day off or early pickup, which holds the whole day. Picture day and the like don't. */
export function schoolDayOff(title: string): boolean {
  return /\b(no school|no classes|day off|days off|holiday|break|closed|closure|teacher|in-?service|professional development|pd day|snow|weather|recess|vacation|staff development|early (dismissal|release|out|pickup|pick-up)|half day|minimum day|non-?attendance|records day|conference)/i.test(String(title || ''));
}

/** A short, stable id from text (two 32-bit hashes, base 36): the same game always gets the same id. */
export function stableId(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0; b ^= b >>> 13;
  }
  return (a >>> 0).toString(36).padStart(7, '0') + (b >>> 0).toString(36).padStart(7, '0');
}

/** The plan's id: the calendar's own identity for the game when it has one (so a moved game is the same plan), or else
 *  its name and day. */
export const planIdFor = (calendarId: string, row: Pick<ScheduleRow, 'date' | 'label'> & { key?: string }) =>
  `p${stableId(`${calendarId}|${row.key || `${row.label}|${row.date}`}`)}`;

const at = (date: string, hm: string, zone: string): Date => {
  const [y, mo, d] = date.split('-').map(Number); const [h, mi] = hm.split(':').map(Number);
  return zonedInstant(y, mo, d, h, mi, zone) || new Date(Date.UTC(y, mo - 1, d, h, mi));
};

/** Whether this plan holds your time, and the held stretch: drive there before it, drive back after it. */
export function holdFor(p: { title: string; allDay: boolean; date: string; start: string; end: string }, cal: Pick<LifeCalendar, 'hold' | 'kind' | 'driveThere' | 'driveBack' | 'zone'>):
  { holds: false } | { holds: true; holdStart: string; holdEnd: string; leaveBy?: string } {
  if (!cal.hold) return { holds: false };
  if (cal.kind === 'school' && !schoolDayOff(p.title)) return { holds: false };
  if (p.allDay) return { holds: true, holdStart: at(p.date, '00:00', cal.zone).toISOString(), holdEnd: at(p.date, '23:59', cal.zone).toISOString() };
  const s = Date.parse(p.start); const e = Date.parse(p.end);
  const there = clampDrive(cal.driveThere) * 60000; const back = clampDrive(cal.driveBack) * 60000;
  return { holds: true, holdStart: new Date(s - there).toISOString(), holdEnd: new Date(e + back).toISOString(), ...(there ? { leaveBy: new Date(s - there).toISOString() } : {}) };
}

/** The plans a calendar's rows make (rows read on the business's clock). */
export function plansFromRows(rows: (ScheduleRow & { key?: string })[], cal: LifeCalendar, nowIso: string): LifePlan[] {
  const seen = new Set<string>(); const out: LifePlan[] = [];
  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) continue;
    const id = planIdFor(cal.id, r); if (seen.has(id)) continue; seen.add(id);
    const allDay = !!r.allDay || !r.start;
    const start = allDay ? at(r.date, '00:00', cal.zone) : at(r.date, r.start!, cal.zone);
    let end = allDay ? at(r.date, '23:59', cal.zone) : r.end ? at(r.date, r.end, cal.zone) : new Date(start.getTime() + 60 * 60000);
    if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + 60 * 60000);
    const base = { title: String(r.label || cal.name).slice(0, 140), allDay, date: r.date, start: start.toISOString(), end: end.toISOString() };
    const h = holdFor(base, cal);
    out.push({ id, calendarId: cal.id, personId: cal.personId, tenantId: cal.tenantId, ...base, location: String(r.location || '').slice(0, 200),
      holds: h.holds, ...(h.holds ? { holdStart: h.holdStart, holdEnd: h.holdEnd, ...(h.leaveBy ? { leaveBy: h.leaveBy } : {}) } : {}), updatedAt: nowIso });
  }
  return out;
}

export type PlanDiff = {
  /** New plans, and plans the calendar changed (with what they were). */
  put: LifePlan[];
  /** Plans the calendar no longer has, from today on (past ones stay until they age out). */
  remove: string[];
  /** The changes worth telling you about: a time or place that moved. */
  moved: { plan: LifePlan; was: { start: string; end: string; location: string } }[];
};

/** What changed between the plans kept and a fresh read. Past plans aren't touched; ones over two weeks old go. */
export function diffPlans(kept: LifePlan[], fresh: LifePlan[], o: { today: string; nowIso: string }): PlanDiff {
  const old = new Map(kept.map((p) => [p.id, p]));
  const put: LifePlan[] = []; const moved: PlanDiff['moved'] = []; const remove: string[] = [];
  const freshIds = new Set(fresh.map((p) => p.id));
  for (const p of fresh) {
    const was = old.get(p.id);
    if (!was) { put.push(p); continue; }
    const timeMoved = was.start !== p.start || was.end !== p.end;
    const placeMoved = (was.location || '') !== (p.location || '');
    const other = was.title !== p.title || was.holds !== p.holds || was.holdStart !== p.holdStart || was.holdEnd !== p.holdEnd || was.allDay !== p.allDay || was.personId !== p.personId || was.tenantId !== p.tenantId;
    if (!timeMoved && !placeMoved && !other) continue;
    const change = timeMoved || placeMoved ? { at: o.nowIso, was: { start: was.start, end: was.end, location: was.location || '' } } : was.changed;
    const next = { ...p, ...(change ? { changed: change } : {}) };
    put.push(next);
    if ((timeMoved || placeMoved) && p.date >= o.today) moved.push({ plan: next, was: { start: was.start, end: was.end, location: was.location || '' } });
  }
  const cutoff = shiftDay(o.today, -14);
  for (const p of kept) {
    if (freshIds.has(p.id)) continue;
    if (p.date >= o.today || p.date < cutoff) remove.push(p.id);
  }
  return { put, remove, moved };
}

export function shiftDay(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The day on a clock, as yyyy-MM-dd. */
export function ymdIn(when: Date, zone: string): string {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(when);
    const get = (t: string) => p.find((x) => x.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch { return when.toISOString().slice(0, 10); }
}

/** The block your team sees for a held plan: "Away", nothing else about it. One per plan, under a fixed id, so reading
 *  the calendar again moves or removes it instead of adding another. */
export const awayBlockId = (uid: string, planId: string) => `life_${stableId(uid)}_${planId}`;
export function awayBlockDoc(plan: LifePlan, cal: LifeCalendar, ctx: { uid: string; nowIso: string }): Record<string, any> | null {
  if (!plan.holds || !plan.holdStart || !plan.holdEnd) return null;
  return {
    id: awayBlockId(ctx.uid, plan.id), tenantId: cal.tenantId,
    title: 'Away', type: 'blocked', blockType: 'personal',
    startTime: plan.holdStart, endTime: plan.holdEnd, allDay: plan.allDay,
    notes: '', location: '', checklist: [], staffIds: [cal.staffId],
    source: 'family_calendar', lifeOwner: ctx.uid, ...(cal.soft ? { soft: true } : {}),
    createdAt: ctx.nowIso, createdBy: ctx.uid,
  };
}

// ── Reminders (lib/life-reminders sends them) ────────────────────────────────
export type ReminderSettings = {
  /** "07:30" on the business's clock, or null for none. */
  morningAt: string | null;
  /** "19:30", or null for none. */
  eveningAt: string | null;
  /** Minutes before Leave by to buzz (0 for none). */
  leaveBefore: number;
  /** Buzz when a calendar moves a plan in the next two weeks. */
  changes: boolean;
};
export const DEFAULT_REMINDERS: ReminderSettings = { morningAt: '07:30', eveningAt: '19:30', leaveBefore: 10, changes: true };
export const LEAVE_CHOICES = [0, 5, 10, 15, 20, 30];

const HM = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** Settings as kept, with anything missing or odd set to the default. */
export function readSettings(raw: any): ReminderSettings {
  const time = (v: any, d: string | null) => (v === null ? null : HM.test(String(v || '')) ? String(v) : d);
  return {
    morningAt: raw && 'morningAt' in raw ? time(raw.morningAt, DEFAULT_REMINDERS.morningAt) : DEFAULT_REMINDERS.morningAt,
    eveningAt: raw && 'eveningAt' in raw ? time(raw.eveningAt, DEFAULT_REMINDERS.eveningAt) : DEFAULT_REMINDERS.eveningAt,
    leaveBefore: LEAVE_CHOICES.includes(Number(raw?.leaveBefore)) ? Number(raw.leaveBefore) : DEFAULT_REMINDERS.leaveBefore,
    changes: raw?.changes === false ? false : true,
  };
}

// ── Family spending (canvas PL-11; lib/life-spend saves it) ───────────────────
// Kept under the person's own account like their plans, apart from the business's books. Amounts are whole cents.
export type SpendCategory = { id: string; label: string; /** A month's budget, or null for none. */ monthlyCents: number | null;
  /** The account owner's Pricing foundation item this budget is (one list, kept equal both ways: lib/bills-join, lib/life-spend),
   *  and the business whose foundation it's in (an owner of two businesses keeps each link with its own). */
  fromBill?: string; fromTenant?: string };
export const DEFAULT_CATEGORIES: SpendCategory[] = [
  { id: 'eating_out', label: 'Eating out', monthlyCents: null }, { id: 'groceries', label: 'Groceries', monthlyCents: null },
  { id: 'kids', label: 'Kids’ activities', monthlyCents: null }, { id: 'gas', label: 'Gas', monthlyCents: null },
  { id: 'household', label: 'Household', monthlyCents: null }, { id: 'fun', label: 'Fun', monthlyCents: null },
  { id: 'other', label: 'Other', monthlyCents: null },
];
export type Budgets = { categories: SpendCategory[]; /** Buzz at 80%, when a budget is reached, and if it goes over. */ alerts: boolean };
export type SpendEntry = {
  id: string; amountCents: number; category: string;
  /** "everyone", "me" or a person's id. */
  personId: string;
  note: string; /** yyyy-MM-dd on the business's clock. */ date: string;
  /** Added from a family plan (Spent at the game). */
  planId?: string;
  createdAt: string; updatedAt?: string;
};
export const EVERYONE = 'everyone';
export const MAX_SPEND_CENTS = 10_000_000;   // $100,000 on one line is a typo
export const MAX_CATEGORIES = 20;

/** Budgets as kept, with the defaults where nothing is set yet. */
export function readBudgets(raw: any): Budgets {
  const cats: SpendCategory[] = Array.isArray(raw?.categories) && raw.categories.length
    ? raw.categories.filter((c: any) => c && /^[a-z0-9_]{1,40}$/.test(String(c.id || '')) && String(c.label || '').trim())
        .slice(0, MAX_CATEGORIES).map((c: any) => ({ id: String(c.id), label: String(c.label).trim().slice(0, 30), monthlyCents: Number.isInteger(c.monthlyCents) && c.monthlyCents > 0 ? c.monthlyCents : null,
          ...(/^[A-Za-z0-9_-]{1,64}$/.test(String(c.fromBill || '')) && /^[A-Za-z0-9_-]{1,80}$/.test(String(c.fromTenant || '')) ? { fromBill: String(c.fromBill), fromTenant: String(c.fromTenant) } : {}) }))
    : DEFAULT_CATEGORIES;
  return { categories: cats.some((c) => c.id === 'other') ? cats : [...cats, { id: 'other', label: 'Other', monthlyCents: null }], alerts: raw?.alerts === false ? false : true };
}

/** "$1,284" or "$46.80": cents shown only when there are any. */
export const money = (cents: number) => { const d = Math.abs(cents) / 100; return `${cents < 0 ? '-' : ''}$${d.toLocaleString('en-US', { minimumFractionDigits: d % 1 ? 2 : 0, maximumFractionDigits: 2 })}`; };
/** "46.8", "$1,234.50" or "12" as typed, in cents (null when it isn't an amount). */
export function centsOf(v: unknown): number | null {
  const s = String(v ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  const c = Math.round(Number(s) * 100);
  return c > 0 && c <= MAX_SPEND_CENTS ? c : null;
}

export const monthOf = (ymd: string) => ymd.slice(0, 7);
export function daysIn(month: string): number { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

export type CategoryMonth = { category: SpendCategory; spentCents: number; leftCents: number | null; /** Where it ends up at this pace, in whole dollars; null in the first days of the month, when one big cost would make it misleading. */ paceCents: number | null; level: 'none' | 'ok' | 'close' | 'reached' | 'over' };
/** From this day of the month on, the pace means something (before it, one grocery run reads as a month's worth). */
export const PACE_FROM_DAY = 10;
export const paceOf = (spentCents: number, day: number, days: number): number | null => (day >= PACE_FROM_DAY ? Math.round((spentCents / day) * days / 100) * 100 : null);
/** Each category's month so far: spent, left, where it's headed, and how close to its budget. */
export function monthSummary(entries: Pick<SpendEntry, 'amountCents' | 'category' | 'date'>[], budgets: Budgets, today: string): { month: string; daysLeft: number; totalCents: number; plannedCents: number; rows: CategoryMonth[] } {
  const month = monthOf(today); const days = daysIn(month); const day = Number(today.slice(8, 10));
  const inMonth = entries.filter((e) => monthOf(e.date) === month);
  const known = new Set(budgets.categories.map((c) => c.id));
  const spent = new Map<string, number>();
  for (const e of inMonth) { const k = known.has(e.category) ? e.category : 'other'; spent.set(k, (spent.get(k) || 0) + e.amountCents); }
  const rows = budgets.categories.map((category) => {
    const s = spent.get(category.id) || 0; const b = category.monthlyCents;
    const paceCents = paceOf(s, day, days);
    return { category, spentCents: s, leftCents: b == null ? null : b - s, paceCents, level: levelOf(s, b) };
  });
  return { month, daysLeft: days - day, totalCents: inMonth.reduce((n, e) => n + e.amountCents, 0), plannedCents: budgets.categories.reduce((n, c) => n + (c.monthlyCents || 0), 0), rows };
}
export function levelOf(spentCents: number, budgetCents: number | null): CategoryMonth['level'] {
  if (budgetCents == null) return 'none';
  if (spentCents > budgetCents) return 'over';
  if (spentCents === budgetCents) return 'reached';
  return spentCents >= budgetCents * 0.8 ? 'close' : 'ok';
}

/** The Family category a books category most likely is ('other' when nothing fits). */
export function familyCategoryOf(category: unknown, description?: unknown): string {
  const s = `${String(category || '')} ${String(description || '')}`.toLowerCase();
  if (/grocer|supermarket/.test(s)) return 'groceries';
  if (/meal|restaurant|dining|eating out|food|coffee|takeout/.test(s)) return 'eating_out';
  if (/\bgas\b|fuel|vehicle|auto|car wash|parking/.test(s)) return 'gas';
  if (/kid|child|school|daycare|sport|soccer|dance|swim|lesson/.test(s)) return 'kids';
  if (/household|home|cleaning|hardware/.test(s)) return 'household';
  if (/entertain|fun|movie|hobb|streaming|game/.test(s)) return 'fun';
  return 'other';
}

/** The business's own category for a family category, when a cost was really the business's (Books, lib/categories). */
export const BUSINESS_CATEGORY: Record<string, string> = { eating_out: 'Meals & Entertainment', gas: 'Vehicle', groceries: 'Supplies', household: 'Supplies' };

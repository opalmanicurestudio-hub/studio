// Moving and resizing a visit on the day grid (board PL-04): where a drop or a dragged end lands, what's in the way, and
// whether a move that waited out its Undo still applies. The grid and the planner page share these, so what's shown is
// what's saved.
import { format, startOfDay } from 'date-fns';
import { weekFor } from '@/lib/time-off';

/** The business's booking interval (its active schedule's, else its own, else 15 minutes), kept between 5 and 60. */
export function slotOf(profile: any, tenant: any): number {
  const n = Number(profile?.bookingSlotInterval) || Number(tenant?.bookingSlotInterval) || 15;
  return Math.max(5, Math.min(60, n));
}

/** A proposed start, in minutes from the top of the grid, snapped to the interval on the clock (never to where the card
 *  was grabbed), and never above the grid. */
export function snapStart(rawMin: number, startHour: number, slot: number): number {
  const abs = startHour * 60 + rawMin;
  return Math.max(0, Math.round(abs / slot) * slot - startHour * 60);
}

/** The time slot under the pointer, in minutes from the top of the grid: the slot it's inside, on the clock's interval
 *  (pointing anywhere in the 3:00 slot proposes 3:00, wherever the card was grabbed), kept on the grid with room for
 *  the visit's length below it. */
export function slotUnder(rawMin: number, startHour: number, slot: number, lenMin = 0, gridMin = 24 * 60 - startHour * 60): number {
  const abs = Math.floor((startHour * 60 + rawMin) / slot) * slot - startHour * 60;
  const last = Math.floor((startHour * 60 + Math.max(0, gridMin - lenMin)) / slot) * slot - startHour * 60;
  return Math.max(0, Math.min(Math.max(0, last), abs));
}

/** Where the pointer puts the visit's own start: the card's top is its setup band, so that band is added back. */
export function rawStartMin(pointerY: number, columnTop: number, grabOffset: number, padBeforePx: number, pxPerMin: number): number {
  return (pointerY - columnTop - grabOffset + padBeforePx) / pxPerMin;
}

/** A dragged end, in minutes from the top of the grid: snapped, never shorter than one interval, never past midnight. */
export function snapEnd(rawEndMin: number, startMin: number, startHour: number, slot: number): number {
  const abs = Math.round((startHour * 60 + rawEndMin) / slot) * slot - startHour * 60;
  return Math.max(startMin + slot, Math.min(24 * 60 - startHour * 60, abs));
}

const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); return new Date(v).getTime(); };
const OFF = ['cancelled', 'declined', 'completed', 'no_show', 'expired'];

/** A move held for Undo is saved only if nobody changed the visit meanwhile (its time, its provider, or its status). */
export function changedMeanwhile(live: any, was: { startTime: any; staffId: any }): boolean {
  if (!live) return true;
  if (OFF.includes(String(live.status))) return true;
  return ms(live.startTime) !== ms(was.startTime) || String(live.staffId || '') !== String(was.staffId || '');
}

/** How long a move waits for Undo before it's saved and the client is told. */
export const HOLD_MS = 6000;

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const OFF_ITEM = ['cancelled', 'declined', 'no_show', 'expired'];
/** What's in the way of [fromMs, toMs) for one provider on one day: another visit or a block among their items, else
 *  their working hours (from their availability). Null when the time is clear. */
export function whatsInTheWay(items: any[], column: any, day: Date, fromMs: number, toMs: number, selfId: string): string | null {
  const t = (n: number) => format(new Date(n), 'h:mm');
  for (const it of items || []) {
    if (!it || it.id === selfId || it.isSecondary || ['bill', 'event', 'life'].includes(String(it.itemType))) continue;
    if ((!it.itemType || it.itemType === 'appointment') && OFF_ITEM.includes(String(it.status))) continue;
    const a0 = ms(it.startTime), b0 = ms(it.endTime); if (!Number.isFinite(a0) || !Number.isFinite(b0)) continue;
    if (a0 < toMs && fromMs < b0) return it.itemType === 'block' ? `Blocked ${t(a0)} to ${t(b0)}` : `Overlaps ${String(it.clientName || 'a visit').split(' ')[0]}, ${t(a0)} to ${t(b0)}`;
  }
  const d = (weekFor(column, format(day, 'yyyy-MM-dd')) as any)?.[DAYS[day.getDay()]];
  if (d && d.enabled !== false && d.start && d.end) {
    const toMin = (v: string) => { const [h, m] = String(v).split(':').map(Number); return h * 60 + (m || 0); };
    const dz = startOfDay(day).getTime(); const s0 = (fromMs - dz) / 60000, e0 = (toMs - dz) / 60000;
    if (s0 < toMin(d.start) || e0 > toMin(d.end)) return `Outside ${String(column?.name || 'their').split(' ')[0]}’s hours`;
  }
  return null;
}

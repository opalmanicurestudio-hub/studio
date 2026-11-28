// src/lib/today-rush.ts — RUSH MODE (design board I: "It’s busy", and Today with only the counter and what can’t
// wait). Pure. Read on the server by lib/today-rush-server (api/drive-live 'rush'), every minute while Today is open
// during open hours, and every few seconds while rush mode is on:
//   • How busy it is: guests in the last 15 minutes (every way they order: the counter, the kiosk, the drive-thru,
//     ordered ahead, delivery apps), against the two hours before; and the drive-thru’s own rush (RUSH_CARS or more
//     cars, counting those waiting to order: lib/lane-entry isRush).
//   • The counter’s guests waiting for their order (paid, at pickup), as the counter’s Waiting list shows them, with the
//     same buttons: Call (said out loud on this device, and marked called on every counter screen), then Handed over;
//     a delivery app’s order, Picked up by the courier. Each goes through the counter’s own steps (api/counter), so
//     its checks hold: bags to scan, an allergy the kitchen hasn’t noted.
// Rush mode itself is kept on this device (the person who switched it on), until the time it says or Done with the
// rush. Nothing is lost while it’s on: every other card waits on the normal Today page.
import type { TodayItem } from '@/lib/today-items';
import { navShown, servesFood } from '@/lib/nav';

/** Where rush mode belongs: a business that serves food or drink, with its counter or its drive-thru in the menu. */
export const rushPlaces = (tenant: any): { counter: boolean; drive: boolean } => {
  const food = servesFood(tenant);
  return { counter: food && navShown(tenant, '/counter'), drive: food && navShown(tenant, '/drive-thru') };
};
export const rushOn = (tenant: any): boolean => { const p = rushPlaces(tenant); return p.counter || p.drive; };

export type KitchenState = 'not sent' | 'making' | 'ready';
export type RushOrder = {
  carId: string; orderId: string | null; number: string; name: string | null;
  /** When they came to the counter (their wait starts here). */ since: string;
  items: { name: string; qty: number }[]; kitchen: KitchenState; waitingOn: string[];
  calledAt: string | null; calls: number;
  /** The text they asked for when it’s ready (lib/ready-text): the last four digits, and whether it went. */
  text: { last4: string; sent: boolean; failed: boolean } | null;
  /** A delivery app’s order (lib/app-orders): which app, its code, its spot on the shelf. */
  app: { label: string; code: string; shelf: string | null } | null;
  toGo: boolean; staffMeal: boolean;
};
export type RushNow = {
  now: string;
  /** Guests in the last 15 minutes, and the 15-minute average over the two hours before (null: not read). */
  pace: { last15: number; usual15: number | null };
  /** The drive-thru, when the business has one on: cars in the lane, those counted waiting to order, its rush. */
  drive: { cars: number; waiting: number; rush: boolean; longestSince: string | null } | null;
  /** The counter’s guests waiting for their order, oldest first, the first 24 (null: no counter here, or only how busy
   *  it is was asked for); `waiting`: how many there are in all. */
  counter: RushOrder[] | null; waiting: number;
  /** The counter’s target for a guest’s whole wait, in seconds (lib/counter-orders targetsOf). */
  target: number;
};

/** This many guests in 15 minutes, and twice the usual pace or more, is busy; twice as many is busy whatever the usual
 *  pace (a long rush becomes its own usual). */
export const RUSH_ORDERS = 10;
export const RUSH_ORDERS_ANYWAY = 20;

/** Busy now, in words for its card; null when it isn’t. */
export function busyOf(r: RushNow | null | undefined): { words: string; by: 'orders' | 'cars' } | null {
  if (!r) return null;
  const n = Math.max(0, Math.floor(Number(r.pace?.last15) || 0)); const usual = r.pace?.usual15;
  if (n >= RUSH_ORDERS_ANYWAY || (n >= RUSH_ORDERS && (usual === null || usual === undefined || n >= 2 * Number(usual)))) return { words: `It’s busy: ${n} orders in the last 15 minutes`, by: 'orders' };
  if (r.drive?.rush) { const c = Math.max(0, r.drive.cars) + Math.max(0, r.drive.waiting); return { words: `It’s busy: ${c} ${c === 1 ? 'car' : 'cars'} in the drive-thru`, by: 'cars' }; }
  return null;
}

/** The card that offers rush mode. One a day (`day`, the business’s date): Later puts it off for that while, and it
 *  comes back after if it’s still busy. */
export function rushItem(busy: { words: string } | null, day: string): TodayItem[] {
  if (!busy) return [];
  return [{ id: `rush_${day}`, stream: 'team', soon: true, title: busy.words,
    sub: 'Rush mode keeps only the counter and what can’t wait, with bigger buttons.',
    action: { kind: 'link', label: 'Switch to rush mode', href: RUSH_HREF } }];
}
export const RUSH_HREF = '/dashboard?rush=1';

/** Minutes of the hour on the business’s clock. */
const localMinute = (ms: number, tz: string) => {
  try { const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, minute: 'numeric' }).formatToParts(new Date(ms)); return Number(p.find((x) => x.type === 'minute')?.value) || 0; }
  catch { return new Date(ms).getMinutes(); }
};
/** When rush mode turns off by itself: an hour and a half from now, at the next half hour on the business’s clock. */
export function rushUntil(nowMs: number, tz: string): number {
  const t = Math.floor((nowMs + 90 * 60000) / 60000) * 60000; const m = localMinute(t, tz) % 30;
  return m === 0 ? t : t + (30 - m) * 60000;
}

const clockOf = (sec: number) => { const s = Math.max(0, Math.round(sec)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`; };
const agoWords = (iso: string, nowMs: number) => { const m = Math.max(0, Math.floor((nowMs - (Date.parse(iso) || nowMs)) / 60000)); return m < 1 ? 'just now' : m === 1 ? 'a minute ago' : `${m} minutes ago`; };
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export type RushRow = {
  id: string; number: string; title: string; wait: string; over: boolean; items: string; state: string; stateTone: 'good' | 'muted' | 'warn';
  /** Which button it shows: Call, Handed over (with Call again), Picked up by the courier, or none yet. */
  next: 'call' | 'hand' | 'courier' | null;
  name: string | null;
  /** To go, or a staff meal, as the counter marks them. */ tag: string | null;
};

/** The counter’s guests as rush mode shows them: how long each has waited (amber past the counter’s target), what
 *  they ordered, where it’s at, and the one button that moves it on, as on the counter’s Waiting list. */
export function rushRows(orders: RushOrder[] | null | undefined, nowMs: number, target: number): RushRow[] {
  return (orders || []).map((o) => {
    const sec = Math.max(0, Math.round((nowMs - (Date.parse(o.since) || nowMs)) / 1000));
    const named = o.items.map((i) => `${i.qty > 1 ? `${i.qty} ` : ''}${i.name}`);
    const items = named.length > 3 ? `${named.slice(0, 3).join(', ')} and ${named.length - 3} more` : list(named);
    const ready = o.kitchen === 'ready';
    const making = o.waitingOn.length ? `Making ${list(o.waitingOn)}` : 'With the kitchen';
    if (o.app) {
      return { id: o.carId, number: o.number, name: o.name, tag: null, title: `${o.app.label} ${o.app.code}`, wait: clockOf(sec), over: sec >= target, items,
        state: ready ? `Ready${o.app.shelf ? ` on shelf ${o.app.shelf}` : ', at the counter'}` : making, stateTone: ready ? 'good' : 'muted', next: ready ? 'courier' : null };
    }
    const text = o.text ? (!o.text.sent ? `Gets a text when it’s ready (···${o.text.last4})` : o.text.failed ? 'The text may not have gone' : 'Texted that it’s ready') : '';
    const state = o.calledAt ? `Called ${agoWords(o.calledAt, nowMs)}` : ready ? 'Ready' : making;
    return { id: o.carId, number: o.number, name: o.name, tag: o.staffMeal ? 'Staff meal' : o.toGo ? 'To go' : null, title: `${o.number}${o.name ? ` ${o.name}` : ''}`, wait: clockOf(sec), over: sec >= target, items,
      state: [state, text].filter(Boolean).join('. '), stateTone: o.text?.failed ? 'warn' : ready && !o.calledAt ? 'good' : 'muted',
      next: !ready ? null : o.calledAt ? 'hand' : 'call' };
  });
}

/** The drive-thru in a line, for rush mode: how many cars, and the longest wait. */
export function driveLine(d: RushNow['drive'], nowMs: number): string | null {
  if (!d) return null; const n = Math.max(0, d.cars) + Math.max(0, d.waiting);
  if (!n) return 'No cars in the drive-thru';
  const longest = d.longestSince ? Math.max(0, Math.round((nowMs - (Date.parse(d.longestSince) || nowMs)) / 1000)) : 0;
  return `${n} ${n === 1 ? 'car' : 'cars'} in the drive-thru${longest ? `, the longest waiting ${clockOf(longest)}` : ''}`;
}

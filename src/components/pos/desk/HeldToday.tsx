'use client';
// src/components/pos/desk/HeldToday.tsx — NOT CONFIRMED YET, ON THE FRONT DESK (canvas DK-01, round D2). Today's visits
// that are holding their time while they wait on a deposit (lib/held-booking): how each is held, in the planner card's
// words, with the minutes left while someone is paying online. A hold that ran out comes first (its time is open to
// others already), then those paying now, then the rest by when they run out (the desk's own holds, with no clock, last). Open shows the visit with what it still needs and what the desk can do (HeldBooking).
import * as React from 'react';
import { heldOf } from '@/lib/held-booking';

const RANK: Record<string, number> = { ran_out: 0, checkout: 1, link: 2, desk: 3 };

export type HeldRow = { appt: any; name: string; service: string; staffName: string | null; at: Date | null };

const first = (n?: string | null) => String(n || '').trim().split(/\s+/)[0] || '';
const clock = (d: Date | null, tz?: string | null) => { if (!d) return ''; try { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }); } catch { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); } };

/** How a held visit reads on the desk: the planner card's words, with the minutes left while they're paying online. */
export function heldWords(a: any, tenant: any, now: number, tz?: string | null): string | null {
  const h = heldOf(a, tenant, null, now, tz); if (!h) return null;
  if (h.kind === 'checkout' && h.minutesLeft) return `${h.cardText}, ${h.minutesLeft} ${h.minutesLeft === 1 ? 'minute' : 'minutes'}`;
  return h.cardText;
}

export function HeldToday({ rows, tenant, now, tz, onOpen }: { rows: HeldRow[]; tenant: any; now: number; tz?: string | null; onOpen: (appointmentId: string) => void }) {
  const list = rows.map((r) => ({ r, h: heldOf(r.appt, tenant, null, now, tz) })).filter((x) => !!x.h)
    .sort((a, b) => RANK[a.h!.kind] - RANK[b.h!.kind] || String(a.h!.until || '9').localeCompare(String(b.h!.until || '9')) || (a.r.at?.getTime() || 0) - (b.r.at?.getTime() || 0));
  if (!list.length) return null;
  return (
    <section aria-label="Not confirmed yet" className="mb-5">
      <h2 className="mb-2 flex items-center gap-2 text-[14px] font-semibold">Not confirmed yet<span className="font-medium" style={{ color: 'var(--muted)' }}>{list.length}</span></h2>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {list.map(({ r, h }) => { const words = heldWords(r.appt, tenant, now, tz) || h!.cardText;
          return <li key={r.appt.id} className="flex items-center gap-3 rounded-2xl px-3.5 py-2.5" style={{ border: '1.5px dashed var(--warn)', background: 'var(--card)' }}>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14.5px] font-semibold">{r.name}{r.at ? <span className="font-normal" style={{ color: 'var(--muted)' }}>, {clock(r.at, tz)}</span> : null}</p>
              <p className="truncate text-[12.5px]" style={{ color: 'var(--muted)' }}>{r.service}{r.staffName ? ` with ${first(r.staffName)}` : ''}</p>
              <p className="text-[12.5px] font-semibold" style={{ color: 'var(--warn)' }}>{words}</p>
            </div>
            <button type="button" onClick={() => onOpen(String(r.appt.id))} aria-label={`Open ${r.name}’s visit`} className="inline-flex min-h-[44px] shrink-0 items-center rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Open</button>
          </li>; })}
      </ul>
    </section>);
}

'use client';
// Booking, Block time and Event across the top of the planner's New page (canvas PL-07): one place to add anything to
// the calendar. Drawn with the look's own colors (--soft, --card, --ink, --muted), so it reads the same in the booking
// sheet and the event page, light or dark.
import * as React from 'react';

export type NewTab = 'booking' | 'block' | 'event';
export function NewTabs({ on, onPick, className = '' }: { on: NewTab; onPick: (v: NewTab) => void; className?: string }) {
  return (
    <div role="tablist" aria-label="What to add" className={`grid grid-cols-3 gap-0.5 rounded-full p-1 ${className}`} style={{ background: 'var(--soft)' }}>
      {([['booking', 'Booking'], ['block', 'Block time'], ['event', 'Event']] as const).map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={on === k} onClick={() => onPick(k)} className="h-11 rounded-full text-[14px] font-semibold"
          style={on === k ? { background: 'var(--card)', color: 'var(--ink)', boxShadow: '0 1px 2px rgba(0,0,0,.08)' } : { color: 'var(--muted)' }}>{l}</button>
      ))}
    </div>
  );
}

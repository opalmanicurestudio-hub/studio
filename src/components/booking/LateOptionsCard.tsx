'use client';
// src/components/booking/LateOptionsCard.tsx — A LATE CLIENT'S OPTIONS, ON THEIR VISIT LINK (board RP-04).
// What still works today when their full visit no longer fits: their full visit after all, when their provider chooses to
// make room by giving up their own time (lib/quick-send-server), an adjusted service, another provider, or a new time.
// Each with its icon, and the reason why. Shown before they arrive, and again as they check in when they haven't chosen
// yet (they choose then, so nobody stops a service to chase an answer). Only their own times are ever shown.
import React, { useState } from 'react';
import { format } from 'date-fns';
import { wallDate } from '@/lib/tenant-time';
import { VisitButton } from '@/components/booking/VisitShell';
import { PubRule, PubWhy, PubPill } from '@/components/teach/Teach';
import { LateTimeline } from '@/components/booking/LateVisuals';

export type LateChoicesView = { status?: string; choice?: string | null; options?: string[]; dropNames?: string[]; why?: string; toStaffName?: string | null; etaAt?: string; fullOffer?: { at?: string } | null };
type Choice = 'full' | 'condense' | 'switch' | 'reschedule';

const ms = (v: any): number => { const d = new Date(v); return Number.isNaN(d.getTime()) ? NaN : d.getTime(); };

/** What their full visit would run into, said plainly: never anything about anyone else's time. */
export const lateWhyWords = (why: string | null | undefined, who: string): string =>
  why === 'policy' ? 'Past our grace time, our policy is to find you a new time'
  : why === 'booked_end' ? 'Your visit needs to end at its booked time'
  : why === 'blocked' || why === 'held' ? `It would run past the time ${who || 'your provider'} has today`
  : why === 'end_of_day' ? `It would run past the end of ${who ? `${who}’s` : 'the'} day`
  : `It would run into ${who ? `${who}’s` : 'your provider’s'} next appointment`;

export function LateOptionsCard({ lateChoices, onLateChoice, onReschedule, who, startTime, endTime, zone, arrived = false }: {
  lateChoices: LateChoicesView | null | undefined; onLateChoice?: (c: Choice) => Promise<any>; onReschedule?: () => void;
  who: string; startTime?: string | null; endTime?: string | null; zone?: string | null; arrived?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [done, setDone] = useState<Choice | null>(null);
  const open = lateChoices?.status === 'sent' && !lateChoices.choice;
  if (!lateChoices || !onLateChoice || !(open || msg)) return null;
  const at = (v: any) => wallDate(new Date(v), zone || null);
  const opts = lateChoices.options || []; const hasFull = opts.includes('full');
  const startMs = ms(startTime), endMs = ms(endTime), canDraw = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;
  const clock = (x: number) => format(at(x), 'h:mm');
  const other = String(lateChoices.toStaffName || 'another of our team').split(' ')[0];
  const pick = async (c: Choice) => { setBusy(c); const d = await onLateChoice(c); setBusy(null);
    if (!d?.ok) { setDone(null); setMsg(d?.error || 'That didn’t go through. Please try again.'); return; }
    setDone(c);
    setMsg(c === 'full' ? `Done. ${who || 'We'} will see you for your full visit.` : c === 'condense' ? 'Thanks. We’ll adjust your service so you finish on time.'
      : c === 'switch' ? (d.accepted ? `Done. ${other} will see you.` : d.error || 'That time has just gone. We’ll be in touch.') : 'Choose a new time below.'); };
  const box = { boxShadow: 'inset 0 0 0 1px var(--line)' };
  return (
    <section id="late-options" className="pub-card space-y-4 p-5" style={{ boxShadow: 'inset 0 0 0 2px var(--accent-text, var(--accent))' }} aria-live="polite">
      <p className="pub-accent-text text-[13px] font-semibold">{arrived ? 'Before you’re seen' : 'Your options for today'}</p>
      {msg ? <PubRule icon={done === 'full' ? 'clock' : done === 'condense' ? 'scissors' : done === 'switch' ? 'person' : done ? 'calendar' : 'info'} tone={done ? 'good' : 'warn'} motion={!!done}>{msg}</PubRule> : <>
        {hasFull ? <PubPill icon="clock" tone="good">Good news from {who || 'us'}</PubPill>
          : <PubPill icon="hourglass">{lateChoices.why === 'policy' ? 'Past our grace time' : 'Your full visit no longer fits'}</PubPill>}
        {!hasFull && canDraw && lateChoices.etaAt && lateChoices.why !== 'policy' && <LateTimeline startMs={startMs} endMs={endMs} etaMs={ms(lateChoices.etaAt)} fits={false} time={clock} />}
        <p className="text-[15px]">{hasFull ? `${who ? `${who} has` : 'We’ve'} made room for your full visit today.${opts.length > 1 ? ' Or, if you’d rather:' : ''}`
          : lateChoices.why === 'policy' ? 'Past our grace time, our policy is to find you a new time.'
          : opts.every((o) => o === 'reschedule') ? `${lateWhyWords(lateChoices.why, who)}, so a new time gives you your full visit:`
          : `${lateWhyWords(lateChoices.why, who)}, so here’s what still works today${arrived ? ', before you’re seen' : ''}:`}</p>
        {hasFull && <div className="space-y-3 rounded-2xl p-4" style={box}>
          <PubRule icon="clock" tone="good" title={`${who || 'We'} can fit your full visit`}>All of it, as booked{lateChoices.etaAt ? `, from about ${format(at(lateChoices.etaAt), 'h:mm a')}` : ''}.</PubRule>
          <VisitButton disabled={!!busy} onClick={() => pick('full')}>{busy === 'full' ? 'Saving…' : 'Keep my full visit'}</VisitButton></div>}
        {opts.includes('condense') && <div className="space-y-3 rounded-2xl p-4" style={box}>
          <PubRule icon="scissors" tone="accent" title="An adjusted service today">{lateChoices.dropNames?.length ? `Without ${lateChoices.dropNames.join(' and ')}, so you finish in time.` : 'A little less today, so you finish in time.'}</PubRule>
          <VisitButton quiet={hasFull} disabled={!!busy} onClick={() => pick('condense')}>{busy === 'condense' ? 'Saving…' : 'Adjusted service today'}</VisitButton></div>}
        {opts.includes('switch') && <div className="space-y-3 rounded-2xl p-4" style={box}>
          <PubRule icon="person" tone="accent" title={`See ${other}${lateChoices.etaAt ? ` at ${format(at(lateChoices.etaAt), 'h:mm a')}` : ''}`}>Your whole visit, with another of our team.</PubRule>
          <VisitButton quiet disabled={!!busy} onClick={() => pick('switch')}>{busy === 'switch' ? 'Saving…' : `See ${other}`}</VisitButton></div>}
        {onReschedule && <div className="space-y-3 rounded-2xl p-4" style={box}>
          <PubRule icon="calendar" tone="accent" title="A new time">Your whole visit, another day.</PubRule>
          <VisitButton quiet disabled={!!busy} onClick={async () => { await pick('reschedule'); onReschedule(); }}>Choose a new time</VisitButton></div>}
        {hasFull ? null
          : lateChoices.why === 'policy' ? <PubWhy title="Why a new time" icon="calendar">Past our grace time, we find you a new time, so the clients after you aren’t kept waiting.</PubWhy>
          : lateChoices.why === 'booked_end' ? <PubWhy title="Why it needs to end on time" icon="clock">Your visit was booked until {canDraw ? format(at(endMs), 'h:mm a') : 'a set time'}. Ending then keeps the rest of the day on time for everyone.</PubWhy>
          : opts.includes('condense') ? <PubWhy title="Why an adjusted service" icon="scissors">Removing part of your visit lets you finish in the time we have today, so you can still be seen.</PubWhy>
          : <PubWhy title="Why a new time" icon="calendar">Your full visit needs more time than we have today, so a new time gives you all of it.</PubWhy>}
      </>}
    </section>
  );
}

'use client';
// src/components/visit/QuickUpdate.tsx — the quick update card on the guest's visit link (the visit link brief, part 2).
// One card that changes with what's happening (lib/new-time quickUpdateOf):
//   - a new time proposed: the booked time beside the proposed one, any thank-you credit offered, and their choice
//     (accept it, choose another time with no fee, or cancel with no fee)
//   - their yes waiting for the business to confirm (their booked time stays until it's saved)
//   - the new time saved (the booking itself moved), with any credit added, folded down to one line
//   - running a little behind, with about when it now starts; a message from the business; another time asked for
// It never says "saved" before the booking has moved: that state comes from the saved booking, not from the tap.
import React, { useState } from 'react';
import { format } from 'date-fns';
import { ArrowRight } from 'lucide-react';
import { wallDate } from '@/lib/tenant-time';
import { VisitButton } from '@/components/booking/VisitShell';
import { PubIcon, PubPill, PubRule } from '@/components/teach/Teach';
import type { QuickUpdate } from '@/lib/new-time';

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** The booked time and the new one, side by side (the new one comes in once). */
function TimePair({ from, to, fromLabel, toLabel, at }: { from: string; to: string; fromLabel: string; toLabel: string; at: (v: any) => Date }) {
  const tile = (label: string, v: string, accent: boolean) => (
    <div className={`min-w-0 flex-1 rounded-2xl px-3.5 py-3 ${accent ? 'teach-pop' : ''}`} style={{ background: accent ? 'var(--soft)' : 'transparent', boxShadow: accent ? 'inset 0 0 0 2px var(--accent-text, var(--accent))' : 'inset 0 0 0 1px var(--line)' }}>
      <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{label}</p>
      <p className="text-[22px] font-semibold leading-tight" style={accent ? { color: 'var(--accent-text, var(--accent))' } : undefined}>{format(at(v), 'h:mm')}<span className="text-[14px]" style={{ fontWeight: 400 }}> {format(at(v), 'a')}</span></p>
    </div>);
  return (
    <div className="flex items-center gap-2" aria-label={`${fromLabel} ${format(at(from), 'h:mm a')}, ${toLabel} ${format(at(to), 'h:mm a')}`}>
      {tile(fromLabel, from, false)}<ArrowRight aria-hidden="true" className="h-5 w-5 flex-none" style={{ color: 'var(--muted)' }} />{tile(toLabel, to, true)}
    </div>);
}

export function QuickUpdateCard({ update, zone, who, studio, onAccept, onReschedule, onCancel }: {
  update: QuickUpdate | null;
  /** The business's own clock. */
  zone?: string | null;
  /** Their provider's first name. */
  who: string;
  studio: string;
  /** Their yes to the proposed time (with the time their screen showed). */
  onAccept?: (key: string) => Promise<any>;
  onReschedule?: () => void;
  /** Cancel with no fee, after they confirm. */
  onCancel?: () => Promise<any>;
}) {
  const at = (v: any) => wallDate(new Date(v), zone || undefined);
  const [busy, setBusy] = useState<string | null>(null); const [said, setSaid] = useState<string | null>(null); const [sure, setSure] = useState(false);
  if (!update || update.state === 'guest_late') return null;
  const t = (v: string) => format(at(v), 'h:mm a');
  const card = 'pub-card space-y-4 p-5';
  const accent = { boxShadow: 'inset 0 0 0 2px var(--accent-text, var(--accent))' };

  if (update.state === 'proposed') {
    const accept = async () => { if (!onAccept) return; setBusy('accept'); setSaid(null); const d = await onAccept(update.key); setBusy(null);
      if (!d?.ok) setSaid(d?.stale ? 'This update just changed. Please look at the new time.' : String(d?.error || 'That didn’t send. Please try again.')); };
    const cancel = async () => { if (!onCancel) return; setBusy('cancel'); setSaid(null); const d = await onCancel(); setBusy(null);
      setSaid(d?.ok ? `Canceled, with no fee.${d.depositRefund ? ' Your deposit will be returned.' : ''}` : String(d?.error || 'That didn’t send. Please try again.')); };
    return (
      <section className={card} style={accent} aria-live="polite" aria-label="A new time is proposed">
        <PubRule icon="clock" tone="accent" motion title="A new time is proposed">{who || 'Your provider'} is running about {update.minutes} minutes behind. Your appointment stays at {t(update.from)} unless you accept the new time.</PubRule>
        <TimePair from={update.from} to={update.to} fromLabel="Booked" toLabel="Proposed" at={at} />
        {update.creditCents > 0 && <PubRule icon="gift" tone="good" title={`A ${money(update.creditCents)} thank-you credit`}>Added to your account when you accept, for the wait.</PubRule>}
        <div className="space-y-2.5">
          <VisitButton disabled={!!busy} onClick={accept}>{busy === 'accept' ? 'Saving…' : `Accept ${t(update.to)}`}</VisitButton>
          {onReschedule && <VisitButton quiet disabled={!!busy} onClick={onReschedule}>Choose another time, no fee</VisitButton>}
          {onCancel && (!sure ? <button type="button" className="inline-flex min-h-11 w-full items-center justify-center text-[14px] underline underline-offset-2" style={{ color: 'var(--muted)' }} onClick={() => setSure(true)}>Cancel, no fee</button>
            : <VisitButton quiet disabled={!!busy} onClick={cancel}>{busy === 'cancel' ? 'Canceling…' : 'Yes, cancel it (no fee)'}</VisitButton>)}
        </div>
        {said && <p className="text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{said}</p>}
      </section>);
  }
  if (update.state === 'confirming') return (
    <section className={card} aria-live="polite">
      <PubRule icon="hourglass" tone="accent" motion title={`Thanks. ${who || 'We'} ${who ? 'is' : 'are'} confirming ${t(update.to)}`}>Your appointment stays at {t(update.from)} until it’s confirmed. You’ll see it here, and nothing changes until then.</PubRule>
    </section>);
  if (update.state === 'accepted') return (
    <section className="pub-card p-4" aria-live="polite">
      <div className="flex items-center gap-3">
        <PubIcon name="calendar" tone="good" size={36} motion />
        <div className="min-w-0 flex-1"><p className="text-[15px] font-semibold">Your new time is saved: {t(update.to)}</p>
          <p className="text-[13.5px]" style={{ color: 'var(--muted)' }}>It was {t(update.from)}.</p></div>
      </div>
      {update.creditCents > 0 && <div className="mt-3"><PubPill icon="gift" tone="good">{money(update.creditCents)} credit added to your account</PubPill></div>}
    </section>);
  if (update.state === 'provider_late') return (
    <section className={card} aria-live="polite">
      <PubRule icon="clock" tone="accent" title={update.to ? `Now starting about ${t(update.to)}` : 'Running a little behind'}>{update.message}</PubRule>
      {update.to && <TimePair from={update.from} to={update.to} fromLabel="Booked" toLabel="About" at={at} />}
    </section>);
  if (update.state === 'info') return (
    <section className={card} aria-live="polite"><PubRule icon="bell" tone="accent" title={`A message from ${studio || 'us'}`}>{update.message}</PubRule></section>);
  if (update.state === 'alternative') return (
    <section className={card} aria-live="polite"><PubRule icon="calendar" tone="accent" title="You’ve asked for another time">{studio || 'We'} will be in touch. Your appointment stays as booked until a new time is agreed.</PubRule></section>);
  return null;
}

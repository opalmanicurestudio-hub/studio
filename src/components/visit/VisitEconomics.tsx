'use client';
// src/components/visit/VisitEconomics.tsx — A VISIT'S MONEY, FOR THE OWNER (board PL-09, lib/visit-economics). What it's
// booked at, each cost with where the number came from, the contribution and margin with one status, and what's still
// pending (shown as pending, never as a guessed profit), with a way to set what's missing. What this client usually
// spends sits under it. A renter's booking shows only whose it is.
import * as React from 'react';
import Link from 'next/link';
import { STATUS_WORD, pctText, moneyText as money, type Economics } from '@/lib/visit-economics';
const FIX: Record<string, { label: string; href: string }> = {
  'Provider’s pay not set': { label: 'Set how they’re paid', href: '/staff' },
  'Provider’s pay not visible to you': { label: '', href: '' },
  'Provider’s commission not set': { label: 'Set their commission', href: '/staff' },
  'Running cost not worked out': { label: 'Add your bills to work it out', href: '/money?tab=bills' },
  'No price on this visit': { label: 'Price the service', href: '/services' },
};

export function VisitEconomics({ econ, guest, first, canSetUp, providerName }: {
  econ: Economics; guest: { avg: number; visits: number } | null; first: string;
  /** Whether this person may change the settings behind the numbers (the owner and managers, who can set pay). */ canSetUp: boolean; providerName?: string;
}) {
  if (econ.renter) return (
    <section aria-label="This visit’s money" className="rounded-2xl border px-4 py-3" style={{ borderColor: 'var(--vs-line)' }}>
      <p className="text-[14.5px] font-semibold">{providerName ? `${providerName}’s own booking` : 'A renter’s own booking'}</p>
      <p className="text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>Their prices, costs and takings are theirs, so they aren’t shown here.</p>
    </section>);
  const tone = econ.status === 'on_target' ? 'var(--vs-here-ink)' : econ.status === 'loss' || econ.status === 'cost_review' ? 'var(--vs-late-ink)' : 'var(--vs-muted-strong)';
  const row = (label: string, value: string, source: string, strong = false) => (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <span className="min-w-0"><span className={`block text-[14px] ${strong ? 'font-semibold' : ''}`}>{label}</span><span className="block text-[12.5px]" style={{ color: 'var(--vs-muted-strong)' }}>{source}</span></span>
      <span className={`shrink-0 text-[14px] tabular-nums ${strong ? 'font-semibold' : ''}`}>{value}</span>
    </div>);
  const fixes = econ.pending.map((p) => FIX[p]).filter((f) => f && f.href);
  return (
    <section aria-label="This visit’s money" className="space-y-2 rounded-2xl border px-4 py-3" style={{ borderColor: 'var(--vs-line)' }}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[15px] font-semibold">{econ.contribution === null ? 'Profit pending' : `Profit about ${money(econ.contribution)}`}</p>
        <span className="text-[13px] font-semibold" style={{ color: tone }}>{econ.contribution === null ? STATUS_WORD.pending : `${STATUS_WORD[econ.status]}, ${pctText(econ.marginPct)}`}</span>
      </div>
      <div className="divide-y" style={{ borderColor: 'var(--vs-line)' }}>
        {row(econ.revenue.label, econ.revenue.value === null ? 'Pending' : money(econ.revenue.value), econ.revenue.source)}
        {econ.lines.map((l) => <React.Fragment key={l.label}>{row(l.label, l.value === null ? 'Pending' : `−${money(l.value)}`, l.source)}</React.Fragment>)}
        {row('Cost in all', econ.cost === null ? 'Pending' : money(econ.cost), econ.cost === null ? 'Waiting on what’s pending above' : `Against a target margin of ${Math.round(econ.target * 100)}%`, true)}
        {econ.contribution !== null && row('Left over', money(econ.contribution), 'Booked at, less the cost', true)}
      </div>
      {econ.review.length > 0 && <p className="text-[13px]" style={{ color: 'var(--vs-late-ink)' }}>Check the costs: {econ.review.join('; ')}.</p>}
      {econ.pending.length > 0 && <p className="text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>Pending until it’s set: {econ.pending.join(', ').toLowerCase()}.</p>}
      {canSetUp && fixes.length > 0 && <div className="flex flex-wrap gap-2">{fixes.map((f) => <Link key={f.label} href={f.href} className="inline-flex min-h-11 items-center rounded-full border px-3.5 text-[13.5px] font-semibold" style={{ borderColor: 'var(--vs-line-strong)' }}>{f.label}</Link>)}</div>}
      {guest && <p className="pt-1 text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>{first} usually spends about {money(guest.avg)} a visit, over {guest.visits} visits.</p>}
    </section>);
}

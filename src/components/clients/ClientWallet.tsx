'use client';
// src/components/clients/ClientWallet.tsx — THE CLIENT'S WALLET AT A GLANCE, on their record (board CR-01, "One wallet,
// on the client’s record"): what's ready to use, by kind (service credit, store credit, referral credit), when each
// ends soonest, and the order checkout takes it in (lib/store-credit creditPlan); then what they have that isn't credit:
// a deposit held for a booking, and their gift cards (used when they give the card). Read only.
import * as React from 'react';
import { format } from 'date-fns';
import { availableCredits as libAvailableCredits, servicesOnly } from '@/lib/store-credit';

const kindMoney = (c: number) => `$${(Math.max(0, Math.round(c)) / 100).toFixed(2)}`;
/** A booking's deposit still held (lib/credit-pools): for that visit when it's still to come, otherwise kept from an
 *  earlier booking for their next one. */
export type HeldDeposit = { id: string; cents: number; start: string | null; upcoming: boolean; service?: string | null; createdAt?: string | null };

export function ClientWallet({ client, now, held = [] }: { client: any; now?: number; held?: HeldDeposit[] }) {
  const list = libAvailableCredits(client, now ?? Date.now());
  const cents = (c: any) => (Number(c?.amountCents) > 0 ? Math.round(Number(c.amountCents)) : Math.round((Number(c?.amount) || 0) * 100));
  const svc = list.filter((c: any) => servicesOnly(c)); const ref = list.filter((c: any) => !servicesOnly(c) && c.source === 'referral_reward'); const store = list.filter((c: any) => !servicesOnly(c) && c.source !== 'referral_reward');
  const sum = (l: any[]) => l.reduce((n, c) => n + cents(c), 0); const total = sum(list);
  // (With the year when it isn't this year, so a credit given today for a year never reads as ending today.)
  const ends = (l: any[]) => { const t = l.map((c: any) => Date.parse(String(c.expiresAt || ''))).filter((n) => Number.isFinite(n)).sort((a, b) => a - b)[0]; if (!t) return '';
    const d = new Date(t); return `ends ${format(d, d.getFullYear() === new Date(now ?? Date.now()).getFullYear() ? 'MMM d' : 'MMM d, yyyy')}`; };
  const sub = (base: string, end: string) => (end ? `${base}, ${end}` : base);
  // (A deposit not held for a booking still to come: the desk takes the newest one at a time.)
  const today = new Date(now ?? Date.now()); const isToday = (v: string) => { const d = new Date(v); return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate(); };
  const newestOld = held.filter((h) => !h.upcoming).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0]?.id || '';
  // The app's own light and dark pairs (as the planner's cards).
  const kinds = [
    { key: 's', name: 'Service credit', cents: sum(svc), sub: sub('Services only, from rebooked time', ends(svc)), cls: 'bg-[#eef2fa] text-[#3d5a99] dark:bg-[#1d2740] dark:text-[#a9bce6]' },
    { key: 'o', name: 'Store credit', cents: sum(store), sub: sub('Comes off anything', ends(store)), cls: 'bg-[#eaf6ef] text-[#1f7a4d] dark:bg-[#12261b] dark:text-[#7fd1a5]' },
    { key: 'r', name: 'Referral credit', cents: sum(ref), sub: sub('From friends who booked', ends(ref)), cls: 'bg-muted text-foreground' },
  ].filter((k) => k.cents > 0);
  return (
    <section aria-label="Their wallet" className="rounded-2xl border border-border bg-card p-5 text-foreground">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[14px] text-muted-foreground">Ready to use</p>
        <p className="text-[32px] font-light leading-none">{kindMoney(total)}</p>
      </div>
      {kinds.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {kinds.map((k) => (
            <div key={k.key} className={`flex flex-col gap-0.5 rounded-2xl px-4 py-3 ${k.cls}`}>
              <span className="text-[12.5px] font-semibold">{k.name}</span>
              <span className="text-[22px] font-semibold">{kindMoney(k.cents)}</span>
              <span className="text-[12px]" style={{ opacity: 0.85 }}>{k.sub}</span>
            </div>
          ))}
        </div>
      ) : <p className="mt-2 text-[13px] text-muted-foreground">No credit to use right now.</p>}
      {(held.length > 0 || Number(client?.giftBalanceCents) > 0) && (
        <div className="mt-4 border-t border-border">
          {held.map((h) => (
            <div key={h.id} className="flex items-baseline justify-between gap-3 border-b border-border py-3 last:border-b-0">
              <div className="min-w-0"><p className="text-[14px]">{h.upcoming && h.start ? (isToday(h.start) ? 'Held for today’s visit' : `Held for ${format(new Date(h.start), 'EEE, MMM d')}`) : 'Deposit from an earlier booking'}</p>
                <p className="text-[12.5px] text-muted-foreground">{h.upcoming ? `A deposit, only for that booking${h.service ? `: ${h.service}` : ''}` : h.id === newestOld ? 'Comes off their next visit' : 'Comes off a later visit'}</p></div>
              <p className="text-[15px] font-semibold">{kindMoney(h.cents)}</p>
            </div>
          ))}
          {Number(client?.giftBalanceCents) > 0 && (
            <div className="flex items-baseline justify-between gap-3 py-3">
              <div className="min-w-0"><p className="text-[14px]">{Number(client?.giftCardCount) > 1 ? `${Number(client.giftCardCount)} gift cards` : 'Gift card'}</p>
                <p className="text-[12.5px] text-muted-foreground">Offered at checkout, and used if they want it</p></div>
              <p className="text-[15px] font-semibold">{kindMoney(Number(client.giftBalanceCents))}</p>
            </div>
          )}
        </div>
      )}
      {kinds.length > 0 && <p className="mt-3 text-[12.5px] text-muted-foreground">{svc.length ? 'It comes off at checkout by itself: service credit first, only against services, then what ends soonest.' : 'It comes off at checkout by itself, what ends soonest first.'} Staff can change the amount or leave some for next time.</p>}
    </section>
  );
}

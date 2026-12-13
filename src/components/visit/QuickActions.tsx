'use client';
// src/components/visit/QuickActions.tsx — QUICK ACTIONS on a visit (board QA-01): one bar of tiles, each with its own
// icon and a color by kind, so the action is found at a glance. Timing is blue, before the visit green, money amber,
// talking to the client dark, the team's own (a manager, the ticket) plain; canceling keeps red for itself. The screen
// decides which tiles a visit gets (its status, the person's role, and how the business works: never another provider
// where one person sees everyone, lib/business-shape othersCanTake). Every message a tile sends opens first, as it does
// from anywhere else. The visit (AppointmentDetailsSheet) and the staff app's visit drawer use it.
import * as React from 'react';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';

export type QuickKind = 'time' | 'before' | 'money' | 'talk' | 'team' | 'cancel';
export type QuickTile = { key: string; label: string; icon: LucideIcon; kind: QuickKind; onClick?: () => void; busy?: boolean; /** Another screen to go to, in place of onClick. */ href?: string };

// The badge behind each icon, light and dark.
const BADGE: Record<QuickKind, string> = {
  time: 'bg-[#3d5a99] text-white dark:bg-[#a9bce6] dark:text-[#16171a]',
  before: 'bg-[#1f7a4d] text-white dark:bg-[#7fd1a5] dark:text-[#16171a]',
  money: 'bg-[#b45309] text-white dark:bg-[#f2b36b] dark:text-[#16171a]',
  talk: 'bg-foreground text-background',
  team: 'bg-secondary text-foreground',
  cancel: 'bg-secondary text-[#b42318] dark:text-[#f3a59b]',
};

/** The kinds, in words, for anyone who can't tell the colors apart (each tile's label says what it does too). */
export const QUICK_KIND_WORDS: Record<QuickKind, string> = { time: 'Timing', before: 'Before the visit', money: 'Money', talk: 'Talking to them', team: 'With the team', cancel: 'Canceling' };

export function QuickActions({ tiles, title = 'Quick actions', children }: { tiles: QuickTile[]; title?: string; children?: React.ReactNode }) {
  if (!tiles.length) return null;
  return (
    <section aria-label={title} className="space-y-2.5">
      <p className="text-[15px] font-semibold">{title}</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {tiles.map((t) => {
          const Icon = t.icon;
          const cls = 'flex min-h-[88px] flex-col items-start justify-between gap-2 rounded-[18px] border border-border bg-card p-3 text-left text-[13.5px] font-semibold leading-snug text-foreground transition-colors hover:bg-secondary/60 active:scale-[0.98] disabled:opacity-50';
          const inner = <><span aria-hidden className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${BADGE[t.kind]}`}><Icon className="h-5 w-5" strokeWidth={2} /></span><span>{t.label}</span></>;
          const label = `${t.label}, ${QUICK_KIND_WORDS[t.kind].toLowerCase()}`;
          return t.href
            ? <Link key={t.key} href={t.href} aria-label={label} className={cls}>{inner}</Link>
            : <button key={t.key} type="button" onClick={t.onClick} disabled={t.busy} aria-label={label} className={cls}>{inner}</button>;
        })}
      </div>
      {children}
    </section>
  );
}

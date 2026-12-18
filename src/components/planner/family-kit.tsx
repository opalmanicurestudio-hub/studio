'use client';
// src/components/planner/family-kit.tsx — THE FAMILY SCREENS' PARTS (components/planner/FamilySheet, FamilySpending,
// FamilyPlanCard): a person's color and initial, fields, switches, chips, cards and buttons, all on the planner's color
// variables so they read in light and dark, with 44-pixel taps; and the one way the screens talk to the server (api/life).
import React from 'react';
import { getAuth } from 'firebase/auth';
import { ChevronRight, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { LifeTone } from '@/lib/life';

/** A person's color, in light and dark. */
export const TONE: Record<LifeTone, string> = {
  green: 'bg-[#eaf6ef] text-[#1f7a4d] dark:bg-[rgb(127_209_165_/_0.14)] dark:text-[#7fd1a5]',
  blue: 'bg-[#eef2fa] text-[#3d5a99] dark:bg-[rgb(157_180_232_/_0.14)] dark:text-[#9db4e8]',
  amber: 'bg-[#fff7ed] text-[#b45309] dark:bg-[rgb(240_179_90_/_0.14)] dark:text-[#f0b35a]',
  soft: 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]',
};

export function Initial({ name, tone, size = 40 }: { name: string; tone: LifeTone; size?: number }) {
  return <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', TONE[tone] || TONE.soft)} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>{(name.trim()[0] || '?').toUpperCase()}</span>;
}

export const fieldCls = 'h-11 w-full rounded-xl border border-[var(--line,#ececee)] bg-[var(--surface,#fff)] px-3 text-[15px] text-[var(--ink,#16171a)] outline-none focus:border-[var(--ink,#16171a)]';
export const Label = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => <label htmlFor={htmlFor} className="block text-[13px] font-medium text-[var(--ink,#16171a)]">{children}</label>;
export const Section = ({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) => (
  <section className="space-y-2">
    <h3 className="flex items-baseline justify-between text-[13px] font-semibold text-[var(--muted,#6d7075)]"><span>{title}</span>{aside && <span className="font-medium">{aside}</span>}</h3>
    {children}
  </section>
);
export const Card = ({ children }: { children: React.ReactNode }) => <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">{children}</div>;
export const Note = ({ tone = 'soft', children }: { tone?: 'soft' | 'green' | 'amber'; children: React.ReactNode }) => (
  <p className={cn('rounded-2xl px-4 py-3 text-[14px] leading-relaxed', tone === 'green' ? TONE.green : tone === 'amber' ? TONE.amber : 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]')}>{children}</p>
);
export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className="flex min-h-14 w-full items-center justify-between gap-3 text-left disabled:opacity-60">
      <span className="min-w-0"><span className="block text-[15px] font-semibold text-[var(--ink,#16171a)]">{label}</span>{hint && <span className="block text-[13px] text-[var(--muted,#6d7075)]">{hint}</span>}</span>
      <span className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', checked ? 'bg-[var(--ink,#16171a)]' : 'bg-[var(--toggle-off,#d9d9de)]')}>
        <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-[var(--paper,#fff)] shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  );
}
export const Chip = ({ on, onClick, children, label, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; label?: string; disabled?: boolean }) => (
  <button type="button" role="radio" aria-checked={on} aria-label={label} onClick={onClick} disabled={disabled}
    className={cn('inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[14.5px] font-semibold disabled:opacity-40', on ? 'bg-[var(--ink,#16171a)] text-[var(--paper,#fff)]' : 'bg-[var(--soft,#f5f5f7)] text-[var(--ink,#16171a)]')}>{children}</button>
);
export const Row = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => (
  <button type="button" onClick={onClick} className="flex min-h-[60px] w-full items-center gap-3 text-left">{children}<ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted,#6d7075)]" aria-hidden="true" /></button>
);
export const MainButton = ({ children, disabled, onClick, busy }: { children: React.ReactNode; disabled?: boolean; onClick: () => void; busy?: boolean }) => (
  <button type="button" disabled={disabled || busy} onClick={onClick} className="inline-flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-[var(--ink,#16171a)] text-[15px] font-semibold text-[var(--paper,#fff)] disabled:opacity-40">
    {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{children}
  </button>
);
export const QuietButton = ({ children, onClick, danger, disabled }: { children: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) => (
  <button type="button" disabled={disabled} onClick={onClick} className={cn('h-[50px] w-full rounded-full border text-[15px] font-semibold disabled:opacity-40', danger ? 'border-[#b42318] text-[#b42318] dark:border-[#ff8a80] dark:text-[#ff8a80]' : 'border-[var(--line,#ececee)] text-[var(--ink,#16171a)]')}>{children}</button>
);
export function Minutes({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <input id={id} inputMode="numeric" value={value ? String(value) : ''} placeholder="0" onChange={(e) => onChange(Math.max(0, Math.min(180, Number(e.target.value.replace(/\D/g, '')) || 0)))} className={cn(fieldCls, 'pr-[76px]')} />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[14px] text-[var(--muted,#6d7075)]">minutes</span>
      </div>
    </div>
  );
}

export async function callLife(body: Record<string, unknown>): Promise<any> {
  const tk = await getAuth().currentUser?.getIdToken().catch(() => '');
  return fetch('/api/life', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) })
    .then((r) => r.json()).catch(() => ({ ok: false, error: 'No connection. Try again.' }));
}

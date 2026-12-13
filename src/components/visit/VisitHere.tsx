'use client';
// src/components/visit/VisitHere.tsx — the visit link once a client has said they're coming or has checked in (board
// VS-01): where the visit is up to, as four steps with icons (on the way, here, with their provider, done); the wait, or
// the time left, in a ring that fills; and what happens next. The words always say everything: icons and the ring add to
// them and are hidden from screen readers. Motion runs once and stops; with reduced motion the finished state shows.
import * as React from 'react';
import { Car, Check, DoorOpen, Heart, Sparkles, type LucideIcon } from 'lucide-react';
import { VisitLabel } from '@/components/booking/VisitShell';

/** The time now, moving on every `every` ms, so a wait or a time left stays true while the page is open. */
export function useNow(every = 30000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), every); return () => window.clearInterval(t); }, [every]);
  return now;
}

/** Said to screen readers only when `key` changes (their provider answered, it's nearly time), never on every minute. */
export function useAnnounce(key: string, text: string): string {
  const [said, setSaid] = React.useState(''); const first = React.useRef(true);
  React.useEffect(() => { if (first.current) { first.current = false; return; } setSaid(text); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return said;
}

export type VisitStepKey = 'way' | 'here' | 'with' | 'done';
const STEPS: { key: VisitStepKey; icon: LucideIcon; label: (who: string) => string }[] = [
  { key: 'way', icon: Car, label: () => 'On the way' },
  { key: 'here', icon: DoorOpen, label: () => 'Here' },
  { key: 'with', icon: Sparkles, label: (who) => (who ? `With ${who}` : 'In progress') },
  { key: 'done', icon: Heart, label: () => 'Done' },
];

/** Where the visit is up to. `at` null: nothing yet, the steps show what's ahead. */
export function VisitSteps({ at, who }: { at: VisitStepKey | null; who?: string | null }) {
  const now = at ? STEPS.findIndex((s) => s.key === at) : -1;
  return (
    <ol className="v-grp v-steps" aria-label="Where your visit is up to">
      {STEPS.map((s, i) => {
        const state = i < now ? 'done' : i === now ? 'now' : 'next'; const I = s.icon;
        return (
          <li key={s.key} className="v-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
            <span className="v-step-dot" aria-hidden>{state === 'done' ? <Check className="h-[18px] w-[18px]" strokeWidth={2.6} /> : <I className="h-[18px] w-[18px]" />}</span>
            <span className="v-step-label">{s.label(String(who || ''))}<span className="sr-only">{state === 'done' ? ', done' : state === 'now' ? ', now' : ''}</span></span>
          </li>
        );
      })}
    </ol>
  );
}

/** A ring that fills to `share` (0 to 1) once, then moves with the time. Decorative: the words beside it say the same. */
export function VisitRing({ share, size = 88, children }: { share: number; size?: number; children?: React.ReactNode }) {
  const r = 38; const c = 2 * Math.PI * r; const off = c * (1 - Math.min(1, Math.max(0, share)));
  return (
    <span className="relative inline-grid flex-none place-items-center" style={{ width: size, height: size }} aria-hidden>
      <svg width={size} height={size} viewBox="0 0 88 88" className="absolute inset-0">
        <circle cx="44" cy="44" r={r} fill="none" stroke="var(--soft)" strokeWidth="7" />
        <circle className="v-ring-arc" cx="44" cy="44" r={r} fill="none" stroke="var(--accent-text, var(--accent))" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={off} transform="rotate(-90 44 44)" style={{ ['--c' as any]: c }} />
      </svg>
      <span className="relative flex flex-col items-center leading-none">{children}</span>
    </span>
  );
}

/** The one card that says where they stand: the ring (or an icon), the main line, and a line under it. */
export function VisitNowCard({ share, count, icon: I, title, sub, children }: {
  share?: number | null; count?: { n: number; unit: string } | null; icon: LucideIcon; title: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <section className="pub-card space-y-4 p-5">
      <div className="flex items-center gap-4">
        {share !== null && share !== undefined
          ? <VisitRing share={share}>{count ? <><span className="text-[26px] font-semibold tabular-nums">{count.n}</span><span className="pt-1 text-[11.5px]" style={{ color: 'var(--muted)' }}>{count.unit}</span></> : <I className="h-7 w-7 pub-accent-text" />}</VisitRing>
          : <span className="v-tile v-tile-accent v-tile-big" aria-hidden><I className="h-7 w-7" /></span>}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-[16.5px] font-semibold leading-snug">{title}</p>
          {sub ? <p className="text-[14px] leading-snug" style={{ color: 'var(--muted)' }}>{sub}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

/** What happens next, each step with its icon. */
export function VisitNext({ items, label = 'What happens next' }: { items: ({ icon: LucideIcon; title: string; sub?: string | null } | false | null | undefined)[]; label?: string }) {
  const list = items.filter(Boolean) as { icon: LucideIcon; title: string; sub?: string | null }[];
  if (!list.length) return null;
  return (
    <section aria-label={label}>
      <VisitLabel>{label}</VisitLabel>
      <ol className="v-grp">{list.map((x, i) => {
        const I = x.icon;
        return (
          <li key={i} className="v-row">
            <span className="v-tile" aria-hidden><I className="h-[18px] w-[18px]" /></span>
            <span className="min-w-0 flex-1 py-3"><span className="block font-semibold">{x.title}</span>{x.sub ? <span className="block text-[13.5px]" style={{ color: 'var(--muted)' }}>{x.sub}</span> : null}</span>
          </li>
        );
      })}</ol>
    </section>
  );
}

/** "Maya knows you're on your way": the car drives in once. Running late says how late and when they'll arrive. */
export function OnTheWayCard({ who, late, lateMinutes, eta, hint }: { who?: string | null; late?: boolean; lateMinutes?: number | null; eta?: string | null; hint?: string | null }) {
  const name = String(who || '').trim() || 'The team';
  const title = late ? `${name} knows you’re running about ${Number(lateMinutes) > 0 ? Number(lateMinutes) : 'a few'} minutes late` : `${name} knows you’re on your way`;
  const sub = [eta ? (late ? `Arriving about ${eta}.` : `We’ll expect you about ${eta}.`) : '', hint || ''].filter(Boolean).join(' ');
  return (
    <section className="pub-card p-5" aria-live="polite">
      <div className="flex items-center gap-3.5">
        <span className={`v-tile v-drive ${late ? 'v-tile-warn' : 'v-tile-accent'}`} aria-hidden><Car className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1 space-y-0.5"><p className="text-[15.5px] font-semibold leading-snug">{title}</p>{sub ? <p className="text-[14px] leading-snug" style={{ color: 'var(--muted)' }}>{sub}</p> : null}</div>
      </div>
    </section>
  );
}

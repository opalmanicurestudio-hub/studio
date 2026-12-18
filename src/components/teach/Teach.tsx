// src/components/teach/Teach.tsx — TEACHING MOMENTS, ONE LOOK EVERYWHERE (docs/teaching-moments.md; board RP-04).
// Whenever the app explains a rule, a fee or a choice (to a client or to the business), it uses these pieces: an icon
// that names the idea, the plain reason why, and motion only where it shows what just changed. The same icon always
// means the same idea, on the visit link, the booking page, settings and the desk. Motion runs once and stops at its
// finished state; with reduced motion turned on, the finished state shows straight away (globals.css).
import React from 'react';
import { Bell, CalendarClock, CalendarX2, Clock, Gift, Hourglass, Info, MapPin, Navigation, Receipt, Scissors, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';

export type TeachIconName = 'calendar' | 'calendar-x' | 'clock' | 'gift' | 'hourglass' | 'info' | 'receipt' | 'scissors' | 'shield' | 'bell' | 'person' | 'trip' | 'pin';
/** One idea, one icon: the grace time (clock), a fee (receipt), an adjusted service or anything removed (scissors), a new
 *  time (calendar), a missed visit (calendar-x), a courtesy waiver or credit (gift), past a limit (hourglass), a promise
 *  the business keeps (shield), someone told (bell), another provider (person), a trip on its way (trip), a place on
 *  the map (pin), and the reason why (info). */
export const TEACH_ICONS: Record<TeachIconName, LucideIcon> = {
  calendar: CalendarClock, 'calendar-x': CalendarX2, clock: Clock, gift: Gift, hourglass: Hourglass, info: Info, receipt: Receipt, scissors: Scissors, shield: ShieldCheck, bell: Bell, person: UserRound,
  trip: Navigation, pin: MapPin,
};
export type TeachTone = 'green' | 'amber' | 'blue' | 'neutral' | 'stone';
const TONE: Record<TeachTone, string> = {
  green: 'bg-emerald-50 text-emerald-700', amber: 'bg-amber-50 text-amber-700', blue: 'bg-sky-50 text-sky-700', neutral: 'bg-secondary text-foreground', stone: 'bg-stone-100 text-stone-700',
};

/** The icon for an idea, in a soft tile. Decorative: the words beside it always say the same thing. */
export function TeachIcon({ name, tone = 'neutral', size = 36, motion = false }: { name: TeachIconName; tone?: TeachTone; size?: number; motion?: boolean }) {
  const Icon = TEACH_ICONS[name] || Info;
  return (
    <span aria-hidden="true" className={`inline-flex flex-none items-center justify-center ${TONE[tone]} ${motion ? 'teach-pop' : ''}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.32) }}>
      <Icon size={Math.round(size * 0.5)} strokeWidth={2} />
    </span>
  );
}

/** The reason behind a rule, said where the rule meets the person: "Why we have a grace time". */
export function WhyNote({ title, children, icon = 'info', className = '' }: { title: string; children: React.ReactNode; icon?: TeachIconName; className?: string }) {
  const Icon = TEACH_ICONS[icon] || Info;
  return (
    <div className={`flex gap-2.5 rounded-2xl bg-sky-50 p-3.5 text-foreground ${className}`}>
      <Icon aria-hidden="true" size={18} className="mt-0.5 flex-none text-sky-700" />
      <div className="space-y-0.5"><p className="text-sm font-semibold text-sky-700">{title}</p><div className="text-[13px] leading-relaxed">{children}</div></div>
    </div>
  );
}

/** One rule of a policy, with its icon: "Up to 15 minutes late. Nothing changes." */
export function TeachRule({ icon, tone = 'neutral', title, children }: { icon: TeachIconName; tone?: TeachTone; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3">
      <TeachIcon name={icon} tone={tone} size={34} />
      <div className="min-w-0 space-y-0.5"><p className="text-[15px] font-semibold">{title}</p>{children ? <div className="text-[14px] leading-relaxed text-muted-foreground">{children}</div> : null}</div>
    </div>
  );
}

// ── On client pages (the booking page, the visit link): the same pieces in the business's own look. Every color is the
// page's mood (lib public kit: Soft, Crisp or Night), so a dark page stays readable and the business's accent leads.
export type PubTone = 'good' | 'warn' | 'accent' | 'soft';
const PUB: Record<PubTone, { bg: string; fg: string }> = {
  good: { bg: 'var(--good-soft)', fg: 'var(--good)' }, warn: { bg: 'var(--warn-soft)', fg: 'var(--warn)' },
  accent: { bg: 'var(--soft)', fg: 'var(--accent-text, var(--accent))' }, soft: { bg: 'var(--soft)', fg: 'var(--ink)' },
};

/** The icon for an idea, on a client page. `motion` pops it in once, when it's the news (something just settled). */
export function PubIcon({ name, tone = 'soft', size = 36, motion = false }: { name: TeachIconName; tone?: PubTone; size?: number; motion?: boolean }) {
  const Icon = TEACH_ICONS[name] || Info;
  return (
    <span aria-hidden="true" className={`inline-flex flex-none items-center justify-center ${motion ? 'teach-pop' : ''}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.32), background: PUB[tone].bg, color: PUB[tone].fg }}>
      <Icon size={Math.round(size * 0.5)} strokeWidth={2} />
    </span>
  );
}

/** The reason behind a rule, on a client page: "Why we have a grace time". */
export function PubWhy({ title, children, icon = 'info', className = '' }: { title: string; children: React.ReactNode; icon?: TeachIconName; className?: string }) {
  const Icon = TEACH_ICONS[icon] || Info;
  return (
    <div className={`flex gap-2.5 rounded-2xl p-3.5 ${className}`} style={{ background: 'var(--soft)', color: 'var(--ink)' }}>
      <Icon aria-hidden="true" size={18} className="mt-0.5 flex-none" style={{ color: 'var(--accent-text, var(--accent))' }} />
      <div className="space-y-0.5"><p className="text-[14.5px] font-semibold" style={{ color: 'var(--accent-text, var(--accent))' }}>{title}</p><div className="text-[14px] leading-relaxed">{children}</div></div>
    </div>
  );
}

/** One line with its icon, on a client page: "Linh can already see you’re on your way". */
export function PubRule({ icon, tone = 'soft', title, children, motion = false }: { icon: TeachIconName; tone?: PubTone; title?: React.ReactNode; children?: React.ReactNode; motion?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <PubIcon name={icon} tone={tone} size={36} motion={motion} />
      <div className="min-w-0 space-y-0.5 pt-1.5">{title ? <p className="text-[15.5px] font-semibold leading-snug">{title}</p> : null}{children ? <div className="text-[14.5px] leading-relaxed" style={{ color: title ? 'var(--muted)' : 'var(--ink)' }}>{children}</div> : null}</div>
    </div>
  );
}

/** A short status with its icon, on a client page: "Past our 15-minute grace time". */
export function PubPill({ icon, tone = 'warn', children }: { icon: TeachIconName; tone?: PubTone; children: React.ReactNode }) {
  const Icon = TEACH_ICONS[icon] || Info;
  return (
    <span className="inline-flex min-h-8 w-fit items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold" style={{ background: PUB[tone].bg, color: PUB[tone].fg }}>
      <Icon aria-hidden="true" size={15} strokeWidth={2.2} />{children}
    </span>
  );
}

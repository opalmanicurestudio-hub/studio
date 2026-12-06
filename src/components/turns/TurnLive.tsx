'use client';
// src/components/turns/TurnLive.tsx — THE TEAM, LIVE, on the Turns page and the wall board: each provider's photo (from
// their profile, or their initials) in a ring that fills as their service runs, a timer that counts while they're with
// a client or on a break, and when they'll be free (lib/turns liveOf, from the server). Timers keep the server's clock,
// not the screen's. When the order changes, people slide to their new places instead of jumping (and stay put for
// anyone who asked their device for less motion).
import * as React from 'react';
import type { TurnLive as Live } from '@/lib/turns';

/** Now, by the server's clock, ticking every `ms`. `serverNow`: the time the server sent with the day. (The gap to
 *  the server is only taken again when it moves by more than two seconds, so a timer never steps back a second.) */
export function useServerNow(serverNow?: string | null, ms = 1000): number {
  const skew = React.useRef<number | null>(null);
  React.useEffect(() => { const t = serverNow ? new Date(serverNow).getTime() : NaN; if (isNaN(t)) return; const k = t - Date.now();
    if (skew.current === null || Math.abs(k - skew.current) > 2000) skew.current = k; }, [serverNow]);
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t); }, [ms]);
  return now + (skew.current || 0);
}

/** One clock for a screen: only the parts that tick (a timer, a ring) redraw each second, never the whole sheet. */
const Clock = React.createContext<number>(0);
export function ServerClock({ serverNow, children }: { serverNow?: string | null; children: React.ReactNode }) {
  const now = useServerNow(serverNow); return <Clock.Provider value={now}>{children}</Clock.Provider>;
}
export const useClock = () => React.useContext(Clock) || Date.now();

/** The screen's width class, so only the view it shows is drawn (a phone's cards, or the chart). */
export function useWide(min = 768): boolean {
  const q = `(min-width: ${min}px)`;
  const [w, setW] = React.useState(() => { try { return typeof window !== 'undefined' && window.matchMedia(q).matches; } catch { return false; } });
  React.useEffect(() => { try { const m = window.matchMedia(q); setW(m.matches); const f = () => setW(m.matches); m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f); } catch { /* one width */ } }, [q]);
  return w;
}

export function useReducedMotion(): boolean {
  const [r, setR] = React.useState(false);
  React.useEffect(() => { try { const m = window.matchMedia('(prefers-reduced-motion: reduce)'); setR(m.matches); const f = () => setR(m.matches); m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f); } catch { /* no preference */ } }, []);
  return r;
}

/** "23:10" or "1:05:10" since a time. */
export const elapsed = (since: string | null | undefined, now: number) => {
  const t = since ? new Date(since).getTime() : NaN; if (isNaN(t)) return '';
  const s = Math.max(0, Math.floor((now - t) / 1000)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
const clock = (iso: string | null | undefined, zone?: string) => { const d = iso ? new Date(iso) : null; if (!d || isNaN(d.getTime())) return '';
  try { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }); } catch { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); } };

/** How far through their service they are (0 to 1), or null when there's no service running. */
export const progressOf = (l: Live | null | undefined, now: number): number | null => {
  if (!l || l.state !== 'with' || !l.since || !l.until) return null;
  const a = new Date(l.since).getTime(); const b = new Date(l.until).getTime(); if (isNaN(a) || isNaN(b) || b <= a) return null;
  return Math.max(0, Math.min(1, (now - a) / (b - a)));
};

/** In words, for a person now: their state with its timer, and when they'll be free. */
export function liveWords(l: Live | null | undefined, now: number, zone?: string): { state: string; timer: string; free: string; tone: 'ok' | 'blue' | 'warn' | 'muted' } {
  if (!l) return { state: '', timer: '', free: '', tone: 'muted' };
  const booked = l.nextAt ? `booked at ${clock(l.nextAt, zone)}` : '';
  if (l.state === 'with') {
    const over = l.until ? Math.floor((now - new Date(l.until).getTime()) / 60000) : NaN;
    const free = !l.until ? 'With a client' : over > 0 ? `Running ${over} ${over === 1 ? 'minute' : 'minutes'} over` : `Free about ${clock(l.until, zone)}`;
    return { state: l.client ? `With ${l.client}` : 'With a client', timer: elapsed(l.since, now), free: [free, booked].filter(Boolean).join(', '), tone: over > 0 ? 'warn' : 'blue' };
  }
  if (l.state === 'break') return { state: 'On a break', timer: elapsed(l.since, now), free: booked ? `Back soon, ${booked}` : 'Back soon', tone: 'muted' };
  if (l.state === 'free') return { state: 'Free', timer: '', free: [l.since ? `Free since ${clock(l.since, zone)}` : 'Free now', booked].filter(Boolean).join(', '), tone: 'ok' };
  return { state: 'Not in now', timer: '', free: l.nextAt ? `Booked at ${clock(l.nextAt, zone)}` : '', tone: 'muted' };
}

const TONE = { ok: 'var(--ok)', blue: 'var(--blue)', warn: 'var(--warn)', muted: 'var(--line)' } as const;
const initials = (name: string) => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('');

/** A provider's face: their photo (or initials) in a ring that fills as their service runs. */
export function Face({ name, photo, size = 44, progress = null, tone = 'muted', reduced = false }: { name: string; photo?: string | null; size?: number; progress?: number | null; tone?: keyof typeof TONE; reduced?: boolean }) {
  const [broken, setBroken] = React.useState(false);
  const stroke = Math.max(2.5, Math.round(size / 15)); const r = (size - stroke) / 2; const c = 2 * Math.PI * r;
  const inner = size - stroke * 2 - 4;
  const ringed = tone !== 'muted' || progress !== null;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={size} height={size} className="absolute inset-0" style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} opacity={ringed ? 1 : 0} />
        {ringed && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={TONE[tone]} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={progress === null ? 0 : c * (1 - progress)} style={reduced ? undefined : { transition: 'stroke-dashoffset 1s linear, stroke .4s' }} />}
      </svg>
      {photo && !broken
        ? <img src={photo} alt="" referrerPolicy="no-referrer" decoding="async" onError={() => setBroken(true)} className="rounded-full object-cover" style={{ width: inner, height: inner }} />
        : <span className="flex items-center justify-center rounded-full font-semibold" style={{ width: inner, height: inner, background: 'var(--soft)', color: 'var(--ink)', fontSize: Math.round(inner * 0.38) }}>{initials(name)}</span>}
    </span>);
}

/** People slide to their new places when the order changes. Mark each moving child with data-flip="its key". */
export function useFlip(ref: React.RefObject<HTMLElement | null>, order: string, reduced: boolean) {
  const last = React.useRef<Map<string, DOMRect>>(new Map());
  React.useLayoutEffect(() => {
    const host = ref.current; if (!host) return;
    const els = Array.from(host.querySelectorAll<HTMLElement>('[data-flip]'));
    const now = new Map(els.map((el) => [String(el.dataset.flip), el.getBoundingClientRect()]));
    if (!reduced && typeof (els[0] as any)?.animate === 'function') for (const el of els) {
      const was = last.current.get(String(el.dataset.flip)); const is = now.get(String(el.dataset.flip)); if (!was || !is) continue;
      if (!was.width || !was.height || !is.width || !is.height) continue;   // (hidden then or now: nothing to slide from)
      const dx = was.left - is.left; const dy = was.top - is.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    last.current = now;
  }, [order, reduced, ref]);
}

/** A person's face with their live ring (it fills as the service runs; amber once it runs over). Ticks on its own. */
export function LiveFace({ name, photo, live, size = 44, reduced = false, tone }: { name: string; photo?: string | null; live: Live | null; size?: number; reduced?: boolean; tone?: keyof typeof TONE }) {
  const now = useClock(); const w = liveWords(live, now);
  return <Face name={name} photo={photo} size={size} progress={progressOf(live, now)} tone={tone || (live ? w.tone : 'muted')} reduced={reduced} />;
}

/** A person's state with its ticking timer ("With Jo, 15:00"). The timer is hidden from screen readers: the control it
 *  sits in carries a steady label instead (see liveLabel). */
export function LiveState({ live, zone, fallback, className = '' }: { live: Live | null; zone?: string; fallback: string; className?: string }) {
  const now = useClock(); const w = liveWords(live, now, zone);
  const color = !live ? 'var(--muted)' : w.tone === 'ok' ? 'var(--ok)' : w.tone === 'blue' ? 'var(--blue)' : w.tone === 'warn' ? 'var(--warn)' : 'var(--muted)';
  return <span className={className} style={{ color }}>{live ? w.state : fallback}{live && w.timer ? <span className="tabular-nums" aria-hidden="true">, {w.timer}</span> : null}</span>;
}

/** When they'll be free ("Free about 12:50 PM, booked at 1:15 PM"), kept up to date. */
export function LiveFree({ live, zone, className = '', style, lower = false }: { live: Live | null; zone?: string; className?: string; style?: React.CSSProperties; lower?: boolean }) {
  const now = useClock(); const f = liveWords(live, now, zone).free; if (!f) return null;
  return <span className={className} style={style}>{lower ? `${f.charAt(0).toLowerCase()}${f.slice(1)}` : f}</span>;
}

/** A steady name for a control about a person: who, their state and when they'll be free, never a ticking second. */
export const liveLabel = (name: string, live: Live | null, zone?: string) => {
  const w = liveWords(live, live?.since ? new Date(live.since).getTime() : Date.now(), zone);
  return [name, live ? w.state : '', live?.state === 'with' && live.until ? `free about ${clock(live.until, zone)}` : ''].filter(Boolean).join(', ');
};

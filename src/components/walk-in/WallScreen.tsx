'use client';
// src/components/walk-in/WallScreen.tsx — THE LOBBY WALL (WK-07, WK-08; round W2c). Two looks, chosen by the line itself:
// Spotlight when it's quiet (one called guest at a time, the station number as big as the screen allows) and the
// arrivals board when it's busy (everyone in rows: guest, who they're with, station, when). Each shows the team member's
// photo and station so guests find their seat. Light or dark, as the screen is set. First names only; nothing private.
import * as React from 'react';

export type WallStation = { short: string; word: string | null; name: string; findIt: string } | null;
export type WallGuest = { key: string; name: string; party: number; place: number | null; withName: string | null; withPhoto: string | null;
  asked: boolean; station: WallStation; called: boolean; held: boolean; waitMin: number | null };
export type WallPerson = { id: string; name: string; photo: string | null; station: WallStation; state: 'free' | 'with' | 'break' };
export type WallLook = 'spotlight' | 'board';
export type WallPick = 'auto' | WallLook;

/** Quiet or busy, decided by the line (WK-07): busy is three or more called, or four or more waiting; it goes back to
 *  Spotlight only after two quiet minutes, so the screen doesn't flicker between them. A look picked on the screen wins. */
export const QUIET_BACK_MS = 2 * 60000;
export function lookFor(o: { called: number; waiting: number; current: WallLook; quietSince: number | null; now: number; pick: WallPick }): { look: WallLook; quietSince: number | null } {
  if (o.pick !== 'auto') return { look: o.pick, quietSince: null };
  if (o.called >= 3 || o.waiting >= 4) return { look: 'board', quietSince: null };
  if (o.current === 'spotlight') return { look: 'spotlight', quietSince: null };
  const since = o.quietSince ?? o.now;
  return o.now - since >= QUIET_BACK_MS ? { look: 'spotlight', quietSince: null } : { look: 'board', quietSince: since };
}

/** The same, inside a line ("Rosa 5 minutes"). */
export function waitShort(min: number | null): string {
  const n = Number(min); if (!Number.isFinite(n) || n <= 0) return 'any moment';
  return n < 5 ? 'a few minutes' : `${Math.round(n / 5) * 5} minutes`;
}

/** "About 15 minutes", rounded to fives; "A few minutes" under five. */
export function waitWords(min: number | null): string {
  const n = Number(min); if (!Number.isFinite(n) || n <= 0) return 'Any moment';
  return n < 5 ? 'A few minutes' : `About ${Math.round(n / 5) * 5} minutes`;
}

const TOKENS = {
  light: { '--w-bg': '#ffffff', '--w-ink': '#16171a', '--w-muted': '#6d7075', '--w-line': '#ececee', '--w-soft': '#f5f5f7', '--w-ok': '#1f7a4d', '--w-ok-bg': '#eaf6ef', '--w-on-ok': '#ffffff', '--w-warn': '#b45309', '--w-warn-bg': '#fff7ed' },
  dark: { '--w-bg': '#000000', '--w-ink': '#f3f3f5', '--w-muted': '#a3a6ad', '--w-line': '#26282d', '--w-soft': '#141518', '--w-ok': '#7fd1a4', '--w-ok-bg': '#10261a', '--w-on-ok': '#0b0c0e', '--w-warn': '#f2b36b', '--w-warn-bg': '#2a1d0c' },
} as const;

// (The called guest's dot breathes, unless the screen asks for less motion.)
const WALL_CSS = `@keyframes w-ping{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.8)}}.w-ping{animation:w-ping 1.6s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.w-ping{animation:none}}`;

function Face({ name, photo, size, ring }: { name: string; photo: string | null; size: string; ring?: boolean }) {
  const st: React.CSSProperties = { width: size, height: size, borderRadius: 999, flex: 'none', ...(ring ? { boxShadow: '0 0 0 0.35vw var(--w-bg)' } : {}) };
  return photo ? <img src={photo} alt="" style={{ ...st, objectFit: 'cover' }} />
    : <span aria-hidden style={{ ...st, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'var(--w-soft)', color: 'var(--w-ink)', fontWeight: 700, fontSize: `calc(${size} * 0.42)` }}>{(name || '?').charAt(0)}</span>;
}

function TopBar({ business, clock, stale, children }: { business: string; clock: string; stale?: boolean; children?: React.ReactNode }) {
  return (
    <header className="flex items-center gap-4" style={{ padding: '2.2vh 3.2vw 0' }}>
      <span style={{ fontSize: 'clamp(15px, 1.4vw, 26px)', fontWeight: 600, color: 'var(--w-muted)' }}>{business}</span>
      {stale && <span role="status" style={{ fontSize: 'clamp(13px, 1.1vw, 20px)', fontWeight: 600, color: 'var(--w-warn)' }}>Reconnecting</span>}
      <span className="ml-auto tabular-nums" style={{ fontSize: 'clamp(15px, 1.4vw, 26px)', fontWeight: 600, color: 'var(--w-muted)' }}>{clock}</span>
      {children}
    </header>);
}

function TeamStrip({ team, label }: { team: WallPerson[]; label: string }) {
  if (!team.length) return null;
  return (
    <section aria-label={label} className="flex flex-wrap items-center" style={{ gap: '1.4vw', padding: '1.6vh 3.2vw 2.4vh', borderTop: '1px solid var(--w-line)' }}>
      <span style={{ fontSize: 'clamp(13px, 1.1vw, 20px)', fontWeight: 600, color: 'var(--w-muted)' }}>{label}</span>
      {team.map((p) => (
        <span key={p.id} className="inline-flex items-center" style={{ gap: '0.7vw' }}>
          <Face name={p.name} photo={p.photo} size="clamp(34px, 2.8vw, 56px)" />
          <span className="flex flex-col" style={{ lineHeight: 1.15 }}>
            <span style={{ fontSize: 'clamp(14px, 1.2vw, 22px)', fontWeight: 600 }}>{p.name}{p.station ? <span style={{ color: 'var(--w-muted)', fontWeight: 500 }}>{`, ${p.station.word ? `${p.station.word.toLowerCase()} ` : ''}${p.station.short}`}</span> : null}</span>
            <span style={{ fontSize: 'clamp(12px, 1vw, 18px)', color: p.state === 'free' ? 'var(--w-ok)' : p.state === 'break' ? 'var(--w-warn)' : 'var(--w-muted)' }}>{p.state === 'free' ? 'Free now' : p.state === 'break' ? 'On a break' : 'With a client'}</span>
          </span>
        </span>))}
    </section>);
}

/** Spotlight: one called guest as big as the screen allows, the station number the hero; two take turns on screen. */
function Spotlight({ called, waiting, team, business, clock, stale, controls }: { called: WallGuest[]; waiting: WallGuest[]; team: WallPerson[]; business: string; clock: string; stale?: boolean; controls: React.ReactNode }) {
  const [i, setI] = React.useState(0);
  React.useEffect(() => { if (called.length < 2) { setI(0); return; } const t = setInterval(() => setI((x) => (x + 1) % called.length), 6000); return () => clearInterval(t); }, [called.length]);
  const g = called[i % Math.max(1, called.length)] || null;
  const next = waiting.filter((w) => !w.held).slice(0, 3);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar business={business} clock={clock} stale={stale}>{controls}</TopBar>
      {g ? (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col justify-center" style={{ gap: '3vh', padding: '4vh 4vw' }}>
            <span className="inline-flex items-center" style={{ gap: '0.8vw', fontSize: 'clamp(20px, 2.2vw, 40px)', fontWeight: 600, color: 'var(--w-ok)' }}>
              <span aria-hidden className="w-ping" style={{ width: '1vw', height: '1vw', minWidth: 12, minHeight: 12, borderRadius: 999, background: 'var(--w-ok)' }} />Please come up</span>
            <span className="truncate" style={{ fontSize: 'clamp(56px, 8.6vw, 170px)', fontWeight: 700, lineHeight: 0.95, letterSpacing: '-0.04em' }}>{g.name}{g.party > 1 ? ` and ${g.party - 1} more` : ''}</span>
            <div className="flex items-center" style={{ gap: '1.6vw' }}>
              {g.withName && <Face name={g.withName} photo={g.withPhoto} size="clamp(72px, 7vw, 132px)" ring />}
              <div className="flex min-w-0 flex-col" style={{ gap: '0.6vh' }}>
                <span style={{ fontSize: 'clamp(24px, 2.8vw, 52px)', fontWeight: 600 }}>{g.withName ? `${g.withName} is ready for you` : 'We’re ready for you'}</span>
                {g.station?.findIt && <span style={{ fontSize: 'clamp(16px, 1.8vw, 32px)', color: 'var(--w-muted)' }}>{g.station.findIt}</span>}
              </div>
            </div>
            {called.length > 1 && <span aria-hidden className="flex" style={{ gap: 8 }}>{called.map((c, k) => <span key={c.key} style={{ width: 10, height: 10, borderRadius: 999, background: k === i % called.length ? 'var(--w-ink)' : 'var(--w-line)' }} />)}</span>}
          </div>
          <div className="flex flex-none flex-col items-center justify-center" style={{ width: '28vw', background: 'var(--w-ok)', color: 'var(--w-on-ok)', padding: '2vh 1vw' }}>
            {g.station ? <>
              <span style={{ fontSize: 'clamp(20px, 2.2vw, 40px)', fontWeight: 600 }}>{g.station.word || 'Station'}</span>
              <span className="tabular-nums" style={{ fontSize: g.station.short.length > 3 ? 'clamp(44px, 6vw, 110px)' : 'clamp(120px, 20vw, 380px)', fontWeight: 700, lineHeight: 0.85, letterSpacing: '-0.06em', textAlign: 'center' }}>{g.station.short}</span>
            </> : <>
              {g.withName && <Face name={g.withName} photo={g.withPhoto} size="clamp(120px, 14vw, 260px)" />}
              <span style={{ marginTop: '2vh', fontSize: 'clamp(24px, 3vw, 56px)', fontWeight: 600 }}>{g.withName || 'At the front desk'}</span>
            </>}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-center" style={{ gap: '2.4vh', padding: '4vh 4vw' }}>
          <span style={{ fontSize: 'clamp(48px, 7vw, 140px)', fontWeight: 700, lineHeight: 1, letterSpacing: '-0.035em' }}>{waiting.length ? `${waiting.length} waiting` : team.some((p) => p.state === 'free') ? 'Walk right in' : 'Short wait'}</span>
          {!waiting.length && <span style={{ fontSize: 'clamp(22px, 2.6vw, 48px)', color: 'var(--w-muted)' }}>Check in at the screen by the door.</span>}
          {waiting.length > 0 && <ol className="flex flex-col" style={{ gap: '1.4vh', marginTop: '1vh' }}>{waiting.slice(0, 4).map((w) => (
            <li key={w.key} className="flex items-baseline" style={{ gap: '1.6vw', fontSize: 'clamp(22px, 2.6vw, 48px)' }}>
              <b className="truncate" style={{ fontWeight: 600, minWidth: '22vw' }}>{w.name}{w.party > 1 ? ` and ${w.party - 1} more` : ''}</b>
              <span style={{ color: w.held ? 'var(--w-warn)' : 'var(--w-muted)' }}>{w.held ? 'See the front desk' : waitWords(w.waitMin)}</span></li>))}</ol>}
        </div>
      )}
      {g && next.length > 0 && <div className="flex flex-wrap items-center" style={{ gap: '2vw', padding: '1.6vh 3.2vw', borderTop: '1px solid var(--w-line)', fontSize: 'clamp(15px, 1.4vw, 26px)' }}>
        <span style={{ color: 'var(--w-muted)', fontWeight: 600 }}>Next</span>
        {next.map((w) => <span key={w.key}><b style={{ fontWeight: 600 }}>{w.name}</b> <span style={{ color: 'var(--w-muted)' }}>{waitShort(w.waitMin)}</span></span>)}
      </div>}
      <TeamStrip team={team} label="Our team" />
    </div>);
}

/** The arrivals board: everyone at once, in rows like an airport board. Called guests stay green at the top. */
function Board({ called, waiting, team, business, clock, stale, controls }: { called: WallGuest[]; waiting: WallGuest[]; team: WallPerson[]; business: string; clock: string; stale?: boolean; controls: React.ReactNode }) {
  const rows = [...called, ...waiting];
  const PAGE = 6; const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const [p, setP] = React.useState(0);
  React.useEffect(() => { if (pages < 2) { setP(0); return; } const t = setInterval(() => setP((x) => (x + 1) % pages), 9000); return () => clearInterval(t); }, [pages]);
  const shown = rows.slice((p % pages) * PAGE, (p % pages) * PAGE + PAGE);
  const cols = 'minmax(0, 1.3fr) minmax(0, 1.4fr) minmax(0, 0.7fr) minmax(0, 1fr)';
  const cell = { fontSize: 'clamp(18px, 2vw, 38px)' } as React.CSSProperties;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar business={business} clock={clock} stale={stale}>{controls}</TopBar>
      <div className="flex items-end justify-between" style={{ padding: '1.4vh 3.2vw 1.2vh' }}>
        <span style={{ fontSize: 'clamp(30px, 3.4vw, 64px)', fontWeight: 700, letterSpacing: '-0.025em' }}>Now serving</span>
        {pages > 1 && <span aria-hidden className="flex" style={{ gap: 8 }}>{Array.from({ length: pages }, (_, k) => <span key={k} style={{ width: 10, height: 10, borderRadius: 999, background: k === p % pages ? 'var(--w-ink)' : 'var(--w-line)' }} />)}</span>}
      </div>
      {rows.length === 0 ? <p className="flex-1" style={{ fontSize: 'clamp(22px, 2.6vw, 48px)', color: 'var(--w-muted)', padding: '4vh 4.6vw' }}>{team.some((p) => p.state === 'free') ? 'No wait. Walk right in.' : 'Short wait. Check in at the screen by the door.'}</p> :
      <div role="table" aria-label="Guests" className="flex min-h-0 flex-1 flex-col" style={{ padding: '0 3.2vw' }}>
        <div role="row" className="grid items-center" style={{ gridTemplateColumns: cols, gap: '1.6vw', padding: '1vh 1.4vw', fontSize: 'clamp(13px, 1.2vw, 22px)', fontWeight: 600, color: 'var(--w-muted)' }}>
          <span role="columnheader">Guest</span><span role="columnheader">With</span><span role="columnheader">Station</span><span role="columnheader">When</span></div>
        {shown.map((g) => (
          <div role="row" key={g.key} className="grid items-center" style={{ gridTemplateColumns: cols, gap: '1.6vw', padding: '1.4vh 1.4vw', borderRadius: '1.2vw', marginBottom: '0.8vh',
            background: g.called ? 'var(--w-ok-bg)' : g.held ? 'var(--w-warn-bg)' : 'transparent', borderBottom: g.called || g.held ? 'none' : '1px solid var(--w-line)' }}>
            <span role="cell" className="truncate" style={{ ...cell, fontWeight: 700 }}>{g.name}{g.party > 1 ? ` +${g.party - 1}` : ''}</span>
            <span role="cell" className="flex min-w-0 items-center" style={{ gap: '0.8vw' }}>
              {g.withName ? <><Face name={g.withName} photo={g.withPhoto} size="clamp(34px, 3vw, 58px)" /><span className="truncate" style={cell}>{g.withName}{g.asked && !g.called ? <span style={{ color: 'var(--w-muted)' }}>, asked for</span> : null}</span></>
                : <span style={{ ...cell, color: 'var(--w-muted)' }}>Next free</span>}</span>
            <span role="cell" className="tabular-nums" style={{ ...cell, fontWeight: 700 }}>{g.station ? g.station.short : ''}</span>
            <span role="cell" className="truncate" style={{ ...cell, fontWeight: g.called || g.held ? 700 : 500, color: g.called ? 'var(--w-ok)' : g.held ? 'var(--w-warn)' : 'var(--w-ink)' }}>
              {g.called ? 'Come up now' : g.held ? 'See the front desk' : waitWords(g.waitMin)}</span>
          </div>))}
      </div>}
      <TeamStrip team={team} label="Our team" />
    </div>);
}

/** The whole wall: the look (picked or switched by the line), light or dark, and the two small choices in the corner. */
export function WallScreen({ called, waiting, team, business, clock, stale, theme, onTheme, pick, onPick, now }: {
  called: WallGuest[]; waiting: WallGuest[]; team: WallPerson[]; business: string; clock: string; stale?: boolean;
  theme: 'light' | 'dark'; onTheme: (t: 'light' | 'dark') => void; pick: WallPick; onPick: (p: WallPick) => void; now: number;
}) {
  const [state, setState] = React.useState<{ look: WallLook; quietSince: number | null }>(() => lookFor({ called: called.length, waiting: waiting.length, current: 'spotlight', quietSince: null, now, pick }));
  React.useEffect(() => { setState((s) => { const n = lookFor({ called: called.length, waiting: waiting.length, current: s.look, quietSince: s.quietSince, now, pick });
    return n.look === s.look && n.quietSince === s.quietSince ? s : n; }); }, [called.length, waiting.length, now, pick]);
  const [open, setOpen] = React.useState(false); const menuRef = React.useRef<HTMLSpanElement | null>(null);
  // (The screen choices close on Escape or a tap anywhere else.)
  React.useEffect(() => { if (!open) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const tap = (e: PointerEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', tap);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', tap); }; }, [open]);
  // Said once each time who's called changes, for anyone listening (not on every turn of the rotation).
  const said = called.map((c) => `${c.name}, please come up${c.withName ? `, ${c.withName} is ready for you` : ''}${c.station ? `, ${c.station.name}` : ''}.`).join(' ');
  const seg = (on: boolean): React.CSSProperties => ({ minHeight: 44, padding: '0 16px', borderRadius: 999, fontSize: 15, fontWeight: 600, background: on ? 'var(--w-ink)' : 'transparent', color: on ? 'var(--w-bg)' : 'var(--w-ink)' });
  const controls = (
    <span className="relative" ref={menuRef}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Screen settings" style={{ minHeight: 44, minWidth: 44, borderRadius: 999, color: 'var(--w-muted)', fontSize: 15, fontWeight: 600, padding: '0 14px', border: '1px solid var(--w-line)' }}>Screen</button>
      {open && <span className="absolute right-0 z-10 flex flex-col" style={{ top: 52, gap: 10, padding: 12, borderRadius: 20, background: 'var(--w-bg)', border: '1px solid var(--w-line)' }}>
        <span role="radiogroup" aria-label="Look" className="flex" style={{ gap: 4, padding: 4, borderRadius: 999, background: 'var(--w-soft)' }}>
          {([['auto', 'Switch for me'], ['spotlight', 'Spotlight'], ['board', 'Board']] as [WallPick, string][]).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={pick === k} onClick={() => onPick(k)} style={seg(pick === k)}>{l}</button>)}</span>
        <span role="radiogroup" aria-label="Light or dark" className="flex" style={{ gap: 4, padding: 4, borderRadius: 999, background: 'var(--w-soft)' }}>
          {([['light', 'Light'], ['dark', 'Dark']] as ['light' | 'dark', string][]).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={theme === k} onClick={() => onTheme(k)} style={seg(theme === k)}>{l}</button>)}</span>
      </span>}
    </span>);
  const props = { called, waiting, team, business, clock, stale, controls };
  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden" style={{ ...(TOKENS[theme] as any), background: 'var(--w-bg)', color: 'var(--w-ink)', fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif" }}>
      <style>{WALL_CSS}</style>
      <div className="sr-only" aria-live="polite" aria-atomic="true">{said}</div>
      {state.look === 'board' ? <Board {...props} /> : <Spotlight {...props} />}
    </div>);
}

'use client';
// src/components/pos/desk/TurnsRail.tsx — THE TURNS RAIL (canvas DK-01, round D1). On the front desk, always in view at
// the right of a wide screen: who's next by turns, with their photos, live rings and timers (components/turns TurnLive),
// and what just happened (the Turns page's activity feed). The team strip across the top of the desk folds into it, so
// each person is shown once: their place in line, what they're doing and when they're free, and whether they're taking
// walk-ins (a manager changes that here, as on the strip).
// From api/turns 'day' for today, the same answer the Turns page reads: every half minute while the screen is showing,
// again when it comes back, and soon after the desk gives someone a walk-in (useTurnStanding's event). If this person
// can't see the turn sheet, the desk is told (onState 'denied') and keeps its strip instead.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { ActivityFeed, TURNS_CSS, type TurnDay } from '@/components/turns/TurnSheet';
import { ServerClock, LiveFace, LiveState, LiveFree, useFlip, useReducedMotion, liveLabel } from '@/components/turns/TurnLive';
import { TURN_GIVEN } from '@/components/turns/useTurnStanding';
import { turnWords } from '@/lib/turns';
import { Icon, Toggle } from './kit';

/** The rail's width; a drawer opened beside it stops at its edge. */
export const RAIL_W = 360;

// (The turn colors for the desk's own dark theme, which isn't the app's.)
const RAIL_CSS = `[data-desk-theme=dark] .cf-turns,[data-desk-theme=dark].cf-turns{--blue:#a9bce6;--blue-bg:#1d2740;--ok-bg:#173324;--warn-bg:#3a2a14}`;
const muted = { color: 'var(--muted)' } as React.CSSProperties;
const first = (n?: string) => String(n || '').trim().split(/\s+/)[0] || 'Someone';

export type RailMember = { id: string; name: string; taking: boolean;
  /** How many clients they're with right now, from the desk's own line (more than one: shown, as the strip did). */ serving?: number };

export function TurnsRail({ tenantId, team, isMgr, onTaking, kiosk, onFullSheet, onOpenVisit, onState, day, full = false }: {
  tenantId: string; team: RailMember[]; isMgr: boolean; onTaking: (staffId: string, taking: boolean) => void;
  kiosk: { shown: boolean; taking: boolean; onChange: (v: boolean) => void } | null;
  onFullSheet: () => void; onOpenVisit: (appointmentId: string) => void; onState?: (s: 'ok' | 'denied') => void;
  /** A day already read (a preview, or a check): shown as is, and nothing is fetched. */ day?: TurnDay | null;
  /** The whole width, as a tab of the desk on a phone or a small tablet, scrolling with the page. */ full?: boolean;
}) {
  const [d, setD] = React.useState<TurnDay | null>(day ?? null); const [err, setErr] = React.useState(''); const [updatedAt, setUpdatedAt] = React.useState<Date | null>(null);
  const stateRef = React.useRef(onState); stateRef.current = onState;
  React.useEffect(() => { if (day !== undefined) setD(day); }, [day]);
  const loadRef = React.useRef<() => Promise<void>>(async () => {});
  React.useEffect(() => {
    if (day !== undefined) return;
    let live = true; let soon: number | undefined; let had = false;
    const load = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
        const r = await fetch('/api/turns', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, action: 'day' }) });
        const j: any = await r.json().catch(() => null);
        if (!live) return;
        if (j?.ok) { had = true; setD(j); setErr(''); setUpdatedAt(new Date()); stateRef.current?.('ok'); }
        // (Not allowed to see the sheet at all: the desk keeps its strip. Anything else: try again shortly.)
        else if (!had && (r.status === 401 || r.status === 403 || /front desk|manager/i.test(String(j?.error || '')))) stateRef.current?.('denied');
        else setErr(String(j?.error || 'Turns didn’t load. Trying again shortly.'));
      } catch { if (live) setErr('No connection. Trying again shortly.'); }
    };
    loadRef.current = load;
    const given = () => { window.clearTimeout(soon); soon = window.setTimeout(() => { void load(); }, 1500); };
    const shown = () => { if (document.visibilityState === 'visible') void load(); };
    void load(); const t = window.setInterval(load, 30000);
    window.addEventListener(TURN_GIVEN, given); document.addEventListener('visibilitychange', shown);
    return () => { live = false; window.clearInterval(t); window.clearTimeout(soon); window.removeEventListener(TURN_GIVEN, given); document.removeEventListener('visibilitychange', shown); };
  }, [tenantId, day]);

  const reduced = useReducedMotion();
  const lineRef = React.useRef<HTMLOListElement | null>(null);
  const live = (id: string) => d?.live?.[id] || null;
  const photo = (id: string) => d?.photos?.[id] || null;
  const nameOf = (id: string) => first(d?.next.find((n) => n.staffId === id)?.name || d?.rows.find((r) => r.staffId === id)?.name || team.find((m) => m.id === id)?.name);
  // Who's next: those free now, in turn order (numbered, the first gets the next walk-in), then those with a client, by
  // who finishes first. Then everyone else on the desk's team, with why they aren't in line.
  const free = (d?.next || []).filter((n) => !n.busy);
  const busy = (d?.next || []).filter((n) => n.busy).sort((a, b) => String(live(a.staffId)?.until || '9').localeCompare(String(live(b.staffId)?.until || '9')));
  const line = [...free, ...busy];
  const inLine = new Set(line.map((n) => n.staffId));
  const out = team.filter((m) => !inLine.has(m.id));
  useFlip(lineRef, line.map((n) => n.staffId).join(','), reduced);
  const taking = (id: string) => team.find((m) => m.id === id)?.taking;

  const walkBtn = (id: string) => { const m = team.find((x) => x.id === id); if (!m) return null; const on = m.taking;
    return <button type="button" aria-pressed={on} disabled={!isMgr} onClick={() => onTaking(id, !on)} title={on ? 'Taking walk-ins' : 'Not taking walk-ins'} aria-label={`${first(m.name)} ${on ? 'is taking walk-ins' : 'is not taking walk-ins'}`}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-default"
      style={{ background: on ? 'color-mix(in srgb, var(--ok) 14%, transparent)' : 'var(--soft)', color: on ? 'var(--ok)' : 'var(--muted)', opacity: on ? 1 : 0.75 }}><Icon name="walk" size={17} /></button>; };

  return (
    <aside aria-label="Turns" data-sheet-beside="" className={`cf-turns flex flex-col ${full ? '-mx-4 md:-mx-8' : 'min-h-0 shrink-0 overflow-y-auto'}`} style={full ? { background: 'var(--paper)' } : { width: RAIL_W, borderLeft: '1px solid var(--line)', background: 'var(--paper)' }}>
      <style>{TURNS_CSS + RAIL_CSS}</style>
      <div className="flex items-center gap-2 px-4 pb-2 pt-4">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em]">Turns</h2>
        {d && <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: 'var(--ok)' }}><span aria-hidden="true" className="cf-live-dot h-2 w-2 rounded-full" style={{ background: 'var(--ok)' }} />Live</span>}
        <button type="button" onClick={onFullSheet} className="ml-auto inline-flex min-h-[44px] items-center rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Full sheet</button>
      </div>
      {kiosk?.shown && <div className="mx-4 mb-2 flex min-h-[44px] items-center gap-3 rounded-2xl px-3 py-1.5" style={{ border: '1px solid var(--line)' }}>
        <div className="min-w-0 flex-1 text-[12.5px] leading-tight"><p className="text-[13.5px] font-semibold">Walk-ins</p><p style={{ color: kiosk.taking ? 'var(--ok)' : 'var(--muted)' }}>{kiosk.taking ? 'The kiosk is taking them' : 'The kiosk is paused'}</p></div>
        <Toggle on={kiosk.taking} disabled={!isMgr} label="Take walk-ins at the kiosk" onChange={kiosk.onChange} /></div>}

      {!d ? <div className="px-4 py-3">
        <p className="text-[13.5px]" style={muted}>{err || 'Loading who’s next…'}</p>
        {err && <button type="button" onClick={() => { setErr(''); void loadRef.current(); }} className="mt-2 inline-flex min-h-[44px] items-center rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Try again</button>}
        {team.length > 0 && <ul aria-label="The team" className="mt-3">{team.map((m) => (
          <li key={m.id} className="flex items-center gap-3 py-1.5">
            <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-semibold">{first(m.name)}</p>
              <p className="text-[12.5px]" style={muted}>{(m.serving || 0) > 1 ? `With ${m.serving} clients at once` : m.taking ? 'Taking walk-ins' : 'Not taking walk-ins'}</p></div>
            {walkBtn(m.id)}
          </li>))}</ul>}
      </div> : <ServerClock serverNow={d.now}>
        <section aria-label="Who’s next">
          <p className="px-4 pb-1 pt-2 text-[13px] font-semibold" style={muted}>Who’s next</p>
          {line.length === 0 ? <p className="px-4 pb-3 text-[13.5px]" style={muted}>Nobody’s in line right now. Only people who are working and take walk-ins are.</p>
            : <ol ref={lineRef}>
              {line.map((n) => { const id = n.staffId; const l = live(id); const place = free.findIndex((x) => x.staffId === id) + 1; const lead = place === 1;
                return <li key={id} data-flip={id} className="flex items-center gap-3 px-4 py-2.5" style={{ borderTop: '1px solid var(--line)' }}>
                  <span className="sr-only">{`${place ? `Number ${place}, ` : ''}${liveLabel(nameOf(id), l, d.zone)}, ${turnWords(n.turns).toLowerCase()}${lead ? ', next walk-in' : ''}${(team.find((m) => m.id === id)?.serving || 0) > 1 ? `, with ${team.find((m) => m.id === id)!.serving} clients at once` : ''}${taking(id) === false ? ', not taking walk-ins' : ''}`}</span>
                  <span aria-hidden="true" className="w-4 shrink-0 text-[13px] font-semibold tabular-nums" style={muted}>{place || ''}</span>
                  <LiveFace name={nameOf(id)} photo={photo(id)} live={l} size={44} reduced={reduced} tone={lead ? 'ok' : undefined} />
                  <div aria-hidden="true" className="min-w-0 flex-1">
                    <p className="flex items-baseline gap-2"><span className="truncate text-[14.5px] font-semibold">{nameOf(id)}</span><span className="ml-auto shrink-0 text-[12px] tabular-nums" style={muted}>{turnWords(n.turns)}</span></p>
                    {l && l.state !== 'free' && <LiveState live={l} zone={d.zone} fallback="" className="block text-[13px] font-medium" />}
                    <LiveFree live={l} zone={d.zone} className="block text-[12.5px] leading-snug" style={muted} />
                    {lead && <span className="mt-1 inline-flex min-h-[22px] items-center rounded-full px-2 text-[12px] font-semibold" style={{ background: 'var(--ok-bg)', color: 'var(--ok)' }}>Next walk-in</span>}
                    {(team.find((m) => m.id === id)?.serving || 0) > 1 && <span className="block text-[12.5px]" style={muted}>{`With ${team.find((m) => m.id === id)!.serving} clients at once`}</span>}
                    {taking(id) === false && <span className="block text-[12.5px]" style={muted}>Not taking walk-ins</span>}
                  </div>
                  {walkBtn(id)}
                </li>; })}
            </ol>}
          {free[0]?.why && <p className="px-4 pb-3 pt-1 text-[12.5px] leading-snug" style={muted}>{free[0].why}.</p>}
        </section>
        {out.length > 0 && <section aria-label="Not in line" className="pb-2">
          <p className="px-4 pb-1 pt-3 text-[13px] font-semibold" style={{ ...muted, borderTop: '1px solid var(--line)' }}>Not in line</p>
          <ul>{out.map((m) => { const l = live(m.id);
            return <li key={m.id} className="flex items-center gap-3 px-4 py-2">
              <span aria-hidden="true" className="w-4 shrink-0" />
              <LiveFace name={first(m.name)} photo={photo(m.id)} live={l} size={36} reduced={reduced} />
              <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-semibold">{first(m.name)}</p>
                <p className="text-[12.5px] leading-snug" style={muted}>{l?.state === 'break' ? <LiveState live={l} zone={d.zone} fallback="" /> : !m.taking ? 'Not taking walk-ins' : l?.state === 'with' ? <LiveState live={l} zone={d.zone} fallback="" /> : 'Not working now'}</p></div>
              {walkBtn(m.id)}
            </li>; })}</ul>
        </section>}
        <ActivityFeed d={d} updatedAt={updatedAt} bare onOpenCell={(cellId) => onOpenVisit(String(cellId).split(':')[0])} />
      </ServerClock>}
    </aside>);
}

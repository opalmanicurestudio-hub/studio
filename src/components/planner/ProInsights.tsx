'use client';
// src/components/planner/ProInsights.tsx — A PROFESSIONAL'S NUMBERS FROM THEIR NAME ON THE PLANNER (the planner brief,
// "Professional KPI dashboard"). Point at a name on a computer and a small preview shows what you chose to see; click
// (or tap on a phone or tablet) and their numbers open beside the planner, in a drawer on a wide screen and a sheet from
// the bottom on a narrow one, without leaving the day, its scroll, who's shown or the visit you had open. Switch people
// inside it; close it and the planner is exactly where it was. What each person may see is decided on the server
// (api/planner/pro); what shows on hover, the open tab and the period are remembered for each person on this device.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { getAuth } from 'firebase/auth';
import { format } from 'date-fns';
import { X, ListOrdered, Settings2 } from 'lucide-react';
import { PERIODS, PREVIEW, type PeriodKey, type PreviewId } from '@/lib/pro-insights';

type Data = any;
const money = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '' : `${Number(n) < 0 ? '−' : ''}$${Math.round(Math.abs(Number(n))).toLocaleString('en-US')}`);
const hrs = (m: number) => { const h = Math.floor(m / 60), r = Math.round(m % 60); const H = h ? `${h} hour${h === 1 ? '' : 's'}` : ''; const R = r || !h ? `${r} minute${r === 1 ? '' : 's'}` : ''; return [H, R].filter(Boolean).join(' '); };
const pct = (x: number | null | undefined) => (x === null || x === undefined ? '' : `${Math.round(x * 100)}%`);
const time = (iso?: string | null) => { if (!iso) return ''; const t = Date.parse(iso); return Number.isFinite(t) ? format(new Date(t), 'h:mm a') : ''; };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const firstOf = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';

// ── Data ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const cache = new Map<string, { at: number; data: Data }>();
export function useProData(tenantId: string | null | undefined, staffId: string | null, period: PeriodKey, date: string, sections: string[], on: boolean) {
  const key = `${tenantId}|${staffId}|${period}|${date}|${sections.slice().sort().join(',')}`;
  const [state, setState] = React.useState<{ key: string; data: Data | null; error: string | null; loading: boolean }>({ key: '', data: null, error: null, loading: false });
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    if (!on || !tenantId || !staffId) return; let live = true;
    const hit = cache.get(key); if (hit && Date.now() - hit.at < 45000) { setState({ key, data: hit.data, error: null, loading: false }); return; }
    setState((s) => ({ key, data: s.key === key ? s.data : null, error: null, loading: true }));
    (async () => {
      try { const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
        const r = await fetch('/api/planner/pro', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, staffId, period, date, sections }) });
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (j?.ok) { cache.set(key, { at: Date.now(), data: j }); setState({ key, data: j, error: null, loading: false }); }
        else setState({ key, data: null, error: j?.error || 'Those numbers couldn’t be loaded. Try again.', loading: false });
      } catch { if (live) setState({ key, data: null, error: 'We couldn’t reach the server. Try again.', loading: false }); }
    })();
    return () => { live = false; };
  }, [key, on, tick]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { ...(state.key === key ? state : { data: null, error: null, loading: on }), reload: () => { cache.delete(key); setTick((t) => t + 1); } };
}

// ── This person's choices on this device ───────────────────────────────────────────────────────────────────────────────
export type ProPrefs = { preview: PreviewId[] | null; tab: string; period: PeriodKey };
const PREF_EVENT = 'cf-pro-prefs';
export function useProPrefs(tenantId: string | null | undefined, uid: string | null | undefined): [ProPrefs, (p: Partial<ProPrefs>) => void] {
  const k = `cf_pro_${tenantId || 'x'}_${uid || 'me'}`;
  const read = (): ProPrefs => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return { preview: Array.isArray(v?.preview) ? v.preview : null, tab: String(v?.tab || 'overview'), period: PERIODS.some((p) => p.key === v?.period) ? v.period : 'day' }; } catch { return { preview: null, tab: 'overview', period: 'day' }; } };
  const [p, setP] = React.useState<ProPrefs>(read);
  React.useEffect(() => { setP(read()); const h = () => setP(read()); window.addEventListener(PREF_EVENT, h); return () => window.removeEventListener(PREF_EVENT, h); }, [k]);   // eslint-disable-line react-hooks/exhaustive-deps
  const save = (x: Partial<ProPrefs>) => { const n = { ...read(), ...x }; try { localStorage.setItem(k, JSON.stringify(n)); } catch { /* fine */ } setP(n); window.dispatchEvent(new Event(PREF_EVENT)); };
  return [p, save];
}

// ── What each metric says ──────────────────────────────────────────────────────────────────────────────────────────────
function nowWords(d: Data): string {
  if (d.now?.state === 'with') return `With ${d.now.first}${d.now.since ? ` since ${time(d.now.since)}` : ''}`;
  if (d.clock?.state === 'break') return `On a break${d.clock.since ? ` since ${time(d.clock.since)}` : ''}`;
  if (d.clock?.state === 'in') return 'Free now';
  if (d.clock?.state === 'out') return 'Clocked out';
  return d.period?.live ? 'Free now' : '';
}
function metric(id: PreviewId, d: Data): { label: string; value: string; sub?: string } | null {
  const s = d.schedule || {}; const m = d.money; const t = d.turns;
  switch (id) {
    case 'now': { const v = nowWords(d); return d.period?.live && v ? { label: 'Right now', value: v } : null; }
    case 'clock': return d.clock ? { label: 'On the clock', value: d.clock.state === 'in' ? `Since ${time(d.clock.since)}` : d.clock.state === 'break' ? 'On a break' : d.clock.state === 'out' ? 'Clocked out' : 'Doesn’t use the time clock' } : null;
    case 'next': return { label: 'Next visit', value: s.next ? `${time(s.next.at)}, ${s.next.first}` : 'Nothing booked after now', sub: s.next?.service || undefined };
    case 'opening': return { label: 'Next opening', value: s.opening ? `${time(s.opening.at)}, ${hrs(s.opening.minutes)}` : 'None left' };
    case 'turns': return t && !t.none ? { label: 'Turns', value: `${t.statement?.turns ?? 0} today`, sub: t.place ? `${ordinal(t.place)} in line` : t.working ? undefined : 'Not in the line now' } : null;
    case 'visits': return { label: 'Visits', value: `${s.done || 0} done, ${(s.remaining || 0) + (s.inService || 0)} to come`, sub: s.pending ? `${s.pending} waiting for an answer` : undefined };
    case 'full': return { label: 'How full', value: s.utilization === null || s.utilization === undefined ? 'Can’t tell' : pct(s.utilization), sub: s.utilization === null ? 'No working hours set' : `${hrs(s.reservedMin || 0)} of ${hrs(s.eligibleMin || 0)} booked` };
    case 'booked': return m ? { label: 'Booked', value: money(m.booked), sub: `${m.bookedVisits} visit${m.bookedVisits === 1 ? '' : 's'}, projected` } : null;
    case 'recorded': return m ? { label: 'Taken at checkout', value: money(m.recorded), sub: `${m.recordedVisits} visit${m.recordedVisits === 1 ? '' : 's'}, recorded` } : null;
    case 'avgVisit': return m ? { label: 'Average visit', value: m.avgVisit === null ? 'None yet' : money(m.avgVisit) } : null;
    case 'contribution': return m && 'contribution' in m ? { label: 'Estimated contribution', value: m.contribution === null ? 'Pending' : money(m.contribution), sub: m.margin !== null && m.margin !== undefined ? `${pct(m.margin)} margin, an estimate` : 'An estimate' } : null;
  }
  return null;
}
const sectionsFor = (ids: PreviewId[]) => ['schedule', ...(ids.some((i) => ['booked', 'recorded', 'avgVisit', 'contribution'].includes(i)) ? ['money'] : []), ...(ids.includes('turns') ? ['turns'] : [])];

// ── The name in a column's header ──────────────────────────────────────────────────────────────────────────────────────
export function ProHead({ column, tenantId, date, uid, rank, onOpen, onTurns, sub, compact, mobile }: {
  column: any; tenantId: string; date: string; uid: string | null; rank?: { rank: number; turns: number; working: boolean } | null;
  onOpen: ((staffId: string) => void) | null; onTurns?: () => void; sub?: React.ReactNode; compact?: boolean; mobile?: boolean;
}) {
  const ref = React.useRef<HTMLButtonElement>(null); const [show, setShow] = React.useState(false); const [pin, setPin] = React.useState(false);
  const timer = React.useRef<any>(null); const leave = React.useRef<any>(null);
  const [prefs] = useProPrefs(tenantId, uid);
  const fine = React.useMemo(() => { try { return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches; } catch { return false; } }, []);
  // Not while a button is held: a visit being carried over the headers (to scroll the grid) shouldn't open anyone's numbers.
  const enter = (e: React.PointerEvent) => { if (!fine || mobile || e.buttons) return; clearTimeout(leave.current); clearTimeout(timer.current); timer.current = setTimeout(() => setShow(true), 550); };
  const out = () => { clearTimeout(timer.current); if (pin) return; leave.current = setTimeout(() => setShow(false), 220); };
  React.useEffect(() => () => { clearTimeout(timer.current); clearTimeout(leave.current); }, []);
  React.useEffect(() => { if (!show) setPin(false); }, [show]);
  const name = String(column.name || 'Team member');
  // (Someone this person may not look at: their name, as before.)
  if (!onOpen) return (
    <span className="flex min-w-0 items-center justify-center gap-2 px-1.5">
      <span className={`inline-flex shrink-0 overflow-hidden rounded-xl bg-primary/10 ${compact ? 'h-7 w-7' : 'h-9 w-9'}`}>{column.avatarUrl ? <img src={column.avatarUrl} alt="" className="h-full w-full object-cover" /> : <span className="m-auto text-[12px] font-semibold text-primary">{name.charAt(0)}</span>}</span>
      <span className="min-w-0"><span className={`block truncate font-semibold ${compact ? 'text-[13px]' : 'text-xs'}`}>{compact ? firstOf(name) : name}</span>{sub && <span className="block truncate">{sub}</span>}</span>
    </span>);
  return (
    <span className="flex min-w-0 items-center justify-center gap-2" onPointerEnter={enter} onPointerLeave={out}>
      <button ref={ref} type="button" onClick={() => { setShow(false); onOpen(column.id); }} aria-haspopup="dialog" aria-label={`${name}: open their numbers`}
        className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-[var(--vs-ink)]">
        <span className={`relative inline-flex shrink-0 overflow-hidden rounded-xl border border-background bg-primary/10 ${compact ? 'h-7 w-7' : 'h-9 w-9'}`}>
          {column.avatarUrl ? <img src={column.avatarUrl} alt="" className="h-full w-full object-cover" /> : <span className="m-auto text-[12px] font-semibold text-primary">{name.charAt(0)}</span>}
        </span>
        <span className="min-w-0">
          <span className={`block truncate font-semibold ${compact ? 'text-[13px]' : 'text-xs'}`}>{compact ? firstOf(name) : name}</span>
          {sub && <span className="block truncate">{sub}</span>}
        </span>
      </button>
      {rank && onTurns && <button type="button" onClick={onTurns} aria-label={`${firstOf(name)}: ${rank.working ? `${ordinal(rank.rank + 1)} in line` : 'not in the line now'}, ${rank.turns} turn${rank.turns === 1 ? '' : 's'} today. Open the turn chart`}
        className="inline-flex h-11 shrink-0 items-center rounded-full px-1" title="Open the turn chart">
        <span className="rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular-nums" style={{ background: 'var(--vs-soft)', color: rank.working ? 'var(--vs-ink)' : 'var(--vs-muted-strong)' }}>{rank.working ? ordinal(rank.rank + 1) : 'Out'}, {rank.turns}</span>
      </button>}
      {show && ref.current && <PreviewCard anchor={ref.current} column={column} tenantId={tenantId} date={date} ids={prefs.preview} pinned={pin}
        onEnter={() => clearTimeout(leave.current)} onLeave={out} onPin={() => setPin(true)} onClose={() => { setPin(false); setShow(false); }} onOpen={() => { setShow(false); onOpen(column.id); }} />}
    </span>
  );
}

function PreviewCard({ anchor, column, tenantId, date, ids, pinned, onEnter, onLeave, onPin, onClose, onOpen }: {
  anchor: HTMLElement; column: any; tenantId: string; date: string; ids: PreviewId[] | null; pinned: boolean;
  onEnter: () => void; onLeave: () => void; onPin: () => void; onClose: () => void; onOpen: () => void;
}) {
  const want = ids || ['now', 'next', 'opening', 'turns', 'full', 'booked', 'recorded', 'contribution'];
  const { data, error } = useProData(tenantId, column.id, 'day', date, sectionsFor(want), true);
  const r = anchor.getBoundingClientRect(); const W = 300; const vw = typeof window !== 'undefined' ? window.innerWidth : 1200; const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(vw - W - 8, r.left + r.width / 2 - W / 2)); const below = r.bottom + 8; const top = below + 320 > vh ? Math.max(8, r.top - 8 - 320) : below;
  React.useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const shown = (ids || data?.preview || want).map((id: PreviewId) => (data ? metric(id, data) : null)).filter(Boolean) as { label: string; value: string; sub?: string }[];
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="cf-settings" style={{ display: 'contents' }}>
      <div role="dialog" aria-label={`${column.name || 'Their'} numbers, today’s planner day`} onPointerEnter={onEnter} onPointerLeave={onLeave} onPointerDown={onPin}
        className="fixed z-[70] rounded-2xl p-3.5 text-[13.5px]" style={{ top, left, width: W, background: 'var(--card)', color: 'var(--ink)', border: '1px solid var(--line)', boxShadow: '0 12px 32px rgba(0,0,0,.14)' }}>
        <div className="mb-2 flex items-center justify-between gap-2"><span className="truncate text-[14.5px] font-semibold">{column.name}</span>
          {pinned && <button type="button" onClick={onClose} aria-label="Close" className="-m-2 inline-flex h-11 w-11 items-center justify-center rounded-full"><X className="h-4 w-4" aria-hidden /></button>}</div>
        {!data && !error && <p style={{ color: 'var(--muted)' }}>Loading…</p>}
        {error && <p style={{ color: 'var(--muted)' }}>{error}</p>}
        {data && <dl className="space-y-1.5">{shown.map((x) => (
          <div key={x.label} className="flex items-baseline justify-between gap-3"><dt style={{ color: 'var(--muted)' }}>{x.label}</dt>
            <dd className="text-right"><span className="font-semibold">{x.value}</span>{x.sub && <span className="block text-[12px]" style={{ color: 'var(--muted)' }}>{x.sub}</span>}</dd></div>))}</dl>}
        <button type="button" onClick={onOpen} className="mt-3 h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>Open their numbers</button>
      </div>
    </div>, document.body);
}

// ── The drawer (a sheet from the bottom on a phone or a tablet held upright) ──────────────────────────────────────────
type Act = { label: string; icon: any; onClick: () => void };
export function ProPanel({ staffId, team, tenantId, date, uid, onSwitch, onClose, actions }: {
  staffId: string; team: any[]; tenantId: string; date: string; uid: string | null;
  onSwitch: (id: string) => void; onClose: () => void; actions: (staffId: string, d: Data | null) => Act[];
}) {
  const [prefs, savePrefs] = useProPrefs(tenantId, uid);
  const [wide, setWide] = React.useState(true); const [tall, setTall] = React.useState(false);
  React.useEffect(() => { const f = () => setWide(window.innerWidth >= 900 && window.innerWidth > window.innerHeight * 0.9); f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const tab = prefs.tab; const period = prefs.period;
  const sections = tab === 'overview' ? ['schedule', 'money', 'turns'] : tab === 'schedule' ? ['schedule'] : tab === 'turns' ? ['turns'] : tab === 'money' ? ['money'] : tab === 'clients' ? ['clients'] : ['schedule'];
  const { data, error, loading, reload } = useProData(tenantId, staffId, period, date, sections, true);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  React.useEffect(() => { box.current?.focus(); }, []);
  const sc = data?.scope;
  const tabs = [['overview', 'Overview'], ['schedule', 'Schedule'], ...(sc?.turns ? [['turns', 'Turns']] : []), ...(sc?.money ? [['money', 'Money']] : []), ...(sc?.clients ? [['clients', 'Clients']] : [])] as [string, string][];
  const me = team.find((m) => m.id === staffId); const name = String(me?.name || data?.who?.name || 'Team member');
  const dayLabel = (() => { const t = Date.parse(`${date}T12:00:00`); return Number.isFinite(t) ? format(new Date(t), 'EEE, MMM d') : 'This day'; })();
  const live = data?.period?.live; const historic = data && !live;
  const startY = React.useRef<number | null>(null);
  const body = (
    <div ref={box} tabIndex={-1} role="dialog" aria-modal={!wide} aria-label={`${name}’s numbers`} className="flex h-full flex-col outline-none" style={{ background: 'var(--card)', color: 'var(--ink)' }}>
      {!wide && <button type="button" aria-label={tall ? 'Make it smaller' : 'Make it bigger'} onClick={() => setTall((v) => !v)}
        onTouchStart={(e) => { startY.current = e.touches[0].clientY; }} onTouchEnd={(e) => { const y0 = startY.current; startY.current = null; if (y0 === null) return; const dy = e.changedTouches[0].clientY - y0; if (dy > 60) { if (tall) setTall(false); else onClose(); } else if (dy < -40) setTall(true); }}
        className="flex h-11 w-full shrink-0 items-center justify-center"><span className="h-1.5 w-10 rounded-full" style={{ background: 'var(--line)' }} /></button>}
      <div className="flex shrink-0 items-start gap-3 px-5 pb-3" style={wide ? { paddingTop: 20 } : undefined}>
        <span className="inline-flex h-12 w-12 shrink-0 overflow-hidden rounded-2xl" style={{ background: 'var(--soft)' }}>{me?.avatarUrl ? <img src={me.avatarUrl} alt="" className="h-full w-full object-cover" /> : <span className="m-auto text-[17px] font-semibold">{name.charAt(0)}</span>}</span>
        <div className="min-w-0 flex-1"><p className="truncate text-[19px] font-semibold leading-tight">{name}</p>
          <p className="truncate text-[13.5px]" style={{ color: 'var(--muted)' }}>{data ? [data.who?.renter ? 'Renter, their own business' : '', nowWords(data)].filter(Boolean).join('. ') || 'Numbers for the planner day' : ' '}</p></div>
        <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><X className="h-5 w-5" aria-hidden /></button>
      </div>
      {team.length > 1 && <div role="group" aria-label="Switch to someone else" className="flex shrink-0 gap-1.5 overflow-x-auto px-5 pb-3">
        {team.map((m) => { const on = m.id === staffId; return (
          <button key={m.id} type="button" aria-pressed={on} onClick={() => onSwitch(m.id)} className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full pl-1 pr-3 text-[13.5px]" style={{ background: on ? 'var(--ink)' : 'var(--soft)', color: on ? 'var(--card)' : 'var(--ink)' }}>
            <span className="inline-flex h-8 w-8 overflow-hidden rounded-full" style={{ background: 'var(--card)' }}>{m.avatarUrl ? <img src={m.avatarUrl} alt="" className="h-full w-full object-cover" /> : <span className="m-auto text-[12px] font-semibold" style={{ color: 'var(--ink)' }}>{String(m.name || '?').charAt(0)}</span>}</span>
            {firstOf(m.name)}</button>); })}
      </div>}
      <div className="flex shrink-0 gap-1.5 overflow-x-auto px-5 pb-2" role="radiogroup" aria-label="Which days">
        {PERIODS.map((p) => { const on = period === p.key; return <button key={p.key} type="button" role="radio" aria-checked={on} onClick={() => savePrefs({ period: p.key })} className="h-11 shrink-0 rounded-full px-3.5 text-[13.5px]" style={{ background: on ? 'var(--ink)' : 'var(--soft)', color: on ? 'var(--card)' : 'var(--ink)', fontWeight: on ? 600 : 400 }}>{p.key === 'day' ? dayLabel : p.label}</button>; })}
      </div>
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b px-4" role="tablist" aria-label="Their numbers" style={{ borderColor: 'var(--line)' }}>
        {tabs.map(([k, l]) => { const on = tab === k; return <button key={k} type="button" role="tab" aria-selected={on} onClick={() => savePrefs({ tab: k })} className="h-11 shrink-0 px-3 text-[14px]" style={{ fontWeight: on ? 600 : 400, color: on ? 'var(--ink)' : 'var(--muted)', boxShadow: on ? 'inset 0 -2px 0 var(--ink)' : 'none' }}>{l}</button>; })}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4" style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}>
        {historic && (data.clock || data.turns?.live) && <p className="mb-3 rounded-xl px-3 py-2 text-[13px]" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>These days are past or ahead. Who’s on the clock and turns show right now.</p>}
        {error && <div className="space-y-2"><p className="text-[14px]">{error}</p><button type="button" onClick={reload} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Try again</button></div>}
        {!data && !error && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{loading ? 'Loading…' : ''}</p>}
        {data && tab === 'overview' && <Overview d={data} acts={actions(staffId, data)} prefs={prefs} savePrefs={savePrefs} wide={wide} />}
        {data && tab === 'schedule' && <ScheduleTab d={data} />}
        {data && tab === 'turns' && <TurnsTab d={data} onChart={actions(staffId, data).find((a) => a.label === 'Turn chart')?.onClick} />}
        {data && tab === 'money' && <MoneyTab d={data} />}
        {data && tab === 'clients' && <ClientsTab d={data} />}
      </div>
    </div>);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="cf-settings" style={{ display: 'contents' }}>
      {wide
        ? <div className="fixed bottom-0 right-0 top-0 z-[60] w-[440px] max-w-[92vw] border-l" style={{ borderColor: 'var(--line)', boxShadow: '-12px 0 32px rgba(0,0,0,.08)' }}>{body}</div>
        : <><div aria-hidden className="fixed inset-0 z-[59]" style={{ background: 'rgba(0,0,0,.3)' }} onClick={onClose} />
          <div className="fixed inset-x-0 bottom-0 z-[60] overflow-hidden rounded-t-3xl transition-[height] duration-200" style={{ height: tall ? '92dvh' : '62dvh' }}>{body}</div></>}
    </div>, document.body);
}

// ── Pieces ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
      <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>{label}</p>
      <p className="text-[18px] font-semibold leading-snug tabular-nums">{value}</p>
      {sub && <p className="text-[12.5px] leading-snug" style={{ color: 'var(--muted)' }}>{sub}</p>}
    </div>);
}
function Rows({ items }: { items: ([string, string, string?] | null | false)[] }) {
  return (
    <dl className="divide-y text-[14.5px]" style={{ borderColor: 'var(--line)' }}>
      {(items.filter(Boolean) as [string, string, string?][]).map(([l, v, s]) => (
        <div key={l} className="flex items-baseline justify-between gap-4 py-2.5"><dt style={{ color: 'var(--muted)' }}>{l}</dt>
          <dd className="text-right"><span className="font-semibold tabular-nums">{v}</span>{s && <span className="block text-[12.5px]" style={{ color: 'var(--muted)' }}>{s}</span>}</dd></div>))}
    </dl>);
}
const H = ({ children }: { children: React.ReactNode }) => <h3 className="mb-1 mt-5 text-[15px] font-semibold first:mt-0">{children}</h3>;

function Overview({ d, acts, prefs, savePrefs, wide }: { d: Data; acts: Act[]; prefs: ProPrefs; savePrefs: (p: Partial<ProPrefs>) => void; wide: boolean }) {
  const ids: PreviewId[] = ['now', 'next', 'opening', 'turns', 'visits', 'full', 'booked', 'recorded', 'avgVisit', 'contribution'];
  const tiles = ids.map((id) => ({ id, m: metric(id, d) })).filter((x) => x.m) as { id: PreviewId; m: { label: string; value: string; sub?: string } }[];
  const [choose, setChoose] = React.useState(false);
  const allowed = PREVIEW.filter((p) => !p.needs || (p.needs === 'money' && d.scope?.money) || (p.needs === 'profit' && d.scope?.profit) || (p.needs === 'turns' && d.scope?.turns));
  const chosen: PreviewId[] = prefs.preview || d.preview || [];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">{tiles.map(({ id, m }) => <Tile key={id} label={m.label} value={m.value} sub={m.sub} />)}</div>
      {acts.length > 0 && <div className="flex flex-wrap gap-2">{acts.map((a) => { const I = a.icon; return <button key={a.label} type="button" onClick={a.onClick} className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}><I className="h-4 w-4" aria-hidden />{a.label}</button>; })}</div>}
      {wide && <div className="border-t pt-3" style={{ borderColor: 'var(--line)' }}>
        <button type="button" aria-expanded={choose} onClick={() => setChoose((v) => !v)} className="inline-flex h-11 items-center gap-2 text-[14px] font-semibold"><Settings2 className="h-4 w-4" aria-hidden />What shows when you point at a name</button>
        {choose && <div className="grid grid-cols-2 gap-x-3">{allowed.map((p) => { const on = chosen.includes(p.id); return (
          <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[14px]"><input type="checkbox" className="h-5 w-5" checked={on}
            onChange={() => savePrefs({ preview: on ? chosen.filter((x) => x !== p.id) : [...chosen, p.id] })} />{p.label}</label>); })}</div>}
      </div>}
    </div>);
}

function ScheduleTab({ d }: { d: Data }) {
  const s = d.schedule || {};
  return (
    <div>
      <H>Hours</H>
      <Rows items={[['Working hours', hrs(s.publishedMin || 0)], s.offMin > 0 && ['Off or blocked', hrs(s.offMin)], ['Left to book', hrs(s.eligibleMin || 0), 'Working hours less time off'],
        ['Booked inside them', hrs(s.reservedMin || 0), 'Visits that overlap count once'], ['How full', s.utilization === null ? 'Can’t tell' : pct(s.utilization), s.why || undefined],
        s.bookedMin > s.reservedMin && ['Booked outside their hours', hrs(s.bookedMin - s.reservedMin)],
        s.workedMin !== null && s.workedMin !== undefined ? ['On the clock', hrs(s.workedMin), `${hrs(s.serviceMin || 0)} of it with clients`]
          : (d.period?.days || 1) > 7 && ['On the clock', 'Shown for a day or a week', 'Pick a shorter period to see clock times'],
        ['Open stretches', s.openMin ? hrs(s.openMin) : 'None left', s.opening ? `Next at ${time(s.opening.at)}` : undefined]]} />
      <H>Visits</H>
      <Rows items={[['Done', String(s.done || 0)], s.inService > 0 && ['With a client now', String(s.inService)], ['To come', String(s.remaining || 0)], s.pending > 0 && ['Waiting for an answer', String(s.pending)],
        ['Canceled', String(s.canceled || 0)], ['No-shows', String(s.noShows || 0)], s.avgMinutes !== null && ['Average length', `${s.avgMinutes} minutes`],
        ['Ran over', s.overruns ? `${s.overruns} visit${s.overruns === 1 ? '' : 's'}` : 'None', s.overruns ? `${s.overrunMin} minutes in all` : undefined],
        ['Next visit', s.next ? `${time(s.next.at)}, ${s.next.first}` : 'Nothing booked after now', s.next?.service || undefined]]} />
    </div>);
}

function TurnsTab({ d, onChart }: { d: Data; onChart?: () => void }) {
  const t = d.turns;
  if (!t || t.none) return <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{d.period?.days > 1 ? 'Turns are kept a day at a time. Choose a single day.' : 'No turns for them on this day.'}</p>;
  const st = t.statement || {};
  return (
    <div>
      <Rows items={[t.live && ['In the line', t.place ? `${ordinal(t.place)} of ${t.inLine}` : 'Not in the line now', 'Right now'], ['Turns', String(st.turns ?? 0)], ['Visits given', String(st.given ?? 0)], ['Asked for by name', String(st.asked ?? 0)],
        st.skips?.length > 0 && ['Skipped', String(st.skips.length), st.skips.map((x: any) => x.reason).filter(Boolean).slice(0, 2).join(', ') || undefined]]} />
      {t.adjustments?.length > 0 && <><H>Changed by hand</H><Rows items={t.adjustments.map((x: any) => [`${x.delta > 0 ? '+' : ''}${x.delta} ${Math.abs(x.delta) === 1 ? 'turn' : 'turns'}`, time(x.at), [x.by, x.reason].filter(Boolean).join(': ')] as [string, string, string])} /></>}
      {t.cells?.length > 0 && <><H>Their turns</H>
        <ul className="divide-y text-[14px]" style={{ borderColor: 'var(--line)' }}>{t.cells.map((c: any, i: number) => (
          <li key={`${c.appointmentId}-${i}`} className="flex items-baseline justify-between gap-3 py-2.5"><span className="min-w-0"><span className="font-semibold">{time(c.at)}</span> {c.first || ''}{c.service ? <span style={{ color: 'var(--muted)' }}>, {c.service}</span> : null}
            <span className="block text-[12.5px]" style={{ color: 'var(--muted)' }}>{[c.asked ? 'Asked for them' : '', c.addOn ? 'An add-on' : '', c.how || ''].filter(Boolean).join(', ')}</span></span>
            <span className="shrink-0 text-right tabular-nums"><span className="font-semibold">{c.turns}</span>{c.ticket ? <span className="block text-[12.5px]" style={{ color: 'var(--muted)' }}>{money(c.ticket)}</span> : null}</span></li>))}</ul></>}
      {onChart && <button type="button" onClick={onChart} className="mt-4 inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}><ListOrdered className="h-4 w-4" aria-hidden />Open the turn chart</button>}
    </div>);
}

function MoneyTab({ d }: { d: Data }) {
  const m = d.money; if (!m) return <p className="text-[14px]" style={{ color: 'var(--muted)' }}>Nothing to show.</p>;
  return (
    <div>
      <H>Sales</H>
      <Rows items={[['Booked', money(m.booked), `${m.bookedVisits} visit${m.bookedVisits === 1 ? '' : 's'}, projected from their prices`], ['Taken at checkout', money(m.recorded), `${m.recordedVisits} visit${m.recordedVisits === 1 ? '' : 's'}, after discounts, recorded`],
        m.fromBooking > 0 && ['Finished without a checkout', money(m.fromBooking), 'Counted at the booked price'], ['Add-ons', money(m.addOns)], ['Retail with their name on it', money(m.retail)], ['Tips', money(m.tips)],
        ['Average visit', m.avgVisit === null ? 'None yet' : money(m.avgVisit), 'What finished visits came to, each visit once'], m.perBookedHour !== null && ['Per booked hour', money(m.perBookedHour)]]} />
      {'contribution' in m && <><H>For the business</H>
        <Rows items={[['Estimated contribution', m.contribution === null ? 'Pending' : money(m.contribution), m.margin !== null && m.margin !== undefined ? `${pct(m.margin)} margin` : undefined], m.pendingVisits > 0 && ['Visits not worked out yet', String(m.pendingVisits), 'A price, pay or running cost isn’t set'],
          'pay' in m && ['Estimated pay for these visits', m.pay === null ? 'Pending' : money(m.pay), 'Before tips']]} />
        <p className="mt-2 text-[12.5px]" style={{ color: 'var(--muted)' }}>{m.estimate}</p></>}
    </div>);
}

function ClientsTab({ d }: { d: Data }) {
  const c = d.clients; const t = d.thirty;
  return (
    <div>
      {c && <><H>Guests</H><Rows items={[['Guests', String(c.guests)], ['New', String(c.newGuests)], ['Came back', String(c.returning)],
        c.unsure > 0 && ['Can’t tell yet', String(c.unsure), c.historyFrom ? `Records here start ${format(new Date(`${c.historyFrom}T12:00:00`), 'MMM d, yyyy')}` : undefined]]} /></>}
      {t && <><H>The last 30 days</H><Rows items={[['Finished visits', String(t.visits ?? 0)], t.rebookPct !== null && ['Booked again within a week', pct((t.rebookPct || 0) / 100)],
        t.retailPerVisit !== null && t.retailPerVisit !== undefined && ['Retail per visit', money(t.retailPerVisit)], t.onTimePct !== null && ['Started on time', pct((t.onTimePct || 0) / 100)],
        t.rating !== null && t.rating !== undefined && ['Reviews', `${Number(t.rating).toFixed(1)} of 5`]]} /></>}
      {!c && !t && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>Nothing to show.</p>}
    </div>);
}


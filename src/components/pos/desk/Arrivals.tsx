'use client';
// src/components/pos/desk/Arrivals.tsx — the front desk's Arrivals tab (the visit link brief, part 6; api/desk/arrivals).
// Today's visits still to come, each with how they're arriving: here, on the way (their shared trip by road, a spot they
// marked, or what they told us), running late, early, or not heard from. As a map (the business, and each guest who
// shares their trip as their own photo, or initials, ringed in how they're arriving and numbered by who gets here first;
// point at one for when they'll arrive, tap for the details) or as a list, filtered by provider, location and how they're
// arriving. Their photo is drawn here, over the map picture: it's never sent to the map service.
// An estimate stays an estimate: "arriving about 9:52" sits beside the booked time and never moves the visit.
// What the person asking may see is decided by the server (their own visits, or everyone's for the desk).
// Quick actions on a guest: send them the way in (parking, the entrance and the suite, with their link) or ask when
// they'll arrive (lib/quick-message, opened first where the business wants that), and "I'll go help them" when they
// asked for help finding the way in (their page says who's coming).
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { payPost } from '@/components/pay/pay-client';
import { ARRIVING, arrivalMatches, awayWords, sourceWords, versusWords, type Arrival, type ArrivalFilter } from '@/lib/arrivals';
import type { ArrivalsAnswer, ArrivalRow } from '@/lib/arrivals-server';
import { Btn, Empty, Icon, Pill, Seg } from './kit';
import { useDelayPlan, DelayPlanView } from './DelayPlan';
import { QuickMessageFirst } from '@/components/visit/QuickMessageFirst';
import { PaperForms, ScanSheet } from '@/components/visit/PaperForms';

const VIEW_KEY = 'cf_desk_arrivals_view';
const TONE: Record<Arrival['tone'], 'ok' | 'warn' | 'accent' | 'soft'> = { good: 'ok', warn: 'warn', info: 'accent', quiet: 'soft' };
// The ring around a guest's photo: how they're arriving (here or on time, late, on the way, not heard from).
const RING: Record<Arrival['tone'], string> = { good: 'var(--ok)', warn: 'var(--warn)', info: 'var(--accent)', quiet: 'var(--muted)' };
const initialsOf = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || '?';
/** A guest's face: their photo, else their initials on the color of how they're arriving. */
function Face({ r, size }: { r: ArrivalRow; size: number }) {
  return r.photo ? <img src={r.photo} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" width={size} height={size} />
    : <span className="grid h-full w-full place-items-center font-semibold" style={{ background: RING[r.arrival.tone], color: 'var(--card)', fontSize: Math.round(size * 0.34) }}>{initialsOf(r.client)}</span>;
}
const FILTERS: [ArrivalFilter, string][] = [['all', 'All'], ['on_the_way', 'On the way'], ['late', 'Running late'], ['on_time', 'On time'], ['here', 'Here'], ['not_heard', 'Not heard from']];

/** A guest running late: what still fits, and the running-late panel to decide it (lib/delay-plan). Asked for only when
 *  their details are open. */
function LateFits({ tenantId, id, etaMs, clock, onWorkOut }: { tenantId: string; id: string; etaMs: number | null; clock: (ms: number) => string; onWorkOut?: () => void }) {
  // (Asked again when their estimate moves by a minute or more.)
  const { plan } = useDelayPlan(tenantId, id, null, etaMs ? Math.round(etaMs / 60000) : null);
  return plan && plan.options.length > 0 ? <DelayPlanView plan={plan} clock={clock} compact onWorkOut={onWorkOut} /> : null;
}

export function Arrivals({ tenantId, tz, onOpenVisit, onPlanLate, onCount, mayMessage = false, opens = true, onSaid }: { tenantId: string; tz: string; onOpenVisit: (id: string) => void;
  /** Open the running-late panel for this visit. */ onPlanLate?: (id: string) => void; onCount?: (n: number) => void;
  /** This person's role may send the business's own messages (lib/permissions messages.timing). */ mayMessage?: boolean;
  /** Messages open first for this person (lib/send-first). */ opens?: boolean;
  /** What happened when a message went (or didn't), for the desk's own note. */ onSaid?: (said: string) => void }) {
  const [quick, setQuick] = React.useState<{ id: string; client: string; kind: 'way_in' | 'where_are_you' } | null>(null);
  const [helpBusy, setHelpBusy] = React.useState<string | null>(null); const [helpErr, setHelpErr] = React.useState<Record<string, string>>({});
  // Their forms on the counter screen (lib/counter-forms): which screen, when there's more than one.
  const [ctrBusy, setCtrBusy] = React.useState<string | null>(null); const [ctrPick, setCtrPick] = React.useState<string | null>(null); const [ctrSaid, setCtrSaid] = React.useState<Record<string, { ok: boolean; text: string }>>({});
  const [data, setData] = React.useState<ArrivalsAnswer | null>(null); const [err, setErr] = React.useState<string | null>(null);
  const [pic, setPic] = React.useState<string | null>(null); const [picFailed, setPicFailed] = React.useState(false);
  const [view, setView] = React.useState<'map' | 'list'>('list'); const [filter, setFilter] = React.useState<ArrivalFilter>('all');
  const [who, setWho] = React.useState(''); const [where, setWhere] = React.useState(''); const [open, setOpen] = React.useState<string | null>(null); const [tip, setTip] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(() => Date.now()); const [stack, setStack] = React.useState(false);
  React.useEffect(() => { try { const v = localStorage.getItem(VIEW_KEY); if (v === 'map' || v === 'list') setView(v); } catch { /* per-device memory is a nicety */ } }, []);
  const pick = (v: 'map' | 'list') => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
  // The view the screen has (sent back so the server keeps it while everyone still fits it; lib/trip keptView).
  const keepRef = React.useRef<{ center: { lat: number; lng: number }; zoom: number } | null>(null);
  keepRef.current = data?.map ? { center: data.map.center, zoom: data.map.zoom } : null;
  const load = React.useCallback(async () => {
    const r: any = await payPost('/api/desk/arrivals', { tenantId, keep: keepRef.current }).catch(() => null);
    if (!r?.ok) { setErr(String(r?.error || 'Arrivals couldn’t be loaded just now.')); return; }
    setErr(null); setData(r); setNow(Date.now());
  }, [tenantId]);
  React.useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30000); return () => clearInterval(t); }, [load]);
  // The map picture (the streets and the places guests are coming to), drawn by the server when the view changes, and only
  // while the map is showing; the guests are drawn over it here. One picture kept at a time.
  const picKey = view === 'map' && data?.map ? `${data.map.zoom}|${data.map.center.lat.toFixed(5)},${data.map.center.lng.toFixed(5)}|${data.map.homes.map((h) => `${h.x}:${h.y}`).join(',')}` : '';
  const picRef = React.useRef<string | null>(null);
  const dataAt = React.useRef<string | null>(null); dataAt.current = data?.at || null;
  const showPic = React.useCallback((u: string | null) => { if (picRef.current && picRef.current !== u) URL.revokeObjectURL(picRef.current); picRef.current = u; setPic(u); }, []);
  React.useEffect(() => {
    if (!picKey) return;
    let gone = false;
    (async () => {
      const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
      const r = await fetch('/api/desk/arrivals', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, picture: true, at: dataAt.current, keep: keepRef.current }) }).catch(() => null);
      if (gone) return;
      if (!r?.ok) { setPicFailed(true); return; }
      const blob = await r.blob(); if (gone) return;
      setPicFailed(false); showPic(URL.createObjectURL(blob));
    })();
    return () => { gone = true; };
  }, [picKey, tenantId, showPic]);
  React.useEffect(() => () => { if (picRef.current) URL.revokeObjectURL(picRef.current); picRef.current = null; }, []);
  // The map's size on screen (where a guest's time card fits), and the card staying while the pointer moves onto it.
  const boxRef = React.useRef<HTMLDivElement | null>(null); const [box, setBox] = React.useState({ w: 0, h: 0 });
  const hasMap = !!data?.map; const hasPic = !!pic;
  React.useEffect(() => {
    const el = boxRef.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect();
  }, [view, hasMap, hasPic, picFailed]);
  const tipTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const showTip = (id: string) => { if (tipTimer.current) clearTimeout(tipTimer.current); setTip(id); };
  const hideTip = (id: string, soon = true) => { if (tipTimer.current) clearTimeout(tipTimer.current); if (!soon) { setTip((t) => (t === id ? null : t)); return; } tipTimer.current = setTimeout(() => setTip((t) => (t === id ? null : t)), 160); };
  React.useEffect(() => () => { if (tipTimer.current) clearTimeout(tipTimer.current); }, []);
  // Escape closes the card however it was opened (by the pointer too, with focus elsewhere).
  React.useEffect(() => {
    if (!tip) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (tipTimer.current) clearTimeout(tipTimer.current); setTip(null); } };
    document.addEventListener('keydown', esc); return () => document.removeEventListener('keydown', esc);
  }, [tip]);

  const rows = (data?.rows || []).filter((r) => arrivalMatches(r.arrival, filter) && (!who || r.provider?.id === who) && (!where || r.locationId === where));
  // How many on each filter (within the provider and location picked), and who's at the door, next first.
  const picked = (data?.rows || []).filter((r) => (!who || r.provider?.id === who) && (!where || r.locationId === where));
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, picked.filter((r) => arrivalMatches(r.arrival, k)).length])) as Record<ArrivalFilter, number>;
  const sharingAny = (data?.rows || []).some((r) => r.n); const sharingAway = (data?.rows || []).some((r) => r.n && !r.atDoor);
  const doorRows = (data?.door || []).map((id) => rows.find((r) => r.id === id)).filter((r): r is ArrivalRow => !!r);
  const coming = (data?.rows || []).filter((r) => ARRIVING.includes(r.arrival.state)).length;
  React.useEffect(() => { onCount?.(coming); }, [coming]); // eslint-disable-line react-hooks/exhaustive-deps
  const clock = (v: string | number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  const canMap = !!data?.map && !!pic && !picFailed;
  React.useEffect(() => { if (!data?.map) showPic(null); }, [data?.map, showPic]);
  const sel = (data?.rows || []).find((r) => r.id === open) || null;
  const field = 'h-11 rounded-full px-4 text-[13.5px]';

  // "I'll go help them": once; the list reloads to show who's helping.
  const goHelp = async (r: ArrivalRow) => { setHelpBusy(r.id); const out: any = await payPost('/api/desk/arrivals', { tenantId, action: 'help', id: r.id }).catch(() => null); setHelpBusy(null);
    setHelpErr((m) => ({ ...m, [r.id]: out?.ok ? '' : String(out?.error || 'That didn’t save. Please try again.') })); if (out?.ok) void load(); };
  const toCounter = async (r: ArrivalRow, screen: string | null, off = false) => {
    setCtrBusy(r.id); const out: any = await payPost('/api/desk/arrivals', { tenantId, action: off ? 'counter_off' : 'counter', id: r.id, ...(screen ? { screen } : {}) }).catch(() => null); setCtrBusy(null);
    if (!off && out?.choose) { setCtrPick(r.id); return; }
    setCtrPick(null);
    setCtrSaid((m) => ({ ...m, [r.id]: out?.ok ? { ok: true, text: off ? 'Taken off the screen.' : `On ${out.label || 'the counter screen'} now, open for them to sign.` } : { ok: false, text: String(out?.error || 'That didn’t go through. Please try again.') } }));
    if (out?.ok) void load();
  };
  const screens = data?.screens || [];
  const detail = (r: ArrivalRow) => {
    const start = Date.parse(r.startTime); const vs = versusWords(r.arrival, start, (v) => clock(v)); const how = sourceWords(r.arrival, now);
    return (
      <div className="teach-fade space-y-2.5 px-1 pb-1 pt-2 text-[13.5px]">
        <p><span style={{ color: 'var(--muted)' }}>Visit </span>{r.service ? `${r.service}, ` : ''}booked for {clock(r.startTime)}{r.provider ? ` with ${r.provider.name.split(' ')[0]}` : ''}{r.location ? `, ${r.location}` : ''}</p>
        {vs && <p className="font-semibold">{vs}<span className="font-normal" style={{ color: 'var(--muted)' }}> (an estimate)</span></p>}
        {(r.arrival.minutesAway !== null || r.arrival.distance) && <p>{[r.arrival.minutesAway !== null ? awayWords(r.arrival.minutesAway) : null, r.arrival.distance ? `${r.arrival.distance} by road` : null].filter(Boolean).join(', ')}</p>}
        {how && <p style={{ color: 'var(--muted)' }}>{how}</p>}
        {r.arrival.state === 'late' && <LateFits tenantId={tenantId} id={r.id} etaMs={r.arrival.etaMs} clock={(v) => clock(v)} onWorkOut={onPlanLate ? () => onPlanLate(r.id) : undefined} />}
        {r.forms.length > 0 && <p><Icon name="list" size={15} className="mr-1 inline" style={{ color: 'var(--warn)' }} />Still to finish: {r.forms.join(', ')}</p>}
        {r.forms.length > 0 && <PaperForms tenantId={tenantId} visit={{ id: r.id, forms: r.forms.length }} desk onChanged={() => void load()} />}
        {r.counter?.words && <p className="teach-fade"><Icon name="screen" size={15} className="mr-1 inline" style={{ color: 'var(--muted)' }} />{r.counter.words}</p>}
        {screens.length > 0 && r.counter?.may && (r.counter.on || (r.counter.left ?? 0) > 0) && <div className="flex flex-wrap items-center gap-2">
          {r.counter?.on
            ? <button type="button" disabled={ctrBusy === r.id} onClick={() => void toCounter(r, null, true)} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold disabled:opacity-60" style={{ background: 'var(--soft)' }}>{ctrBusy === r.id ? 'Taking them off…' : 'Take them off the screen'}</button>
            : ctrPick === r.id ? <>
                <span style={{ color: 'var(--muted)' }}>Which screen?</span>
                {screens.map((sc) => <button key={sc.id} type="button" disabled={ctrBusy === r.id} onClick={() => void toCounter(r, sc.id)} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold disabled:opacity-60" style={{ background: 'var(--soft)' }}>{sc.label}</button>)}
                <button type="button" onClick={() => setCtrPick(null)} className="inline-flex h-11 items-center rounded-full px-3 text-[13px]" style={{ color: 'var(--muted)' }}>Cancel</button></>
            : <Btn className="!h-11 !px-4" disabled={ctrBusy === r.id} onClick={() => void toCounter(r, null)}>{ctrBusy === r.id ? 'Putting them there…' : 'Forms to the counter screen'}</Btn>}
        </div>}
        {ctrSaid[r.id] && <p role={ctrSaid[r.id].ok ? 'status' : 'alert'} style={{ color: ctrSaid[r.id].ok ? 'var(--muted)' : 'var(--warn)' }}>{ctrSaid[r.id].text}</p>}
        {r.arrivalNote && <p style={{ color: 'var(--muted)' }}><Icon name="home" size={15} className="mr-1 inline" />{r.arrivalNote}</p>}
        {r.arrival.state === 'help' && r.arrival.tone === 'warn' && <div className="flex flex-wrap items-center gap-2">
          <Btn className="!h-11 !px-4" disabled={helpBusy === r.id} onClick={() => void goHelp(r)}>{helpBusy === r.id ? 'Saving…' : 'I’ll go help them'}</Btn>
          <span style={{ color: 'var(--muted)' }}>Their page will say who’s coming.</span></div>}
        {helpErr[r.id] && <p role="alert" style={{ color: 'var(--warn)' }}>{helpErr[r.id]}</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          <Btn className="!h-11 !px-4" onClick={() => onOpenVisit(r.id)}>Open visit</Btn>
          {mayMessage && r.quick?.includes('way_in') && <button type="button" onClick={() => setQuick({ id: r.id, client: r.client, kind: 'way_in' })} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Send the way in</button>}
          {mayMessage && r.quick?.includes('where_are_you') && <button type="button" onClick={() => setQuick({ id: r.id, client: r.client, kind: 'where_are_you' })} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Ask when they’ll arrive</button>}
          {r.phone && <a href={`tel:${r.phone}`} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Call</a>}
          {r.phone && <a href={`sms:${r.phone}`} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Text from this phone</a>}
        </div>
      </div>);
  };
  const chip = (r: ArrivalRow) => r.arrival.chip ? <Pill tone={TONE[r.arrival.tone]}>{r.arrival.chip}</Pill> : <Pill>Not heard from</Pill>;
  const row = (r: ArrivalRow) => (
    <li key={r.id} className="rounded-2xl px-3 py-2.5" style={{ background: 'var(--card)', boxShadow: open === r.id ? 'inset 0 0 0 2px var(--accent)' : 'inset 0 0 0 1px var(--line)' }}>
      <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="flex min-h-11 w-full items-center gap-3 text-left">
        <span aria-hidden className="relative block h-9 w-9 shrink-0">
          <span className="block h-9 w-9 overflow-hidden rounded-full" style={{ border: `2px solid ${RING[r.arrival.tone]}` }}><Face r={r} size={36} /></span>
          {r.n && <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--card)' }}>{r.n}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-semibold">{r.client}</span>
          <span className="block text-[12.5px] sm:truncate" style={{ color: 'var(--muted)' }}>{clock(r.startTime)}{r.provider ? ` with ${r.provider.name.split(' ')[0]}` : ''}{r.arrival.etaMs && r.arrival.state !== 'here' ? `, arriving about ${clock(r.arrival.etaMs)}` : ''}</span>
          <span className="mt-1.5 block sm:hidden">{chip(r)}</span>
        </span>
        <span className="hidden shrink-0 sm:block">{chip(r)}</span>
      </button>
      {open === r.id && detail(r)}
    </li>);

  return (
    <section aria-label="Arrivals" className="space-y-3">
      {data?.maps && !data.maps.on && <p role="status" className="rounded-2xl px-4 py-3 text-[13px]" style={{ color: 'var(--warn)', background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}><Icon name="alert" size={15} className="mr-1.5 inline" />{data.maps.why}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {(data?.map || (data?.door?.length || 0) > 0) && <Seg label="Show as" value={view} onChange={pick} options={[['map', 'Map'], ['list', 'List']]} />}
        {(data?.providers?.length || 0) > 1 && data?.seesAll && <select aria-label="Provider" value={who} onChange={(e) => setWho(e.target.value)} className={field} style={{ background: 'var(--soft)' }}>
          <option value="">Everyone</option>{data!.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        {(data?.locations?.length || 0) > 1 && <select aria-label="Location" value={where} onChange={(e) => setWhere(e.target.value)} className={field} style={{ background: 'var(--soft)' }}>
          <option value="">Every location</option>{data!.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
        {(data?.rows || []).some((r) => r.forms.length > 0) && <button type="button" onClick={() => setStack(true)} className="ml-auto inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}><Icon name="list" size={15} />Scan signed pages</button>}
      </div>
      {stack && <ScanSheet tenantId={tenantId} onClose={() => { setStack(false); void load(); }} />}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="radiogroup" aria-label="How they’re arriving">
        {FILTERS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={filter === k} onClick={() => setFilter(k)} className="h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-[13px] font-medium"
          style={filter === k ? { background: 'var(--ink)', color: 'var(--card)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{data ? `${l}, ${counts[k]}` : l}</button>)}
      </div>
      {err && <p role="alert" className="text-[13px]" style={{ color: 'var(--warn)' }}>{err}</p>}
      {view === 'map' && doorRows.length > 0 && <div role="group" className="flex flex-wrap items-center gap-2" aria-label="At the door">
        <span className="text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>At the door</span>
        {doorRows.map((r) => <button key={r.id} type="button" aria-pressed={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}
          className="inline-flex h-11 items-center gap-2 rounded-full pl-1.5 pr-4 text-[13px] font-semibold"
          style={{ background: 'color-mix(in srgb, var(--ok) 12%, var(--card))', outline: open === r.id ? '2px solid var(--ink)' : 'none', outlineOffset: -2 }}>
          <span aria-hidden className="block h-8 w-8 overflow-hidden rounded-full" style={{ border: '2px solid var(--ok)' }}><Face r={r} size={32} /></span>
          {r.client}, {(r.arrival.minutesAway ?? 0) < 1 ? 'arriving now' : `${r.arrival.minutesAway} ${r.arrival.minutesAway === 1 ? 'minute' : 'minutes'} away`}</button>)}
      </div>}
      {view === 'map' && data?.map && (canMap ? <div ref={boxRef} className="relative rounded-3xl" style={{ aspectRatio: `${data.map.w} / ${data.map.h}` }}>
          <div className="absolute inset-0 overflow-hidden rounded-3xl" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
            <img src={pic!} alt={`Map of ${data.map.marks.length} ${data.map.marks.length === 1 ? 'guest' : 'guests'} on their way, and the business`} className="h-full w-full" />
          </div>
          {data.map.marks.filter((m) => rows.some((r) => r.id === m.id)).map((m) => { const r = data.rows.find((x) => x.id === m.id)!; const on = open === m.id || tip === m.id;
            return <button key={m.id} type="button" aria-label={`${r.client}: ${r.arrival.chip || 'on the way'}${r.arrival.etaMs ? `, arriving about ${clock(r.arrival.etaMs)}` : ''}`} aria-pressed={open === m.id} aria-describedby={tip === m.id ? `eta-${m.id}` : undefined}
              onClick={() => setOpen(open === m.id ? null : m.id)} onMouseEnter={() => showTip(m.id)} onMouseLeave={() => hideTip(m.id)} onFocus={() => showTip(m.id)} onBlur={() => hideTip(m.id, false)}
              onKeyDown={(e) => { if (e.key === 'Escape' && tip === m.id) { e.stopPropagation(); hideTip(m.id, false); } }}
              className="absolute flex h-12 w-11 flex-col items-center" style={{ left: `${(m.x / data.map!.w) * 100}%`, top: `${(m.y / data.map!.h) * 100}%`, transform: 'translate(-50%, -100%)', zIndex: on ? 3 : 1 }}>
              <span className="vs-pop relative block h-10 w-10">
                <span className="block h-10 w-10 overflow-hidden rounded-full" style={{ border: `3px solid ${RING[r.arrival.tone]}`, outline: open === m.id ? '2px solid var(--ink)' : '2px solid var(--card)', outlineOffset: 0 }}><Face r={r} size={40} /></span>
                <span aria-hidden className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--card)', border: '1.5px solid var(--card)' }}>{m.n}</span>
              </span>
              <span aria-hidden className="block h-0 w-0" style={{ borderLeft: '6px solid transparent', borderRight: '6px solid transparent', borderTop: `7px solid ${RING[r.arrival.tone]}` }} />
            </button>; })}
          {(() => { const m = data.map.marks.find((x) => x.id === tip); const r = m && data.rows.find((x) => x.id === m.id); if (!m || !r) return null;
            // Placed in the map's own on-screen size: above the marker when there's room, otherwise on the side with more;
            // lined up with the marker's edge on the side of the map it's on, and never past either edge.
            if (!box.w || !box.h) return null;
            const mx = (m.x / data.map!.w) * box.w, my = (m.y / data.map!.h) * box.h; const cw = Math.min(260, box.w);
            const above = my - 56, under = box.h - my - 10; const below = above < 110 && under > above;
            const left = mx < box.w / 2; const x = Math.max(0, Math.min(box.w - cw, left ? mx - 22 : mx + 22 - cw)); const start = Date.parse(r.startTime);
            return <div id={`eta-${m.id}`} role="tooltip" className={`pointer-events-none absolute flex ${left ? 'justify-start' : 'justify-end'}`}
              style={{ left: x, width: cw, top: my, transform: below ? 'translateY(10px)' : 'translateY(calc(-100% - 56px))', zIndex: 4 }}>
              <div className="teach-fade pointer-events-auto w-max max-w-full rounded-2xl px-3 py-2 text-[12.5px] leading-snug" onMouseEnter={() => showTip(m.id)} onMouseLeave={() => hideTip(m.id)} style={{ background: 'var(--ink)', color: 'var(--card)' }}>
              <span className="block text-[13.5px] font-semibold">{r.client}</span>
              {r.arrival.etaMs ? <span className="block">Arriving about {clock(r.arrival.etaMs)}{r.arrival.minutesAway !== null ? `, ${awayWords(r.arrival.minutesAway).toLowerCase()}` : ''}</span> : null}
              <span className="block opacity-80">Booked {clock(start)}{r.provider ? ` with ${r.provider.name.split(' ')[0]}` : ''}{r.arrival.vsStart !== null && r.arrival.vsStart > 2 ? `, ${r.arrival.vsStart} minutes late` : r.arrival.vsStart !== null && r.arrival.vsStart <= -5 ? ', early' : ''}</span>
            </div></div>; })()}
        </div>
        : <Empty>{picFailed ? 'The map isn’t available right now. Here’s the list.' : 'Drawing the map…'}</Empty>)}
      {view === 'map' && sel && canMap && <ul className="space-y-2">{row(sel)}</ul>}
      {(view === 'list' || !canMap) && (data ? rows.length ? <ul className="space-y-2">{rows.map(row)}</ul> : <Empty>{filter === 'all' && !who && !where ? 'No more visits today.' : 'No one matches this right now.'}</Empty> : <Empty>Loading…</Empty>)}
      {data && !data.map && view === 'map' && <Empty>{!sharingAny ? 'No one is sharing their trip right now.' : sharingAway ? 'The map needs your business’s address to draw where guests are.' : 'Everyone sharing their trip is at the door.'}</Empty>}
      {quick && <QuickMessageFirst tenantId={tenantId} appointmentId={quick.id} clientName={quick.client} kind={quick.kind} opens={opens}
        onClose={() => setQuick(null)} onSaid={(_ok, said) => { onSaid?.(said); void load(); }} />}
    </section>);
}

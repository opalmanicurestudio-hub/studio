'use client';
// src/components/pos/desk/Arrivals.tsx — the front desk's Arrivals tab (the visit link brief, part 6; api/desk/arrivals).
// Today's visits still to come, each with how they're arriving: here, on the way (their shared trip by road, a spot they
// marked, or what they told us), running late, early, or not heard from. As a map (the business and each guest who shares
// their trip, numbered; tap one for the details) or as a list, filtered by provider, location and how they're arriving.
// An estimate stays an estimate: "arriving about 9:52" sits beside the booked time and never moves the visit.
// What the person asking may see is decided by the server (their own visits, or everyone's for the desk).
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { payPost } from '@/components/pay/pay-client';
import { arrivalMatches, awayWords, sourceWords, versusWords, type Arrival, type ArrivalFilter } from '@/lib/arrivals';
import type { ArrivalsAnswer, ArrivalRow } from '@/lib/arrivals-server';
import { Btn, Empty, Icon, Pill, Seg } from './kit';
import { useDelayPlan, DelayPlanView } from './DelayPlan';

const VIEW_KEY = 'cf_desk_arrivals_view';
const TONE: Record<Arrival['tone'], 'ok' | 'warn' | 'accent' | 'soft'> = { good: 'ok', warn: 'warn', info: 'accent', quiet: 'soft' };
const FILTERS: [ArrivalFilter, string][] = [['all', 'All'], ['on_the_way', 'On the way'], ['late', 'Running late'], ['on_time', 'On time'], ['here', 'Here'], ['not_heard', 'Not heard from']];

/** A guest running late: what still fits, and the running-late panel to decide it (lib/delay-plan). Asked for only when
 *  their details are open. */
function LateFits({ tenantId, id, etaMs, clock, onWorkOut }: { tenantId: string; id: string; etaMs: number | null; clock: (ms: number) => string; onWorkOut?: () => void }) {
  // (Asked again when their estimate moves by a minute or more.)
  const { plan } = useDelayPlan(tenantId, id, null, etaMs ? Math.round(etaMs / 60000) : null);
  return plan && plan.options.length > 0 ? <DelayPlanView plan={plan} clock={clock} compact onWorkOut={onWorkOut} /> : null;
}

export function Arrivals({ tenantId, tz, onOpenVisit, onPlanLate, onCount }: { tenantId: string; tz: string; onOpenVisit: (id: string) => void;
  /** Open the running-late panel for this visit. */ onPlanLate?: (id: string) => void; onCount?: (n: number) => void }) {
  const [data, setData] = React.useState<ArrivalsAnswer | null>(null); const [err, setErr] = React.useState<string | null>(null);
  const [pic, setPic] = React.useState<string | null>(null); const [picFailed, setPicFailed] = React.useState(false);
  const [view, setView] = React.useState<'map' | 'list'>('list'); const [filter, setFilter] = React.useState<ArrivalFilter>('all');
  const [who, setWho] = React.useState(''); const [where, setWhere] = React.useState(''); const [open, setOpen] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { try { const v = localStorage.getItem(VIEW_KEY); if (v === 'map' || v === 'list') setView(v); } catch { /* per-device memory is a nicety */ } }, []);
  const pick = (v: 'map' | 'list') => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
  const load = React.useCallback(async () => {
    const r: any = await payPost('/api/desk/arrivals', { tenantId }).catch(() => null);
    if (!r?.ok) { setErr(String(r?.error || 'Arrivals couldn’t be loaded just now.')); return; }
    setErr(null); setData(r); setNow(Date.now());
  }, [tenantId]);
  React.useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30000); return () => clearInterval(t); }, [load]);
  // The map picture, drawn by the server whenever the guests on it change, and only while the map is showing. Each
  // guest's pin stands on their spot, so the spot to tap is its head, just above. One picture kept at a time.
  const picKey = view === 'map' && data?.map ? data.map.marks.map((m) => `${m.id}:${m.n}:${m.x}:${m.y}:${m.tone}`).join('|') + `|${data.map.zoom}` : '';
  const picRef = React.useRef<string | null>(null);
  const dataAt = React.useRef<string | null>(null); dataAt.current = data?.at || null;
  const showPic = React.useCallback((u: string | null) => { if (picRef.current && picRef.current !== u) URL.revokeObjectURL(picRef.current); picRef.current = u; setPic(u); }, []);
  React.useEffect(() => {
    if (!picKey) return;
    let gone = false;
    (async () => {
      const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
      const r = await fetch('/api/desk/arrivals', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, picture: true, at: dataAt.current }) }).catch(() => null);
      if (gone) return;
      if (!r?.ok) { setPicFailed(true); return; }
      const blob = await r.blob(); if (gone) return;
      setPicFailed(false); showPic(URL.createObjectURL(blob));
    })();
    return () => { gone = true; };
  }, [picKey, tenantId, showPic]);
  React.useEffect(() => () => { if (picRef.current) URL.revokeObjectURL(picRef.current); picRef.current = null; }, []);

  const rows = (data?.rows || []).filter((r) => arrivalMatches(r.arrival, filter) && (!who || r.provider?.id === who) && (!where || r.locationId === where));
  // How many on each filter (within the provider and location picked), and who's at the door, next first.
  const picked = (data?.rows || []).filter((r) => (!who || r.provider?.id === who) && (!where || r.locationId === where));
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, picked.filter((r) => arrivalMatches(r.arrival, k)).length])) as Record<ArrivalFilter, number>;
  const sharingAny = (data?.rows || []).some((r) => r.n); const sharingAway = (data?.rows || []).some((r) => r.n && !r.atDoor);
  const doorRows = (data?.door || []).map((id) => rows.find((r) => r.id === id)).filter((r): r is ArrivalRow => !!r);
  const coming = (data?.rows || []).filter((r) => ['on_the_way', 'told', 'late', 'early'].includes(r.arrival.state)).length;
  React.useEffect(() => { onCount?.(coming); }, [coming]); // eslint-disable-line react-hooks/exhaustive-deps
  const clock = (v: string | number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  const canMap = !!data?.map && !!pic && !picFailed;
  React.useEffect(() => { if (!data?.map) showPic(null); }, [data?.map, showPic]);
  const sel = (data?.rows || []).find((r) => r.id === open) || null;
  const field = 'h-11 rounded-full px-4 text-[13.5px]';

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
        {r.arrivalNote && <p style={{ color: 'var(--muted)' }}><Icon name="home" size={15} className="mr-1 inline" />{r.arrivalNote}</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          <Btn className="!h-11 !px-4" onClick={() => onOpenVisit(r.id)}>Open visit</Btn>
          {r.phone && <a href={`tel:${r.phone}`} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Call</a>}
          {r.phone && <a href={`sms:${r.phone}`} className="inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Text from this phone</a>}
        </div>
      </div>);
  };
  const chip = (r: ArrivalRow) => r.arrival.chip ? <Pill tone={TONE[r.arrival.tone]}>{r.arrival.chip}</Pill> : <Pill>Not heard from</Pill>;
  const row = (r: ArrivalRow) => (
    <li key={r.id} className="rounded-2xl px-3 py-2.5" style={{ background: 'var(--card)', boxShadow: open === r.id ? 'inset 0 0 0 2px var(--accent)' : 'inset 0 0 0 1px var(--line)' }}>
      <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="flex min-h-11 w-full items-center gap-3 text-left">
        {r.n ? <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--card)' }}>{r.n}</span>
          : <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full" style={{ background: 'var(--soft)' }}><Icon name="user" size={14} /></span>}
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
      </div>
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
          <span aria-hidden className="grid h-7 w-7 place-items-center rounded-full text-[12px]" style={{ background: 'var(--ok)', color: 'var(--card)' }}>{r.n}</span>
          {r.client}, {(r.arrival.minutesAway ?? 0) < 1 ? 'arriving now' : `${r.arrival.minutesAway} ${r.arrival.minutesAway === 1 ? 'minute' : 'minutes'} away`}</button>)}
      </div>}
      {view === 'map' && data?.map && (canMap ? <div className="relative overflow-hidden rounded-3xl" style={{ aspectRatio: `${data.map.w} / ${data.map.h}`, boxShadow: 'inset 0 0 0 1px var(--line)' }}>
          <img src={pic!} alt={`Map of ${data.map.marks.length} ${data.map.marks.length === 1 ? 'guest' : 'guests'} on their way, and the business`} className="absolute inset-0 h-full w-full" />
          {data.map.marks.filter((m) => rows.some((r) => r.id === m.id)).map((m) => { const r = data.rows.find((x) => x.id === m.id)!;
            return <button key={m.id} type="button" aria-label={`${r.client}: ${r.arrival.chip || 'on the way'}`} aria-pressed={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}
              className="absolute h-11 w-11 rounded-full" style={{ left: `${(m.x / data.map!.w) * 100}%`, top: `${((m.y - 14) / data.map!.h) * 100}%`, transform: 'translate(-50%, -50%)', outline: open === m.id ? '3px solid var(--accent)' : 'none', outlineOffset: -4 }} />; })}
        </div>
        : <Empty>{picFailed ? 'The map isn’t available right now. Here’s the list.' : 'Drawing the map…'}</Empty>)}
      {view === 'map' && sel && canMap && <ul className="space-y-2">{row(sel)}</ul>}
      {(view === 'list' || !canMap) && (data ? rows.length ? <ul className="space-y-2">{rows.map(row)}</ul> : <Empty>{filter === 'all' && !who && !where ? 'No more visits today.' : 'No one matches this right now.'}</Empty> : <Empty>Loading…</Empty>)}
      {data && !data.map && view === 'map' && <Empty>{!sharingAny ? 'No one is sharing their trip right now.' : sharingAway ? 'The map needs your business’s address to draw where guests are.' : 'Everyone sharing their trip is at the door.'}</Empty>}
    </section>);
}

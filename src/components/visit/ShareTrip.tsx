'use client';
// src/components/visit/ShareTrip.tsx — "Share my trip" on the guest's visit link (lib/trip, lib/trip-server; the visit
// link brief, parts 4, 5 and 10). Theirs to start and stop:
//   - share their phone's location for a while: when they'll get here by road, how long and how far, early, on time or
//     late against their booked time, how fresh the last update is, and the route on a map picture they can open or close
//   - or tell us instead, with no location: about when they'll arrive, where they are in their own words, or a spot they
//     mark on the map (routed from there)
// Said up front: who sees it, why, and when it ends (check-in, canceled, stopped, or a set time at the latest); that it
// updates only while the page is open. No travel time, distance or place is ever shown that the map service didn't give.
import React, { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { Minus, Plus } from 'lucide-react';
import { wallDate } from '@/lib/tenant-time';
import { VisitButton } from '@/components/booking/VisitShell';
import { PubIcon, PubPill, PubRule } from '@/components/teach/Teach';
import { agoWords, distanceWords, durationWords, PICK, SEND_EVERY_MS, tripEndsAt, tripStateOf, type TripSummary } from '@/lib/trip';

type Ids = { tenantId: string; token: string; appointmentId: string };
type Phase = 'idle' | 'asking' | 'denied' | 'unsupported' | 'nofix' | 'lost';
const MINUTES = [5, 10, 15, 20, 30, 45];

export function ShareTrip({ ids, summary, startTime, zone, studio, who, nudge, active, onMiles }: {
  ids: Ids;
  /** The trip as their visit link last read it (any of their devices). */
  summary: TripSummary | null;
  /** Their booked time (sharing ends an hour after it at the latest). */
  startTime?: string | null;
  zone?: string | null;
  studio: string;
  /** Their provider's first name. */
  who: string;
  /** They just said they're on their way: a nudge, never sharing on its own. */
  nudge?: boolean;
  /** False once they're here or asked to choose a new time: sharing stops. */
  active: boolean;
  /** Miles by road, for "you look a way off, check in anyway?". */
  onMiles?: (miles: number | null) => void;
}) {
  const at = (v: any) => wallDate(new Date(v), zone || undefined);
  const [mine, setMine] = useState<TripSummary | null>(null); const [map, setMap] = useState<{ e: number; k: string } | null>(null);
  const [place, setPlace] = useState<{ name: string; address: string | null } | null>(null);
  const [phase, setPhase] = useState<Phase>('idle'); const [watching, setWatching] = useState(false);
  const [mapOpen, setMapOpen] = useState(false); const [tell, setTell] = useState(false); const [mins, setMins] = useState<number | null>(null);
  const [landmark, setLandmark] = useState(''); const [zoom, setZoom] = useState(PICK.zoom); const [pickOpen, setPickOpen] = useState(false); const [pickOk, setPickOk] = useState(true);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [now, setNow] = useState(() => Date.now());
  const watchRef = useRef<number | null>(null); const lastSent = useRef(0);
  // This phone's sharing session: a code made when it starts; readings answered after a stop (or for an older session) are ignored.
  const session = useRef<{ code: string; sent: boolean } | null>(null);

  const trip = mine && (!summary || Date.parse(mine.at) >= Date.parse(summary.at)) ? mine : summary;
  const state = tripStateOf(trip, now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(t); }, []);
  useEffect(() => { onMiles?.(trip?.distanceM != null && state === 'live' ? trip.distanceM / 1609.344 : null); }, [trip?.distanceM, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const post = async (body: any, from?: string) => {
    try { const r = await fetch('/api/checkins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ids, trip: body }) });
      const d = await r.json().catch(() => null); if (!r.ok || !d?.ok) return { ok: false, error: String(d?.error || 'That didn’t send. Please try again.') };
      if (from && session.current?.code !== from) return { ok: true, stale: true };   // (an answer for a session that has since stopped)
      if (d.trip !== undefined) setMine(d.trip); if (d.map !== undefined) setMap(d.map); if (d.place) setPlace(d.place); return d;
    } catch { return { ok: false, lost: true, error: 'Connection lost. Trying again…' }; }
  };
  const clearWatch = () => { if (watchRef.current !== null && typeof navigator !== 'undefined') navigator.geolocation?.clearWatch(watchRef.current); watchRef.current = null; setWatching(false); };
  const stop = async (send = true) => { const code = session.current?.code || null; session.current = null; clearWatch(); setPhase('idle'); setMapOpen(false); setMap(null);
    if (send) { setBusy(true); await post({ stop: true, share: code }); setBusy(false); } };
  const newCode = () => { const b = new Uint8Array(12); (globalThis.crypto || (window as any).crypto).getRandomValues(b); return Array.from(b, (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[x % 64]).join(''); };
  const start = () => {
    setErr(null); setTell(false);
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setPhase('unsupported'); return; }
    const mineNow = { code: newCode(), sent: false }; session.current = mineNow;
    setPhase('asking'); setWatching(true); lastSent.current = 0;
    watchRef.current = navigator.geolocation.watchPosition(async (pos) => {
      if (session.current !== mineNow || Date.now() - lastSent.current < SEND_EVERY_MS) return; lastSent.current = Date.now();
      const first = !mineNow.sent;
      const d: any = await post({ lat: pos.coords.latitude, lng: pos.coords.longitude, share: mineNow.code, ...(first ? { start: true } : {}) }, mineNow.code);
      if (d?.stale) return;
      if (d?.lost) { setPhase('lost'); return; }
      setPhase('idle');
      if (!d?.ok) { if (first) lastSent.current = 0; setErr(d?.error || null); return; }
      mineNow.sent = true;
      if (d.ended || d.trip?.status === 'ended') { session.current = null; clearWatch(); }
    }, (e) => {
      if (e.code === 1) { clearWatch(); setPhase('denied'); return; }
      setPhase('nofix');
    }, { enableHighAccuracy: true, maximumAge: 20000, timeout: 30000 });
  };
  // Over (they're here, or asked to choose a new time): sharing stops, and the spot goes with it.
  useEffect(() => { if (!active && watchRef.current !== null) stop(true); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearWatch(), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The server says it ended (they checked in at the desk, it ran out): stop watching.
  useEffect(() => { if (state === 'ended' && watchRef.current !== null) clearWatch(); }, [state]);

  const sendTold = async () => { if (mins === null && !landmark.trim()) { setErr('Pick about when you’ll arrive, or say where you are.'); return; }
    const code = session.current?.code || null; session.current = null;   // (a session still starting is closed with it)
    setBusy(true); setErr(null); clearWatch(); const d: any = await post({ told: { minutes: mins, landmark: landmark.trim() || null }, share: code }); setBusy(false);
    if (!d?.ok) { setErr(d?.error || null); return; } setTell(false); setPickOpen(false); };
  const sendPick = async (ev: React.MouseEvent<HTMLImageElement>) => {
    const r = ev.currentTarget.getBoundingClientRect(); const x = ((ev.clientX - r.left) / r.width) * PICK.w, y = ((ev.clientY - r.top) / r.height) * PICK.h;
    const code = session.current?.code || null; session.current = null;
    setBusy(true); setErr(null); clearWatch(); const d: any = await post({ pick: { x: Math.round(x), y: Math.round(y), z: zoom }, landmark: landmark.trim() || undefined, share: code }); setBusy(false);
    if (!d?.ok) { setErr(d?.error || null); return; } setTell(false); setPickOpen(false); };

  if (!active && state !== 'live' && state !== 'told') return null;
  const t = (v: any) => format(at(v), 'h:mm a');
  // (Said as it is: everyone on the team who can see the visit can see the trip.)
  const sees = `The team at ${studio || 'the business'}`;
  const until = trip?.endsAt && state !== 'ended' ? t(trip.endsAt) : startTime && Number.isFinite(Date.parse(startTime)) ? t(tripEndsAt(Date.parse(startTime), now)) : null;
  const arriving = trip?.arriving ? (trip.arriving.kind === 'early' ? <PubPill icon="clock" tone="good">About {trip.arriving.minutes} minutes early</PubPill>
    : trip.arriving.kind === 'on_time' ? <PubPill icon="clock" tone="good">On time</PubPill> : <PubPill icon="hourglass" tone="warn">About {trip.arriving.minutes} minutes late</PubPill>) : null;
  const facts = (x: TripSummary) => { const d = durationWords(x.durationS), m = distanceWords(x.distanceM);
    return d || m ? <div className="flex flex-wrap gap-2">{d && <PubPill icon="clock" tone="soft">{d}</PubPill>}{m && <PubPill icon="trip" tone="soft">{m}</PubPill>}</div> : null; };
  const mapSrc = map ? `/api/trip-map?t=${encodeURIComponent(ids.tenantId)}&a=${encodeURIComponent(ids.appointmentId)}&e=${map.e}&k=${encodeURIComponent(map.k)}&v=${encodeURIComponent(trip?.at || '')}` : null;
  const quietBtn = 'inline-flex min-h-11 items-center justify-center text-[14px] underline underline-offset-2';

  const privacy = (
    <div className="space-y-2.5 rounded-2xl p-3.5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      <PubRule icon="person" tone="soft" title="Who sees it">{sees}, to get ready for you.</PubRule>
            <PubRule icon="shield" tone="soft" title="When it ends">When you check in, cancel or stop it{until ? `, and by ${until} at the latest` : ''}. It updates only while this page is open; your phone may pause it in the background.</PubRule>
    </div>);

  const tellForm = (
    <div className="space-y-3">
      <p className="text-[14px] font-semibold">About when will you get here?</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="About when you’ll arrive">
        {MINUTES.map((m) => <button key={m} type="button" role="radio" aria-checked={mins === m} onClick={() => setMins(mins === m ? null : m)} className="v-pill pub-press min-h-11" style={mins === m ? { boxShadow: 'inset 0 0 0 2px var(--accent-text, var(--accent))' } : undefined}>In {m} minutes</button>)}
      </div>
      <label className="block space-y-1.5"><span className="text-[14px] font-semibold">Where are you? <span style={{ color: 'var(--muted)', fontWeight: 400 }}>Optional</span></span>
        <input value={landmark} onChange={(e) => setLandmark(e.target.value.slice(0, 120))} placeholder="Like: just passed the bridge" className="v-field h-12 w-full" /></label>
      <VisitButton disabled={busy} onClick={sendTold}>{busy ? 'Sending…' : 'Send'}</VisitButton>
      {!pickOpen ? <button type="button" className={quietBtn} style={{ color: 'var(--muted)' }} onClick={() => { setPickOpen(true); setPickOk(true); }}>Or mark where you are on a map</button>
        : <div className="space-y-2">
          <p className="text-[14px]">Tap where you are. Zoom out if you can’t see it.</p>
          {pickOk ? <img src={`/api/trip-map?t=${encodeURIComponent(ids.tenantId)}&a=${encodeURIComponent(ids.appointmentId)}&ck=${encodeURIComponent(ids.token)}&pick=1&z=${zoom}`} alt={`Map around ${studio || 'the business'}. Tap where you are.`}
            onClick={busy ? undefined : sendPick} onError={() => setPickOk(false)} className="w-full cursor-crosshair rounded-2xl" style={{ aspectRatio: `${PICK.w} / ${PICK.h}`, boxShadow: 'inset 0 0 0 1px var(--line)' }} />
            : <p className="text-[14px]" style={{ color: 'var(--muted)' }}>The map isn’t available right now. Tell us when you’ll arrive instead.</p>}
          {pickOk && <div className="flex gap-2">
            <button type="button" aria-label="Zoom out" disabled={zoom <= PICK.min} onClick={() => setZoom(zoom - 1)} className="v-pill pub-press inline-flex h-11 w-11 items-center justify-center"><Minus className="h-4 w-4" /></button>
            <button type="button" aria-label="Zoom in" disabled={zoom >= PICK.max} onClick={() => setZoom(zoom + 1)} className="v-pill pub-press inline-flex h-11 w-11 items-center justify-center"><Plus className="h-4 w-4" /></button></div>}
        </div>}
    </div>);

  return (
    <section className="pub-card space-y-4 p-5" aria-live="polite" aria-label="Share my trip">
      <div className="flex items-center gap-3"><PubIcon name="trip" tone="accent" size={36} motion={state === 'live'} /><p className="text-[15.5px] font-semibold">Share my trip</p></div>

      {(state === 'live' || state === 'stale') && trip && (trip.etaAt ? <div className="space-y-2.5">
          <p className="text-[22px] font-semibold leading-tight">Arriving about {t(trip.etaAt)}</p>
          {arriving}{facts(trip)}
        </div>
        : <p className="text-[14.5px]">Sharing your location. Travel time isn’t available right now, but we can see you’re on your way.</p>)}
      {state === 'live' && trip && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Updated {agoWords(Date.parse(trip.at), now)}{place ? `, to ${place.name}${place.address ? `, ${place.address}` : ''}` : ''}.</p>}
      {state === 'stale' && trip && <PubRule icon="hourglass" tone="warn" title={`Last update ${agoWords(Date.parse(trip.at), now)}`}>{watching ? 'Keep this page open so it can update.' : 'Sharing paused. Tap Share my location again to pick it up.'}</PubRule>}
      {phase === 'lost' && <PubRule icon="info" tone="warn" title="Connection lost">Trying again. What you see is from the last update.</PubRule>}
      {phase === 'nofix' && <PubRule icon="info" tone="warn" title="Can’t find your location right now">Trying again. You can also tell us when you’ll arrive instead.</PubRule>}
      {(state === 'live' || state === 'stale') && mapSrc && <div className="space-y-2">
        <button type="button" className="v-pill pub-press min-h-11" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)}>{mapOpen ? 'Hide the map' : 'Show the map'}</button>
        {mapOpen && <img src={mapSrc} alt={`Your route to ${place?.name || 'us'}`} className="teach-fade w-full rounded-2xl" style={{ aspectRatio: '600 / 360', boxShadow: 'inset 0 0 0 1px var(--line)' }} onError={() => setMap(null)} />}
      </div>}

      {state === 'told' && trip && <div className="space-y-2.5">
        <p className="text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>{trip.source === 'pin' ? 'From the spot you marked' : 'What you told us'}</p>
        {trip.etaAt ? <p className="text-[22px] font-semibold leading-tight">Arriving about {t(trip.etaAt)}</p> : null}
        {arriving}{trip.source === 'pin' && facts(trip)}
        {trip.landmark && <PubPill icon="pin" tone="soft">{trip.landmark}</PubPill>}
      </div>}

      {phase === 'asking' && <PubRule icon="trip" tone="accent" title="Waiting for your phone">Allow location when your phone asks.</PubRule>}
      {phase === 'denied' && <PubRule icon="info" tone="warn" title="Location is off for this page">You can turn it on in your browser’s settings, or tell us when you’ll arrive instead.</PubRule>}
      {phase === 'unsupported' && <PubRule icon="info" tone="warn" title="This phone can’t share location here">Tell us when you’ll arrive instead.</PubRule>}
      {state === 'ended' && trip && <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{trip.endedWhy === 'expired' || trip.status !== 'ended' ? 'Sharing ended on its own.' : 'You stopped sharing.'}</p>}

      {(state === 'off' || state === 'ended') && !watching && <>
        <p className="text-[14.5px]">{nudge ? 'On your way? ' : ''}Let us see when you’ll get here. Share your location for a while, or just tell us.</p>
        {privacy}
      </>}

      {tell ? tellForm : <div className="space-y-2.5">
        {state !== 'live' && !watching && active && <VisitButton onClick={start}>{state === 'told' ? 'Share my location instead' : state === 'stale' ? 'Share my location again' : 'Share my location'}</VisitButton>}
        {active && <VisitButton quiet onClick={() => { setTell(true); setErr(null); }}>{state === 'told' ? 'Change what I told you' : 'Tell you instead'}</VisitButton>}
        {(state === 'live' || state === 'stale' || state === 'told' || watching) && <button type="button" disabled={busy} className={quietBtn + ' w-full'} style={{ color: 'var(--muted)' }} onClick={() => stop(true)}>{state === 'told' ? 'Clear it' : 'Stop sharing'}</button>}
        {(state === 'live' || state === 'stale') && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{sees} can see this{until ? ` until you check in, or ${until}` : ''}.</p>}
      </div>}
      {tell && <button type="button" className={quietBtn} style={{ color: 'var(--muted)' }} onClick={() => setTell(false)}>Never mind</button>}
      {err && <p className="text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{err}</p>}
    </section>);
}

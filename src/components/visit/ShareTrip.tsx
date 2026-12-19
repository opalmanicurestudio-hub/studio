'use client';
// src/components/visit/ShareTrip.tsx — "Share my trip" on the guest's visit link (lib/trip, lib/trip-server; the visit
// link brief, parts 4, 5 and 10). Theirs to start and stop:
//   - share their phone's location for a while: when they'll get here by road, how long and how far, early, on time or
//     late against their booked time, how fresh the last update is, and the route on a map picture they can open or close
//   - or tell us instead, with no location: about when they'll arrive, where they are in their own words, or a spot they
//     mark on the map (routed from there)
// Three choices, said plainly (the navigation and arrival brief, part 3): just that they're on their way (no location;
// they can tell us about when), only their arrival time (their phone works it out on the server, and the team sees the
// time, never where they are or how far), or their live trip on a map. Said up front: who sees it, why, and when it ends
// (check-in, canceled, stopped, or a set time at the latest); that it updates while the page is open, with the screen
// kept awake. Back on the page after a while away (a maps app, a call, a reload, the link opened again), the same session
// picks up again by itself until it ends; meanwhile the team keeps the last arrival time, said with how old it is (a phone
// freezes a web page that isn't on screen, so nothing can be sent from it then). No travel time, distance or
// place is ever shown that the map service didn't give; traffic only when it says so.
import React, { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { Minus, Plus } from 'lucide-react';
import { wallDate } from '@/lib/tenant-time';
import { VisitButton } from '@/components/booking/VisitShell';
import { PubIcon, PubPill, PubRule } from '@/components/teach/Teach';
import { agoWords, distanceWords, durationWords, PICK, SEND_EVERY_MS, tripEndsAt, tripStateOf, type TripSummary } from '@/lib/trip';

type Ids = { tenantId: string; token: string; appointmentId: string };
type Phase = 'idle' | 'asking' | 'denied' | 'unsupported' | 'nofix' | 'lost';
type Choice = 'none' | 'eta' | 'live';
/** This phone's sharing session for a visit, kept on the phone until it ends, so sharing picks up again by itself when
 *  the page is open again (a reload, the link opened again). */
const SESSION_KEY = (id: string) => `cf_trip_${id}`;
const KEEP_HOURS = 12;   // (a saved session older than this is cleared from the phone, whatever visit it was for)
const MINUTES = [5, 10, 15, 20, 30, 45];

export function ShareTrip({ ids, summary, startTime, zone, studio, who, nudge, active, onMiles, onNear, onWay, sayOnWay, held }: {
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
  /** Since when their phone has been at the business (lib/zones), for the page's welcome. Their own, even when the team
   *  only sees their arrival time. */
  onNear?: (at: string | null) => void;
  /** Whether the business already knows they're on their way, and how to tell it (choosing "Just that I'm on my way"). */
  onWay?: boolean; sayOnWay?: () => Promise<boolean>;
  /** The business's address setting is holding the place back for now (lib/address-privacy): when it opens ("2 hours
   *  before your visit"). Sharing where they are, or marking a spot on its map, waits till then; telling us when doesn't. */
  held?: string | null;
}) {
  const at = (v: any) => wallDate(new Date(v), zone || undefined);
  const [mine, setMine] = useState<TripSummary | null>(null); const [map, setMap] = useState<{ e: number; k: string } | null>(null);
  const [place, setPlace] = useState<{ name: string; address: string | null } | null>(null);
  const [phase, setPhase] = useState<Phase>('idle'); const [watching, setWatching] = useState(false);
  const [mapOpen, setMapOpen] = useState(false); const [tell, setTell] = useState(false); const [mins, setMins] = useState<number | null>(null);
  const [landmark, setLandmark] = useState(''); const [zoom, setZoom] = useState(PICK.zoom); const [pickOpen, setPickOpen] = useState(false); const [pickOk, setPickOk] = useState(true);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [now, setNow] = useState(() => Date.now());
  const [choice, setChoice] = useState<Choice | null>(null); const [elsewhere, setElsewhere] = useState(false);
  const watchRef = useRef<number | null>(null); const lastSent = useRef(0); const pollRef = useRef<any>(null);
  // This phone's sharing session: a code made when it starts; readings answered after a stop (or for an older session) are ignored.
  const session = useRef<{ code: string; sent: boolean; etaOnly: boolean } | null>(null);
  // (The screen kept awake while sharing and on screen, where the phone allows it.)
  // (Asked for once at a time; a lock that arrives after sharing stopped is let go at once.)
  const awake = useRef<any>(null); const awaking = useRef(false);
  const keepAwake = async () => {
    if (awake.current || awaking.current || typeof document === 'undefined' || document.visibilityState !== 'visible' || !(navigator as any).wakeLock) return;
    awaking.current = true;
    try { const l = await (navigator as any).wakeLock.request('screen');
      if (!session.current) { l?.release?.(); return; }
      awake.current = l; l?.addEventListener?.('release', () => { if (awake.current === l) awake.current = null; });
    } catch { /* not on this phone */ } finally { awaking.current = false; }
  };
  const letSleep = () => { try { awake.current?.release?.(); } catch { /* fine */ } awake.current = null; };

  const trip = mine && (!summary || Date.parse(mine.at) >= Date.parse(summary.at)) ? mine : summary;
  const state = tripStateOf(trip, now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(t); }, []);
  useEffect(() => { onMiles?.(trip?.distanceM != null && state === 'live' ? trip.distanceM / 1609.344 : null); }, [trip?.distanceM, state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onNear?.(trip?.status === 'sharing' && trip?.source === 'device' && trip?.nearAt ? trip.nearAt : null); }, [trip?.nearAt, trip?.status, trip?.source]); // eslint-disable-line react-hooks/exhaustive-deps

  const post = async (body: any, from?: string) => {
    try { const r = await fetch('/api/checkins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ids, trip: body }) });
      const d = await r.json().catch(() => null); if (!r.ok || !d?.ok) return { ok: false, error: String(d?.error || 'That didn’t send. Please try again.') };
      if (from && session.current?.code !== from) return { ok: true, stale: true };   // (an answer for a session that has since stopped)
      if (d.trip !== undefined) setMine(d.trip); if (d.map !== undefined) setMap(d.map); if (d.place) setPlace(d.place); return d;
    } catch { return { ok: false, lost: true, error: 'Connection lost. Trying again…' }; }
  };
  // (Stopping the watch also stops the regular reading and lets the screen sleep.)
  const clearWatch = () => { if (watchRef.current !== null && typeof navigator !== 'undefined') navigator.geolocation?.clearWatch(watchRef.current); watchRef.current = null;
    if (pollRef.current) clearInterval(pollRef.current); pollRef.current = null; setWatching(false); letSleep(); };
  const kept = (): { code: string; etaOnly: boolean } | null => { try { const v = JSON.parse(localStorage.getItem(SESSION_KEY(ids.appointmentId)) || 'null'); return v && typeof v.code === 'string' ? { code: v.code, etaOnly: v.etaOnly === true } : null; } catch { return null; } };
  const forgetSession = () => { try { localStorage.removeItem(SESSION_KEY(ids.appointmentId)); } catch { /* fine */ } letSleep(); };
  const stop = async (send = true) => { const code = session.current?.code || kept()?.code || null; session.current = null; forgetSession(); clearWatch(); setPhase('idle'); setMapOpen(false); setMap(null);
    if (send) { setBusy(true); await post({ stop: true, share: code }); setBusy(false); } };
  const newCode = () => { const b = new Uint8Array(12); (globalThis.crypto || (window as any).crypto).getRandomValues(b); return Array.from(b, (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[x % 64]).join(''); };
  /** Starts sharing (only the arrival time, or the live trip), or picks this phone's session up again after a while away. */
  const start = (etaOnly: boolean, again?: { code: string }, takeover = false) => {
    setErr(null); setTell(false);
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setPhase('unsupported'); return; }
    if (watchRef.current !== null) clearWatch();
    const mineNow = { code: again?.code || newCode(), sent: !!again, etaOnly }; session.current = mineNow;
    try { localStorage.setItem(SESSION_KEY(ids.appointmentId), JSON.stringify({ code: mineNow.code, etaOnly, t: Date.now() })); } catch { /* only while this page is open */ }
    setPhase(again ? 'idle' : 'asking'); setWatching(true); lastSent.current = 0; void keepAwake();
    const onPos = async (pos: GeolocationPosition) => {
      if (session.current !== mineNow || Date.now() - lastSent.current < SEND_EVERY_MS) return; lastSent.current = Date.now();
      const first = !mineNow.sent;
      const d: any = await post({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null, share: mineNow.code, ...(first ? { start: true, etaOnly, ...(takeover ? { takeover: true } : {}) } : {}) }, mineNow.code);
      if (d?.stale) return;
      if (d?.lost) { setPhase('lost'); return; }
      setPhase('idle');
      if (!d?.ok) { if (first) lastSent.current = 0; setErr(d?.error || null); return; }
      mineNow.sent = true;
      if (d.ended || d.trip?.status === 'ended') { session.current = null; forgetSession(); clearWatch(); }
    };
    const onErr = (e: GeolocationPositionError) => {
      if (session.current !== mineNow) return;
      // (Location turned off: sharing ends here, and if anything was shared the business is told it ended.)
      if (e.code === 1) { const code = mineNow.sent ? mineNow.code : null; session.current = null; forgetSession(); clearWatch(); setPhase('denied'); if (code) void post({ stop: true, share: code }); return; }
      setPhase('nofix');
    };
    watchRef.current = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 20000, timeout: 30000 });
    // (A phone that has stopped moving, parked say, may not offer a new reading by itself: one is asked for regularly,
    // so staying in the arrival circle still counts.)
    pollRef.current = setInterval(() => { if (session.current === mineNow && document.visibilityState === 'visible') navigator.geolocation.getCurrentPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 }); }, SEND_EVERY_MS);
  };
  // Over (they're here, or asked to choose a new time): sharing stops, and the spot goes with it.
  useEffect(() => { if (!active && watchRef.current !== null) stop(true); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { session.current = null; clearWatch(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // (Saved sessions left on this phone from visits whose page wasn't opened again are cleared after a while.)
  useEffect(() => { try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i) || ''; if (!k.startsWith('cf_trip_')) continue;
    const v = JSON.parse(localStorage.getItem(k) || 'null'); if (!v || !(Number(v.t) > Date.now() - KEEP_HOURS * 3600000)) localStorage.removeItem(k); } } catch { /* fine */ } }, []);
  // The server says it ended (they checked in at the desk, it ran out): stop watching.
  useEffect(() => { if (state === 'ended' && watchRef.current !== null) clearWatch(); if (state === 'ended' || state === 'off') forgetSession(); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened again with this phone's session still sharing (a reload, the link opened again): it picks up by itself, the same
  // session, until it ends. (Only this phone's own session, and only while the visit is still on.)
  useEffect(() => {
    if (held || !active || watchRef.current !== null || !(state === 'live' || state === 'stale') || trip?.source !== 'device') return;
    const k = kept(); if (k) start(k.etaOnly, { code: k.code });
  }, [state, trip?.source, ids.appointmentId, active]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sharing from somewhere this page doesn't know: another phone, or the same phone in another app (on an iPhone, the
  // visit added to the Home Screen keeps its own storage, apart from the browser's). One tap shares from here instead;
  // the other one stops (lib/trip-server: a new session takes over).
  useEffect(() => { setElsewhere(active && (state === 'live' || state === 'stale') && trip?.source === 'device' && !watching && !kept()); }, [active, state, trip?.source, watching]); // eslint-disable-line react-hooks/exhaustive-deps
  // Back on screen (from a maps app, a call, a locked phone): a fresh reading straight away, the watch started again where
  // the phone dropped it, and the screen kept awake again.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      const cur = session.current; if (!cur) return;
      start(cur.etaOnly, { code: cur.code });
    };
    document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sendTold = async () => { if (mins === null && !landmark.trim()) { setErr('Pick about when you’ll arrive, or say where you are.'); return; }
    const code = session.current?.code || kept()?.code || null; session.current = null; forgetSession();   // (a session still starting is closed with it)
    setBusy(true); setErr(null); clearWatch(); const d: any = await post({ told: { minutes: mins, landmark: landmark.trim() || null }, share: code }); setBusy(false);
    if (!d?.ok) { setErr(d?.error || null); return; } setTell(false); setPickOpen(false); };
  const sendPick = async (ev: React.MouseEvent<HTMLImageElement>) => {
    const r = ev.currentTarget.getBoundingClientRect(); const x = ((ev.clientX - r.left) / r.width) * PICK.w, y = ((ev.clientY - r.top) / r.height) * PICK.h;
    const code = session.current?.code || kept()?.code || null; session.current = null; forgetSession();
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
      <PubRule icon="person" tone="soft" title="Who sees it">{choice === 'eta' || trip?.shares === 'eta' ? `${sees}, only when you’ll arrive (never where you are), to get ready for you.` : `${sees}, to get ready for you.`}</PubRule>
      <PubRule icon="shield" tone="soft" title="When it ends">When you check in, cancel or stop it{until ? `, and by ${until} at the latest` : ''}. It updates while this page is open, and keeps your screen on. Your phone pauses it while you’re in another app; it picks up again by itself when you come back here.</PubRule>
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
      {held ? null : !pickOpen ? <button type="button" className={quietBtn} style={{ color: 'var(--muted)' }} onClick={() => { setPickOpen(true); setPickOk(true); }}>Or mark where you are on a map</button>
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

  // Choosing is only choosing ("Just that I'm on my way" takes off a spot they marked); telling the business they're on
  // their way is its own button, so reading the choices hours early never sends anything.
  const pick = async (c: Choice) => { setChoice(c); setErr(null); if (c === 'none' && state === 'told' && trip?.source === 'pin') await stop(true); };
  const tellOnWay = async () => { if (!sayOnWay) return; setBusy(true); const ok = await sayOnWay(); setBusy(false); if (!ok) setErr('That didn’t send. Please try again.'); };
  const etaMode = trip?.shares === 'eta';
  const sharingNow = state === 'live' || state === 'stale';
  const traffic = sharingNow && trip && Number(trip.trafficS) >= 120 ? Math.round(Number(trip.trafficS) / 60) : 0;
  const CHOICES: { id: Choice; title: string; sub: string }[] = [
    { id: 'none', title: 'Just that I’m on my way', sub: onWay ? 'No location. They know you’re on your way; tell them about when, if you like.' : 'No location. Let them know you’re on your way when you leave.' },
    { id: 'eta', title: 'My arrival time only', sub: `Your phone works out when you’ll get here. ${studio || 'They'} ${studio ? 'sees' : 'see'} the time, not where you are.` },
    { id: 'live', title: 'My live trip', sub: `${studio || 'They'} ${studio ? 'sees' : 'see'} you on a map, how far you are and when you’ll get here.` },
  ];
  return (
    <section className="pub-card space-y-4 p-5" aria-live="polite" aria-label="Share my trip">
      <div className="flex items-center gap-3"><PubIcon name="trip" tone="accent" size={36} motion={state === 'live'} /><p className="text-[15.5px] font-semibold">{sharingNow ? (etaMode ? 'Sharing your arrival time' : 'Sharing your trip') : 'Share my trip'}</p></div>

      {sharingNow && trip && (trip.etaAt ? <div className="space-y-2.5">
          <p className="text-[22px] font-semibold leading-tight">Arriving about {t(trip.etaAt)}</p>
          {arriving}{facts(trip)}
          {traffic > 0 && <PubPill icon="hourglass" tone="warn">About {traffic} {traffic === 1 ? 'minute' : 'minutes'} of traffic</PubPill>}
        </div>
        : <p className="text-[14.5px]">{etaMode ? 'Sharing your arrival time.' : 'Sharing your location.'} Travel time isn’t available right now, but {studio || 'they'} can see you’re on your way.</p>)}
      {state === 'live' && trip && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Updated {agoWords(Date.parse(trip.at), now)}{place ? `, to ${place.name}${place.address ? `, ${place.address}` : ''}` : ''}.{etaMode ? ` ${studio || 'They'} ${studio ? 'sees' : 'see'} when you’ll arrive, not where you are.` : ''}</p>}
      {state === 'stale' && trip && <PubRule icon="hourglass" tone="warn" title={`Last update ${agoWords(Date.parse(trip.at), now)}`}>{watching ? 'Keep this page open so it can update. It picks up again by itself when you come back to it.' : 'Location update unavailable from this page. It picks up again when the page is open on the phone that’s sharing.'}</PubRule>}
      {elsewhere && <div className="space-y-2">
        {state === 'live' && <PubRule icon="trip" tone="soft" title="Shared from another phone or app">To share from here instead, tap below. The other one stops.</PubRule>}
        <VisitButton disabled={busy} onClick={() => { setElsewhere(false); start(trip?.shares === 'eta', undefined, true); }}>Share from here</VisitButton>
      </div>}
      {phase === 'lost' && <PubRule icon="info" tone="warn" title="Connection lost">Trying again. What you see is from the last update.</PubRule>}
      {phase === 'nofix' && <PubRule icon="info" tone="warn" title="Can’t find your location right now">Trying again. You can also tell us when you’ll arrive instead.</PubRule>}
      {sharingNow && mapSrc && <div className="space-y-2">
        <button type="button" className="v-pill pub-press min-h-11" aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)}>{mapOpen ? 'Hide the map' : 'Show the map'}</button>
        {mapOpen && <img src={mapSrc} alt={`Your route to ${place?.name || 'us'}`} className="teach-fade w-full rounded-2xl" style={{ aspectRatio: '600 / 360', boxShadow: 'inset 0 0 0 1px var(--line)' }} onError={() => setMap(null)} />}
        {mapOpen && etaMode && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Only you see this map.</p>}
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

      {(state === 'off' || state === 'ended' || state === 'told') && !watching && active && !tell && <>
        <p className="text-[14.5px]">{nudge ? 'On your way? ' : ''}What should {studio || 'they'} see while you’re coming?</p>
        <div role="radiogroup" aria-label="What to share" className="space-y-2">
          {CHOICES.filter((c) => !held || c.id === 'none').map((c) => <button key={c.id} type="button" role="radio" aria-checked={choice === c.id} onClick={() => pick(c.id)}
            className="v-pill pub-press flex w-full min-h-[56px] flex-col items-start justify-center gap-0.5 rounded-2xl px-4 py-2.5 text-left"
            style={{ borderRadius: 16, ...(choice === c.id ? { boxShadow: 'inset 0 0 0 2px var(--accent-text, var(--accent))', background: 'var(--card)', color: 'var(--ink)' } : {}) }}>
            <span className="text-[15px] font-semibold">{c.title}</span><span className="text-[13.5px] font-normal" style={{ color: 'var(--muted)' }}>{c.sub}</span></button>)}
        </div>
        {held && <PubRule icon="clock" tone="soft" title={`Sharing your trip opens ${held}`}>Until then, you can let them know you’re on your way, and about when.</PubRule>}
        {!held && choice === 'eta' && <VisitButton onClick={() => start(true)}>Share my arrival time</VisitButton>}
        {!held && choice === 'live' && <VisitButton onClick={() => start(false)}>Share my live trip</VisitButton>}
        {choice === 'none' && !onWay && sayOnWay && <VisitButton disabled={busy} onClick={tellOnWay}>{busy ? 'Sending…' : 'Let them know I’m on my way'}</VisitButton>}
        {choice === 'none' && <VisitButton quiet onClick={() => { setTell(true); setErr(null); }}>{state === 'told' ? 'Change what I told you' : 'Tell them about when (optional)'}</VisitButton>}
        {choice && choice !== 'none' && privacy}
      </>}

      {tell ? tellForm : <div className="space-y-2.5">
        {(sharingNow || state === 'told' || watching) && <button type="button" disabled={busy} className={quietBtn + ' w-full'} style={{ color: 'var(--muted)' }} onClick={() => stop(true)}>{state === 'told' ? 'Clear it' : 'Stop sharing'}</button>}
        {sharingNow && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{etaMode ? `${sees} can see when you’ll arrive` : `${sees} can see this`}{until ? ` until you check in, or ${until}` : ''}.</p>}
      </div>}
      {tell && <button type="button" className={quietBtn} style={{ color: 'var(--muted)' }} onClick={() => setTell(false)}>Never mind</button>}
      {err && <p className="text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{err}</p>}
    </section>);
}

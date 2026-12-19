'use client';
// src/components/visit/Guide.tsx — TURN-BY-TURN DIRECTIONS ON THE VISIT PAGE (the navigation and arrival brief, part 3;
// lib/guide, lib/guide-server). Opened from Directions ("Guide me from this page"), so a guest never has to leave their
// visit page for a maps app, which is when a phone stops a page from updating (and a shared trip goes quiet).
//  - The next turn, big, with how far it is; the one after it when it comes soon after; a close-up picture of the turn.
//  - Said out loud (their phone's own voice), unless they turn it off; when they'll arrive, how long, how far.
//  - Their phone follows the route by itself; off it, it asks for a new one. Near the end: where to park and the way in.
//  - There: "You're here", with I'm here (or who to tell).
// Their location stays on their phone and goes to the server only to find the route; the business sees nothing from
// directions (sharing their trip is its own choice). The screen stays on while it's open.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { X } from 'lucide-react';
import { VisitButton } from '@/components/booking/VisitShell';
import { PubIcon, PubPill, PubRule } from '@/components/teach/Teach';
import { arrowOf, bannerFor, isOff, meters, progressAt, snap, trackOf, turnWords, voiceDue, type Arrow, type GuideRoute, type Pt, type Track } from '@/lib/guide';
import { distanceWords, durationWords } from '@/lib/trip';
import { wallDate } from '@/lib/tenant-time';
import type { ResolvedArrival } from '@/lib/arrival-profile';

type Ids = { tenantId: string; token: string; appointmentId: string };
type Phase = 'locating' | 'routing' | 'guiding' | 'arrived' | 'denied' | 'unsupported' | 'error';
type View = { step: number; toTurnM: number; leftM: number; leftS: number; text: string; arrow: Arrow; then: { text: string; arrow: Arrow } | null };
export const VOICE_KEY = 'cf_guide_voice';
/** Said on the tap that opens directions: a phone lets a page speak only once a tap has let it. */
export function primeVoice() {
  try { if (localStorage.getItem(VOICE_KEY) === 'off' || !('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance('Starting directions.'); u.lang = 'en-US'; window.speechSynthesis.speak(u); } catch { /* no voice here */ }
}
/** Near the end (meters): where to park and the way in come up. */
const NEAR_M = 400;
/** Waits between new routes while they stay off the route: a new route that didn't help waits longer before the next. */
const REROUTE_GAPS = [6500, 15000, 30000, 60000];

export function Guide({ ids, studio, zone, arrival, selfCheckIn, deskWords, onHere, onClose }: {
  ids: Ids; studio: string; zone?: string | null;
  /** The location's Getting here (parking, entrance, inside), for the last stretch and the arrival. */
  arrival: ResolvedArrival | null;
  /** They can check themselves in from the page; otherwise deskWords says who to tell. */
  selfCheckIn: boolean; deskWords: string;
  onHere?: () => Promise<any> | void; onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('locating'); const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null); const [route, setRoute] = useState<GuideRoute | null>(null);
  const [voice, setVoice] = useState(true); const [listOpen, setListOpen] = useState(false); const [picOk, setPicOk] = useState(true);
  const [busy, setBusy] = useState(false); const [finding, setFinding] = useState(false);
  const routeRef = useRef<GuideRoute | null>(null); const trackRef = useRef<Track | null>(null); const segRef = useRef<number | null>(null);
  const offCount = useRef(0); const said = useRef<Set<string>>(new Set()); const lastSaid = useRef(''); const voiceRef = useRef(true);
  const fetching = useRef(false); const lastAsk = useRef(0); const watchId = useRef<number | null>(null); const done = useRef(false);
  const tries = useRef(0); const onCount = useRef(0); const askedAt = useRef<Pt | null>(null); const noMore = useRef(false);
  const awake = useRef<any>(null); const awaking = useRef(false); const box = useRef<HTMLDivElement | null>(null); const closeBtn = useRef<HTMLButtonElement | null>(null);
  const closer = useRef(onClose); closer.current = onClose;

  // Their phone's own voice. (Turned on or off, it's remembered on this phone.)
  useEffect(() => { try { const v = localStorage.getItem(VOICE_KEY); if (v === 'off') { setVoice(false); voiceRef.current = false; } } catch { /* fine */ } }, []);
  const speak = (text: string) => {
    lastSaid.current = text;
    if (!voiceRef.current || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    // (Queued after anything still being said, never cutting it off.)
    try { const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; window.speechSynthesis.speak(u); } catch { /* no voice here */ }
  };
  const toggleVoice = () => { const v = !voice; setVoice(v); voiceRef.current = v; try { localStorage.setItem(VOICE_KEY, v ? 'on' : 'off'); } catch { /* fine */ } if (!v) try { window.speechSynthesis?.cancel(); } catch { /* fine */ } };

  // (Asked for once at a time; a lock that arrives after directions closed is let go at once.)
  const keepAwake = async () => {
    if (awake.current || awaking.current || document.visibilityState !== 'visible' || !(navigator as any).wakeLock) return;
    awaking.current = true;
    try { const l = await (navigator as any).wakeLock.request('screen'); if (done.current) { l?.release?.(); return; } awake.current = l; l?.addEventListener?.('release', () => { if (awake.current === l) awake.current = null; }); }
    catch { /* not on this phone */ } finally { awaking.current = false; }
  };
  const letSleep = () => { try { awake.current?.release?.(); } catch { /* fine */ } awake.current = null; };
  const stopWatch = () => { if (watchId.current !== null) try { navigator.geolocation.clearWatch(watchId.current); } catch { /* fine */ } watchId.current = null; };

  const arrive = () => {
    if (done.current) return; done.current = true; stopWatch(); setPhase('arrived');
    if (!/arriv/i.test(lastSaid.current)) speak(`You’ve arrived at ${routeRef.current?.dest.name || studio || 'your destination'}.`);
  };

  /** Where they are on the route, what's next, and anything to say. Off the route twice running: a new route. */
  const follow = (p: Pt, acc: number | null) => {
    const rt = routeRef.current, tk = trackRef.current; if (!rt || !tk || done.current) return;
    const s = snap(tk, p, segRef.current); segRef.current = s.seg;
    // Off twice running: a new route, waiting longer each time one didn't help, and not while they haven't moved since the
    // last one (a car park, a building, a phone that's off the road it sits next to). Back on it for a while: as new.
    if (isOff(s.off, acc) && !(Number(acc) > 60)) {
      offCount.current++; onCount.current = 0;
      const gap = REROUTE_GAPS[Math.min(tries.current, REROUTE_GAPS.length - 1)];
      const moved = !askedAt.current || meters(p, askedAt.current) >= 40;
      if (offCount.current >= 2 && moved && !noMore.current && Date.now() - lastAsk.current >= gap) { tries.current++; void ask(p, true); }
    } else { offCount.current = 0; if (++onCount.current >= 3) tries.current = 0; }
    const pr = progressAt(rt.steps, tk, s.along);
    if ((pr.step >= rt.steps.length - 1 || pr.leftM < 30) && s.off < 80) { setView((v) => v ? { ...v, leftM: 0, leftS: 0 } : v); arrive(); return; }
    const b = bannerFor(rt.steps, pr.step, pr.toTurnM); const turn = rt.steps[pr.step + 1] || null; const after = rt.steps[pr.step + 2] || null;
    // (Said in full, "Turn left onto Elm Street": the map service's banner is often just the road's name. The last one
    // is where they're going, and which side it's on.)
    const side = turn?.modifier === 'left' || turn?.modifier === 'right' ? `, on the ${turn.modifier}` : '';
    const text = turn?.type === 'arrive' ? `${rt.dest.name || studio || 'Your visit'}${side}` : turn?.instruction || b?.text || 'Continue';
    setView({ step: pr.step, toTurnM: pr.toTurnM, leftM: pr.leftM, leftS: pr.leftS, text, arrow: arrowOf(b?.type || turn?.type, b?.modifier ?? turn?.modifier),
      then: turn && after && turn.distanceM <= 1000 ? { text: after.instruction || after.name, arrow: arrowOf(after.type, after.modifier) } : null });
    const line = voiceDue(rt.steps, pr.step, pr.toTurnM, said.current); if (line) speak(line);
  };

  /** The route from here (the server finds it; nothing about where they are is kept). */
  const ask = async (p: Pt, off = false) => {
    if (fetching.current || done.current || noMore.current || Date.now() - lastAsk.current < REROUTE_GAPS[0]) return;
    fetching.current = true; lastAsk.current = Date.now(); askedAt.current = p; if (off) setFinding(true); else setPhase('routing');
    try {
      const r = await fetch('/api/checkins', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ids, guide: { lat: p.lat, lng: p.lng } }) });
      const d: any = await r.json().catch(() => null);
      // (Asked too often this hour: no more new routes; the one they have stays, and their maps app is there.)
      if (!r.ok || !d?.ok || !d.route) { setErr(String(d?.error || 'Directions didn’t load. Please try again.')); if (d?.why === 'hourly') noMore.current = true; if (!routeRef.current) setPhase('error'); return; }
      const changed = !routeRef.current || routeRef.current.line !== d.route.line;
      routeRef.current = d.route; trackRef.current = trackOf(d.route); segRef.current = null; offCount.current = 0; if (changed) said.current = new Set();
      setRoute(d.route); setErr(null); setPicOk(true); setPhase('guiding');
      if (off && changed) speak('New route.');
      follow(p, null);
    } catch { setErr('Connection lost. Trying again…'); if (!routeRef.current) setPhase('error'); }
    finally { fetching.current = false; setFinding(false); }
  };

  const watch = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setPhase('unsupported'); return; }
    stopWatch();
    watchId.current = navigator.geolocation.watchPosition((pos) => {
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude }; const acc = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null;
      if (!routeRef.current) void ask(p); else follow(p, acc);
    }, (e) => { if (e.code === 1) { stopWatch(); setPhase('denied'); } else if (!routeRef.current) setErr('Can’t find your location right now. Trying again…'); },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  };

  // Open: start following, keep the screen on, and give the page a step in its history (back closes directions).
  const pushed = useRef(false); const alive = useRef(false);
  const shut = useCallback(() => { if (pushed.current && window.history.state?.guide) window.history.back(); else closer.current(); }, []);
  useEffect(() => {
    alive.current = true; done.current = false; watch(); void keepAwake(); closeBtn.current?.focus();
    if (!pushed.current) try { window.history.pushState({ ...(window.history.state || {}), guide: true }, ''); pushed.current = true; } catch { /* closes by button and Escape */ }
    const pop = () => { pushed.current = false; closer.current(); };
    const keys = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); shut(); } };
    // (Back on screen after a call or a locked phone: the phone may have dropped its watch, so it starts again.)
    const back = () => { if (document.visibilityState !== 'visible' || done.current) return; watch(); void keepAwake(); };
    window.addEventListener('popstate', pop); document.addEventListener('keydown', keys); document.addEventListener('visibilitychange', back);
    const was = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => {
      done.current = true; stopWatch(); letSleep(); try { window.speechSynthesis?.cancel(); } catch { /* fine */ }
      window.removeEventListener('popstate', pop); document.removeEventListener('keydown', keys); document.removeEventListener('visibilitychange', back); document.body.style.overflow = was;
      alive.current = false; setTimeout(() => { if (!alive.current && pushed.current && window.history.state?.guide) { pushed.current = false; try { window.history.back(); } catch { /* fine */ } } }, 0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // (Tab stays inside directions while it's open.)
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return;
    const f = Array.from(box.current.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')).filter((x) => !x.hasAttribute('disabled'));
    if (!f.length) return; const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const destName = route?.dest.name || studio || 'your visit';
  const clock = (msAt: number) => format(wallDate(new Date(msAt), zone || undefined), 'h:mm a');
  const parking = arrival?.parking || []; const entrance = arrival?.entrance || null; const inside = arrival?.inside || null;
  const wayIn = (parking.length > 0 || entrance || inside) ? (
    <div className="space-y-2.5">
      {parking.slice(0, 3).map((x) => <PubRule key={x.key} icon="pin" tone="soft" title={x.label}>{x.text}</PubRule>)}
      {entrance && <PubRule icon="info" tone="soft" title="The entrance">{entrance}</PubRule>}
      {inside && <PubRule icon="info" tone="soft" title="Once you’re inside">{inside}</PubRule>}
    </div>) : null;
  // (The next turn's close-up, as the server signed it with the route.)
  const sp = view && route?.pics?.find((x) => x.i === view.step + 1);
  const pic = sp ? `/api/trip-map?t=${encodeURIComponent(ids.tenantId)}&a=${encodeURIComponent(ids.appointmentId)}&guide=1&c=${encodeURIComponent(sp.c)}&b=${sp.b}&path=${encodeURIComponent(sp.path)}&e=${sp.e}&k=${encodeURIComponent(sp.k)}` : null;

  return (
    <div ref={box} role="dialog" aria-modal="true" aria-labelledby="guide-title" className="v-guide" onKeyDown={trap}>
      <div className="mx-auto flex w-full max-w-[560px] items-center gap-2 px-4 pb-2 pt-4">
        <h2 id="guide-title" className="min-w-0 flex-1 text-[17px] font-semibold leading-tight">Directions to {destName}</h2>
        <button type="button" onClick={toggleVoice} aria-pressed={voice} className="inline-flex h-11 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>
          <Speaker on={voice} />{voice ? 'Voice on' : 'Voice off'}</button>
        <button ref={closeBtn} type="button" onClick={shut} aria-label="End directions" className="grid h-11 w-11 place-items-center rounded-full" style={{ background: 'var(--soft)', color: 'var(--ink)' }}><X className="h-5 w-5" /></button>
      </div>

      <div className="mx-auto w-full max-w-[560px] space-y-4 px-4 pb-10 pt-1">
        {phase === 'arrived' ? <section className="space-y-4" aria-live="polite">
          <div className="v-guide-turn flex items-center gap-4 p-5"><span className="v-guide-pop"><TurnArrow a="arrive" size={60} /></span>
            <div className="min-w-0"><p className="text-[26px] font-semibold leading-tight">You’re here</p><p className="text-[15px] opacity-90">{destName}</p></div></div>
          {wayIn}
          {selfCheckIn && onHere ? <VisitButton good disabled={busy} onClick={async () => { setBusy(true); try { await onHere(); } finally { setBusy(false); } shut(); }}>{busy ? 'Checking you in…' : 'I’m here'}</VisitButton>
            : <p className="v-note">{deskWords}</p>}
          <VisitButton quiet onClick={shut}>Close directions</VisitButton>
        </section>

        : phase === 'denied' ? <PubRule icon="info" tone="warn" title="Location is off for this page">To be guided here, allow location for this page in your phone’s settings, then open directions again. Or open them in your maps app.</PubRule>
        : phase === 'unsupported' ? <PubRule icon="info" tone="warn" title="This browser can’t find your location">Open directions in your maps app instead.</PubRule>
        : !view ? <section className="v-guide-turn flex items-center gap-4 p-5" aria-live="polite">
            <span className="v-guide-spin" aria-hidden="true" />
            <p className="text-[18px] font-semibold">{phase === 'error' ? 'Directions didn’t load' : phase === 'routing' ? 'Finding the way…' : 'Finding where you are…'}</p>
          </section>

        : <>
          <section className="v-guide-turn space-y-3 p-5" aria-live="polite" aria-atomic="true">
            <div className="flex items-center gap-4">
              <span key={`${view.step}`} className="v-guide-pop shrink-0"><TurnArrow a={view.arrow} size={64} /></span>
              <div className="min-w-0">
                <p className="text-[34px] font-semibold leading-none tracking-[-0.02em]">{turnWords(view.toTurnM)}</p>
                <p className="mt-1.5 text-[18px] font-semibold leading-snug">{view.text}</p>
              </div>
            </div>
            {view.then && <p className="flex items-center gap-2 border-t pt-3 text-[15px]" style={{ borderColor: 'rgb(255 255 255 / .2)' }}><span className="opacity-80">Then</span><TurnArrow a={view.then.arrow} size={22} /><span className="min-w-0 truncate">{view.then.text}</span></p>}
          </section>
          {finding && <PubPill icon="trip" tone="soft">Finding a new route…</PubPill>}
          {pic && picOk && <img key={pic} src={pic} alt={`Close-up of the next turn: ${view.text}`} className="teach-fade w-full rounded-2xl" style={{ aspectRatio: '600 / 320', boxShadow: 'inset 0 0 0 1px var(--line)' }} onError={() => setPicOk(false)} />}
          <div className="flex flex-wrap gap-2">
            <PubPill icon="clock" tone="good">Arrive about {clock(Date.now() + view.leftS * 1000)}</PubPill>
            {durationWords(view.leftS) && <PubPill icon="hourglass" tone="soft">{durationWords(view.leftS)}</PubPill>}
            {distanceWords(view.leftM) && <PubPill icon="trip" tone="soft">{distanceWords(view.leftM)}</PubPill>}
          </div>
          {view.leftM <= NEAR_M && wayIn && <section className="pub-card space-y-3 p-4"><p className="text-[15.5px] font-semibold">When you get here</p>{wayIn}</section>}
          {route && <div className="space-y-2">
            <button type="button" className="v-pill pub-press min-h-11" aria-expanded={listOpen} onClick={() => setListOpen(!listOpen)}>{listOpen ? 'Hide all turns' : 'All turns'}</button>
            {listOpen && <ol className="v-grp">{route.steps.slice(1).map((st, i) => (
              <li key={i} className="v-row gap-3 py-2.5" style={i + 1 <= view.step ? { opacity: 0.45 } : undefined}>
                <TurnArrow a={arrowOf(st.type, st.modifier)} size={24} /><span className="min-w-0 flex-1 text-[14.5px]">{st.type === 'arrive' ? `Arrive at ${route.dest.name || studio || 'your visit'}` : st.instruction || st.name}</span>
                {route.steps[i].distanceM > 0 && <span className="shrink-0 text-[13px]" style={{ color: 'var(--muted)' }}>{turnWords(route.steps[i].distanceM)}</span>}
              </li>))}</ol>}
          </div>}
        </>}

        {err && phase !== 'arrived' && <p className="px-1 text-[14px]" role="alert" style={{ color: 'var(--warn)' }}>{err}</p>}
        {phase !== 'arrived' && <PubRule icon="shield" tone="soft">Keep your eyes on the road: the turns are said out loud. Your location stays on this phone to find the way. {studio || 'The business'} doesn’t see where you are unless you share your trip.</PubRule>}
      </div>
    </div>
  );
}

/** The arrow for a turn, drawn: straight on, slight, turn, sharp, U-turn, roundabout, merge, or the pin for arriving. */
export function TurnArrow({ a, size = 48 }: { a: Arrow; size?: number }) {
  const left = a === 'left' || a === 'slight-left' || a === 'sharp-left';
  const k = left ? a.replace('left', 'right') : a;
  const d: Record<string, string> = {
    straight: 'M24 42V8M13 19L24 8l11 11',
    'slight-right': 'M17 42V30L33 12M21 11h13v13',
    right: 'M16 42V26c0-6 4-10 10-10h13M31 8l8 8-8 8',
    'sharp-right': 'M15 6v20l20 15M24 41h11V30',
    uturn: 'M32 42V20c0-6-4-10-9-10s-9 4-9 10v12M6 25l8 8 8-8',
    merge: 'M15 42V32l9-10V8M33 42V32l-9-10M14 17l10-10 10 10',
    roundabout: 'M24 42V30M24 30a8 8 0 1 1 6-13l8-9M30 8h8v8',
  };
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true" style={{ display: 'block' }}>
      {a === 'arrive'
        ? <g fill="currentColor"><path d="M24 45s-14-13-14-24a14 14 0 0 1 28 0c0 11-14 24-14 24z" /><circle cx="24" cy="21" r="5" fill="var(--guide-bg, var(--paper, #fff))" /></g>
        : <g transform={left ? 'translate(48 0) scale(-1 1)' : undefined} stroke="currentColor" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round"><path d={d[k] || d.straight} /></g>}
    </svg>
  );
}

function Speaker({ on }: { on: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5L6 9H3v6h3l5 4z" />{on ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /> : <path d="M22 9l-6 6M16 9l6 6" />}
    </svg>
  );
}

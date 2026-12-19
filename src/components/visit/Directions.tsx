'use client';
// src/components/visit/Directions.tsx — DIRECTIONS FROM THE VISIT PAGE (the navigation and arrival brief, part 2;
// lib/nav-apps). Once a guest says they're on their way (and in Getting here), they pick Google Maps, Apple Maps or
// Waze, and that app takes them to the business's pin for directions (or its address) from wherever they are. Their
// choice can be remembered on this phone, if they ask. Said plainly: opening directions doesn't share where they are,
// and the visit page is still here when they come back (it opens in the app or a new tab).
// First, when the business has a pin or a location on the map: guided right here, turn by turn (components/visit/Guide),
// so they never leave the page (a shared trip keeps updating).
import React, { useEffect, useState } from 'react';
import { VisitButton, VisitCheckRow } from '@/components/booking/VisitShell';
import { PubIcon, PubRule } from '@/components/teach/Teach';
import { NAV_APPS, NAV_EVENT, NAV_KEY, isNavApp, likelyApp, navUrl, type NavApp, type NavDest } from '@/lib/nav-apps';

export function Directions({ dest, studio, nudge = false, onGuide }: { dest: NavDest; studio: string;
  /** Just said they're on their way: it says so first. */ nudge?: boolean;
  /** Opens turn-by-turn directions on the visit page (when there's somewhere on the map to guide them to). */ onGuide?: () => void }) {
  const [saved, setSaved] = useState<NavApp | null>(null); const [first, setFirst] = useState<NavApp>('google');
  const [remember, setRemember] = useState(false); const [other, setOther] = useState(false);
  useEffect(() => { try { const v = localStorage.getItem(NAV_KEY); if (isNavApp(v)) setSaved(v); } catch { /* not kept */ } setFirst(likelyApp(navigator.userAgent, navigator.maxTouchPoints || 0)); }, []);
  if (!navUrl('google', dest)) return null;
  const apps = [...NAV_APPS].sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : 0));
  const keep = (app: NavApp) => { if (!remember) return; try { localStorage.setItem(NAV_KEY, app); setSaved(app); setOther(false); window.dispatchEvent(new Event(NAV_EVENT)); } catch { /* not kept */ } };
  const forget = () => { try { localStorage.removeItem(NAV_KEY); window.dispatchEvent(new Event(NAV_EVENT)); } catch { /* fine */ } setSaved(null); setRemember(false); };
  const name = (app: NavApp) => NAV_APPS.find((a) => a.id === app)?.name || 'Maps';
  return (
    <section className="pub-card space-y-3.5 p-5" aria-label="Directions">
      <div className="flex items-center gap-3"><PubIcon name="pin" tone="accent" size={36} motion={nudge} /><p className="text-[15.5px] font-semibold">{nudge ? 'Need directions?' : 'Directions'}</p></div>
      {onGuide && <div className="space-y-1.5">
        <VisitButton onClick={onGuide}>Guide me from this page</VisitButton>
        <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Turn by turn and out loud, right here, so your visit page stays open.</p>
      </div>}
      {saved && !other ? <>
        <VisitButton quiet={!!onGuide} href={navUrl(saved, dest) || undefined} target="_blank">Directions in {name(saved)}</VisitButton>
        <button type="button" onClick={() => setOther(true)} className="inline-flex min-h-11 w-full items-center justify-center text-[14px] underline underline-offset-2" style={{ color: 'var(--muted)' }}>Use another app</button>
      </> : <>
        <p className="text-[14.5px]">{onGuide ? 'Or open them in:' : 'Open directions in:'}</p>
        <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Maps app">
          {apps.map((a) => <a key={a.id} href={navUrl(a.id, dest) || undefined} target="_blank" rel="noreferrer" onClick={() => keep(a.id)}
            className="v-pill pub-press inline-flex min-h-11 items-center justify-center px-2 text-center text-[14px]">{a.name}</a>)}
        </div>
        <VisitCheckRow checked={remember} onChange={setRemember}>Remember my choice on this phone</VisitCheckRow>
        {saved && <button type="button" onClick={forget} className="inline-flex min-h-11 items-center text-[14px] underline underline-offset-2" style={{ color: 'var(--muted)' }}>Forget my choice ({name(saved)})</button>}
      </>}
      <PubRule icon="shield" tone="soft">Opening directions doesn’t share where you are with {studio || 'us'}. Come back to this page any time: your visit is still here.</PubRule>
    </section>
  );
}

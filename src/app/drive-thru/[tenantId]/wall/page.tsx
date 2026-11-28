'use client';
// src/app/drive-thru/[tenantId]/wall/page.tsx — THE WALL SCREEN (design board I; lib/wall-screen): a TV in the back for the
// team. Who's waiting at the counter and for how long (in amber past the counter's target), which orders are ready; the
// drive-thru; what's coming up in the next three hours (orders placed ahead, shifts starting, breaks, shifts ending); how
// many orders came in today, and the day's sales only when a manager turned them on (Screens).
//   Set up once by a manager (components/drive-thru/ScreenSetup, kind 'wall'), with a key that only shows this
//   (api/wall), so nobody signs in on it. Out of touch with the server for a while, it says so rather than show an old
//   wall. A TV never scrolls: as many as fit, and how many more.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { ScreenSetup } from '@/components/drive-thru/ScreenSetup';
import { clockOf, driveWords, type WallNow } from '@/lib/wall-screen';

const BG = '#16171a', TEXT = '#ffffff', SUB = '#b9bbc0', RULE = 'rgba(255,255,255,0.14)', GREEN_ON_DARK = '#7fd1a4', AMBER_ON_DARK = '#f3b46a', TILE = '#24262b';
const POLL_MS = 10000, STALE_MS = 40000;
const keyName = (t: string) => `cf.drivethru.wall.${t}`;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window */ } };
const money = (n: number) => `${n < -0.004 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function WallScreen() {
  const { tenantId } = useParams() as { tenantId: string };
  const [key, setKey] = useState<string | null>(null); const [ready, setReady] = useState(false);
  const [wall, setWall] = useState<WallNow | null>(null); const [none, setNone] = useState(false);
  const [lastOk, setLastOk] = useState(0); const [stopped, setStopped] = useState(''); const [closed, setClosed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);
  const [tall, setTall] = useState(false); const [short, setShort] = useState(false);
  useEffect(() => { const f = () => { setTall(window.innerHeight > window.innerWidth); setShort(window.innerHeight < 800); }; f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  useEffect(() => { setKey(read(keyName(tenantId))); setReady(true); }, [tenantId]);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);

  const load = useCallback(async () => {
    if (!key || inFlight.current) return; inFlight.current = true;
    try {
      const r = await fetch('/api/wall', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, key, action: 'view' }) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { write(keyName(tenantId), null); setKey(null); setStopped(d.error || 'This screen was stopped. A manager can set it up again.'); return; }
      if (d.closed) { setClosed(true); return; }
      if (d.ok) { setWall(d.wall || null); setNone(!d.wall); setLastOk(Date.now()); setClosed(false); }
    } catch { /* keeps trying */ } finally { inFlight.current = false; }
  }, [tenantId, key]);
  useEffect(() => { if (!key) return; void load(); const i = setInterval(() => void load(), POLL_MS); return () => clearInterval(i); }, [key, load]);

  if (!ready) return <main className="min-h-dvh" style={{ background: BG }} />;
  if (!key) return <ScreenSetup wall tenantId={tenantId} stopped={stopped} onPaired={(k) => { write(keyName(tenantId), k); setKey(k); setStopped(''); }} />;
  const stale = lastOk > 0 && now - lastOk > STALE_MS;
  const w = stale ? null : wall;
  const tz = wall?.timeZone || undefined;
  const clock = new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  const fit = tall ? 12 : short ? 6 : 8;
  const guests = w?.counter ? w.counter.slice(0, fit) : [];
  const more = w ? Math.max(0, w.waiting - guests.length) : 0;
  const drive = w ? driveWords(w.drive, now) : null;
  const big = 'text-[clamp(22px,2.6vw,44px)]', mid = 'text-[clamp(18px,2vw,32px)]', small = 'text-[clamp(15px,1.6vw,26px)]';

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden" style={{ background: BG, color: TEXT }}>
      <header className="flex items-baseline justify-between gap-4 px-[4vw] pb-[2vh] pt-[4vh]" style={{ borderBottom: `1px solid ${RULE}` }}>
        <p className="truncate text-[clamp(22px,3vw,44px)] font-semibold tracking-tight">{wall?.business || 'Wall screen'}</p>
        <p className="shrink-0 text-[clamp(28px,4vw,64px)] font-semibold tabular-nums tracking-tight">{clock}</p>
      </header>
      {closed ? (
        <section className="flex flex-1 items-center justify-center px-[6vw] text-center"><p className="text-[clamp(26px,3.4vw,52px)] font-semibold">The wall screen is off for now.</p></section>
      ) : none && !stale ? (
        <section className="flex flex-1 items-center justify-center px-[6vw] text-center"><p className={`${big} font-semibold`}>Nothing to show here: the counter and the drive-thru aren’t on.</p></section>
      ) : !w ? (
        <section className="flex flex-1 flex-col items-center justify-center gap-[2vh] px-[6vw] text-center" aria-live="polite">
          <p className="text-[clamp(26px,3.4vw,52px)] font-semibold">{stale ? 'Reconnecting…' : 'One moment…'}</p>
        </section>
      ) : (
        <div className={`grid min-h-0 flex-1 gap-[4vh] px-[4vw] py-[3vh] ${tall ? 'grid-cols-1' : 'grid-cols-[1.25fr_1fr] gap-x-[4vw]'}`}>
          {w.counter && (
            <section aria-labelledby="wall-counter" className="min-w-0">
              <h2 id="wall-counter" className={`${big} font-semibold`} style={{ color: SUB }}>{w.waiting ? `On the counter, ${w.waiting}` : 'On the counter'}</h2>
              {guests.length === 0 ? <p className={`mt-[2vh] ${mid}`} style={{ color: SUB }}>No one is waiting for an order.</p> : (
                <ul className="mt-[1.5vh]">
                  {guests.map((g, i) => {
                    const sec = Math.max(0, Math.round((now - (Date.parse(g.since) || now)) / 1000)); const over = sec >= (w.target || 300);
                    return (
                      <li key={`${g.number}-${i}`} className={`flex min-w-0 items-baseline gap-[1.5vw] py-[1.1vh] ${mid}`} style={{ borderTop: `1px solid ${RULE}` }}>
                        <span className="min-w-[4.5ch] font-semibold tabular-nums">{g.app || g.number}</span>
                        <span className="min-w-0 flex-1 truncate">{g.app ? '' : g.name || ''}{g.tag ? <span className={`ml-[1vw] ${small}`} style={{ color: SUB }}>{g.tag}</span> : null}</span>
                        <span className={`shrink-0 ${small} font-semibold`} style={{ color: g.ready && !g.called ? GREEN_ON_DARK : SUB }}>{g.called ? 'Called' : g.ready ? 'Ready' : 'Making'}</span>
                        <span className="w-[5ch] shrink-0 text-right font-semibold tabular-nums" style={{ color: over ? AMBER_ON_DARK : TEXT }}>{clockOf(sec)}</span>
                      </li>);
                  })}
                </ul>)}
              {more > 0 && <p className={`py-[1.1vh] ${small}`} style={{ borderTop: `1px solid ${RULE}`, color: SUB }}>and {more} more</p>}
            </section>
          )}
          <div className="flex min-w-0 flex-col gap-[3vh]">
            {drive && (
              <section aria-labelledby="wall-drive" className="rounded-[clamp(14px,2vh,28px)] px-[2vw] py-[2vh]" style={{ background: TILE }}>
                <h2 id="wall-drive" className={`${mid} font-semibold`} style={{ color: SUB }}>Drive-thru</h2>
                <p className="mt-[0.6vh] text-[clamp(30px,4vw,64px)] font-semibold leading-none" style={{ color: w.drive?.rush ? AMBER_ON_DARK : TEXT }}>{drive.head}</p>
                {drive.sub && <p className={`mt-[0.8vh] ${small}`} style={{ color: SUB }}>{drive.sub}</p>}
              </section>
            )}
            <section aria-labelledby="wall-coming" className="min-w-0">
              <h2 id="wall-coming" className={`${mid} font-semibold`} style={{ color: SUB }}>Coming up</h2>
              {w.coming.length === 0 ? <p className={`mt-[1vh] ${small}`} style={{ color: SUB }}>Nothing in the next three hours.</p> : (
                <ul className="mt-[1vh]">
                  {w.coming.slice(0, short ? 4 : 6).map((c, i) => (
                    <li key={`${c.at}-${i}`} className={`flex min-w-0 items-baseline justify-between gap-[2vw] py-[0.9vh] ${small}`} style={{ borderTop: `1px solid ${RULE}` }}>
                      <span className="min-w-0 truncate">{c.label}</span><span className="shrink-0 tabular-nums" style={{ color: SUB }}>{timeOf(c.at)}</span>
                    </li>))}
                </ul>)}
            </section>
            <section aria-label="Today" className="mt-auto flex flex-wrap items-baseline gap-x-[3vw] gap-y-[1vh]">
              <p className={`${big} font-semibold`}><span className="tabular-nums">{w.ordersToday.toLocaleString('en-US')}</span> {w.ordersToday === 1 ? 'order' : 'orders'} today</p>
              {w.sales !== null && <p className={`${big} font-semibold`}><span className="tabular-nums">{money(w.sales)}</span> <span style={{ color: SUB }}>in sales</span></p>}
            </section>
          </div>
        </div>
      )}
      {w && w.sales === null && <footer className={`px-[4vw] pb-[3vh] ${small}`} style={{ color: SUB }}>Sales stay off this screen unless a manager turns them on.</footer>}
    </main>
  );
}

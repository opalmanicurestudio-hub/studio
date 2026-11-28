'use client';
// src/components/today/useRush.ts — RUSH MODE’S READS (design board I; lib/today-rush). How busy it is and the counter’s
// guests waiting, from api/drive-live 'rush': once a minute while Today is open in open hours, every five seconds while
// rush mode is on, and only while the page is in view. Rush mode itself is kept on this device (whoever switched it on)
// until the time it says, or Done with the rush; storage that can’t be read just means it starts off.
import React from 'react';
import { payPost } from '@/components/pay/pay-client';
import { rushUntil, type RushNow } from '@/lib/today-rush';

const KEY = (tenantId: string) => `cf.rush.${tenantId}`;
const readUntil = (tenantId: string): number | null => { try { const n = Number(localStorage.getItem(KEY(tenantId))); return Number.isFinite(n) && n > Date.now() ? n : null; } catch { return null; } };
const hereAsked = () => { try { const v = localStorage.getItem('selectedLocationId'); return v ? { locationId: v } : {}; } catch { return {}; } };

/** `shows`: rush mode shows on this page (Today). Elsewhere (the Front desk) only the card is read, and nothing while
 *  rush mode is on, since the card is hidden then. */
export function useRush(tenantId: string | undefined, on: boolean, zone: string, now: number, shows = true) {
  const [until, setUntil] = React.useState<number | null>(null);
  React.useEffect(() => { setUntil(tenantId ? readUntil(tenantId) : null); }, [tenantId]);
  // (It turns itself off at the time it said.)
  const mode = until !== null && now < until ? until : null;
  React.useEffect(() => { if (until !== null && now >= until && tenantId) { try { localStorage.removeItem(KEY(tenantId)); } catch { /* nothing kept */ } setUntil(null); } }, [until, now, tenantId]);
  const start = React.useCallback(() => {
    if (!tenantId) return; const u = rushUntil(Date.now(), zone);
    try { localStorage.setItem(KEY(tenantId), String(u)); } catch { /* kept for this visit only */ }
    setUntil(u);
  }, [tenantId, zone]);
  const stop = React.useCallback(() => { if (tenantId) { try { localStorage.removeItem(KEY(tenantId)); } catch { /* nothing kept */ } } setUntil(null); }, [tenantId]);

  const [data, setData] = React.useState<RushNow | null>(null);
  const live = !!tenantId && (shows ? on || mode !== null : on && mode === null); const fast = shows && mode !== null;
  // (Today's card only needs how busy it is; rush mode reads the counter's guests too. An answer to the other kind of
  // read, still on its way when rush mode was switched, is let go.)
  const fastNow = React.useRef(fast); fastNow.current = fast;
  const load = React.useCallback(async () => {
    if (!tenantId) return;
    const r: any = await payPost('/api/drive-live', { tenantId, action: 'rush', brief: !fast, ...hereAsked() }).catch(() => null);
    if (r?.ok && fastNow.current === fast) setData(r.rush || null);
  }, [tenantId, fast]);
  React.useEffect(() => {
    if (!live) { setData(null); return; } let alive = true; let last = 0; const every = fast ? 5000 : 60000;
    const tick = () => { if (!alive || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return; last = Date.now(); void load(); };
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > every) tick(); };
    tick(); const id = setInterval(tick, every); document.addEventListener('visibilitychange', back);
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', back); };
  }, [live, fast, load]);
  return { data, mode, start, stop, reload: load, setData };
}

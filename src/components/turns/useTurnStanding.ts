// src/components/turns/useTurnStanding.ts — TODAY'S LINE for the desk's screens and the staff board (api/turns
// 'standing'): each person's place, turns and whether they're working, refreshed every half minute while turns are on
// and the screen is showing (paused while it's hidden). Null while turns are off or the answer hasn't come: the screen
// keeps its own order then (lib/turns byRank).
//
// noteTurnGiven(staffId): a screen that just gave someone a client says so, and every screen on this device moves them
// to the back of the line at once, then asks again, so two quick assigns never pick the same person.
'use client';

import * as React from 'react';
import { getAuth } from 'firebase/auth';
import type { TurnRanks } from '@/lib/turns';

const EVENT = 'cf-turn-given';
/** The event a screen sends when it gives someone a walk-in (noteTurnGiven), for anything else that shows the line. */
export const TURN_GIVEN = EVENT;

/** A signed-in call to api/turns (the desk's record of who it gave a walk-in to, a skip). */
export async function turnsPost(tenantId: string, body: any): Promise<any> {
  try {
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    const r = await fetch('/api/turns', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, ...body }) });
    return await r.json().catch(() => ({ ok: false, error: 'Something went wrong.' }));
  } catch { return { ok: false, error: 'We couldn’t reach the server.' }; }
}

export function noteTurnGiven(staffId: string) {
  if (typeof window === 'undefined' || !staffId) return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { staffId: String(staffId) } }));
}

export function useTurnStanding(tenantId: string | null | undefined, on: boolean): TurnRanks | null {
  const [ranks, setRanks] = React.useState<TurnRanks | null>(null);
  React.useEffect(() => {
    if (!tenantId || !on) { setRanks(null); return; }
    let live = true; let soon: number | undefined;
    const load = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
        const r = await fetch('/api/turns', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
          body: JSON.stringify({ tenantId, action: 'standing' }) });
        const j: any = await r.json().catch(() => null);
        if (live) setRanks(j?.ok && j.on ? (j.ranks || {}) : null);
      } catch { if (live) setRanks(null); }
    };
    const given = (e: Event) => {
      const id = String((e as CustomEvent).detail?.staffId || ''); if (!id) return;
      setRanks((cur) => { if (!cur) return cur; const last = Math.max(-1, ...Object.values(cur).map((x) => x.rank));
        return { ...cur, [id]: { rank: last + 1, turns: (cur[id]?.turns || 0), working: cur[id]?.working ?? true } }; });
      window.clearTimeout(soon); soon = window.setTimeout(() => { void load(); }, 1500);
    };
    const shown = () => { if (document.visibilityState === 'visible') void load(); };
    void load(); const t = window.setInterval(load, 30000);
    window.addEventListener(EVENT, given); document.addEventListener('visibilitychange', shown);
    return () => { live = false; window.clearInterval(t); window.clearTimeout(soon); window.removeEventListener(EVENT, given); document.removeEventListener('visibilitychange', shown); };
  }, [tenantId, on]);
  return ranks;
}

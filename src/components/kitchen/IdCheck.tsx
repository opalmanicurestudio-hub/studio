'use client';
// src/components/kitchen/IdCheck.tsx — HANDING OVER SOMETHING ONLY FOR ADULTS (lib/id-age): a lounge order (a glass of
// wine, say) isn't handed over until its guest's ID is checked, the barcode on the back of the card scanned right here
// or the ID checked by eye (components/pos/desk/AgeGate). useIdCheck wraps a step: when the server says it needs an ID
// check (api/kitchen `idNeeded`), this asks for it, and the same step goes again with the check. Only that the ID was
// checked, for what age, how and by whom is kept on the order; never the ID.
import * as React from 'react';
import { AgeGate } from '@/components/pos/desk/AgeGate';
import type { AgeCheck } from '@/lib/id-age';

type Res = { ok: boolean; idNeeded?: number; item?: string; error?: string };
type Ask = { min: number; item: string; go: (c: AgeCheck) => Promise<any>; done: (r: any) => void; first: any };

// (The same look on every screen that hands things over, the kitchen's and the floor's included.)
const LOOK = { '--ink': '#16171a', '--card': '#ffffff', '--muted': '#6d7075', '--warn': '#b45309', '--ok': '#1f7a4d', '--soft': '#f3f3f5', color: '#16171a' } as React.CSSProperties;

export function useIdCheck() {
  const [ask, setAsk] = React.useState<Ask | null>(null);
  const [busy, setBusy] = React.useState(false);
  const withId = React.useCallback(<R extends Res>(call: (c?: AgeCheck) => Promise<R>): Promise<R> => call().then((r) => {
    if (r.ok || !r.idNeeded) return r;
    return new Promise<R>((resolve) => setAsk({ min: Number(r.idNeeded), item: String(r.item || 'This'), go: call, done: resolve, first: r }));
  }), []);
  const close = () => { if (!ask) return; const a = ask; setAsk(null); a.done(a.first); };
  const checked = async (c: AgeCheck | null) => {
    if (!c || !ask) return; const a = ask; setBusy(true);
    const r = await a.go(c).catch(() => ({ ok: false, error: 'No connection. Try again.' })); setBusy(false); setAsk(null); a.done(r);
  };
  React.useEffect(() => { if (!ask) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); });
  const sheet = ask ? (
    <div className="fixed inset-0 z-[80] grid place-items-end bg-black/40 sm:place-items-center" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={`Check ID for ${ask.item}`} className="teach-fade w-full max-w-md space-y-3 rounded-t-3xl p-5 sm:rounded-3xl" style={{ ...LOOK, background: '#ffffff' }}>
        <p className="text-[17px] font-semibold">Before you hand it over</p>
        <AgeGate need={{ min: ask.min, names: [ask.item] }} check={null} onCheck={(c) => void checked(c)} handover />
        <button type="button" disabled={busy} onClick={close} className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: '#f3f3f5' }}>{busy ? 'Handing it over…' : 'Not now'}</button>
      </div>
    </div>) : null;
  return { withId, sheet };
}

/** The small mark on an order that's only for adults: the age, and whether the ID was checked. */
export function IdTag({ min, checked }: { min: number; checked?: boolean }) {
  if (!min) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold" style={checked ? { background: '#eaf6ef', color: '#1f7a4d' } : { background: '#fff7ed', color: '#b45309' }}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2.5" /><path d="M14 10h4M14 14h3" /></svg>
      {checked ? `ID checked, ${min}+` : `ID ${min}+`}
    </span>);
}

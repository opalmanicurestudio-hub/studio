'use client';
// src/components/drive-thru/ScreenSetup.tsx — SETTING UP A DRIVE-THRU SCREEN (the lane tablet, the order board by the
// speaker, the screen facing the guest at the window, the menu board, the ready board by the counter, or a kiosk): a
// manager signed in on it does it once (api/kitchen 'pair', kind 'drive-thru', 'drive-thru-board' for a screen guests
// see, whose key can only show, 'kiosk', whose key only takes its own guests' orders and payments, or 'wall', the team's
// TV in the back, whose key only shows that, with today's sales only when it's set to), and from then on the screen
// carries its own key and keeps working when they sign out.
import { PlacePick, usePlaces } from '@/components/drive-thru/PlacePick';
import { useState } from 'react';
import { Car } from 'lucide-react';
import { useFirebase } from '@/firebase';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', SOFT = '#f5f5f7', AMBER = '#b45309', AMBER_TINT = '#fff7ed';
const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16171a] focus-visible:ring-offset-2';
const btn = `min-h-[44px] px-4 rounded-xl text-[15px] font-semibold disabled:opacity-50 transition-colors ${RING}`;

export function ScreenSetup({ tenantId, stopped, onPaired, board = false, window: atWindow = false, menu = false, ready = false, kiosk = false, guest = false, wall = false }: { tenantId: string; stopped: string; onPaired: (key: string) => void; guest?: boolean; board?: boolean; window?: boolean; menu?: boolean; ready?: boolean; kiosk?: boolean; wall?: boolean }) {
  const { user, isUserLoading } = useFirebase() as any;
  // With more than one location, which one it's at (components/drive-thru/PlacePick).
  const places = usePlaces(tenantId, !!user);
  const shows = board || atWindow || menu || ready || guest;
  const [sales, setSales] = useState(false);
  const [name, setName] = useState(wall ? 'Wall screen' : kiosk ? 'Kiosk' : guest ? 'Guest screen' : ready ? 'Ready board' : menu ? 'Menu board' : atWindow ? 'Window screen' : board ? 'Order board' : 'Drive-thru window'); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const pair = async () => {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/kitchen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'pair', tenantId, name, kind: wall ? 'wall' : kiosk ? 'kiosk' : shows ? 'drive-thru-board' : 'drive-thru', ...(guest ? { guest: true } : {}), ...(wall ? { sales } : {}), ...(places.at ? { locationId: places.at } : {}) }) });
      const d = await r.json().catch(() => ({}));
      if (d.ok && d.key) onPaired(String(d.key)); else setErr(d.error || 'That didn’t go through. Try again.');
    } catch { setErr('No connection. Try again.'); }
    setBusy(false);
  };
  const next = typeof window !== 'undefined' ? window.location.pathname : `/drive-thru/${tenantId}`;
  return (
    <main className="flex min-h-dvh items-center justify-center p-4" style={{ background: SOFT, color: INK }}>
      <div className="w-full max-w-md space-y-4 rounded-3xl bg-[#fff] p-6" style={{ border: `1px solid ${LINE}` }}>
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: INK, color: '#fff' }}><Car className="h-6 w-6" aria-hidden /></div>
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">{wall ? 'Set up the wall screen' : kiosk ? 'Set up a kiosk' : guest ? 'Set up the guest screen' : ready ? 'Set up the ready board' : menu ? 'Set up the menu board' : atWindow ? 'Set up the window screen' : board ? 'Set up the order board' : 'Set up the drive-thru screen'}</h1>
          <p className="mt-1.5 text-[15px] leading-relaxed" style={{ color: MUTED }}>{wall
            ? 'A manager sets this screen up once, for a TV in the back. It shows the team who’s waiting at the counter, the drive-thru, what’s coming up and how many orders came in today. Nothing else, and nobody needs to sign in on it.'
            : kiosk
            ? 'A manager sets this tablet up once, then picks the card reader beside it. Guests order and pay here, and get a number. It only takes its own orders, on its own reader.'
            : guest
            ? 'A manager sets this screen up once. It faces the guest at the counter: their order as it’s rung, the total, a tip if you take them, and a code for their receipt. Nothing else.'
            : ready
            ? 'A manager sets this screen up once. It shows which orders are being made and which are ready to collect, by number and first name. Nothing else.'
            : menu
            ? 'A manager sets this screen up once. It shows the menu with photos and prices, and what’s sold out, as it changes. Nothing else.'
            : atWindow
            ? 'A manager sets this screen up once. It faces the guest at the window: their order, the total, how paying is going, and where to go next. Nothing else.'
            : board
            ? 'A manager sets this screen up once. It shows each guest their order as it’s taken at the speaker, and nothing else.'
            : 'A manager sets this tablet up once. After that it keeps working when they sign out: anyone at the speaker or the window can take orders and payments, and a PIN only puts a name on what they did.'}</p>
        </div>
        {stopped && <div className="rounded-2xl px-4 py-3 text-[14px]" style={{ background: AMBER_TINT, color: AMBER }}>{stopped}</div>}
        {isUserLoading ? <div className="mx-auto h-7 w-7 animate-spin rounded-full border-[3px]" style={{ borderColor: LINE, borderTopColor: INK }} role="status" aria-label="Loading" />
          : user ? (
            <div className="space-y-3">
              <PlacePick {...places} />
              <label className="block"><span className="text-[14px] font-medium">Name this screen</span>
                <input value={name} onChange={(e) => setName(e.target.value.slice(0, 40))} className="mt-1.5 min-h-[44px] w-full rounded-xl px-3 text-[16px] outline-none focus:border-[#16171a]" style={{ border: `1px solid ${LINE}` }} placeholder={wall ? 'Wall screen in the back' : kiosk ? 'Kiosk by the door' : ready ? 'Ready board' : menu ? 'Menu board' : atWindow ? 'Pay window' : board ? 'Order board' : 'Speaker, Window'} /></label>
              {wall && <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5" style={{ background: SOFT }}>
                <input type="checkbox" checked={sales} onChange={(e) => setSales(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-[#16171a]" />
                <span><span className="block text-[15px] font-medium">Show today’s sales on it</span><span className="block text-[13px]" style={{ color: MUTED }}>Off unless you turn it on. Anyone who can see the TV sees them. You can change this later on the Screens page.</span></span>
              </label>}
              {err && <p role="alert" className="text-[14px]" style={{ color: AMBER }}>{err}</p>}
              <button type="button" onClick={pair} disabled={busy} className={`${btn} w-full`} style={{ background: INK, color: '#fff' }}>{busy ? 'Setting up…' : 'Set up this screen'}</button>
              <p className="text-[13px]" style={{ color: MUTED }}>Signed in as {user.email || 'you'}. Only an owner or manager can set up a screen.</p>
            </div>
          ) : <a href={`/login?next=${encodeURIComponent(next)}`} className={`${btn} inline-flex w-full items-center justify-center`} style={{ background: INK, color: '#fff' }}>Sign in to set it up</a>}
      </div>
    </main>
  );
}

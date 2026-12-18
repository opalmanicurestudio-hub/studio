'use client';

// src/components/pwa/NewVersion.tsx — A page left open keeps the code it opened with, so a fix released since doesn't
// reach it until it reloads. When the server is on a newer release, this says so and offers to reload (never on its own,
// so nothing being typed is lost). It looks when the page comes back into view and every ten minutes.
import { useEffect, useState } from 'react';

const MINE = String(process.env.NEXT_PUBLIC_APP_VERSION || '');

export function NewVersion() {
  const [newer, setNewer] = useState(false);
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (!MINE) return;
    let gone = false;
    const look = () => {
      if (gone || document.visibilityState !== 'visible') return;
      fetch('/api/version', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
        const v = String(d?.version || ''); if (!gone && v && v !== MINE) setNewer(true);
      }).catch(() => { /* offline: look again later */ });
    };
    look();
    const t = window.setInterval(look, 10 * 60000);
    document.addEventListener('visibilitychange', look); window.addEventListener('focus', look);
    return () => { gone = true; window.clearInterval(t); document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); };
  }, []);
  if (!newer || later) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 z-[100] flex justify-center px-3" style={{ top: 'calc(10px + env(safe-area-inset-top))' }}>
      <div className="pointer-events-auto flex items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 text-[14px]" style={{ background: 'hsl(var(--foreground))', color: 'hsl(var(--background))' }}>
        <span>A newer version of the app is ready</span>
        <button type="button" onClick={() => window.location.reload()} className="h-11 rounded-full px-4 font-semibold" style={{ background: 'hsl(var(--background))', color: 'hsl(var(--foreground))' }}>Reload</button>
        <button type="button" onClick={() => setLater(true)} className="h-11 rounded-full px-3" aria-label="Not now">Not now</button>
      </div>
    </div>
  );
}

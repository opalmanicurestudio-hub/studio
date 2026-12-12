'use client';
// src/components/visit/VisitCredit.tsx — Their credit on the visit link before the day (board CR-01, where clients see
// it): service credit and store credit, each with what it comes off, and that checkout takes it off what's left to
// pay by itself. Read from their record by the visit's own link, as of the visit's time (api/referrals/public, credit).
// Nothing shows when they have none.
import * as React from 'react';
import { VisitRows, VisitMuted } from '@/components/booking/VisitShell';

const money = (c: number) => `$${(Math.max(0, c) / 100).toFixed(2)}`;

export function VisitCredit({ token }: { token: string }) {
  const [s, setS] = React.useState<{ serviceCents: number; otherCents: number } | null>(null);
  React.useEffect(() => {
    let live = true; if (!token) return;
    fetch('/api/referrals/public', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'credit', token }) })
      .then((r) => r.json()).then((r: any) => { if (live && r?.ok) setS({ serviceCents: Number(r.serviceCents) || 0, otherCents: Number(r.otherCents) || 0 }); }).catch(() => undefined);
    return () => { live = false; };
  }, [token]);
  if (!s || (s.serviceCents <= 0 && s.otherCents <= 0)) return null;
  const row = (key: string, name: string, sub: string, cents: number) => ({ key, text: <><span className="block font-semibold">{name}</span><span className="block text-[13.5px]" style={{ color: 'var(--muted)' }}>{sub}</span></>, right: <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{money(cents)}</span> });
  return (
    <div className="space-y-2">
      <VisitRows label="Your credit" rows={[
        s.serviceCents > 0 && row('s', 'Service credit', 'Comes off your services, up to what they cost', s.serviceCents),
        s.otherCents > 0 && row('o', 'Store credit', 'Comes off anything', s.otherCents),
      ]} />
      <div className="px-1"><VisitMuted>At checkout it comes off what’s left to pay by itself{s.serviceCents > 0 && s.otherCents > 0 ? ', service credit first' : ''}. Want to keep some for later? Just say so at checkout.</VisitMuted></div>
    </div>
  );
}

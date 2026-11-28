'use client';
// src/components/tidy/TidySheet.tsx — TIDY A DAY, from the Calendar (design boards L and M: Tidy my day isn't its own
// page anymore). A manager picks any provider and day; anyone else tidies their own. The plans, asks and light days are
// Tidy my day's own panel (components/tidy/TidyPanel), which asks once more before texting anyone. What happens when a
// gap opens, and the limits, are in Automations (components/tidy/GapSettings).
import * as React from 'react';
import Link from 'next/link';
import { TidyPanel } from '@/components/tidy/TidyPanel';
import { payPost } from '@/components/pay/pay-client';

const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))';

/** `staffId` 'me' (or empty) is whoever is signed in. */
export function TidySheet({ tenantId, staffId, date, onClose }: { tenantId: string; staffId?: string | null; date: string; onClose: () => void }) {
  const [s, setS] = React.useState<any>(null); const [who, setWho] = React.useState(''); const [day, setDay] = React.useState(date);
  React.useEffect(() => { if (!tenantId) return;
    void payPost('/api/tidy', { tenantId, action: 'settings' }).then((r: any) => { setS(r); if (!r?.ok) return;
      const want = staffId && staffId !== 'me' && r.boss && (r.staff || []).some((m: any) => m.id === staffId) ? staffId : null;
      setWho(want || ((r.staff || []).some((m: any) => m.id === r.me) ? r.me : r.boss ? r.staff?.[0]?.id || '' : r.me || '')); }).catch(() => setS({ ok: false })); }, [tenantId, staffId]);
  // A dialog: focus starts on Close once (not again when the Calendar behind it redraws), Tab stays inside, Escape
  // closes it unless a question inside it is open (that question takes Escape first), and focus goes back on close.
  const close = React.useRef<HTMLButtonElement>(null); const box = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose); onCloseRef.current = onClose;
  React.useEffect(() => { const prev = document.activeElement as HTMLElement | null; close.current?.focus();
    return () => { if (prev && document.contains(prev)) prev.focus(); }; }, []);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onCloseRef.current(); return; }
    if (e.key !== 'Tab' || !box.current) return;
    const f = Array.from(box.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
    if (!f.length) return; const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || !box.current.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !box.current.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="Tidy a day" className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" onClick={onClose} onKeyDown={keys}>
      <div ref={box} className="max-h-[92vh] w-full max-w-[720px] overflow-y-auto rounded-t-3xl p-5 sm:rounded-3xl" style={{ background: 'hsl(var(--background))', color: INK }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div><p className="text-[20px] font-semibold">Tidy a day</p>
            <p className="text-[14px]" style={{ color: MUTED }}>Close a gap by moving {s?.boss ? 'a provider’s' : 'your'} own clients earlier, so the free time ends up at the end of the day.</p></div>
          <button ref={close} type="button" onClick={onClose} className="h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'hsl(var(--secondary))' }}>Close</button>
        </div>
        {s?.ok && <div className="mb-4 flex flex-wrap items-center gap-2">
          {s.boss && (s.staff || []).length > 1 && <select aria-label="Provider" value={who} onChange={(e) => setWho(e.target.value)} className="h-11 rounded-full border bg-card px-4 text-[14px]" style={{ borderColor: LINE }}>
            {(s.staff || []).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
          <input type="date" aria-label="Day" value={day} onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setDay(e.target.value); }} className="h-11 rounded-full border bg-card px-4 text-[14px]" style={{ borderColor: LINE }} />
        </div>}
        {!s ? <p className="text-[14px]" style={{ color: MUTED }}>Loading…</p>
          : !s.ok ? <p className="text-[14px]" style={{ color: MUTED }}>{String(s.error || 'Tidy my day couldn’t be loaded. Close this and try again.')}</p>
          : who ? <TidyPanel key={`${who}${day}`} tenantId={tenantId} staffId={who} date={day} whose={who !== s.me ? String((s.staff || []).find((m: any) => m.id === who)?.name || '').split(' ')[0] || null : null} />
          : <p className="text-[14px]" style={{ color: MUTED }}>There’s no provider to tidy a day for.</p>}
        {s?.ok && <p className="mt-4 text-[13px]" style={{ color: MUTED }}>What happens when a gap opens, and the limits for moving clients, are set in <Link href="/settings/automations#gaps" className="font-semibold underline underline-offset-2" style={{ color: INK }}>Automations</Link>.</p>}
      </div>
    </div>
  );
}

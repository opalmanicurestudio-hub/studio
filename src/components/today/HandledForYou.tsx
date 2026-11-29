'use client';
// src/components/today/HandledForYou.tsx — WHAT WENT OUT, EXACTLY (design board N, part three). Beside the list on
// Today, for a manager or the front desk: each message that went out on its own today (lib/today-sent, read through
// api/today 'sent' every ten minutes while the page is in view), with See what was sent: the words exactly as they went,
// how each went (delivered, opened, or didn't arrive), Change this message (Settings, Messages, open on it, for those
// who run the settings) and the message log.
import * as React from 'react';
import Link from 'next/link';
import { Glass } from '@/components/today/TodayView';
import { payPost } from '@/components/pay/pay-client';
import type { SentRow } from '@/lib/today-sent';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', green = '#1f7a4d', greenSoft = '#eaf6ef', amber = '#b45309', amberSoft = '#fff7ed';
const link = 'inline-flex min-h-[44px] items-center text-[13.5px] font-semibold underline-offset-2 hover:underline';

/** Today's rows, read now and every ten minutes while the page is in view. */
export function useSentToday(tenantId: string | undefined, on: boolean): SentRow[] | null {
  const [rows, setRows] = React.useState<SentRow[] | null>(null);
  React.useEffect(() => {
    if (!tenantId || !on) { setRows(null); return; } let live = true;
    const load = () => { if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      payPost('/api/today', { tenantId, action: 'sent' }).then((r: any) => { if (live && r?.ok) setRows(Array.isArray(r.rows) ? r.rows : []); }).catch(() => {}); };
    // (Back in view after a while away: read again, so it isn't a tick behind.)
    const seen = () => { if (document.visibilityState === 'visible') load(); };
    load(); const id = setInterval(load, 10 * 60000); document.addEventListener('visibilitychange', seen);
    return () => { live = false; clearInterval(id); document.removeEventListener('visibilitychange', seen); };
  }, [tenantId, on]);
  return rows;
}

export function HandledForYou({ rows, canChange }: { rows: SentRow[] | null; canChange: boolean }) {
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  return (
    <Glass className="p-5 md:p-6" delay={0.28} label="Handled for you">
      <h2 className="m-0 text-[17px] font-semibold" style={{ color: ink }}>Handled for you</h2>
      <p className="m-0 mb-2 text-[13.5px]" style={{ color: muted }}>What went out on its own today, word for word.</p>
      {rows === null ? <p className="m-0 text-[14px]" style={{ color: muted }}>Looking…</p>
        : !rows.length ? <p className="m-0 text-[14px]" style={{ color: muted }}>Nothing has gone out on its own yet today.</p>
        : <ul className="m-0 list-none p-0">{rows.slice(0, 12).map((r) => {
          const isOpen = !!open[r.id]; const pid = `sent-${r.id.replace(/[^A-Za-z0-9_-]/g, '-')}`;
          return (
            <li key={r.id} className="border-t py-2" style={{ borderColor: line }}>
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0"><span className="block text-[14px] font-semibold" style={{ color: ink }}>{r.title}</span>
                  <span className="block text-[13px]" style={{ color: muted }}>{r.sub}</span></span>
                <button type="button" aria-expanded={isOpen} aria-controls={pid} onClick={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))}
                  className="inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3 text-[13.5px] font-semibold" style={{ color: ink }}>{isOpen ? 'Hide it' : 'See what was sent'}</button>
              </div>
              {isOpen && (
                <div id={pid} className="mt-1 space-y-2.5 rounded-[16px] p-3" style={{ background: soft }}>
                  {r.parts.map((p, i) => (
                    <div key={i} className="space-y-1.5">
                      {p.channel === 'email' && p.subject ? <p className="m-0 text-[12.5px]" style={{ color: muted }}>Subject <span className="font-semibold" style={{ color: ink }}>{p.subject}</span></p> : null}
                      <p className="m-0 whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 text-[14px] leading-snug" style={{ background: '#fff', color: ink }}>{p.text}</p>
                      <span className="inline-flex rounded-full px-2.5 py-1 text-[12.5px] font-semibold" style={p.tone === 'warn' ? { background: amberSoft, color: amber } : p.tone === 'good' ? { background: greenSoft, color: green } : { background: '#fff', color: muted }}>{p.pill}</span>
                    </div>))}
                  {r.note ? <p className="m-0 text-[13px]" style={{ color: amber }}>{r.note}</p> : null}
                  <div className="flex flex-wrap gap-x-4">
                    {canChange ? <Link href={`/settings/messages?kind=${encodeURIComponent(r.kind)}`} className={link} style={{ color: ink }}>Change this message</Link> : null}
                    <Link href="/message-log" className={link} style={{ color: ink }}>Open the message log</Link>
                  </div>
                </div>)}
            </li>);
        })}</ul>}
    </Glass>
  );
}

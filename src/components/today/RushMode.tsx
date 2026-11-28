'use client';
// src/components/today/RushMode.tsx — RUSH MODE (design board I; lib/today-rush). Today with only the counter and what
// can’t wait, in bigger type with bigger buttons, until the time it says or Done with the rush. The counter’s guests
// waiting for their order, with the counter’s own buttons and steps (api/counter, as app/(app)/counter): Call (said out
// loud on this device, and marked called on every counter screen), then Handed over, or Call again; a delivery app’s
// order, Picked up by the courier. When the counter needs something first (bags to scan, an allergy the kitchen hasn’t
// noted, a manager), it says so, with the counter a tap away. The drive-thru in a line, what the kitchen has ready to
// carry out, and the cards that can’t wait. Everything else waits on the normal Today page.
import * as React from 'react';
import Link from 'next/link';
import { send } from '@/lib/outbox';
import { sayReady } from '@/lib/say-ready';
import { rushRows, driveLine, type RushNow, type RushRow } from '@/lib/today-rush';
import type { TodayItem } from '@/lib/today-items';
import { Glass, NeedsYou, type Run } from '@/components/today/TodayView';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', amber = '#b45309', green = '#1f7a4d', greenSoft = '#eaf6ef';
const big = 'inline-flex min-h-[56px] items-center justify-center rounded-full px-5 text-[16px] font-semibold disabled:opacity-60';
const hereAsked = () => { try { const v = localStorage.getItem('selectedLocationId'); return v ? { locationId: v } : {}; } catch { return {}; } };

type Props = { tenantId: string; data: RushNow | null; until: string; onDone: () => void; reload: () => void; items: TodayItem[]; run: Run; children?: React.ReactNode };

export function RushMode({ tenantId, data, until, onDone, reload, items, run, children }: Props) {
  // (A clock for the waits, each second; only while rush mode is open.)
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const head = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { head.current?.focus(); }, []);
  // What was just done here shows at once, before the next read: called, or handed over.
  const [called, setCalled] = React.useState<Record<string, string>>({});
  const [gone, setGone] = React.useState<Set<string>>(() => new Set());
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<Record<string, { text: string; counter: boolean }>>({});
  const [said, setSaid] = React.useState('');
  const orders = React.useMemo(() => (data?.counter || []).filter((o) => !gone.has(o.carId)).map((o) => (called[o.carId] && !o.calledAt ? { ...o, calledAt: called[o.carId] } : o)), [data, gone, called]);
  const rows = rushRows(orders, now, data?.target || 300);
  // (How many are waiting in all: only the 24 who have waited longest are shown.)
  const waiting = Math.max(rows.length, (data?.waiting || 0) - (data?.counter || []).filter((o) => gone.has(o.carId)).length);
  const drive = data ? driveLine(data.drive, now) : null;
  const soon = items.filter((it) => it.soon && !it.id.startsWith('rush_'));

  const post = async (body: any) => {
    const r = await send('/api/counter', { tenantId, channel: 'counter', ...hereAsked(), ...body }, { label: 'Counter', auth: 'user', keep: false, tenantId });
    return r.d && typeof r.d === 'object' ? (r.d as any) : { ok: false, error: 'That didn’t go through. Try again.' };
  };
  const act = async (r: RushRow, what: 'call' | 'gone') => {
    setBusy(`${what}-${r.id}`); setErr((e) => { const n = { ...e }; delete n[r.id]; return n; });
    if (what === 'call') sayReady(r.number, r.name);
    const d = await post(what === 'call' ? { action: 'call', carId: r.id } : { action: 'move', carId: r.id, to: 'gone' }).catch(() => ({ ok: false, error: 'No connection. Try again.' }));
    setBusy(null);
    if (d.ok) {
      if (what === 'call') { setCalled((c) => ({ ...c, [r.id]: new Date().toISOString() })); setSaid(`${r.title} was called.`); }
      else { setGone((g) => new Set(g).add(r.id)); setSaid(r.next === 'courier' ? `${r.title} was picked up.` : `${r.title} was handed over.`); }
    } else {
      // The counter needs something first: bags to scan, an allergy noted, or a manager. Said here, done at the counter.
      const atCounter = d.code === 'bags' || d.code === 'allergy' || !!d.needsManager || !!d.needsStaff;
      setErr((e) => ({ ...e, [r.id]: { text: d.code === 'bags' ? 'Its bag labels need scanning first.' : String(d.error || 'That didn’t go through. Try again.'), counter: atCounter } }));
    }
    reload();
  };

  return (
    <div className="space-y-5 md:space-y-6">
      <Glass className="flex flex-col gap-4 p-5 md:flex-row md:items-center md:p-6" label="Rush mode">
        <div className="min-w-0 flex-1">
          <h2 ref={head} tabIndex={-1} className="m-0 text-[28px] font-semibold tracking-[-0.02em] outline-none" style={{ color: ink }}>Rush mode</h2>
          <p className="m-0 mt-1 text-[16px] leading-snug" style={{ color: muted }}>Only the counter and what can’t wait. It turns off at {until}, or when you’re done.</p>
        </div>
        <button type="button" onClick={onDone} className={`${big} text-white`} style={{ background: ink }}>Done with the rush</button>
      </Glass>
      <p role="status" aria-live="polite" className="sr-only">{said}</p>

      {data?.counter && (
        <Glass className="p-4 md:p-6" label="On the counter">
          <h2 className="m-0 mb-3 px-1 text-[21px] font-semibold" style={{ color: ink }}>{waiting ? `On the counter, ${waiting} waiting` : 'On the counter'}</h2>
          {rows.length === 0 ? <p className="m-0 px-1 text-[16px]" style={{ color: muted }}>No one is waiting for an order right now.</p> : (
            <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((r) => {
                const e = err[r.id];
                return (
                  <li key={r.id} className="flex flex-col gap-2 rounded-[20px] border p-4" style={{ borderColor: r.next === 'call' || r.next === 'courier' ? '#cfe8da' : line, background: r.next === 'call' || r.next === 'courier' ? greenSoft : '#fff' }}>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="m-0 min-w-0 truncate text-[24px] font-semibold tracking-[-0.01em]" style={{ color: ink }}>{r.title}{r.tag ? <span className="ml-2 text-[15px] font-medium" style={{ color: muted }}>{r.tag}</span> : null}</h3>
                      <span className="shrink-0 text-[20px] tabular-nums" style={{ color: r.over ? amber : muted }} aria-label={`Waiting ${r.wait}`}>{r.wait}</span>
                    </div>
                    {r.items && <p className="m-0 text-[15px] leading-snug" style={{ color: ink }}>{r.items}</p>}
                    <p className="m-0 text-[15px] leading-snug" style={{ color: r.stateTone === 'good' ? green : r.stateTone === 'warn' ? amber : muted }}>{r.state}</p>
                    {r.next === 'call' && <button type="button" disabled={busy !== null} onClick={() => void act(r, 'call')} className={`${big} mt-1 w-full text-white`} style={{ background: ink }}>Call {r.name || r.number}</button>}
                    {r.next === 'hand' && <div className="mt-1 flex gap-2">
                      <button type="button" disabled={busy !== null} onClick={() => void act(r, 'gone')} className={`${big} flex-1 text-white`} style={{ background: ink }}>Handed over</button>
                      <button type="button" disabled={busy !== null} onClick={() => void act(r, 'call')} className={`${big} border bg-white`} style={{ borderColor: line, color: ink }}>Call again</button>
                    </div>}
                    {r.next === 'courier' && <button type="button" disabled={busy !== null} onClick={() => void act(r, 'gone')} className={`${big} mt-1 w-full text-white`} style={{ background: ink }}>Picked up by the courier</button>}
                    {e && <p role="alert" className="m-0 text-[14.5px] font-semibold" style={{ color: amber }}>{e.text}{e.counter ? <> <Link href="/counter" className="inline-flex min-h-[44px] items-center underline underline-offset-2">Open the counter</Link></> : null}</p>}
                  </li>
                );
              })}
            </ul>
          )}
          {waiting > rows.length && rows.length > 0 && <p className="m-0 mt-3 px-1 text-[15px]" style={{ color: muted }}>These are the {rows.length} who have waited longest. {waiting - rows.length} more {waiting - rows.length === 1 ? 'is' : 'are'} on the counter’s list. <Link href="/counter" className="inline-flex min-h-[44px] items-center font-semibold underline underline-offset-2" style={{ color: ink }}>Open the counter</Link></p>}
        </Glass>
      )}

      {drive && (
        <Glass className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between md:p-6" label="Drive-thru">
          <div className="min-w-0"><h2 className="m-0 text-[19px] font-semibold" style={{ color: ink }}>Drive-thru</h2><p className="m-0 mt-0.5 text-[16px]" style={{ color: data?.drive?.rush ? amber : muted }}>{drive}</p></div>
          <Link href="/drive-live" className={`${big} border bg-white`} style={{ borderColor: line, color: ink }}>Open Drive-thru live</Link>
        </Glass>
      )}

      {children}

      {soon.length > 0 && <NeedsYou items={soon} pick="all" later={null} run={run} title="What can’t wait" empty="Nothing can’t wait right now." />}

      <p className="m-0 px-1 text-[14px]" style={{ color: muted }}>Everything else waits on the normal Today page. Nothing is lost while rush mode is on.</p>
    </div>
  );
}

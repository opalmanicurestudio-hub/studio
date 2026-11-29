'use client';
// src/components/today/MaintenanceToday.tsx — MAINTENANCE ON TODAY (design board O; lib/maintenance-routing,
// api/maintenance-report). Beside the list: Report a problem (what's wrong, what kind, where, how soon, a photo), sent
// on its own to the person the business chose for that kind; and each open problem as it goes. A manager sees every
// one; anyone else, the ones they reported.
import * as React from 'react';
import Link from 'next/link';
import { collection, limit, query, where } from 'firebase/firestore';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { Glass } from '@/components/today/TodayView';
import { payPost } from '@/components/pay/pay-client';
import { ROUTE_KINDS, SOON, ticketView, ticketsFor, type Soon } from '@/lib/maintenance-routing';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', green = '#1f7a4d', greenSoft = '#eaf6ef', amber = '#b45309', amberSoft = '#fff7ed', blue = '#3d5a99';
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50';
const chip = 'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-[13.5px] font-semibold';

/** A phone photo made small enough to send (at most 1280 px across, as a JPEG). */
function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { const k = Math.min(1, 1280 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.8)); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That photo couldn’t be read. Try another.')); };
    img.src = url;
  });
}

export function MaintenanceToday({ tenantId, me, manager, timeZone, now }: { tenantId: string; me: string | null; manager: boolean; timeZone: string; now: number }) {
  const { firestore } = useFirebase();
  const { data: tickets } = useCollection<any>(useMemoFirebase(() => (firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/tickets`), where('status', 'in', ['open', 'in_progress']), limit(100)) : null), [firestore, tenantId]));
  const shown = React.useMemo(() => ticketsFor(tickets || [], me, manager).slice(0, 6).map((t) => ticketView(t, { now, timeZone, me, manager })), [tickets, me, manager, now, timeZone]);
  const [form, setForm] = React.useState(false); const [said, setSaid] = React.useState('');
  return (
    <Glass className="p-5 md:p-6" delay={0.22} label="Maintenance">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[17px] font-semibold" style={{ color: ink }}>Maintenance</h2>
        {!form ? <button type="button" onClick={() => { setForm(true); setSaid(''); }} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Report a problem</button> : null}
      </div>
      <p className="m-0 mb-2 text-[13.5px]" style={{ color: muted }}>{manager ? 'Every open problem, who has it, and what happened on its own.' : 'The problems you reported, and how they’re going.'}</p>
      {said ? <p role="status" className="m-0 mb-2 rounded-[14px] px-3 py-2 text-[14px] font-semibold" style={{ background: greenSoft, color: green }}>{said}</p> : null}
      {form ? <ReportForm tenantId={tenantId} onDone={(s) => { setForm(false); setSaid(s); }} onCancel={() => setForm(false)} /> : null}
      {tickets === null ? <p className="m-0 text-[14px]" style={{ color: muted }}>Looking…</p>
        : !shown.length ? <p className="m-0 text-[14px]" style={{ color: muted }}>{manager ? 'Nothing open. A problem anyone reports shows here.' : 'Nothing you reported is open.'}</p>
        : <ul className="m-0 list-none p-0">{shown.map((v) => (
          <li key={v.id} className="border-t py-2.5" style={{ borderColor: line }}>
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 text-[14px] font-semibold" style={{ color: ink }}>{v.title}</span>
              <span className="shrink-0 rounded-full px-2.5 py-1 text-[12.5px] font-semibold" style={v.tone === 'warn' ? { background: amberSoft, color: amber } : v.tone === 'blue' ? { background: '#e6ecf7', color: blue } : { background: soft, color: muted }}>{v.flag}</span>
            </div>
            <p className="m-0 text-[13px]" style={{ color: muted }}>{v.by}</p>
            {v.lines.length ? <ul className="m-0 mt-1 list-none space-y-0.5 p-0">{v.lines.map((l, i) => (
              <li key={i} className="grid grid-cols-[64px_minmax(0,1fr)] gap-2 text-[13.5px]"><span style={{ color: muted }}>{l.t}</span><span style={{ color: ink }}>{l.text}</span></li>))}</ul> : null}
            {v.waiting ? <p className="m-0 mt-1 text-[13px]" style={{ color: amber }}>{v.waiting}</p> : null}
          </li>))}</ul>}
      {manager ? <Link href="/maintenance" className="mt-1 inline-flex min-h-[44px] items-center text-[13.5px] font-semibold" style={{ color: ink }}>Open Maintenance</Link> : null}
    </Glass>
  );
}

function ReportForm({ tenantId, onDone, onCancel }: { tenantId: string; onDone: (said: string) => void; onCancel: () => void }) {
  const [what, setWhat] = React.useState(''); const [kind, setKind] = React.useState('equipment'); const [where, setWhere] = React.useState('');
  const [soon, setSoon] = React.useState<Soon>('wait'); const [photo, setPhoto] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState('');
  const box = React.useRef<HTMLTextAreaElement>(null); React.useEffect(() => { box.current?.focus(); }, []);
  const pick = async (f: File | undefined) => { if (!f) return; try { setPhoto(await shrink(f)); setErr(''); } catch (e: any) { setErr(String(e?.message || 'That photo couldn’t be read.')); } };
  const send = async () => {
    if (!what.trim()) { setErr('Say what’s wrong, then send it.'); box.current?.focus(); return; }
    setBusy(true); setErr('');
    const r: any = await payPost('/api/maintenance-report', { tenantId, action: 'report', what, kind, where, soon, ...(photo ? { photo } : {}) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr(String(r?.error || 'That didn’t send. Try again.')); return; }
    const pic = photo && r.photo === false ? ' The photo couldn’t be added.' : '';
    onDone(r.sentTo ? `Sent. ${r.sentTo} was told on their own, and you’ll see their answer here.${pic}` : `Sent. ${r.why || 'It waits for a manager.'}${pic}`);
  };
  return (
    <div role="group" aria-label="Report a problem" className="mb-2 space-y-2.5 rounded-[16px] p-3" style={{ background: soft }}>
      <label className="block"><span className="text-[13.5px] font-semibold" style={{ color: ink }}>What’s wrong?</span>
        <textarea ref={box} value={what} rows={2} disabled={busy} onChange={(e) => { setWhat(e.target.value); setErr(''); }} aria-invalid={!!err && !what.trim()}
          className="mt-1 w-full rounded-xl border px-3 py-2 text-[15px] outline-none focus:border-[#16171a]" style={{ borderColor: line, background: '#fff', color: ink }} /></label>
      <div role="group" aria-label="What kind"><p className="m-0 mb-1 text-[13.5px] font-semibold" style={{ color: ink }}>What kind</p>
        <div className="flex flex-wrap gap-1.5">{ROUTE_KINDS.map((k) => <button key={k.value} type="button" aria-pressed={kind === k.value} onClick={() => setKind(k.value)} className={chip} style={kind === k.value ? { borderColor: ink, background: ink, color: '#fff' } : { borderColor: line, background: '#fff', color: ink }}>{k.label}</button>)}</div></div>
      <label className="block"><span className="text-[13.5px] font-semibold" style={{ color: ink }}>Where</span>
        <input value={where} disabled={busy} onChange={(e) => setWhere(e.target.value)} placeholder="The front door, station 3" className="mt-1 min-h-[44px] w-full rounded-xl border px-3 text-[15px] outline-none focus:border-[#16171a]" style={{ borderColor: line, background: '#fff', color: ink }} /></label>
      <div role="group" aria-label="How soon"><p className="m-0 mb-1 text-[13.5px] font-semibold" style={{ color: ink }}>How soon</p>
        <div className="flex flex-wrap gap-1.5">{SOON.map((s) => <button key={s.id} type="button" aria-pressed={soon === s.id} onClick={() => setSoon(s.id)} className={chip} style={soon === s.id ? { borderColor: ink, background: ink, color: '#fff' } : { borderColor: line, background: '#fff', color: ink }}>{s.label}</button>)}</div></div>
      <label className={`${chip} cursor-pointer`} style={{ borderColor: line, background: '#fff', color: ink }}>
        <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} />{photo ? 'Photo added. Change it' : 'Add a photo'}</label>
      {err ? <p role="alert" className="m-0 text-[14px] font-semibold" style={{ color: amber }}>{err}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={send} className={`${btn} text-white`} style={{ background: ink }}>{busy ? 'Sending…' : 'Send it'}</button>
        <button type="button" disabled={busy} onClick={onCancel} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Cancel</button>
      </div>
    </div>
  );
}

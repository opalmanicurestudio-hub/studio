'use client';
// src/components/visit/CounterButton.tsx — THEIR PROVIDER PUTS A GUEST'S FORMS ON THE COUNTER SCREEN (lib/counter-forms),
// with one tap from where they already answer "They're here": their Here for you card and the planner's side panel.
// Shown only when a counter screen is on and their guest still has forms left; once they're on it, the line says
// where, with "Take them off the screen". Only the visit's own provider sees the button (the server checks it too).
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { counterOn, counterWords } from '@/lib/counter-forms';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', AMBER = '#b45309';

async function call(path: string, body: any): Promise<any> {
  try {
    const tk = (await getAuth().currentUser?.getIdToken().catch(() => '')) || '';
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
    return await r.json().catch(() => ({ ok: false }));
  } catch { return { ok: false, error: 'That didn’t go through. Check the connection and try again.' }; }
}

export function CounterButton({ tenantId, visit }: { tenantId: string; visit: any }) {
  const [info, setInfo] = React.useState<{ screen: boolean; left: number } | null>(null);
  const [busy, setBusy] = React.useState(false); const [pick, setPick] = React.useState<{ id: string; label: string }[] | null>(null);
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  const fc = visit?.formsCounter || null;
  const signed = Array.isArray(visit?.signedForms) ? visit.signedForms.length : 0;
  // (Asked again whenever the visit's forms or its counter screen change.)
  const key = `${visit?.id}|${fc?.sentAt || ''}|${fc?.doneAt || ''}|${fc?.endedAt || ''}|${signed}`;
  React.useEffect(() => {
    let live = true;
    void call('/api/counter-screens', { tenantId, action: 'me', ids: [visit.id] }).then((d) => { if (live && d?.ok) setInfo({ screen: !!d.screen, left: Number(d.left?.[visit.id]) || 0 }); });
    return () => { live = false; };
  }, [key, tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const on = counterOn(fc);
  const words = counterWords(fc, (v) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
  if (!info?.screen && !words) return null;
  const go = async (screen: string | null, off = false) => {
    setBusy(true); setSaid(null);
    const d = await call('/api/desk/arrivals', { tenantId, action: off ? 'counter_off' : 'counter', id: visit.id, ...(screen ? { screen } : {}) });
    setBusy(false);
    if (!off && d?.choose && Array.isArray(d.screens)) { setPick(d.screens.map((x: any) => ({ id: String(x.id), label: String(x.label) }))); return; }
    setPick(null);
    setSaid(d?.ok ? { ok: true, text: off ? 'Taken off the screen.' : `On ${d.label || 'the counter screen'} now, open for them to sign.` } : { ok: false, text: String(d?.error || 'That didn’t go through. Try again.') });
  };
  const pill = 'min-h-[44px] rounded-xl px-3 text-[14px] font-semibold disabled:opacity-60';
  return (
    <div className="space-y-2">
      {words && <p className="text-[13.5px]" style={{ color: MUTED }}>{words}</p>}
      {info?.screen && on && <button type="button" disabled={busy} onClick={() => void go(null, true)} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>{busy ? 'Taking them off…' : 'Take them off the screen'}</button>}
      {info?.screen && !on && info.left > 0 && (pick
        ? <div role="group" aria-label="Which screen?" className="flex flex-wrap items-center gap-2"><span className="text-[13.5px]" style={{ color: MUTED }}>Which screen?</span>
            {pick.map((x) => <button key={x.id} type="button" disabled={busy} onClick={() => void go(x.id)} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>{x.label}</button>)}
            <button type="button" onClick={() => setPick(null)} className={pill} style={{ color: MUTED }}>Cancel</button></div>
        : <button type="button" disabled={busy} onClick={() => void go(null)} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>
            {busy ? 'Putting them there…' : `Forms to the counter screen (${info.left} left)`}</button>)}
      {said && <p role={said.ok ? 'status' : 'alert'} className="text-[13.5px]" style={{ color: said.ok ? MUTED : AMBER }}>{said.text}</p>}
    </div>);
}

/** The provider's own choice (lib/counter-forms opensAtCheckIn): their guests' forms open on the counter screen as they
 *  check in there, with nothing for them to tap while they're with a client. Shown only when a counter screen is on. */
export function CounterChoiceRow({ tenantId, accent = INK, className = '', style }: { tenantId: string; accent?: string; className?: string; style?: React.CSSProperties }) {
  const [st, setSt] = React.useState<{ screen: boolean; on: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState('');
  React.useEffect(() => { let live = true; void call('/api/counter-screens', { tenantId, action: 'me', ids: [] }).then((d) => { if (live && d?.ok) setSt({ screen: !!d.screen, on: !!d.atCheckIn }); }); return () => { live = false; }; }, [tenantId]);
  if (!st?.screen) return null;
  const flip = async () => {
    const next = !st.on; setBusy(true); setErr('');
    const d = await call('/api/counter-screens', { tenantId, action: 'choice', on: next }); setBusy(false);
    if (d?.ok) setSt({ ...st, on: !!d.atCheckIn }); else setErr(String(d?.error || 'That didn’t save. Try again.'));
  };
  return (
    <section aria-label="Guests’ forms" className={`space-y-1.5 ${className}`} style={style}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">Open my guests’ forms on the counter screen</p>
          <p className="text-[13.5px] leading-snug" style={{ color: MUTED }}>When a guest of yours checks in there with their booking’s QR code or code and has forms left, they open right on the screen. Nothing for you to tap while you’re with a client; you’re told when they’re done.</p>
        </div>
        <button type="button" role="switch" aria-checked={st.on} aria-label="Open my guests’ forms on the counter screen" disabled={busy} onClick={() => void flip()}
          className="grid h-11 w-14 shrink-0 place-items-center disabled:opacity-60">
          <span aria-hidden className="relative block h-[30px] w-[50px] rounded-full transition-colors" style={{ background: st.on ? accent : '#d9dadd' }}>
            <span className="absolute top-[3px] h-6 w-6 rounded-full bg-white transition-all" style={{ left: st.on ? 23 : 3 }} /></span>
        </button>
      </div>
      {err && <p role="alert" className="text-[13.5px]" style={{ color: AMBER }}>{err}</p>}
    </section>);
}

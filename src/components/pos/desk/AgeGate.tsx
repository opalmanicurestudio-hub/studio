'use client';
// src/components/pos/desk/AgeGate.tsx — BEFORE THE PAYMENT: A SALE WITH SOMETHING SOLD ONLY TO ADULTS (lib/id-age). The
// barcode on the back of their driver's license or ID card is scanned and read right here (their birth date never
// leaves this screen), or the team checks the ID by eye. Old enough: the sale goes ahead, with "ID checked" kept on it.
// Too young, or an expired ID: it doesn't, until those items come off the sale. `handover`: the same check as an order
// from the lounge is handed over (components/kitchen/IdCheck), worded for that.
import * as React from 'react';
import { ScanGate } from '@/components/retail/ScanGate';
import { idVerdict, type AgeCheck } from '@/lib/id-age';

const MUTED = 'var(--muted)', WARN = 'var(--warn)';
const todayHere = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function AgeGate({ need, check, onCheck, handover }: { need: { min: number; names: string[] }; check: AgeCheck | null; onCheck: (c: AgeCheck | null) => void; handover?: boolean }) {
  const [scan, setScan] = React.useState(false);
  const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  if (!need.min) return null;
  const what = need.names.length ? `${need.names.slice(0, 3).join(', ')}${need.names.length > 3 ? ' and more' : ''}` : 'Something on this sale';
  const read = (text: string) => {
    const v = idVerdict(text, need.min, todayHere());
    if (v.kind === 'unread') { setSaid({ ok: false, text: 'That barcode couldn’t be read as an ID. Scan the large barcode on the back of the card, or check it by eye.' }); return; }
    setScan(false);
    if (v.kind === 'expired') { setSaid({ ok: false, text: 'This ID has expired. Ask for a current one.' }); return; }
    if (v.kind === 'young') { setSaid({ ok: false, text: handover ? `They’re under ${need.min}, so ${need.names.length === 1 ? 'it' : 'these'} can’t be handed over. Offer them something else instead.` : `They’re under ${need.min}. Take ${need.names.length === 1 ? 'it' : 'those items'} off the sale to go on.` }); return; }
    setSaid({ ok: true, text: `${need.min} or over. ID checked.` }); onCheck({ min: need.min, how: 'scan' });
  };
  if (check && check.min >= need.min) return (
    <div role="status" className="teach-fade flex items-center gap-2 rounded-2xl px-4 py-3 text-[14px]" style={{ background: 'color-mix(in srgb, var(--ok, #1f7a4d) 10%, var(--card))' }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2.5" /><path d="M14 10h4M14 14h3" /></svg>
      <span className="flex-1">ID checked: {need.min} or over{check.how === 'eye' ? ', by eye' : ', scanned'}.</span>
      <button type="button" onClick={() => { onCheck(null); setSaid(null); }} className="h-11 px-2 text-[13px] font-semibold underline underline-offset-4" style={{ color: MUTED }}>Check again</button>
    </div>);
  return (
    <div className="teach-fade space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, var(--card))' }} aria-label="ID check">
      <p className="flex items-start gap-2 text-[14px]">
        <svg className="mt-0.5 shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="12" r="2.5" /><path d="M14 10h4M14 14h3" /></svg>
        <span><span className="font-semibold">Check their ID first.</span> {what} {need.names.length === 1 ? 'is' : 'are'} {handover ? 'only for guests' : 'sold only to people'} {need.min} or over.</span>
      </p>
      {scan ? <div className="overflow-hidden rounded-2xl"><ScanGate reads="id" onScan={read} label="Point at the large barcode on the back of the card" /></div> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => { setScan((v) => !v); setSaid(null); }} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--card)' }}>{scan ? 'Stop scanning' : 'Scan their ID'}</button>
        <button type="button" onClick={() => { setScan(false); setSaid({ ok: true, text: `${need.min} or over, checked by eye.` }); onCheck({ min: need.min, how: 'eye' }); }} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--card)' }}>I checked it by eye: {need.min} or over</button>
      </div>
      {said && <p role={said.ok ? 'status' : 'alert'} className="text-[14px]" style={{ color: said.ok ? MUTED : WARN }}>{said.text}</p>}
      <p className="text-[12.5px]" style={{ color: MUTED }}>The card is read on this screen only. Their birth date and ID number aren’t saved.</p>
    </div>);
}

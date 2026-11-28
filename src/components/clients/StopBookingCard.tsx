'use client';
// src/components/clients/StopBookingCard.tsx — STOP BOOKING A CLIENT, on their record (managers and the owner only;
// lib/offboard does it, lib/offboard-words has the words). Three levels, a reason for the team, what happens to what
// they have, the note to them (shown exactly as it goes), and one check before anything happens. Once stopped, the
// card shows since when, why and the history, with booking them again.
import { useEffect, useState } from 'react';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { LEVEL_LABEL, LEVEL_SUB, LEVEL_NOW, LEVEL_TAG, OFF_LEVELS, OFF_REASONS, whatHappens, noteFor, summaryFor, mustTell, canTell, type OffLevel, type OffFacts } from '@/lib/offboard-words';

type View = { level: OffLevel | null; offersPaused: boolean; since: string | null; by: string | null; reasons: string[]; note: string; history: any[]; hasEmail: boolean; hasPhone: boolean; facts: OffFacts };
const pill = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] disabled:opacity-50';
const btn = `${pill} font-semibold`;
const solid = `${btn} bg-[#16171a] text-white`;
const plain = `${btn} border border-[#ececee] bg-white text-[#16171a]`;
const day = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? new Date(n).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''; };
const short = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
const KIND: Record<string, string> = { stopped: 'Stopped', back: 'Booked again', offers_on: 'Offers back on' };

export function StopBookingCard({ tenantId, client }: { tenantId: string; client: any }) {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<OffLevel>('not_booked');
  const [why, setWhy] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState('');
  const [bal, setBal] = useState<'statement' | 'writeoff'>('statement');
  const [letter, setLetter] = useState(false);
  const [phase, setPhase] = useState<'edit' | 'check' | 'busy'>('edit');
  const [undoAsk, setUndoAsk] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const first = String(client?.firstName || client?.name || 'them').trim().split(/\s+/)[0] || 'them';

  const post = async (body: any) => {
    try {
      const r = await fetch('/api/clients/offboard', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, clientId: client.id, ...body }) });
      return await r.json();
    } catch { return { ok: false, error: 'That didn’t go through. Please check your connection and try again.' }; }
  };
  const load = async () => { const r = await post({ action: 'view' }); if (r?.ok) { setV(r); setErr(null); } else setErr(r?.error || 'This couldn’t be loaded.'); };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tenantId, client?.id, client?.offboard?.level, client?.offersPaused]);

  if (err && !v) return <p className="text-[14px] text-[#6d7075]">{err}</p>;
  if (!v) return null;
  const f = v.facts; const choice = { level, balance: bal, letter };
  const must = mustTell(f, level); const tell = must || (letter && canTell(level));
  const msg = tell ? noteFor(f, choice) : null;
  const reasons = OFF_REASONS.filter(([k]) => why[k]).map(([k]) => k);
  const ready = reasons.length > 0 || note.trim().length > 0;
  const goLabel = level === 'not_booked' ? `Stop booking ${first}` : level === 'desk_only' ? `Switch ${first} to desk only` : `Stop offers to ${first}`;

  const apply = async () => {
    setPhase('busy');
    const r = await post({ action: 'apply', level, reasons, note, balance: bal, letter });
    if (!r?.ok) { setErr(r?.error || 'That didn’t go through.'); setPhase('check'); return; }
    setDone(`${LEVEL_TAG[level as OffLevel]} from now on.${r.canceled ? ` ${r.canceled} visit${r.canceled === 1 ? '' : 's'} canceled.` : ''}${r.refundsQueued ? ' Their deposits are in Refunds to process.' : ''}${r.told ? ` ${first} was told by ${r.told}.` : tell ? ` The note to ${first} couldn’t be sent, so please contact them.` : ''}`);
    setOpen(false); setPhase('edit'); setErr(null); await load();
  };
  const undo = async () => { setPhase('busy'); const r = await post({ action: 'undo' }); setPhase('edit'); setUndoAsk(false); if (!r?.ok) { setErr(r?.error || 'That didn’t go through.'); return; } setDone(v.level === 'not_booked' ? `${first} can book again.` : `${first} is back to normal booking.`); await load(); };
  const offersOn = async () => { const r = await post({ action: 'offers_on' }); if (!r?.ok) { setErr(r?.error || 'That didn’t go through.'); return; } setDone(`Offers to ${first} are back on.`); await load(); };

  const history = (v.history || []).slice().reverse().map((h: any, i: number) => (
    <li key={i} className="grid grid-cols-[104px_minmax(0,1fr)] gap-3 border-t border-[#ececee] py-2.5 text-[14px]">
      <span className="font-semibold">{short(h.at)}</span>
      <span>{KIND[h.kind] || h.kind}{h.level && h.kind === 'stopped' ? `: ${LEVEL_TAG[h.level as OffLevel] || h.level}` : ''}{h.by ? `, by ${h.by}` : ''}{h.told ? `. Told by ${h.told}.` : ''}</span>
    </li>));

  return (
    <section aria-labelledby="stop-h" className="space-y-3 rounded-[26px] border border-[#ececee] bg-white p-5 text-[#16171a] md:p-6">
      {done && <p role="status" className="rounded-2xl bg-[#eaf6ef] px-4 py-3 text-[14px] font-semibold text-[#1f7a4d]">{done}</p>}
      {err && v && <p role="alert" className="rounded-2xl bg-[#fff7ed] px-4 py-3 text-[14px] text-[#b45309]">{err}</p>}

      {v.level && !open ? (<>
        <h2 id="stop-h" className="text-[17px] font-semibold">{LEVEL_LABEL[v.level]}</h2>
        <p className="text-[14px] text-[#6d7075]">Since {day(v.since)}{v.by ? `, by ${v.by}` : ''}. {LEVEL_NOW[v.level]}</p>
        {(v.reasons.length > 0 || v.note) && <div className="rounded-2xl bg-[#f5f5f7] px-4 py-3 text-[14px]">
          <p className="font-semibold">Why, for your team</p>
          {v.reasons.length > 0 && <p className="text-[#6d7075]">{OFF_REASONS.filter(([k]) => v.reasons.includes(k)).map(([, l]) => l).join(', ')}</p>}
          {v.note && <p className="mt-1 whitespace-pre-line">{v.note}</p>}
        </div>}
        {!undoAsk ? <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={plain} onClick={() => { setLevel(v.level as OffLevel); setWhy(Object.fromEntries(v.reasons.map((k) => [k, true]))); setNote(v.note); setOpen(true); setDone(null); }}>Change how far</button>
          <button type="button" className={plain} onClick={() => { setUndoAsk(true); setDone(null); }}>{v.level === 'not_booked' ? `Book ${first} again` : 'Back to normal booking'}</button>
        </div> : <div role="group" aria-label="Check before it happens" className="space-y-2 border-t border-[#ececee] pt-3 text-[14px]">
          <p className="font-semibold">This is what happens now</p>
          <p>{v.level === 'not_booked' ? `${first} can book online and by phone again.` : `${first} can book online again, without a deposit on every booking.`} Canceled visits stay canceled. Offers stay paused until you turn them back on, and the reason stays in their history.</p>
          <div className="flex flex-wrap gap-2"><button type="button" className={solid} disabled={phase === 'busy'} onClick={undo}>{v.level === 'not_booked' ? `Book ${first} again` : 'Back to normal booking'}</button><button type="button" className={plain} onClick={() => setUndoAsk(false)}>Cancel</button></div>
        </div>}
        {history.length > 0 && <ul className="pt-1">{history}</ul>}
      </>) : !open ? (<>
        <h2 id="stop-h" className="text-[17px] font-semibold">{v.offersPaused ? `Offers to ${first} are paused` : 'Stop booking or offers'}</h2>
        <p className="text-[14px] text-[#6d7075]">{v.offersPaused ? 'Since you booked them again. Their visits, reminders and receipts go as usual.' : 'For a client you no longer want to see, or who should stop hearing from you.'}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          {v.offersPaused && <button type="button" className={solid} onClick={offersOn}>Turn offers back on</button>}
          <button type="button" className={plain} onClick={() => { setOpen(true); setDone(null); }}>Stop booking or offers</button>
        </div>
        {history.length > 0 && <ul className="pt-1">{history}</ul>}
      </>) : (<>
        <h2 id="stop-h" className="text-[17px] font-semibold">{v.level ? 'Change how far' : `Stop booking ${first}`}</h2>
        <p className="text-[14px] text-[#6d7075]">Choose how far. Nothing happens until you check it and say yes.</p>

        <p className="pt-2 text-[15px] font-semibold">How far</p>
        <div className="space-y-2">{OFF_LEVELS.map((l) => (
          <button key={l} type="button" aria-pressed={level === l} onClick={() => { setLevel(l); setPhase('edit'); }}
            className={`block w-full rounded-[18px] border bg-white px-4 py-3 text-left ${level === l ? 'border-[#16171a] shadow-[inset_0_0_0_1px_#16171a]' : 'border-[#e2e2e6]'}`}>
            <span className="block text-[15px] font-semibold">{LEVEL_LABEL[l]}</span><span className="block text-[13.5px] text-[#6d7075]">{LEVEL_SUB[l]}</span>
          </button>))}</div>

        <p className="pt-3 text-[15px] font-semibold">Why, for your team</p>
        <div className="flex flex-wrap gap-2">{OFF_REASONS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={!!why[k]} onClick={() => setWhy((w) => ({ ...w, [k]: !w[k] }))}
            className={`${pill} border ${why[k] ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#e2e2e6] bg-white text-[#16171a]'}`}>{l}</button>))}</div>
        <label htmlFor="stop-why" className="block pt-1 text-[14px] font-semibold">What happened</label>
        <textarea id="stop-why" value={note} onChange={(e) => setNote(e.target.value.slice(0, 1000))} rows={4} className="w-full rounded-2xl border border-[#d9dade] p-3 text-[14.5px]" placeholder="Dates, visits and what was said" />
        <p className="text-[13.5px] text-[#6d7075]">Only managers and the owner see this. Write what happened, not who they are. Clients can ask what you keep about them.</p>

        <p className="pt-3 text-[15px] font-semibold">What they have with you</p>
        <ul>{whatHappens(f, choice).map((r, i) => (
          <li key={i} className="border-t border-[#ececee] py-3"><p className="text-[14.5px] font-semibold">{r.what}</p><p className="text-[13.5px] text-[#6d7075]">{r.then}</p>
            {r.choose && <div className="mt-2 flex flex-wrap gap-2">{([['statement', 'Send a final statement'], ['writeoff', 'Write it off']] as const).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={bal === k} onClick={() => setBal(k)} className={`${pill} border ${bal === k ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#e2e2e6] bg-white'}`}>{l}</button>))}</div>}
          </li>))}</ul>

        {canTell(level) && <>
          <p className="pt-3 text-[15px] font-semibold">Tell them</p>
          {must ? <p className="text-[13.5px] text-[#6d7075]">{first} is told, because {f.upcoming.length === 1 ? 'their visit is' : 'their visits are'} canceled and they could arrive otherwise.</p>
            : <><button type="button" role="switch" aria-checked={letter} onClick={() => setLetter((x) => !x)} className="inline-flex min-h-[44px] items-center gap-3 text-[14px] font-semibold">
                <span aria-hidden className={`relative block h-[26px] w-11 shrink-0 rounded-full ${letter ? 'bg-[#16171a]' : 'bg-[#d9dade]'}`}><span className={`absolute left-0 top-[3px] block h-5 w-5 rounded-full bg-[#fefefe] shadow transition-transform ${letter ? 'translate-x-[21px]' : 'translate-x-[3px]'}`} /></span>
                Send {first} a short note</button>
              <p className="text-[13.5px] text-[#6d7075]">Off unless you turn it on. It states the facts and the money, never the reason.</p></>}
          {msg && (v.hasEmail ? <div className="space-y-1"><p className="text-[13.5px] text-[#6d7075]">By email. Subject: {msg.subject}</p><div className="whitespace-pre-line rounded-[18px] border border-[#ececee] bg-white p-4 text-[14px] leading-relaxed">{msg.body}</div></div>
            : v.hasPhone ? <div className="space-y-1"><p className="text-[13.5px] text-[#6d7075]">By text, since there’s no email on file</p><div className="rounded-[18px] bg-[#ececee] p-3 text-[14px] leading-relaxed">{msg.text}</div></div>
            : <p className="rounded-2xl bg-[#fff7ed] px-4 py-3 text-[14px] text-[#b45309]">There’s no email or mobile number on file, so please contact {first} yourself.</p>)}
        </>}

        {phase === 'edit' ? <div className="flex flex-wrap gap-2 pt-3">
          <button type="button" className={solid} disabled={!ready} onClick={() => { setPhase('check'); setErr(null); }}>{goLabel}</button>
          <button type="button" className={`${btn} text-[#55585e]`} onClick={() => { setOpen(false); setErr(null); }}>Not now</button>
          {!ready && <p className="w-full text-[13.5px] text-[#6d7075]">Choose a reason or say what happened first.</p>}
        </div> : <div role="group" aria-label="Check before it happens" className="space-y-2 border-t border-[#ececee] pt-3 text-[14px]">
          <p className="font-semibold">This is what happens now</p>
          {summaryFor(f, choice, first).map((l, i) => <p key={i}>{l}</p>)}
          <div className="flex flex-wrap gap-2"><button type="button" className={solid} disabled={phase === 'busy'} onClick={apply}>{phase === 'busy' ? 'Working…' : goLabel}</button><button type="button" className={plain} disabled={phase === 'busy'} onClick={() => setPhase('edit')}>Cancel</button></div>
        </div>}
      </>)}
    </section>
  );
}

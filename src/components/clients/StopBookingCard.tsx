'use client';
// src/components/clients/StopBookingCard.tsx — BOOKING AND MESSAGING RESTRICTIONS, on a client's record (managers and
// the owner only; lib/offboard does it, lib/offboard-words has the words; design board R). Three levels, a reason for
// managers, what happens to each appointment and account item, the notice to the client (shown exactly as it is sent),
// and a review before anything changes. Once restricted, the card shows since when, why and the history, with
// restoring bookings. Not to be booked can also cover the online shop, ordering ahead, table reservations, event tickets
// and the academy (lib/restriction-scope), chosen here; and the online shop's own note on their email shows here too.
import { useEffect, useState } from 'react';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { LEVEL_LABEL, LEVEL_SUB, LEVEL_NOW, LEVEL_TAG, LEVEL_CONFIRM, OFF_LEVELS, OFF_REASONS, SCOPE_LABEL, whatHappens, noteFor, summaryFor, mustTell, canTell, scopeList, type OffLevel, type OffFacts, type OffScope } from '@/lib/offboard-words';

type View = { also: OffScope[]; scopes: OffScope[]; shopFlag: 'banned' | 'watch' | null; level: OffLevel | null; offersPaused: boolean; since: string | null; by: string | null; reasons: string[]; note: string; history: any[]; hasEmail: boolean; hasPhone: boolean; facts: OffFacts };
const pill = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] disabled:opacity-50';
const btn = `${pill} font-semibold`;
const solid = `${btn} bg-[#16171a] text-white`;
const plain = `${btn} border border-[#ececee] bg-white text-[#16171a]`;
const day = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? new Date(n).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''; };
const short = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
const KIND: Record<string, string> = { stopped: 'Restricted', back: 'Restriction removed', offers_on: 'Promotional messages resumed', scope: 'Where it applies changed' };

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
  const [also, setAlso] = useState<OffScope[]>([]);
  const [scopeEdit, setScopeEdit] = useState<OffScope[] | null>(null);
  const first = String(client?.firstName || client?.name || 'them').trim().split(/\s+/)[0] || 'them';

  const post = async (body: any) => {
    try {
      const r = await fetch('/api/clients/offboard', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, clientId: client.id, ...body }) });
      return await r.json();
    } catch { return { ok: false, error: 'The request could not be completed. Please check your connection and try again.' }; }
  };
  const load = async () => { const r = await post({ action: 'view' }); if (r?.ok) { setV(r); setErr(null); } else setErr(r?.error || 'This section could not be loaded.'); };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tenantId, client?.id, client?.offboard?.level, client?.offersPaused]);

  if (err && !v) return <p className="text-[14px] text-[#6d7075]">{err}</p>;
  if (!v) return null;
  const f = v.facts; const alsoNow = level === 'not_booked' ? also.filter((k) => v.scopes.includes(k)) : []; const choice = { level, balance: bal, letter, also: alsoNow };
  const must = mustTell(f, level); const tell = must || (letter && canTell(level));
  const msg = tell ? noteFor(f, choice) : null;
  const reasons = OFF_REASONS.filter(([k]) => why[k]).map(([k]) => k);
  const ready = reasons.length > 0 || note.trim().length > 0;
  const goLabel = LEVEL_CONFIRM[level];

  const apply = async () => {
    setPhase('busy');
    const r = await post({ action: 'apply', level, reasons, note, balance: bal, letter, also: alsoNow });
    if (!r?.ok) { setErr(r?.error || 'The request could not be completed. Please try again.'); setPhase('check'); return; }
    setDone(`Restriction saved: ${LEVEL_TAG[level as OffLevel]}.${r.canceled ? ` ${r.canceled} appointment${r.canceled === 1 ? '' : 's'} canceled.` : ''}${r.refundsQueued ? ' Deposits added to Refunds to process.' : ''}${r.membershipEnded ? ' Membership canceled.' : ''}${r.told ? ` Notice sent by ${r.told}.` : tell ? ` The notice could not be sent, so please contact ${first} directly.` : ''}`);
    setOpen(false); setPhase('edit'); setErr(null); await load();
  };
  const undo = async () => { setPhase('busy'); const r = await post({ action: 'undo' }); setPhase('edit'); setUndoAsk(false); if (!r?.ok) { setErr(r?.error || 'The request could not be completed. Please try again.'); return; } setDone(v.level === 'not_booked' ? `Bookings restored for ${first}.` : `Restriction removed for ${first}.`); await load(); };
  const saveScope = async () => { if (!scopeEdit) return; setPhase('busy'); const r = await post({ action: 'scope', also: scopeEdit }); setPhase('edit'); if (!r?.ok) { setErr(r?.error || 'The request could not be completed. Please try again.'); return; }
    setScopeEdit(null); setDone(r.also?.length ? `Now also applies to ${scopeList(r.also)}.` : 'Now applies to bookings only.'); await load(); };
  const toggle = (xs: OffScope[], k: OffScope) => (xs.includes(k) ? xs.filter((x) => x !== k) : [...xs, k]);
  const shopLine = v.shopFlag && (v.shopFlag === 'banned' ? `The online shop has marked ${first}’s email address Can’t check out online.` : `The online shop has a note on ${first}’s email address.`);
  const offers = async () => { const r = await post({ action: 'offers_on' }); if (!r?.ok) { setErr(r?.error || 'The request could not be completed. Please try again.'); return; } setDone(`Promotional messages resumed for ${first}.`); await load(); };

  const history = (v.history || []).slice().reverse().map((h: any, i: number) => (
    <li key={i} className="grid grid-cols-[104px_minmax(0,1fr)] gap-3 border-t border-[#ececee] py-2.5 text-[14px]">
      <span className="font-semibold">{short(h.at)}</span>
      <span>{KIND[h.kind] || h.kind}{h.level && h.kind === 'stopped' ? `: ${LEVEL_TAG[h.level as OffLevel] || h.level}` : ''}{h.kind === 'scope' ? `: ${Array.isArray(h.also) && h.also.length ? scopeList(h.also) : 'bookings only'}` : ''}{h.by ? `, by ${h.by}` : ''}{h.told ? `. Notified by ${h.told}.` : ''}</span>
    </li>));

  return (
    <section id="client-restrictions" aria-labelledby="stop-h" className="scroll-mt-24 space-y-3 rounded-[26px] border border-[#ececee] bg-white p-5 text-[#16171a] md:p-6">
      {done && <p role="status" className="rounded-2xl bg-[#eaf6ef] px-4 py-3 text-[14px] font-semibold text-[#1f7a4d]">{done}</p>}
      {err && v && <p role="alert" className="rounded-2xl bg-[#fff7ed] px-4 py-3 text-[14px] text-[#b45309]">{err}</p>}

      {v.level && !open ? (<>
        <h2 id="stop-h" className="text-[17px] font-semibold">{LEVEL_TAG[v.level]}</h2>
        {shopLine && <p className={`text-[14px] ${v.shopFlag === 'banned' ? 'text-[#b45309]' : 'text-[#6d7075]'}`}>{shopLine} You can see it on their orders.</p>}
        <p className="text-[14px] text-[#6d7075]">{v.since ? `Restricted on ${day(v.since)}${v.by ? ` by ${v.by}` : ''}. ` : ''}{LEVEL_NOW[v.level]}</p>
        {(v.reasons.length > 0 || v.note) && <div className="rounded-2xl bg-[#f5f5f7] px-4 py-3 text-[14px]">
          <p className="font-semibold">Reason (managers only)</p>
          {v.reasons.length > 0 && <p className="text-[#6d7075]">{OFF_REASONS.filter(([k]) => v.reasons.includes(k)).map(([, l]) => l).join(', ')}</p>}
          {v.note && <p className="mt-1 whitespace-pre-line">{v.note}</p>}
        </div>}
        {v.level === 'not_booked' && v.scopes.length > 0 && <div className="rounded-2xl border border-[#ececee] px-4 py-3 text-[14px]">
          <p className="font-semibold">Where it applies</p>
          {!scopeEdit ? <>
            <p className="text-[#6d7075]">{v.also.length ? `Bookings, and also ${scopeList(v.also)}, from their email address or phone number.` : 'Bookings only. Online orders and sign-ups elsewhere are not affected.'}</p>
            <button type="button" className="inline-flex min-h-[44px] items-center font-semibold underline underline-offset-2" onClick={() => { setScopeEdit(v.also); setDone(null); }}>Change where it applies</button>
          </> : <>
            <div className="mt-2 flex flex-wrap gap-2">{v.scopes.map((k) => <button key={k} type="button" aria-pressed={scopeEdit.includes(k)} onClick={() => setScopeEdit((xs) => toggle(xs || [], k))}
              className={`${pill} border ${scopeEdit.includes(k) ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#e2e2e6] bg-white text-[#16171a]'}`}>{SCOPE_LABEL[k]}</button>)}</div>
            <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={solid} disabled={phase === 'busy'} onClick={saveScope}>Save</button><button type="button" className={plain} onClick={() => setScopeEdit(null)}>Cancel</button></div>
          </>}
        </div>}
        {!undoAsk ? <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={plain} onClick={() => { setLevel(v.level as OffLevel); setWhy(Object.fromEntries(v.reasons.map((k) => [k, true]))); setNote(v.note); setAlso(v.also); setOpen(true); setDone(null); }}>Change level</button>
          <button type="button" className={plain} onClick={() => { setUndoAsk(true); setDone(null); }}>{v.level === 'not_booked' ? 'Restore bookings' : 'Remove restriction'}</button>
        </div> : <div role="group" aria-label="Please review before confirming" className="space-y-2 border-t border-[#ececee] pt-3 text-[14px]">
          <p className="font-semibold">Please review before confirming</p>
          <p>{v.level === 'not_booked' ? `${first} will be able to book online and by phone again. Canceled appointments stay canceled, and a canceled membership is not restarted.` : `${first} will be able to book online again without a deposit on every booking.`} Promotional messages stay paused until you resume them, and the reason remains in their history.</p>
          <div className="flex flex-wrap gap-2"><button type="button" className={solid} disabled={phase === 'busy'} onClick={undo}>{v.level === 'not_booked' ? 'Restore bookings' : 'Remove restriction'}</button><button type="button" className={plain} onClick={() => setUndoAsk(false)}>Back</button></div>
        </div>}
        {history.length > 0 && <ul className="pt-1">{history}</ul>}
      </>) : !open ? (<>
        <h2 id="stop-h" className="text-[17px] font-semibold">{v.offersPaused ? `Promotional messages are paused for ${first}` : 'Booking and messaging restrictions'}</h2>
        {shopLine && <p className={`text-[14px] ${v.shopFlag === 'banned' ? 'text-[#b45309]' : 'text-[#6d7075]'}`}>{shopLine} You can see it on their orders.</p>}
        <p className="text-[14px] text-[#6d7075]">{v.offersPaused ? 'Since bookings were restored. Appointments, reminders and receipts continue as usual.' : 'Use this when a client should no longer be booked, should book only through the front desk, or should stop receiving promotional messages.'}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          {v.offersPaused && <button type="button" className={solid} onClick={offers}>Resume promotional messages</button>}
          <button type="button" className={plain} onClick={() => { setAlso([]); setOpen(true); setDone(null); }}>Add a restriction</button>
        </div>
        {history.length > 0 && <ul className="pt-1">{history}</ul>}
      </>) : (<>
        <h2 id="stop-h" className="text-[17px] font-semibold">{v.level ? 'Change level' : `Restrict ${first}’s bookings`}</h2>
        <p className="text-[14px] text-[#6d7075]">Choose a level. Nothing changes until you review and confirm.</p>

        <p className="pt-2 text-[15px] font-semibold">Level</p>
        <div className="space-y-2">{OFF_LEVELS.map((l) => (
          <button key={l} type="button" aria-pressed={level === l} onClick={() => { setLevel(l); setPhase('edit'); }}
            className={`block w-full rounded-[18px] border bg-white px-4 py-3 text-left ${level === l ? 'border-[#16171a] shadow-[inset_0_0_0_1px_#16171a]' : 'border-[#e2e2e6]'}`}>
            <span className="block text-[15px] font-semibold">{LEVEL_LABEL[l]}</span><span className="block text-[13.5px] text-[#6d7075]">{LEVEL_SUB[l]}</span>
          </button>))}</div>

        {level === 'not_booked' && v.scopes.length > 0 && <>
          <p className="pt-3 text-[15px] font-semibold">Also applies to</p>
          <p className="text-[13.5px] text-[#6d7075]">Off unless you choose. When chosen, these are declined online from their email address or phone number in the same way as a booking, and you are told.</p>
          <div className="flex flex-wrap gap-2">{v.scopes.map((k) => <button key={k} type="button" aria-pressed={also.includes(k)} onClick={() => setAlso((xs) => toggle(xs, k))}
            className={`${pill} border ${also.includes(k) ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#e2e2e6] bg-white text-[#16171a]'}`}>{SCOPE_LABEL[k]}</button>)}</div>
        </>}

        <p className="pt-3 text-[15px] font-semibold">Reason (managers only)</p>
        <div className="flex flex-wrap gap-2">{OFF_REASONS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={!!why[k]} onClick={() => setWhy((w) => ({ ...w, [k]: !w[k] }))}
            className={`${pill} border ${why[k] ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#e2e2e6] bg-white text-[#16171a]'}`}>{l}</button>))}</div>
        <label htmlFor="stop-why" className="block pt-1 text-[14px] font-semibold">Details</label>
        <textarea id="stop-why" value={note} onChange={(e) => setNote(e.target.value.slice(0, 1000))} rows={4} className="w-full rounded-2xl border border-[#d9dade] p-3 text-[14.5px]" placeholder="Dates, appointments and what was said" />
        <p className="text-[13.5px] text-[#6d7075]">Visible only to managers and the owner. Record what happened, such as dates, appointments and what was said, rather than opinions about the person. Clients may request a copy of the information you keep about them.</p>

        <p className="pt-3 text-[15px] font-semibold">Appointments and account</p>
        <ul>{whatHappens(f, choice).map((r, i) => (
          <li key={i} className="border-t border-[#ececee] py-3"><p className="text-[14.5px] font-semibold">{r.what}</p><p className="text-[13.5px] text-[#6d7075]">{r.then}</p>
            {r.choose && <div className="mt-2 flex flex-wrap gap-2">{([['statement', 'Send a final statement'], ['writeoff', 'Write it off']] as const).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={bal === k} onClick={() => setBal(k)} className={`${pill} border ${bal === k ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#e2e2e6] bg-white'}`}>{l}</button>))}</div>}
          </li>))}</ul>

        {canTell(level) && <>
          <p className="pt-3 text-[15px] font-semibold">Client notice</p>
          {must ? <p className="text-[13.5px] text-[#6d7075]">{first} will receive a notice, because {f.upcoming.length ? (f.upcoming.length === 1 ? 'their appointment is' : 'their appointments are') : 'their membership is'} being canceled.</p>
            : <><button type="button" role="switch" aria-checked={letter} onClick={() => setLetter((x) => !x)} className="inline-flex min-h-[44px] items-center gap-3 text-[14px] font-semibold">
                <span aria-hidden className={`relative block h-[26px] w-11 shrink-0 rounded-full ${letter ? 'bg-[#16171a]' : 'bg-[#d9dade]'}`}><span className={`absolute left-0 top-[3px] block h-5 w-5 rounded-full bg-[#fefefe] shadow transition-transform ${letter ? 'translate-x-[21px]' : 'translate-x-[3px]'}`} /></span>
                Email {first} a notice</button>
              <p className="text-[13.5px] text-[#6d7075]">Off unless you turn it on. It states the facts and any amounts, never the reason.</p></>}
          {msg && (v.hasEmail ? <div className="space-y-1"><p className="text-[13.5px] text-[#6d7075]">By email. Subject: {msg.subject}</p><div className="whitespace-pre-line rounded-[18px] border border-[#ececee] bg-white p-4 text-[14px] leading-relaxed">{msg.body}</div></div>
            : v.hasPhone ? <div className="space-y-1"><p className="text-[13.5px] text-[#6d7075]">By text message, as there is no email on file</p><div className="rounded-[18px] bg-[#ececee] p-3 text-[14px] leading-relaxed">{msg.text}</div></div>
            : <p className="rounded-2xl bg-[#fff7ed] px-4 py-3 text-[14px] text-[#b45309]">There is no email or mobile number on file, so please contact {first} directly.</p>)}
        </>}

        {phase === 'edit' ? <div className="flex flex-wrap gap-2 pt-3">
          <button type="button" className={solid} disabled={!ready} onClick={() => { setPhase('check'); setErr(null); }}>Review changes</button>
          <button type="button" className={`${btn} text-[#55585e]`} onClick={() => { setOpen(false); setErr(null); }}>Cancel</button>
          {!ready && <p className="w-full text-[13.5px] text-[#6d7075]">Please choose a reason or add details first.</p>}
        </div> : <div role="group" aria-label="Please review before confirming" className="space-y-2 border-t border-[#ececee] pt-3 text-[14px]">
          <p className="font-semibold">Please review before confirming</p>
          {summaryFor(f, choice, first).map((l, i) => <p key={i}>{l}</p>)}
          <div className="flex flex-wrap gap-2"><button type="button" className={solid} disabled={phase === 'busy'} onClick={apply}>{phase === 'busy' ? 'Saving…' : goLabel}</button><button type="button" className={plain} disabled={phase === 'busy'} onClick={() => setPhase('edit')}>Back</button></div>
        </div>}
      </>)}
    </section>
  );
}

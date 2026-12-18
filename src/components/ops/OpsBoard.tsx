'use client';
// src/components/ops/OpsBoard.tsx — APPOINTMENT OPERATIONS (lives in the POS).
//
// One place to see today's appointments that need attention — running late,
// ETA overdue, en route, arrived after a reschedule offer, payment required,
// provider running late, rescheduling offered — and decide. Every decision
// updates the same appointment record the planner, POS, staff portal and the
// client's visit link read, and the client is told. Who can decide follows
// Booking policies → "Who can decide". Live (Firestore listeners).

import { agoWords, tripLine } from '@/lib/trip';
import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { opsStatus, fitCheck, opsCan, opsLevelOf, paymentOutstanding, serviceOverrun, overrunImpact, type OpsView } from '@/lib/appointment-ops';
import { OverrunPanel } from '@/components/ops/OverrunPanel';
import { shapeOf, offerCanReach } from '@/lib/business-shape';
import { ProviderLateFirst, lateOpensFirst, type LateAsk } from '@/components/ops/ProviderLateFirst';
import { disruptionTotals } from '@/lib/disruptions';
import { moduleEnabled } from '@/lib/modules';
import { CallbackQueue } from '@/components/ops/CallbackQueue';
import { CallsPanel } from '@/components/ops/CallLog';
import { ProviderShortlist, tickProviderAsks } from '@/components/ops/ProviderShortlist';
import { resolvePolicy } from '@/lib/booking-policies';
import { viaWords } from '@/lib/pay-via';
import { checkStuck } from '@/lib/money-needs';

const hm = (v: any) => { if (!v) return ''; const d = new Date(v); return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
const ago = (v: any) => { const t = Date.parse(v || ''); if (!Number.isFinite(t)) return ''; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
async function staffPost(url: string, body: any) {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
  return r.json().catch(() => ({}));
}
const TONE: Record<OpsView['tone'], string> = { alert: 'bg-red-50 text-red-800 border-red-200', warn: 'bg-amber-50 text-amber-900 border-amber-200', info: 'bg-sky-50 text-sky-900 border-sky-200', ok: 'bg-emerald-50 text-emerald-900 border-emerald-200', muted: 'bg-secondary text-muted-foreground border-transparent' };

/** The decision log for one appointment (who did what, when). */
function DecisionLog({ tenantId, id }: { tenantId: string; id: string }) {
  const { firestore } = useFirebase() as any;
  const q = useMemoFirebase(() => (firestore ? query(collection(firestore, `tenants/${tenantId}/auditLogs`), where('targetId', '==', id)) : null), [firestore, tenantId, id]);
  const { data } = useCollection<any>(q);
  const rows = (data || []).slice().sort((a: any, b: any) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 5);
  if (!rows.length) return <p className="text-xs text-muted-foreground">No decisions yet.</p>;
  return <ul className="space-y-1">{rows.map((r: any) => <li key={r.id || r.at} className="text-xs"><span className="text-muted-foreground">{hm(r.at)} · {r.actor?.name || 'System'}:</span> {r.summary}</li>)}</ul>;
}

function CaseCard({ a, ops, tenant, tenantId, staffById, next, role, uid, freeOthers }: { a: any; ops: OpsView; tenant: any; tenantId: string; staffById: Map<string, any>; next: any | null; role: string; uid?: string; freeOthers: { staff: any; startAt: string }[] }) {
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [tell, setTell] = useState(true);
  const [excWhy, setExcWhy] = useState(''); const [showLog, setShowLog] = useState(false);
  const level = opsLevelOf(tenant); const own = !!uid && a.staffId === uid;
  const can = (x: any) => opsCan(role, level, own, x);
  const provider = staffById.get(a.staffId); const first = String(a.clientName || 'Client').split(' ')[0];
  const mins = Math.max(15, Math.round((Date.parse(a.endTime || a.startTime) - Date.parse(a.startTime)) / 60000) || 60);
  const fit = fitCheck(a, next, mins, Number(tenant?.bookingBufferMinutes) || 0);
  const trip = a.clientTrip?.at && Date.now() - Date.parse(a.clientTrip.at) < 15 * 60000 ? a.clientTrip : null;
  const unpaid = paymentOutstanding(a); const dep = (Number(a.depositAmountCents) || 0) / 100;
  const decide = async (option: 'keep' | 'move') => { setBusy(option); setMsg(null); const r = await staffPost('/api/appointments/late-decision', { tenantId, appointmentId: a.id, option, tell }); setBusy(null); setMsg(r?.ok ? (tell ? `${first} has been told.` : 'Saved.') : r?.error || 'That didn’t save.'); };
  const pay = async (action: 'charge' | 'waive') => { setBusy(action); setMsg(null); const r = await staffPost('/api/appointments/desk-deposit', { tenantId, appointmentId: a.id, action, ...(action === 'waive' ? { reason: excWhy.trim() } : {}) }); setBusy(null); setMsg(r?.ok ? (action === 'charge' ? 'Deposit collected.' : 'Exception recorded.') : r?.error || 'That didn’t go through.'); };
  const late = a.checkInStatus === 'running_late' || ops.status === 'eta_overdue' || ops.status === 'decision_needed';
  const callout = a.disruption?.status === 'pending' && a.disruption.kind === 'callout';
  const offer = async (toStaffId: string, startAt: string) => { setBusy(`offer:${toStaffId}`); setMsg(null); const r = await staffPost('/api/appointments/provider-offer', { tenantId, appointmentId: a.id, toStaffId, startAt, tell }); setBusy(null); setMsg(r?.ok ? `Offered — waiting for ${first} to accept.` : r?.error || 'That didn’t send.'); };
  return (
    <article className="space-y-3 rounded-3xl border bg-card p-4">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div><p className="font-semibold">{a.clientName || 'Client'} <span className="font-normal text-muted-foreground">· {a.serviceName || 'Appointment'}</span></p>
          <p className="text-sm text-muted-foreground">Booked {hm(a.startTime)}{provider?.name ? ` with ${String(provider.name).split(' ')[0]}` : ''}</p></div>
        <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${TONE[ops.tone]}`}>{ops.label}</span>
      </header>
      {ops.detail && <p className="text-sm">{ops.detail}</p>}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        {a.checkInStatus === 'running_late' && <><dt className="text-muted-foreground">They told us</dt><dd>~{a.lateTimeMinutes || '?'} min late{ops.etaAt ? ` · ETA ${hm(ops.etaAt)}` : ''}{a.clientStatusAt ? ` · ${ago(a.clientStatusAt)}` : ''}</dd></>}
        {a.clientLateNote && <><dt className="text-muted-foreground">Their note</dt><dd>“{a.clientLateNote}”</dd></>}
        <dt className="text-muted-foreground">Location</dt><dd>{trip && tripLine(trip, Date.now()) ? `${tripLine(trip, Date.now())!.text}, updated ${agoWords(Date.parse(trip.at), Date.now())}` : 'Not shared'}</dd>
        <dt className="text-muted-foreground">Service</dt><dd>{mins} min{fit.finishAt && late ? ` · finishes ~${hm(fit.finishAt)}` : ''}</dd>
        <dt className="text-muted-foreground">Next booking</dt><dd>{next ? `${String(next.clientName || 'Guest').split(' ')[0]} at ${hm(next.startTime)} — ${fit.fits ? 'fits' : `runs ${fit.overrunMinutes} min into it`}` : 'Nothing after'}</dd>
        {(dep > 0 || unpaid) && <><dt className="text-muted-foreground">Deposit</dt><dd>{unpaid ? `Due${dep ? ` · $${dep.toFixed(2)}` : ''}` : a.paymentException ? 'Exception recorded' : 'Paid'}</dd></>}
        {a.providerOffer && <><dt className="text-muted-foreground">Provider offer</dt><dd>{String(a.providerOffer.toStaffName || '').split(' ')[0]} at {hm(a.providerOffer.startAt)} · {a.providerOffer.status}</dd></>}
        {a.originalScheduledTime && <><dt className="text-muted-foreground">Originally</dt><dd>{hm(a.originalScheduledTime)}{a.originalStaffId && staffById.get(a.originalStaffId) ? ` with ${String(staffById.get(a.originalStaffId).name).split(' ')[0]}` : ''}</dd></>}
        {a.providerDelay && <><dt className="text-muted-foreground">Provider delay</dt><dd>~{a.providerDelay.minutes} min · new start ~{hm(a.providerDelay.newStartAt)} · {a.providerDelay.reply ? `they chose: ${a.providerDelay.reply}` : 'waiting for their choice'}</dd></>}
      </dl>
      {a.lateReply?.message && <p className="rounded-2xl bg-secondary p-3 text-sm"><b>They’ve been told:</b> {a.lateReply.message}</p>}
      {a.lateChoices && !a.lateChoices.choice && <div className="space-y-1 rounded-2xl bg-secondary p-3 text-sm">
        <p><b>Their options:</b> {(a.lateChoices.options || []).map((o: string) => o === 'full' ? (a.lateChoices.fullOffer ? 'their full visit (you offered it)' : 'their full visit, with the late fee') : o === 'condense' ? `adjusted service (without ${(a.lateChoices.dropNames || []).join(' and ') || 'add-ons'})` : o === 'switch' ? `${String(a.lateChoices.toStaffName || 'another provider').split(' ')[0]}` : 'a new time').join(' · ')}</p>
        {a.lateChoices.status === 'prepared' && can('move') && <button type="button" disabled={!!busy} onClick={async () => { setBusy('lc'); const r = await staffPost('/api/appointments/late-options', { tenantId, appointmentId: a.id, action: 'send' }); setBusy(null); setMsg(r?.ok ? (r.told ? `Sent — ${first} can choose on their link.` : 'Saved on their link, but the message didn’t send — tell them yourself.') : r?.error || 'That didn’t send.'); }} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy === 'lc' ? 'Sending…' : 'Send their options'}</button>}
      </div>}
      {a.lateChoices?.choice && <p className="text-sm"><b>They chose:</b> {a.lateChoices.choice === 'full' ? 'their full visit' : a.lateChoices.choice === 'condense' ? 'an adjusted service' : a.lateChoices.choice === 'switch' ? `to see ${String(a.lateChoices.toStaffName || 'another provider').split(' ')[0]}` : 'a new time'}.</p>}
      {((late && (can('keep') || can('move'))) || (callout && opsLevelOf(tenant) !== 'view')) && <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Tell {first} (text/email + their visit link)</label>
        {late && <div className="flex flex-wrap gap-2">
          {can('keep') && <button type="button" disabled={!!busy} onClick={() => decide('keep')} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy === 'keep' ? 'Saving…' : 'Still see them'}</button>}
          {can('move') && <button type="button" disabled={!!busy} onClick={() => decide('move')} className="rounded-full border px-4 py-2 text-sm font-semibold disabled:opacity-60">{busy === 'move' ? 'Saving…' : 'Ask them to reschedule'}</button>}
          {can('condense') && <Link href="/pos" className="rounded-full border px-4 py-2 text-sm">Adjusted service or late fee →</Link>}
        </div>}
        {callout && Array.isArray(a.coverVolunteers) && a.coverVolunteers.length > 0 && <p className="text-xs"><b>Offered to cover:</b> {a.coverVolunteers.map((v: any) => String(v.name || '').split(' ')[0]).join(', ')}{can('switch') ? ' — send them the offer below' : ''}</p>}
        {callout && uid && uid !== a.staffId && !(a.coverVolunteers || []).some((v: any) => v.staffId === uid) && opsLevelOf(tenant) !== 'view' && <button type="button" disabled={!!busy} onClick={async () => { setBusy('vol'); const r = await staffPost('/api/appointments/disruption', { tenantId, action: 'cover_volunteer', kind: 'callout', disruptionId: a.disruption.id, appointmentId: a.id }); setBusy(null); setMsg(r?.ok ? 'Thanks — a manager will send them the offer.' : r?.error || 'That didn’t send.'); }} className="rounded-full border px-4 py-2 text-sm font-semibold disabled:opacity-60">I can cover this</button>}
        {(late || callout) && can('switch') && offerCanReach(shapeOf(tenant, [...staffById.values()]), tenant, [...staffById.values()]) && !['pending', 'asking_provider'].includes(String(a.providerOffer?.status || '')) && <div className="space-y-1"><p className="text-xs text-muted-foreground">Another provider — who could take them:</p>
          <ProviderShortlist tenantId={tenantId} appointmentId={a.id} startAt={String(a.etaAt || a.startTime)} clientFirst={first} onDone={(m) => setMsg(m)} limit={3} /></div>}
      </div>}
      {unpaid && ['arrived_payment_required', 'payment_required'].includes(ops.status) && <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!!busy} onClick={() => pay('charge')} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy === 'charge' ? 'Charging…' : 'Charge card on file'}</button>
        </div>
        {can('payment_exception') && <div className="flex flex-wrap gap-2"><input value={excWhy} onChange={(e) => setExcWhy(e.target.value)} placeholder="Exception reason" className="h-9 flex-1 rounded-full border px-3 text-sm" />
          <button type="button" disabled={!excWhy.trim() || !!busy} onClick={() => pay('waive')} className="rounded-full border px-4 py-2 text-sm font-semibold disabled:opacity-60">Record exception</button></div>}
      </div>}
      {!can('keep') && !can('move') && late && <p className="text-xs text-muted-foreground">You can view this case. A manager{a.staffId ? ' or their provider' : ''} decides.</p>}
      {msg && <p className="text-sm font-semibold">{msg}</p>}
      <button type="button" className="text-xs underline underline-offset-2" onClick={() => setShowLog((v) => !v)}>{showLog ? 'Hide' : 'Show'} decision log</button>
      {showLog && <DecisionLog tenantId={tenantId} id={a.id} />}
    </article>
  );
}

function ProviderLate({ tenantId, staff, role, uid, tenant }: { tenantId: string; staff: any[]; role: string; uid?: string; tenant: any }) {
  const mgr = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  const mine = staff.filter((s) => mgr || s.id === uid);
  const [pick, setWho] = useState<string>('');
  // A solo provider is picked automatically once staff load.
  const who = pick || (mine.length === 1 ? mine[0].id : '');
  const [mins, setMins] = useState(15); const [tell, setTell] = useState(true);
  const [busy, setBusy] = useState(false); const [res, setRes] = useState<string | null>(null);
  const [ask, setAsk] = useState<LateAsk | null>(null);
  if (!mine.length || opsLevelOf(tenant) === 'view' && !mgr) return null;
  const said = (r: any, m: number) => (!r?.ok ? r?.error || 'That didn’t send.' : m === 0 ? 'Back on time — cleared.' : r.affected?.length ? `${r.affected.length} guest${r.affected.length === 1 ? '' : 's'} affected: ${r.affected.map((x: any) => `${String(x.clientName || 'Guest').split(' ')[0]} (+${x.delayMin} min${x.told ? ', told' : ''})`).join(', ')}.` : 'Nobody’s affected — there’s room in the schedule.');
  const send = async (m: number) => {
    setRes(null);
    // (Telling them, where messages open first: each client's message opens to change before it goes, board MS-01.)
    if (m > 0 && tell && lateOpensFirst(tenant, role, uid)) { setAsk({ staffId: who, minutes: m }); return; }
    setBusy(true);
    const r = await staffPost('/api/appointments/provider-late', { tenantId, staffId: who, minutes: m, tell });
    setBusy(false);
    setRes(said(r, m));
  };
  return (
    <section className="space-y-2 rounded-3xl border bg-card p-4">
      <p className="font-semibold">Provider running late</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {mine.length > 1 && <select value={pick} onChange={(e) => setWho(e.target.value)} className="h-9 rounded-full border px-3"><option value="">Who?</option>{mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        {[5, 10, 15, 20, 30, 45].map((m) => <button key={m} type="button" onClick={() => setMins(m)} aria-pressed={mins === m} className={`rounded-full border px-3 py-1.5 ${mins === m ? 'bg-primary text-primary-foreground' : ''}`}>{m} min</button>)}
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Tell affected guests (they choose: keep, reschedule or cancel — no fee)</label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!who || busy} onClick={() => send(mins)} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Working…' : `Running ${mins} min behind`}</button>
        <button type="button" disabled={!who || busy} onClick={() => send(0)} className="rounded-full border px-4 py-2 text-sm">Back on time</button>
      </div>
      {res && <p className="text-sm">{res}</p>}
      {ask && <ProviderLateFirst tenantId={tenantId} ask={ask} onClose={() => setAsk(null)} onSent={(r) => setRes(said(r, ask.minutes))} />}
    </section>
  );
}



function ReportCallout({ tenantId, staff, role, uid, tenant }: { tenantId: string; staff: any[]; role: string; uid?: string; tenant: any }) {
  const mgr = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  const mine = staff.filter((s) => mgr || s.id === uid);
  const [open, setOpen] = useState(false); const [pick, setPick] = useState(''); const [span, setSpan] = useState<'today' | 'tomorrow' | 'days'>('today'); const [days, setDays] = useState(2);
  const [reason, setReason] = useState<string>('other'); const [prev, setPrev] = useState<any>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  if (!mine.length || (opsLevelOf(tenant) === 'view' && !mgr)) return null;
  const who = pick || (mine.length === 1 ? mine[0].id : '');
  const range = () => { const s = new Date(); const e = new Date(); if (span === 'tomorrow') { s.setDate(s.getDate() + 1); s.setHours(0, 0, 0, 0); e.setDate(e.getDate() + 1); } if (span === 'days') e.setDate(e.getDate() + days - 1); e.setHours(23, 59, 59, 999); return { from: s.toISOString(), to: e.toISOString() }; };
  const run = async (action: 'preview' | 'notify') => { setBusy(true); setMsg(null); const r = await staffPost('/api/appointments/disruption', { tenantId, action, kind: 'callout', staffId: who, reason, ...range() }); setBusy(false);
    if (!r?.ok) { setMsg(r?.error || 'That didn’t work.'); return; } if (action === 'preview') setPrev(r); else { setPrev(null); setMsg(`Recorded. ${r.told} client${r.told === 1 ? '' : 's'} told and asked to choose${r.rentersTold ? `; ${r.rentersTold} renter${r.rentersTold === 1 ? '' : 's'} told about their bookings` : ''}.${offerCanReach(shapeOf(tenant, staff), tenant, staff) ? ' Offer another provider from each case below if someone’s free.' : ''}`); } };
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="w-full rounded-3xl border bg-card p-4 text-left text-sm"><b>Provider callout</b> — someone can’t work (illness, transport, family…)</button>;
  return (
    <section className="space-y-2 rounded-3xl border bg-card p-4">
      <p className="font-semibold">Provider callout</p>
      <p className="text-xs text-muted-foreground">No private details are needed — just who, and when.</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {mine.length > 1 && <select value={pick} onChange={(e) => { setPick(e.target.value); setPrev(null); }} className="h-9 rounded-full border px-3"><option value="">Who?</option>{mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        {([['today', 'Rest of today'], ['tomorrow', 'Tomorrow'], ['days', 'Several days']] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={span === v} onClick={() => { setSpan(v); setPrev(null); }} className={`rounded-full border px-3 py-1.5 ${span === v ? 'bg-primary text-primary-foreground' : ''}`}>{l}</button>)}
        {span === 'days' && <label className="flex items-center gap-1">for <input type="number" min={2} max={14} value={days} onChange={(e) => { setDays(Math.max(2, Math.min(14, Number(e.target.value) || 2))); setPrev(null); }} className="h-9 w-16 rounded-full border px-2" /> days</label>}
      </div>
      <div className="flex flex-wrap gap-2 text-sm"><span className="text-muted-foreground">Reason (optional):</span>{(['illness', 'transport', 'family', 'other'] as const).map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={`rounded-full border px-3 py-1 ${reason === r ? 'bg-secondary font-semibold' : ''}`}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>
      {!prev ? <button type="button" disabled={!who || busy} onClick={() => run('preview')} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Checking…' : 'See who’s affected'}</button> : <>
        <p className="text-sm"><b>{prev.totals.appointments}</b> appointment{prev.totals.appointments === 1 ? '' : 's'} ({prev.totals.studio} studio, {prev.totals.renter} renter) · booked value {money(prev.totals.bookedCents)} · deposits held {money(prev.totals.depositsCents)} · {prev.hoursLost} scheduled hours</p>
        <ul className="max-h-40 space-y-0.5 overflow-auto text-sm">{prev.affected.map((x: any) => <li key={x.appointmentId}>{new Date(x.startTime).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })} · {x.clientName || 'Client'} · {x.serviceName || ''}{x.isRenterBooking ? ' (renter — they’ll be told)' : ''}</li>)}</ul>
        {prev.totals.appointments > 0 ? <button type="button" disabled={busy} onClick={() => run('notify')} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Sending…' : 'Record it and tell clients'}</button> : <p className="text-sm">Nobody’s booked — nothing to send.</p>}
      </>}
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </section>
  );
}


/** Recent provider callouts — follow-ups: ask the team to cover, remind the undecided, "they're back", spreadsheet. */
function CalloutRecords({ tenantId }: { tenantId: string }) {
  const { firestore } = useFirebase() as any;
  const since = useMemo(() => new Date(Date.now() - 7 * 864e5).toISOString(), []);
  const q = useMemoFirebase(() => (firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/providerCallouts`), where('createdAt', '>=', since)) : null), [firestore, tenantId, since]);
  const { data } = useCollection<any>(q);
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<Record<string, string>>({});
  const list = (data || []).slice().sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!list.length) return null;
  const [arm, setArm] = useState<string | null>(null);
  const act = async (rec: any, action: 'cover_request' | 'chase' | 'reopen' | 'back_after_all') => {
    if (action === 'back_after_all' && arm !== rec.id) { setArm(rec.id); return; } setArm(null); setBusy(`${rec.id}:${action}`);
    const r = await staffPost('/api/appointments/disruption', { tenantId, action, kind: 'callout', disruptionId: rec.id }); setBusy(null);
    setMsg((m) => ({ ...m, [rec.id]: !r?.ok ? r?.error || 'That didn’t work.' : action === 'cover_request' ? `Asked ${r.asked} team member${r.asked === 1 ? '' : 's'} to cover ${r.appointments}.` : action === 'chase' ? `Reminded ${r.chased}.` : action === 'back_after_all' ? `Done. ${r.kept} client${r.kept === 1 ? ' has' : 's have'} been told their appointment is going ahead.` : `Invited ${r.invited} back to book.` })); };
  return (
    <section className="space-y-2 rounded-3xl border bg-card p-4">
      <p className="font-semibold">Recent callouts</p>
      {list.map((rec: any) => { const t = disruptionTotals(rec.affected); return (
        <div key={rec.id} className="space-y-1.5 rounded-2xl bg-secondary p-3 text-sm">
          <p><b>{rec.staffName || 'Provider'}</b>{rec.planned ? ' (day off)' : ''} · {new Date(rec.from).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}{rec.to && new Date(rec.to).toDateString() !== new Date(rec.from).toDateString() ? ` – ${new Date(rec.to).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''} · {rec.hoursLost ?? 0} h</p>
          <p className="text-xs">{t.appointments} affected · {t.rescheduled} rescheduled · {t.reassigned} another provider · {t.cancelled} cancelled · {t.pending} waiting</p>
          {!rec.withdrawnAt && <ul className="space-y-1">{Object.values<any>(rec.affected || {}).filter((en: any) => !en.isRenterBooking).sort((x: any, y: any) => String(x.startTime).localeCompare(String(y.startTime))).map((en: any) => {
            const lbl = en.outcome === 'rescheduled' ? `New time${en.newStartTime ? ` · ${new Date(en.newStartTime).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}` : en.outcome === 'reassigned' ? 'Same time, another provider' : en.outcome === 'cancelled' ? (en.firstInLine ? 'Cancelled · first in line' : 'Cancelled · no fee') : en.outcome === 'kept' ? 'Going ahead' : en.needsCall ? 'Please call' : en.chooseBy ? `Choosing · by ${new Date(en.chooseBy).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Waiting';
            return <li key={en.appointmentId} className="flex items-center justify-between gap-2 text-xs"><span><b>{en.clientName || 'Client'}</b> · {new Date(en.startTime).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              <span className={`rounded-full px-2 py-0.5 font-semibold ${en.outcome === 'pending' && en.needsCall ? 'bg-amber-100 text-amber-800' : en.outcome === 'pending' ? 'bg-card' : 'bg-emerald-50 text-emerald-800'}`}>{lbl}</span></li>; })}</ul>}
          {rec.choices && !rec.choices.done && <p className="text-xs text-muted-foreground">{(rec.choices.keptTimes || []).filter((k: any) => !k.takenBy).length} of {rec.staffName ? String(rec.staffName).split(' ')[0] : 'their'}’s next times are kept for these clients until {new Date(rec.choices.holdUntil).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Then any left over are offered to the waitlist.</p>}
          <div className="flex flex-wrap gap-2">
            {t.pending > 0 && <button type="button" disabled={!!busy} onClick={() => act(rec, 'cover_request')} className="rounded-full border px-3 py-1 text-xs font-semibold disabled:opacity-60">Ask the team to cover</button>}
            {t.pending > 0 && <button type="button" disabled={!!busy} onClick={() => act(rec, 'chase')} className="rounded-full border px-3 py-1 text-xs font-semibold disabled:opacity-60">Remind undecided</button>}
            {!rec.withdrawnAt && t.pending > 0 && <button type="button" disabled={!!busy} onClick={() => act(rec, 'back_after_all')} className="rounded-full border px-3 py-1 text-xs font-semibold disabled:opacity-60">{arm === rec.id ? 'Tap again to confirm' : `${rec.staffName ? String(rec.staffName).split(' ')[0] : 'They'} can come in after all`}</button>}
            <button type="button" disabled={!!busy} onClick={() => act(rec, 'reopen')} className="rounded-full border px-3 py-1 text-xs font-semibold disabled:opacity-60">They’re back — invite rebooking</button>
            <a href={`/api/booths/interruption-export?tenantId=${tenantId}&id=${rec.id}&kind=callout`} className="rounded-full border px-3 py-1 text-xs font-semibold">Spreadsheet</a>
          </div>
          {msg[rec.id] && <p className="text-xs font-semibold">{msg[rec.id]}</p>}
        </div>); })}
    </section>
  );
}


/** Refunds to process — deposits promised back (delays, callouts, closures, cancellations). Managers only. */
function RefundQueue({ tenantId, role }: { tenantId: string; role: string }) {
  const mgr = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  const [data, setData] = useState<any>(null); const [sel, setSel] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [arm, setArm] = useState<string | null>(null);
  const load = async () => { const r = await staffPost('/api/deposits/refund-queue', { tenantId, action: 'list' }); if (r?.ok) setData(r); };
  useEffect(() => { if (mgr && tenantId) void load(); }, [mgr, tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!mgr || !data || !data.items.length) return null;
  const go = async (opts: any, key: string) => { if (arm !== key) { setArm(key); return; } setArm(null); setBusy(true); setMsg(null);
    const r = await staffPost('/api/deposits/refund-queue', { tenantId, action: 'process', ...opts }); setBusy(false);
    setMsg(r?.ok ? `${r.done} done${r.failed ? ` · ${r.failed} didn’t go through (reasons below)` : ''}.` : r?.error || 'That didn’t work.'); setSel([]); await load(); };
  const selTotal = data.items.filter((x: any) => sel.includes(x.id)).reduce((m: number, x: any) => m + x.amountDollars, 0);
  return (
    <section className="space-y-2 rounded-3xl border bg-card p-4">
      <p className="font-semibold">Refunds to process · {data.items.length} · ${data.totalDollars.toFixed(2)}</p>
      <p className="text-xs text-muted-foreground">Deposits you’ve promised back. Each goes back to the card it was paid with (processing fees aren’t returned by Stripe).</p>
      <ul className="max-h-56 space-y-1 overflow-auto text-sm">{data.items.map((x: any) => <li key={x.id} className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={sel.includes(x.id)} onChange={(e) => setSel((l) => (e.target.checked ? [...l, x.id] : l.filter((y) => y !== x.id)))} />
        <span><b>${x.amountDollars.toFixed(2)}</b> · {x.clientName || 'Client'}{x.startTime ? ` · ${new Date(x.startTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''} · {x.why}{x.lastError ? <span className="block text-xs text-red-700">Last try: {x.lastError}</span> : null}</span></li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => go({ all: true }, 'all')} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Processing…' : arm === 'all' ? `Tap again — refund all $${data.totalDollars.toFixed(2)}` : `Refund all ($${data.totalDollars.toFixed(2)})`}</button>
        {sel.length > 0 && <button type="button" disabled={busy} onClick={() => go({ ids: sel }, 'sel')} className="rounded-full border px-4 py-2 text-sm font-semibold disabled:opacity-60">{arm === 'sel' ? `Tap again — refund $${selTotal.toFixed(2)}` : `Refund selected ($${selTotal.toFixed(2)})`}</button>}
        {sel.length > 0 && <button type="button" disabled={busy} onClick={() => go({ ids: sel, as: 'credit' }, 'credit')} className="rounded-full border px-4 py-2 text-sm disabled:opacity-60">{arm === 'credit' ? 'Tap again — give as credit' : 'Give selected as credit'}</button>}
      </div>
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </section>
  );
}


/** Unpaid fees — clients with a balance (change fees their card couldn't pay, etc.). Managers only. */
function UnpaidFees({ tenantId, role, tenant }: { tenantId: string; role: string; tenant: any }) {
  const mgr = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  const { firestore } = useFirebase() as any;
  const q = useMemoFirebase(() => (mgr && firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/clients`), where('outstandingBalance', '>', 0)) : null), [mgr, firestore, tenantId]);
  const { data } = useCollection<any>(q);
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<{ id: string; kind: 'desk' | 'waive' } | null>(null);
  const [via, setVia] = useState<'cash' | 'terminal' | 'other'>('cash'); const [reason, setReason] = useState('');
  if (!mgr || !(data || []).length) return null;
  const rule = String(tenant?.bookingPolicies?.unpaidFeeRule || 'next_visit');
  const next = rule === 'before_booking' ? 'Can’t book online until it’s paid.' : rule === 'with_deposit' ? 'Collected with their next booking’s deposit.' : 'Added at their next checkout.';
  const WHY: Record<string, string> = { reschedule_fee: 'late reschedule', late_cancellation: 'late cancellation', no_show: 'no-show' };
  const list = (data || []).slice().sort((x: any, y: any) => Number(y.outstandingBalance) - Number(x.outstandingBalance)).slice(0, 25);
  const total = list.reduce((m: number, c: any) => m + (Number(c.outstandingBalance) || 0), 0);
  const say = (id: string, t: string) => setMsg((m) => ({ ...m, [id]: t }));
  const charge = async (c: any) => { setBusy(`${c.id}:charge`);
    const r: any = await staffPost('/api/portal/pay-balance', { tenantId, clientId: c.id }).catch(() => ({}));
    setBusy(null); say(c.id, r?.ok ? `Paid — $${Number(r.paidDollars || 0).toFixed(2)} charged${r.last4 ? ` to •••• ${r.last4}` : ''}.` : 'The card didn’t go through — send a pay link or take it at the desk.'); };
  const balance = async (c: any, action: 'link' | 'settled' | 'waive', extra: any, ok: (r: any) => string) => { setBusy(`${c.id}:${action}`);
    const r = await staffPost('/api/clients/balance', { tenantId, clientId: c.id, action, ...extra }); setBusy(null);
    say(c.id, r?.ok ? ok(r) : r?.error || 'That didn’t go through.'); if (r?.ok) { setOpen(null); setReason(''); } };
  const btn = 'rounded-full border px-3 py-1 text-xs font-semibold disabled:opacity-50';
  return (
    <section className="space-y-2 rounded-3xl border bg-card p-4">
      <p className="font-semibold">Unpaid fees · {list.length} · ${total.toFixed(2)}</p>
      <p className="text-xs text-muted-foreground">Your rule: {next}</p>
      <ul className="space-y-2">{list.map((c: any) => {
        const why = Array.from(new Set((c.unpaidFees || []).map((f: any) => WHY[f.reason] || (String(f.reason || '').toLowerCase().includes('cancel') ? 'cancellation' : 'fee')))).join(', ');
        const hasCard = !!c.cardOnFile?.paymentMethodId; const paid = /^(Paid|Recorded|Waived)/.test(msg[c.id] || '');
        return <li key={c.id} className="space-y-1.5 rounded-2xl border p-3 text-sm">
          <p><b>{c.name || 'Client'}</b> · ${Number(c.outstandingBalance).toFixed(2)}{why ? ` · ${why}` : ''}</p>
          <p className="text-xs text-muted-foreground">{hasCard ? `Card on file${c.cardOnFile?.last4 ? ` •••• ${c.cardOnFile.last4}` : ''}` : 'No card on file'}{c.balanceLinkSentAt ? ` · pay link sent ${new Date(c.balanceLinkSentAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</p>
          {!paid && <div className="flex flex-wrap gap-2">
            {hasCard && <button type="button" disabled={!!busy} onClick={() => charge(c)} className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy === `${c.id}:charge` ? 'Charging…' : `Charge${c.cardOnFile?.last4 ? ` •••• ${c.cardOnFile.last4}` : ' card'}`}</button>}
            <button type="button" disabled={!!busy} onClick={() => balance(c, 'link', {}, (r) => `Pay link sent by ${r.sentTo === 'email' ? 'email' : 'text'}.`)} className={btn}>{busy === `${c.id}:link` ? 'Sending…' : 'Send a pay link'}</button>
            <button type="button" disabled={!!busy} onClick={() => setOpen(open?.id === c.id && open?.kind === 'desk' ? null : { id: c.id, kind: 'desk' })} className={btn}>Paid at the desk…</button>
            <button type="button" disabled={!!busy} onClick={() => { setOpen(open?.id === c.id && open?.kind === 'waive' ? null : { id: c.id, kind: 'waive' }); setReason(''); }} className={btn}>Waive…</button>
          </div>}
          {open?.id === c.id && open?.kind === 'desk' && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-secondary p-2">
            {(['cash', 'terminal', 'other'] as const).map((v) => <button key={v} type="button" aria-pressed={via === v} onClick={() => setVia(v)} className={`rounded-full border px-3 py-1 text-xs ${via === v ? 'bg-foreground text-background' : 'bg-card'}`}>{v === 'cash' ? 'Cash' : v === 'terminal' ? 'Card terminal' : 'Other'}</button>)}
            <button type="button" disabled={!!busy} onClick={() => balance(c, 'settled', { via }, () => `Recorded — $${Number(c.outstandingBalance).toFixed(2)} paid at the desk.`)} className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">Record payment</button>
          </div>}
          {open?.id === c.id && open?.kind === 'waive' && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-secondary p-2">
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (recorded)" className="h-8 flex-1 rounded-lg border px-2 text-xs" />
            <button type="button" disabled={!!busy || !reason.trim()} onClick={() => balance(c, 'waive', { reason: reason.trim() }, () => `Waived — $${Number(c.outstandingBalance).toFixed(2)}.`)} className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">Waive it</button>
          </div>}
          {msg[c.id] && <p className="text-xs font-semibold">{msg[c.id]}</p>}
        </li>; })}</ul>
    </section>
  );
}


/** Sales that were rung up (and maybe paid) but never recorded — managers record them (no charge) or discard them. */
function SalesNotRecorded({ tenantId, role }: { tenantId: string; role: string }) {
  const mgr = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase());
  const { firestore } = useFirebase() as any;
  const q = useMemoFirebase(() => (mgr && firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/pendingCheckouts`), where('status', 'in', ['prepared', 'failed', 'paid_waiting', 'partial', 'discarding'])) : null), [mgr, firestore, tenantId]);
  const { data } = useCollection<any>(q);
  // Sales paid twice (lib/reader-sale): on the card reader, the client screen or a card after the sale was already paid.
  // The extra payment is refunded to the card, or kept.
  const xq = useMemoFirebase(() => (mgr && firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/pendingCheckouts`), where('readerExtraOpen', '==', true)) : null), [mgr, firestore, tenantId]);
  const { data: extraDocs } = useCollection<any>(xq);
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<Record<string, string>>({}); const [why, setWhy] = useState<Record<string, string>>({});
  if (!mgr) return null;
  const now = Date.now();
  const extras = (extraDocs || []).flatMap((p: any) => Object.entries<any>(p.readerExtra || {}).filter(([, e]) => e?.state === 'open').map(([id, e]) => ({ p, id, cents: Number(e.cents) || 0, at: e.at, via: e.via || 'card_reader', hint: e.hint || null })));
  const decide = async (x: any, decision: 'refund' | 'keep') => {
    const k = `${x.p.id}:${x.id}`; setBusy(`${k}:${decision}`);
    const r = await staffPost('/api/checkout/complete', { tenantId, action: 'reader_extra', pendingId: x.p.id, paymentIntentId: x.id, decision, reason: why[k] || '' }); setBusy(null);
    setMsg((m) => ({ ...m, [k]: r?.ok ? (r.state === 'refunded' ? `Refunded $${(x.cents / 100).toFixed(2)} to the card.` : r.state === 'kept' ? 'Kept.' : 'Already done.') : r?.error || 'That didn’t go through.' }));
  };
  // Which show, and when (lib/money-needs checkStuck, the same rule as Today's money card): a failed one at once, the rest
  // once they're clearly left (never while a checkout is still going on); a table's check only once the meal has ended.
  const list = (data || []).filter((p: any) => checkStuck(p, now))
    .sort((x: any, y: any) => Number(y.status === 'failed') - Number(x.status === 'failed') || Date.parse(y.preparedAt) - Date.parse(x.preparedAt));
  if (!list.length && !extras.length) return null;
  const act = async (p: any, action: 'record' | 'discard', paidAs?: 'cash' | 'other') => {
    setBusy(`${p.id}:${action}${paidAs ? `:${paidAs}` : ''}`);
    const r = await staffPost('/api/checkout/complete', { tenantId, action, pendingId: p.id, reason: why[p.id] || '', ...(paidAs ? { paidAs } : {}) }); setBusy(null);
    setMsg((m) => ({ ...m, [p.id]: r?.ok ? (r.recorded ? 'Already recorded: the sale was saved, so nothing was refunded or added twice.' : action === 'record' ? (r.already ? 'Already recorded — nothing added twice.' : `Recorded — $${Number(r.total || p.expectedTotal).toFixed(2)}.`) : `Discarded.${r.refundedCards ? ` ${r.refundedCards} card payment${r.refundedCards === 1 ? '' : 's'} refunded.` : ''}${r.cashToReturn ? ` Hand back $${Number(r.cashToReturn).toFixed(2)} in cash.` : ''}${r.warning ? ` ${r.warning}` : ''}`) : r?.error || 'That didn’t go through.' }));
  };
  // Nothing was paid on it at the desk: the manager says how it was paid (a card sale is only recorded with its card payment).
  const unpaidAtDesk = (p: any) => (p.status === 'discarding' ? p.discardFrom : p.status) !== 'partial' && !p.paymentIntentId && !(p.tenders || []).length;
  return (
    <section className="space-y-2 rounded-3xl border border-red-200 bg-card p-4">
      {!!list.length && <><p className="font-semibold">Sales not recorded</p>
      <p className="text-xs text-muted-foreground">Rung up at the desk but not saved. Recording one never charges the card.</p></>}
      {!!extras.length && <p className="font-semibold">Paid twice</p>}
      {extras.map((x: any) => { const k = `${x.p.id}:${x.id}`; return <div key={k} className="space-y-1.5 rounded-2xl border p-3 text-sm">
        <p><b>{x.p.clientName || 'A client'}</b> · ${(x.cents / 100).toFixed(2)} {viaWords(x.via)}{x.at ? ` · ${new Date(x.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}</p>
        <p className="text-xs text-muted-foreground">{x.hint === 'saved_without_card' ? `The sale was saved without a card payment (ref ${String(x.id).slice(-8)}), so this may be the payment that paid for it. Keep it if they didn’t pay another way; refund it if they did.`
          : x.hint === 'discarded' ? `The sale was discarded before this payment went through (ref ${String(x.id).slice(-8)}). Refund it to their card, or keep it if it was meant.`
          : x.hint === 'paid_elsewhere' ? `The visit was also paid on another sale, so this payment from their payment link was kept apart (ref ${String(x.id).slice(-8)}). Refund it to their card, or keep it if it was meant.`
          : `The sale was already paid (ref ${String(x.id).slice(-8)}). Refund this payment to their card, or keep it if it was meant.`}</p>
        {!/^(Refunded|Kept|Already)/.test(msg[k] || '') && <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!!busy} onClick={() => decide(x, 'refund')} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy === `${k}:refund` ? 'Refunding…' : `Refund $${(x.cents / 100).toFixed(2)}`}</button>
          <input value={why[k] || ''} onChange={(e) => setWhy((w) => ({ ...w, [k]: e.target.value }))} placeholder="Or keep it — reason" aria-label="Reason for keeping the extra payment" className="h-8 flex-1 rounded-lg border px-2 text-xs" />
          <button type="button" disabled={!!busy || !(why[k] || '').trim()} onClick={() => decide(x, 'keep')} className="rounded-full border px-3 py-1.5 text-xs disabled:opacity-50">Keep it</button>
        </div>}
        {msg[k] && <p className="text-xs font-semibold">{msg[k]}</p>}
      </div>; })}
      {list.map((p: any) => <div key={p.id} className="space-y-1.5 rounded-2xl border p-3 text-sm">
        <p><b>{p.clientName || 'A client'}</b> · ${Number(p.expectedTotal || 0).toFixed(2)} · {new Date(p.preparedAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}{p.preparedBy ? ` · ${String(p.preparedBy).split(' ')[0]}` : ''}</p>
        <p className="text-xs text-muted-foreground">{p.status === 'discarding' ? `A discard${p.discardingBy ? ` by ${String(p.discardingBy).split(' ')[0]}` : ''} didn’t finish. Discard it again to finish it (nothing is refunded twice), or record the sale.` : p.status === 'partial' ? `Split bill — $${Number(p.paidSoFar || 0).toFixed(2)} of $${Number(p.expectedTotal || 0).toFixed(2)} paid (${(p.tenders || []).length} payment${(p.tenders || []).length === 1 ? '' : 's'}). Record it if the rest was paid another way, or discard it — card shares are refunded.` : p.status === 'paid_waiting' ? `Paid${p.paidCents ? ` $${(Number(p.paidCents) / 100).toFixed(2)}` : ''} ${viaWords(p.paidVia)} (ref ${String(p.paymentIntentId || '').slice(-8)}) — the desk didn’t finish the sale.` : p.status === 'failed' ? `Paid${p.paymentIntentId ? ` by card (ref ${String(p.paymentIntentId).slice(-8)})` : ''} — the save failed${p.lastError ? `: ${String(p.lastError).slice(0, 80)}` : ''}.` : 'Started at checkout but never finished. Was it paid?'}</p>
        {!/^(Recorded|Discarded|Already)/.test(msg[p.id] || '') && <div className="flex flex-wrap items-center gap-2">
          {unpaidAtDesk(p) ? <>
            <button type="button" disabled={!!busy} onClick={() => act(p, 'record', 'cash')} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy === `${p.id}:record:cash` ? 'Recording…' : 'Paid in cash — record it'}</button>
            <button type="button" disabled={!!busy} onClick={() => act(p, 'record', 'other')} className="rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-50">{busy === `${p.id}:record:other` ? 'Recording…' : 'Paid another way — record it'}</button>
          </> : <button type="button" disabled={!!busy} onClick={() => act(p, 'record')} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">{busy === `${p.id}:record` ? 'Recording…' : 'Record the sale'}</button>}
          <input value={why[p.id] || ''} onChange={(e) => setWhy((w) => ({ ...w, [p.id]: e.target.value }))} placeholder="Or discard — reason" className="h-8 flex-1 rounded-lg border px-2 text-xs" />
          <button type="button" disabled={!!busy || !(why[p.id] || '').trim()} onClick={() => act(p, 'discard')} className="rounded-full border px-3 py-1.5 text-xs disabled:opacity-50">Discard</button>
        </div>}
        {msg[p.id] && <p className="text-xs font-semibold">{msg[p.id]}</p>}
      </div>)}
    </section>
  );
}

/** Repeat visits whose scheduled deposit couldn't be taken — any date, not just today. */
function SeriesDepositsFailed({ tenantId }: { tenantId: string }) {
  const { firestore } = useFirebase() as any;
  const q = useMemoFirebase(() => (firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/appointments`), where('depositStatus', '==', 'failed')) : null), [firestore, tenantId]);
  const { data } = useCollection<any>(q);
  const [busy, setBusy] = React.useState<string | null>(null); const [msg, setMsg] = React.useState<Record<string, string>>({});
  const list = (data || []).filter((a: any) => a.status === 'confirmed' && Date.parse(a.startTime) > Date.now()).sort((x: any, y: any) => Date.parse(x.startTime) - Date.parse(y.startTime));
  if (!list.length) return null;
  const act = async (a: any, action: 'charge' | 'link' | 'settled', ok: string) => {
    setBusy(`${a.id}:${action}`); const r = await staffPost('/api/appointments/desk-deposit', { tenantId, appointmentId: a.id, action }); setBusy(null);
    setMsg((m) => ({ ...m, [a.id]: r?.ok ? ok : r?.error || 'That didn’t go through.' }));
  };
  return (
    <section className="space-y-2 rounded-3xl border bg-card p-4">
      <p className="font-semibold">Repeat deposits not taken</p>
      {list.map((a: any) => <div key={a.id} className="space-y-1.5 rounded-2xl border p-3 text-sm">
        <p><b>{a.clientName || 'A client'}</b> · {a.serviceName || 'appointment'} on {new Date(a.startTime).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} at {hm(a.startTime)} — ${(Number(a.depositAmountCents) / 100).toFixed(2)} deposit{a.depositFailedReason ? ` (${a.depositFailedReason})` : ''}.</p>
        {a.depositLinkSentAt && <p className="text-xs text-muted-foreground">A pay link was sent {new Date(a.depositLinkSentAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!!busy} onClick={() => act(a, 'charge', 'Charged.')} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">Charge again</button>
          <button type="button" disabled={!!busy} onClick={() => act(a, 'link', 'Pay link sent.')} className="rounded-full border px-3 py-1.5 text-xs">Send a pay link</button>
          <button type="button" disabled={!!busy} onClick={() => act(a, 'settled', 'Marked as paid.')} className="rounded-full border px-3 py-1.5 text-xs">Paid at the desk</button>
        </div>
        {msg[a.id] && <p className="text-xs font-semibold">{msg[a.id]}</p>}
      </div>)}
    </section>
  );
}

/** Renter and academy cases — each shown only to businesses using that module. */
function ModuleCases({ tenantId, tenant, appts, staff }: { tenantId: string; tenant: any; appts: any[]; staff: any[] }) {
  const { firestore } = useFirebase() as any;
  const renters = moduleEnabled(tenant, 'booth_rental'); const academy = moduleEnabled(tenant, 'academy');
  const leavesQ = useMemoFirebase(() => (renters && firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/renterLeaves`), where('status', '==', 'approved')) : null), [renters, firestore, tenantId]);
  const leasesQ = useMemoFirebase(() => (renters && firestore && tenantId ? collection(firestore, `tenants/${tenantId}/leases`) : null), [renters, firestore, tenantId]);
  const { data: leaves } = useCollection<any>(leavesQ); const { data: leases } = useCollection<any>(leasesQ);
  const today = new Date(); const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const staffById = new Map((staff || []).map((x: any) => [x.id, x]));
  const live = (a: any) => !['cancelled', 'canceled', 'no_show', 'declined', 'expired'].includes(String(a.status || ''));
  // 1) A renter's booking on a day they're on approved leave.
  const onLeave: { a: any; renter: string; until: string }[] = [];
  if (renters) for (const a of appts || []) {
    if (!live(a)) continue; const st: any = staffById.get(a.staffId); const rid = a.renterId || st?.renterId; if (!rid) continue;
    const leaseIds = (leases || []).filter((l: any) => l.renterId === rid).map((l: any) => l.id);
    const lv = (leaves || []).find((l: any) => (l.renterId === rid || leaseIds.includes(l.leaseId)) && String(l.startDate) <= ymd && ymd <= String(l.endDate));
    if (lv) onLeave.push({ a, renter: String(st?.name || 'A renter'), until: String(lv.endDate) });
  }
  // 2) A student's finished service still waiting for an instructor's sign-off (checkout needs it).
  const signOff = academy ? (appts || []).filter((a: any) => live(a) && staffById.get(a.staffId)?.isStudent && ['ready_for_checkout', 'servicing', 'in_service'].includes(String(a.status || '')) && !a.clinicCheckoff?.signedOff
    && (String(a.status) === 'ready_for_checkout' || Date.parse(a.endTime || a.startTime) <= Date.now())) : [];
  // Separate sections — a business may use renters, the academy, both or neither.
  if (!onLeave.length && !signOff.length) return null;
  return (
    <>
      {onLeave.length > 0 && <section className="space-y-2 rounded-3xl border bg-card p-4">
        <p className="font-semibold">Renters</p>
        {onLeave.map(({ a, renter, until }) => <p key={`lv-${a.id}`} className="text-sm"><b>{a.clientName || 'A client'}</b> is booked with {renter.split(' ')[0]} at {hm(a.startTime)} — but {renter.split(' ')[0]} is on approved leave until {new Date(`${until}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. Let {renter.split(' ')[0]} know so their client isn’t turned away.</p>)}
      </section>}
      {signOff.length > 0 && <section className="space-y-2 rounded-3xl border bg-card p-4">
        <p className="font-semibold">Academy</p>
        {signOff.map((a: any) => <p key={`so-${a.id}`} className="text-sm"><b>{a.clientName || 'A client'}</b>’s {a.serviceName || 'service'} with student {String(staffById.get(a.staffId)?.name || '').split(' ')[0]} needs an <b>instructor’s sign-off</b> before checkout — fetch an instructor so they aren’t kept waiting.</p>)}
      </section>}
    </>
  );
}

/** Services running over that affect a later guest (planned length = the booking's own length). */
function overrunCases(appts: any[], now = new Date()) {
  return (appts || []).map((a: any) => { const planned = Math.max(15, Math.round((Date.parse(a.endTime || a.startTime) - Date.parse(a.startTime)) / 60000) || 60);
    const ov = serviceOverrun(a, planned, now); return ov && ov.overMin >= 1 && overrunImpact(appts, a, Math.max(10, ov.overMin), now).length ? { a, ov } : null; }).filter(Boolean) as { a: any; ov: { overMin: number; plannedEnd: Date } }[];
}

/** The Needs-attention board: provider running late + today's cases. Fed the
 *  data by its host (the POS panel), so it shows exactly what the desk sees. */
export function OpsBoard({ appts, staff, tenant, tenantId, role, uid, focusId = null, mayTiming }: { mayTiming?: boolean; appts: any[]; staff: any[]; tenant: any; tenantId: string; role: string; uid?: string; focusId?: string | null }) {
  // Asks to other providers have an answer time — move unanswered ones along while the desk is open.
  useEffect(() => { if (!tenantId) return; tickProviderAsks(tenantId, appts); const t = setInterval(() => tickProviderAsks(tenantId, appts), 60000); return () => clearInterval(t); }, [tenantId, appts]);
  const [view, setView] = useState<'attention' | 'all'>('attention');
  // Opened from a card in Waiting on you: go to that case and mark it, once it's drawn.
  useEffect(() => { if (!focusId) return; setView('attention');
    const t = setTimeout(() => { const el = document.getElementById(`case-${focusId}`); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.focus({ preventScroll: true }); } }, 150);
    return () => clearTimeout(t); }, [focusId]);
  const staffById = useMemo(() => new Map((staff || []).map((s: any) => [s.id, s])), [staff]);
  const grace = Number(resolvePolicy(tenant).late.graceMinutes.value) || 0;
  const now = new Date();
  const rows = useMemo(() => (appts || []).map((a: any) => ({ a, ops: opsStatus(a, now, { graceMinutes: grace }) })), [appts, grace]); // eslint-disable-line react-hooks/exhaustive-deps
  const freeFor = (a: any) => {
    const mins = Math.max(15, Math.round((Date.parse(a.endTime || a.startTime) - Date.parse(a.startTime)) / 60000) || 60);
    const start = Math.max(Date.now(), Date.parse(a.etaAt || a.clientEtaAt || a.startTime)); const end = start + mins * 60000;
    return (staff || []).filter((s0: any) => s0.isActive !== false && s0.id !== a.staffId && !(appts || []).some((x: any) => x.staffId === s0.id && !['cancelled', 'completed', 'no_show', 'declined', 'expired'].includes(String(x.status || '')) && Date.parse(x.startTime) < end && Date.parse(x.endTime || x.startTime) > start))
      .map((s0: any) => ({ staff: s0, startAt: new Date(Math.ceil(start / 300000) * 300000).toISOString() }));
  };
  const nextFor = (a: any) => (appts || []).filter((x: any) => x.staffId === a.staffId && x.id !== a.id && Date.parse(x.startTime) > Date.parse(a.startTime) && !['cancelled', 'completed', 'no_show'].includes(String(x.status || ''))).sort((x: any, y: any) => Date.parse(x.startTime) - Date.parse(y.startTime))[0] || null;
  const attention = rows.filter((r) => r.ops.needsDecision || ['running_late', 'eta_overdue', 'location_shared', 'rescheduling_offered', 'provider_late', 'provider_offered', 'disruption', 'arrived_payment_required', 'decision_needed', 'payment_required'].includes(r.ops.status));
  const shown = (view === 'attention' ? attention : rows.filter((r) => r.ops.status !== 'finished'))
    .sort((x, y) => Number(y.ops.needsDecision) - Number(x.ops.needsDecision) || Date.parse(x.a.startTime) - Date.parse(y.a.startTime));
  const decisions = attention.filter((r) => r.ops.needsDecision).length;
  return (
    <div className="space-y-4">
      {mayTiming !== false && <ProviderLate tenantId={tenantId} staff={(staff || []).filter((s: any) => s.isActive !== false)} role={role} uid={uid} tenant={tenant} />}
      <RefundQueue tenantId={tenantId} role={role} />
      <SalesNotRecorded tenantId={tenantId} role={role} />
      <CallsPanel tenantId={tenantId} uid={uid} role={role} staff={staff} />
      <CallbackQueue tenantId={tenantId} uid={uid} />
      <SeriesDepositsFailed tenantId={tenantId} />
      <UnpaidFees tenantId={tenantId} role={role} tenant={tenant} />
      <ModuleCases tenantId={tenantId} tenant={tenant} appts={appts} staff={staff} />
      <ReportCallout tenantId={tenantId} staff={(staff || []).filter((s: any) => s.isActive !== false)} role={role} uid={uid} tenant={tenant} />
      <CalloutRecords tenantId={tenantId} />
      {overrunCases(appts).map(({ a, ov }) => <OverrunPanel key={`ov-${a.id}`} tenant={tenant} tenantId={tenantId} role={role} inService={a} today={appts} overMin={ov.overMin} plannedEnd={ov.plannedEnd} providerName={staffById.get(a.staffId)?.name || null} />)}
      <div className="flex flex-wrap items-center gap-2">
        {([['attention', `Needs attention, ${attention.length}`], ['all', 'All of today']] as const).map(([v, l]) => <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className={`h-11 rounded-full border px-4 text-sm ${view === v ? 'bg-primary text-primary-foreground' : ''}`}>{l}</button>)}
        {decisions > 0 && <span className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: '#fff7ed', color: '#b45309' }}>{decisions} to decide</span>}
      </div>
      {shown.length === 0 ? <p className="rounded-3xl border bg-card p-8 text-center text-muted-foreground">{view === 'attention' ? 'No appointments need attention right now.' : 'No appointments today.'}</p> : (
        <div className="grid gap-4">{shown.map(({ a, ops }) => <div key={a.id} id={`case-${a.id}`} tabIndex={-1} className={`rounded-3xl outline-none ${focusId === a.id ? 'ring-2 ring-offset-2' : ''}`} style={focusId === a.id ? ({ '--tw-ring-color': '#b45309' } as React.CSSProperties) : undefined}>
          <CaseCard a={a} ops={ops} tenant={tenant} tenantId={tenantId} staffById={staffById} next={nextFor(a)} role={role} uid={uid} freeOthers={freeFor(a)} /></div>)}</div>
      )}
    </div>
  );
}

/** How many of today's appointments need attention (for the POS badge). */
export function opsAttentionCount(appts: any[], tenant: any): { attention: number; decisions: number } {
  const grace = Number(resolvePolicy(tenant).late.graceMinutes.value) || 0; const now = new Date();
  let attention = 0, decisions = 0;
  for (const a of appts || []) { const o = opsStatus(a, now, { graceMinutes: grace });
    if (o.needsDecision) decisions++;
    if (o.needsDecision || ['running_late', 'eta_overdue', 'location_shared', 'rescheduling_offered', 'provider_late', 'provider_offered', 'disruption', 'arrived_payment_required', 'decision_needed', 'payment_required'].includes(o.status)) attention++; }
  const over = overrunCases(appts, now).filter((x) => !x.a.overrunNotifiedAt).length;
  return { attention: attention + over, decisions: decisions + over };
}

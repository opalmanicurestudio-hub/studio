'use client';
// src/components/pos/desk/DeskCancel.tsx — CANCEL / NO-SHOW, in the desk's design.
//
// Same policy maths as the planner dialog (useCancelDialog: your fee rules, the
// cost-recovery amount, the deposit on file, the audit record), plus:
//   · the outcome shown BEFORE confirming, in the words the client will read
//   · the deposit counts toward the fee when your deposit policy keeps it
//   · the card is charged NOW (a decline falls back to what they owe — once)
//   · changing or waiving a fee is a manager's call, with a reason
//   · ONE message to the client from the server (the background function is
//     told not to charge or message again)
//   · "Move instead?" and, afterwards, "offer this slot to the waitlist"

import { hoursToDeadline } from '@/lib/change-rules';
import { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { getAuth } from 'firebase/auth';
import { useCancelDialog, CLIENT_REASON_OPTIONS, STUDIO_REASON_OPTIONS } from '@/components/planner/CancelAppointmentDialog';
import { resolveDepositPolicy } from '@/lib/deposit-policy';
import { resolvePolicy } from '@/lib/booking-policies';
import { cancellationOutcomeLines, planCancellation, type CancelOutcome } from '@/lib/policy-copy';
import { logAuditClient } from '@/lib/audit-client';
import { Drawer, Btn, Seg, Pill } from './kit';
import { opensFirstFor } from '@/lib/send-first';
import { CancelFirst, toldBy } from '@/components/messages/CancelFirst';

const toDate = (v: any): Date | null => { if (!v) return null; try { const d = v?.toDate ? v.toDate() : v instanceof Date ? v : typeof v === 'string' ? parseISO(v) : new Date(v); return isNaN(d.getTime()) ? null : d; } catch { return null; } };
const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
async function staffPost(url: string, body: any) {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); return { status: r.status, ...(d || {}) };
}

export function DeskCancel({ e, accent, onReschedule, onOfferSlot }: { e: any; accent?: string | null; onReschedule?: (a: any) => void; onOfferSlot?: () => void }) {
  const appt = e.isCancelDialogOpen ? e.selectedAppointment : null;
  const isMgr = ['owner', 'admin', 'manager'].includes(String(e.role || '').toLowerCase()) || e.selectedTenant?.userId === e.currentUser?.uid;
  const currentStaff = (e.staff || []).find((s: any) => s.id === e.currentUser?.uid) || null;
  const [collect, setCollect] = useState<'card' | 'balance'>('card');
  const [waiveWhy, setWaiveWhy] = useState(''); const [tell, setTell] = useState(true);
  const [grace, setGrace] = useState<any>(null); const [graceOn, setGraceOn] = useState(false); // the client's grace allowance for this event
  const [emergency, setEmergency] = useState(false); // an emergency uses its OWN allowance, not their ordinary grace
  // A guest the organizer paid for (lib/group-deposit): a manager may give their kept share back, with a reason.
  const [giveBack, setGiveBack] = useState(false); const [giveWhy, setGiveWhy] = useState('');
  const [done, setDone] = useState<{ lines: string[]; told: boolean | null } | null>(null); const [err, setErr] = useState('');
  const [cancelFirst, setCancelFirst] = useState<{ appointmentId: string; outcome: any } | null>(null);
  const [snap, setSnap] = useState<any>(null); // outcome computed at confirm time
  // A repeat series: how many later visits, and whether to cancel them too.
  const [seriesLater, setSeriesLater] = useState(0); const [cancelLater, setCancelLater] = useState(false);
  useEffect(() => { setSeriesLater(0); setCancelLater(false);
    if (appt?.seriesId) staffPost('/api/appointments/series', { tenantId: e.tenantId, appointmentId: appt.id, action: 'later' }).then((x: any) => setSeriesLater(Number(x?.later) || 0)); }, [appt?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const doneRef = useRef(false); // the shared logic closes the dialog after saving — keep the summary open
  const close = () => { doneRef.current = false; e.setIsCancelDialogOpen(false); setDone(null); setErr(''); setWaiveWhy(''); };

  // The desk's own confirm: charge / notify around the POS's cancellation save.
  const onConfirm = async (data: any) => {
    const o = snap as { outcome: CancelOutcome; due: number } | null;
    if (!o || !appt) return;
    let intentId: string | null = null; let collected: CancelOutcome['collected'] = o.outcome.collected;
    let paymentMethod = data.paymentMethod as 'card_on_file' | 'add_to_balance' | 'waived';
    if (o.outcome.who !== 'studio' && o.due > 0 && collected === 'card') {
      const r: any = await staffPost('/api/stripe/charge-card', { tenantId: e.tenantId, clientId: appt.clientId, amountCents: Math.round(o.due * 100),
        description: `${o.outcome.who === 'no_show' ? 'Missed-appointment' : 'Late-cancellation'} fee`, category: o.outcome.who === 'no_show' ? 'No-Show Fees' : 'Cancellation Fees',
        appointmentId: appt.id, reason: data.reason, mode: 'auto', kind: 'deposit', onLost: 'refund' }).catch(() => ({ unknown: true, status: 0 }));
      // No answer from Stripe: the fee may have gone through, so it isn't added to what they owe as well, and the
      // cancellation waits. Confirming again in a couple of minutes finds the same charge (one key per booking).
      if (r.unknown === true || [0, 502, 503, 504].includes(Number(r.status))) {
        setErr('Stripe didn’t answer, so the fee may or may not have gone through. Nothing was saved. Try again in a couple of minutes: it won’t charge twice.');
        return;
      }
      if (r.ok && r.paymentIntentId) { intentId = r.paymentIntentId; paymentMethod = 'card_on_file'; }
      else { collected = 'balance'; paymentMethod = 'add_to_balance'; setErr(`The card didn’t go through (${r.reason || r.error || 'declined'}) — ${money(o.due)} was added to what they owe.`); }
    }
    const outcome: CancelOutcome = { ...o.outcome, collected };
    // On-time cancel of the visit holding a series' deposit → keep it as credit; it moves to the next visit.
    const depPlan = o.outcome.deposit?.outcome || null;
    const moveSeries = !!appt.seriesId && appt.depositStatus === 'paid' && e.selectedTenant?.bookingPolicies?.seriesMoveDeposit !== false && ['refund', 'rollover', 'store_credit'].includes(String(depPlan));
    const returning = giveBack && shareKept && !!giveWhy.trim();
    await e.handleCancellationConfirm({ ...data, feeAmount: o.outcome.who === 'studio' ? 0 : o.due, chargeFee: o.outcome.who !== 'studio' && o.due > 0 && collected !== 'waived',
      paymentMethod: collected === 'waived' ? 'waived' : paymentMethod, alreadyChargedPaymentIntentId: intentId, notifiedByServer: tell ? true : 'skip',   // unticked “Send” means no message at all
      depositOutcome: returning ? 'rollover' : moveSeries ? 'rollover' : (o.outcome.deposit?.outcome || null), ...(returning ? { depositReason: `Share given back: ${giveWhy.trim()}` } : {}) });
    if (returning) logAuditClient(e.firestore, e.tenantId, { action: 'deposit.share_returned', targetType: 'appointment', targetId: appt.id, amount: share,
      summary: `${money(share)} share of the group’s deposit given back to the organizer: ${giveWhy.trim()}`, actor: { type: 'user', id: e.currentUser?.uid || null, name: e.currentUser?.displayName || currentStaff?.name || 'Manager', role: e.role || 'manager', via: 'front desk' } } as any).catch(() => {});
    let seriesLines: string[] = [];
    if (appt.seriesId && (moveSeries || cancelLater)) {
      const sr: any = await staffPost('/api/appointments/series', { tenantId: e.tenantId, appointmentId: appt.id, action: 'after_cancel', moveDeposit: moveSeries, cancelLater });
      if (sr?.ok) seriesLines = [...(sr.depositMovedTo ? ['Their deposit moved to the next visit in the series (kept as credit).'] : []), ...(sr.laterCancelled ? [`${sr.laterCancelled} later visit${sr.laterCancelled === 1 ? '' : 's'} in the series cancelled — no fees.`] : [])];
      else setErr(`Cancelled — but the series follow-up didn’t go through: ${sr?.error || 'try again from the later visits'}.`);
    }
    if (collected === 'waived' && Number(o.outcome.feeDollars) > 0) logAuditClient(e.firestore, e.tenantId, { action: 'fee.waived', targetType: 'appointment', targetId: appt.id, amount: Number(o.outcome.feeDollars),
      summary: `${money(Number(o.outcome.feeDollars))} ${o.outcome.who === 'no_show' ? 'no-show' : 'cancellation'} fee waived — ${waiveWhy.trim()}`, actor: { type: 'user', id: e.currentUser?.uid || null, name: e.currentUser?.displayName || currentStaff?.name || 'Manager', role: e.role || 'manager', via: 'front desk' } } as any).catch(() => {});
    if (graceOn && appt.clientId) await staffPost('/api/grace', { tenantId: e.tenantId, action: 'use', event: graceEvent, clientId: appt.clientId, appointmentId: appt.id, serviceId: appt.serviceId || null, staffId: appt.staffId || null, reason: waiveWhy.trim() && waiveWhy.trim() !== 'Courtesy waiver' ? waiveWhy.trim() : null });
    let told: boolean | null = false;
    // (Where messages open first, their message opens to change before it goes: board MS-01.)
    if (tell && opensFirstFor(e.selectedTenant, e.role, e.currentUser?.uid)) { told = null; setCancelFirst({ appointmentId: appt.id, outcome }); }
    else if (tell) { const n = await staffPost('/api/appointments/cancel-notify', { tenantId: e.tenantId, appointmentId: appt.id, outcome }); told = toldBy(n); }
    doneRef.current = true; setDone({ lines: [...cancellationOutcomeLines(outcome), ...seriesLines], told });
  };
  const r: any = useCancelDialog({ open: !!appt, onOpenChange: (o: boolean) => { if (!o && !doneRef.current) close(); }, appointment: appt || ({} as any), tenant: e.selectedTenant, currentStaff, onConfirm } as any);

  // ── The outcome, from your policy (what will happen, before anything does) ──
  const who: CancelOutcome['who'] = r.actorType === 'no_show' ? 'no_show' : r.actorType === 'studio' ? 'studio' : 'client';
  const start = toDate(appt?.startTime);
  const hrsLeft = start ? (start.getTime() - Date.now()) / 3600000 : 0;          // shown ("5 hours away")
  const hrsToDeadline = appt?.startTime ? hoursToDeadline(e.selectedTenant, appt) : 0;  // decides late/early
  const dp = resolveDepositPolicy(e.selectedTenant);
  const depDollars = r.hasDeposit ? Number(r.depositDollars) || 0 : 0;
  const policyFee = who === 'studio' ? 0 : (who === 'no_show' ? Number(r.finalFeeAmount) || 0 : Number(r.suggestedFeeTotal) || 0);
  const card = r.client?.cardOnFile;
  const plan = useMemo(() => planCancellation({ who, feeDollars: Number(r.finalFeeAmount) || 0, policyFeeDollars: policyFee, chargeFee: !!r.chargeFee,
    depositDollars: r.hasDeposit ? Number(r.depositDollars) || 0 : 0, hoursUntilStart: hrsToDeadline, depositPolicy: dp,
    studioDisposition: r.depositDisposition, collectPref: collect, hasCard: !!r.hasCardOnFile, cardLast4: card?.last4 || null, goodwillDollars: Number(r.additionalCreditValue) || 0,
    lateConsequence: resolvePolicy(e.selectedTenant).cancel.lateConsequence.value, transferDeposit: graceOn && grace?.rule?.permits === 'transfer_deposit' }),
  [who, r.finalFeeAmount, policyFee, r.chargeFee, r.hasDeposit, r.depositDollars, Math.round(hrsToDeadline), r.depositDisposition, collect, r.hasCardOnFile, card?.last4, r.additionalCreditValue, graceOn, grace?.rule?.permits]); // eslint-disable-line react-hooks/exhaustive-deps
  const { outcome, due, applied, waived, fee } = plan;
  // A guest the organizer paid for: their share of her deposit, kept as their own deposit would be (missed, or cancelled
  // late under a policy that keeps deposits), otherwise left with her deposit. The server settles it (lib/deposit-outcome).
  const share = who !== 'studio' && appt?.depositPaidBy === 'organizer' && typeof appt?.depositLeadId === 'string' ? Math.max(0, Number(appt?.depositShareCents) || 0) / 100 : 0;
  const shareKept = share > 0 && (who === 'no_show' || ((hrsToDeadline >= dp.refundWindowHours ? dp.onEarlyCancel : dp.onLateCancel) === 'forfeit' && resolvePolicy(e.selectedTenant).cancel.lateConsequence.value !== 'fee'));
  useEffect(() => { setSnap({ outcome, due }); }, [outcome, due]);
  const graceEvent = emergency ? 'emergency' : who === 'no_show' ? 'no_show' : 'late_cancellation';
  useEffect(() => {
    setGrace(null); setGraceOn(false);
    if (!appt?.clientId || who === 'studio' || !(policyFee > 0)) return;
    let live = true;
    staffPost('/api/grace', { tenantId: e.tenantId, action: 'check', event: graceEvent, clientId: appt.clientId, serviceId: appt.serviceId || null, staffId: appt.staffId || null }).then((g) => { if (live && g?.ok) setGrace(g); });
    return () => { live = false; };
  }, [appt?.id, who, policyFee > 0, graceEvent]); // eslint-disable-line react-hooks/exhaustive-deps
  const useGrace = (on: boolean) => {
    setGraceOn(on); const p = grace?.rule?.permits;
    if (p === 'reduce_fee' && who === 'client') { r.setChargeFee(true); r.setFeeValue(on ? Math.round(policyFee * (100 - (Number(grace?.rule?.reducePercent) || 50))) / 100 : policyFee); setWaiveWhy(''); }
    else { r.setChargeFee(!on); setWaiveWhy(on ? 'Courtesy waiver' : ''); }
  };
  useEffect(() => { if (appt) { setCollect(r.hasCardOnFile ? 'card' : 'balance'); setDone(null); setErr(''); setWaiveWhy(''); setTell(true); setGiveBack(false); setGiveWhy(''); } }, [appt?.id, r.hasCardOnFile]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!appt) return <Drawer accent={accent} open={false} onClose={close} title="Cancel">{null}</Drawer>;

  const first = String(appt.clientName || r.client?.name || 'the client').split(' ')[0];
  const svcName = (e.services || []).find((s: any) => s.id === appt.serviceId)?.name || appt.serviceName || 'appointment';
  const provider = (e.staff || []).find((s: any) => s.id === appt.staffId);
  const Card = ({ children, tone }: { children: React.ReactNode; tone?: 'warn' }) => <section className="space-y-2.5 rounded-3xl p-4" style={{ background: tone ? 'color-mix(in srgb, var(--warn) 8%, var(--card))' : 'var(--card)' }}>{children}</section>;
  const reasons = who === 'studio' ? STUDIO_REASON_OPTIONS : who === 'client' ? CLIENT_REASON_OPTIONS : [];
  const reasonVal = who === 'studio' ? r.studioReason : r.clientReason;
  const needWaiveWhy = waived && !waiveWhy.trim();
  const needGiveWhy = giveBack && shareKept && !giveWhy.trim();
  const canConfirm = !r.isSubmitting && !(r.isOtherSelected && !String(r.customReason || '').trim()) && !needWaiveWhy && !needGiveWhy;

  if (done) return (
    <Drawer accent={accent} open onClose={close} title={who === 'no_show' ? 'Marked as a no-show' : 'Cancelled'}>
      <div className="space-y-3">
        <Card><p className="text-[16px] font-semibold">{first} · {svcName}</p><p className="text-[13px]" style={{ color: 'var(--muted)' }}>{start ? format(start, 'EEE, MMM d · h:mm a') : ''}</p>
          <ul className="list-disc space-y-1 pl-5 text-[14px]">{done.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="text-[12px]" style={{ color: 'var(--muted)' }}>{tell ? (done.told === null ? `${first}’s message is open to send.` : done.told ? `${first} has been sent the details, any fee, and how to book again.` : `${first} has no email or mobile number on file, so they weren’t messaged. Please let them know another way.`) : `${first} wasn’t messaged, so please let them know.`}</p></Card>
        {err && <p className="text-[13px] font-semibold" style={{ color: 'var(--warn)' }}>{err}</p>}
        {start && start.getTime() > Date.now() && onOfferSlot && <Card><p className="text-[14px] font-semibold">This time is free now</p><p className="text-[13px]" style={{ color: 'var(--muted)' }}>{format(start, 'EEE h:mm a')}{provider ? ` with ${String(provider.name).split(' ')[0]}` : ''} — someone on your waitlist may want it.</p>
          <Btn quiet onClick={() => { close(); onOfferSlot(); }}>Offer it to the waitlist</Btn></Card>}
        <Btn big className="w-full" onClick={close}>Done</Btn>
        {cancelFirst && e.tenantId && <CancelFirst tenantId={e.tenantId} appointmentId={cancelFirst.appointmentId} outcome={cancelFirst.outcome} onClose={() => setCancelFirst(null)} onTold={(t) => setDone((d) => (d ? { ...d, told: t } : d))} />}
      </div>
    </Drawer>
  );

  return (
    <Drawer accent={accent} open onClose={close} title={who === 'no_show' ? `No-show — ${first}` : `Cancel ${first}’s appointment`}>
      <div className="space-y-3">
        <Card><p className="text-[16px] font-semibold">{svcName}{provider ? ` with ${String(provider.name).split(' ')[0]}` : ''}</p>
          <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{start ? format(start, 'EEE, MMM d · h:mm a') : ''}{start ? ` · ${hrsLeft > 0 ? `${hrsLeft >= 48 ? `${Math.round(hrsLeft / 24)} days` : `${Math.max(0, Math.round(hrsLeft))} hours`} away` : 'already started'}` : ''}</p>
          {onReschedule && who !== 'no_show' && <div className="flex items-center justify-between gap-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }}><span className="text-[13px]">Could they come another time instead?</span><Btn quiet onClick={() => { close(); onReschedule(appt); }}>Move instead</Btn></div>}
        </Card>

        <Card><p className="text-[14px] font-semibold">What happened?</p>
          <Seg label="Who" value={r.actorType} onChange={(v: any) => r.setActorType(v)} options={[['client', 'They cancelled'], ['no_show', 'No-show'], ['studio', 'We cancelled']] as any} />
          {reasons.length > 0 && <div className="flex flex-wrap gap-1.5">{reasons.map((o: any) => <Btn key={o.value} quiet={reasonVal !== o.value} onClick={() => (who === 'studio' ? r.setStudioReason(o.value) : r.setClientReason(o.value))}>{o.label}</Btn>)}</div>}
          {r.isOtherSelected && <input value={r.customReason} onChange={(ev) => r.setCustomReason(ev.target.value)} placeholder="What happened?" className="h-11 w-full rounded-xl px-3 text-[14px] outline-none" style={{ background: 'var(--soft)' }} />}
        </Card>

        {who !== 'studio' && (policyFee > 0 || fee > 0) && <Card tone={due > 0 ? 'warn' : undefined}><p className="text-[14px] font-semibold">Your policy</p>
          <p className="text-[14px]">{who === 'no_show' ? 'Missed-appointment fee' : hrsToDeadline >= Number(e.selectedTenant?.cancellationWindowHours || 24) ? 'Enough notice — ' : 'Inside your notice window — '}<b>{money(waived ? policyFee : fee)}</b>{!waived && who === 'client' && r.isFeeOverridden ? <Pill tone="warn">changed from {money(Number(r.suggestedFeeTotal) || 0)}</Pill> : null}</p>
          {applied > 0 && <p className="text-[14px]">Their {money(depDollars)} deposit is kept under your policy, so it counts toward this — <b>{due > 0 ? `${money(due)} left to collect` : 'fully covered'}</b>.</p>}
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={emergency} onChange={(ev) => { setEmergency(ev.target.checked); useGrace(false); }} /> This was an emergency <span className="text-[12px]" style={{ color: 'var(--muted)' }}>— uses their emergency allowance; no details needed</span></label>
          {emergency && grace && !grace.enabled && <p className="text-[12px]" style={{ color: 'var(--muted)' }}>Emergency grace isn’t switched on — Booking policies → Grace → Emergency.</p>}
          {grace?.enabled && <div className="space-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
            <p className="text-[13px]"><b>{emergency ? 'Emergency waivers:' : 'Courtesy waivers:'}</b> {grace.remaining} of {grace.allowance} left, every {grace.periodMonths} months. What it does: {String(grace.permitLabel || '').toLowerCase()}.</p>
            {grace.remaining > 0 ? (grace.canApply ? <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={graceOn} onChange={(ev) => useGrace(ev.target.checked)} /> Apply a courtesy waiver</label>
              : <p className="text-[12px]" style={{ color: 'var(--muted)' }}>A manager approves courtesy waivers.</p>)
              : <p className="text-[12px]" style={{ color: 'var(--muted)' }}>None left{grace.nextFreesAt ? `, and the next one frees up ${new Date(grace.nextFreesAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}. Your standard policy applies.</p>}
          </div>}
          {graceOn ? <p className="text-[12px]" style={{ color: 'var(--muted)' }}>Grace is being used — the standard policy isn’t applied this time.</p> : isMgr ? <div className="space-y-2">
            {who === 'client' && r.chargeFee && <label className="flex items-center gap-2 text-[13px]"><span style={{ color: 'var(--muted)' }}>Fee</span><input type="number" min={0} step="0.01" value={r.feeValue} onChange={(ev) => r.setFeeValue(Number(ev.target.value) || 0)} className="h-9 w-28 rounded-full px-3 text-[14px]" style={{ background: 'var(--soft)' }} /></label>}
            <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={!r.chargeFee} onChange={(ev) => r.setChargeFee(!ev.target.checked)} /> Waive it this time</label>
            {waived && <input value={waiveWhy} onChange={(ev) => setWaiveWhy(ev.target.value)} placeholder="Reason for waiving (required)" className="h-11 w-full rounded-xl px-3 text-[14px] outline-none" style={{ background: 'var(--soft)' }} />}
          </div> : <p className="text-[12px]" style={{ color: 'var(--muted)' }}>Only a manager can change or waive this.</p>}
          {due > 0 && <div className="space-y-1.5"><p className="text-[13px] font-semibold">Collect {money(due)}</p>
            <div className="flex flex-wrap gap-1.5">{r.hasCardOnFile && <Btn quiet={collect !== 'card'} onClick={() => setCollect('card')}>Charge {card?.brand || 'card'} •••• {card?.last4 || ''} now</Btn>}<Btn quiet={collect !== 'balance'} onClick={() => setCollect('balance')}>Add to what they owe</Btn></div>
            {collect === 'card' && r.hasCardOnFile && <p className="text-[12px]" style={{ color: 'var(--muted)' }}>If the card is declined, it’s added to what they owe instead.</p>}</div>}
        </Card>}

        {share > 0 && <Card><p className="text-[14px] font-semibold">Their {money(share)} share of the group’s deposit</p>
          <p className="text-[14px]">{shareKept && !giveBack ? 'Kept under your policy, out of the organizer’s deposit, as their own deposit would be.' : 'It stays with the organizer’s deposit and comes back to her with it.'}</p>
          {shareKept && (isMgr ? <div className="space-y-2">
            <label className="flex min-h-[44px] items-center gap-2 text-[14px]"><input type="checkbox" checked={giveBack} onChange={(ev) => { setGiveBack(ev.target.checked); if (!ev.target.checked) setGiveWhy(''); }} /> Give it back to the organizer</label>
            {giveBack && <input value={giveWhy} onChange={(ev) => setGiveWhy(ev.target.value)} placeholder="Reason for giving it back (required)" className="h-11 w-full rounded-xl px-3 text-[14px] outline-none" style={{ background: 'var(--soft)' }} />}
          </div> : <p className="text-[12px]" style={{ color: 'var(--muted)' }}>Only a manager can give it back.</p>)}</Card>}

        {who === 'studio' && depDollars > 0 && <Card><p className="text-[14px] font-semibold">Their {money(depDollars)} deposit</p>
          <div className="flex flex-wrap gap-1.5"><Btn quiet={r.depositDisposition !== 'refund'} onClick={() => r.setDepositDisposition('refund')}>Refund to their card</Btn><Btn quiet={r.depositDisposition !== 'store_credit'} onClick={() => r.setDepositDisposition('store_credit')}>Save as credit</Btn></div>
          {r.depositDisposition === 'store_credit' && <label className="flex items-center gap-2 text-[13px]"><span style={{ color: 'var(--muted)' }}>Plus a little extra to say sorry</span><input type="number" min={0} step="1" value={r.additionalCreditValue} onChange={(ev) => r.setAdditionalCreditValue(Number(ev.target.value) || 0)} className="h-9 w-24 rounded-full px-3 text-[14px]" style={{ background: 'var(--soft)' }} /></label>}</Card>}

        {appt?.seriesId && seriesLater > 0 && <Card>
          <p className="text-[14px] font-semibold">Repeat series — {seriesLater} later visit{seriesLater === 1 ? '' : 's'}</p>
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={cancelLater} onChange={(ev) => setCancelLater(ev.target.checked)} style={{ accentColor: 'var(--accent)' }} /> Also cancel the {seriesLater} later visit{seriesLater === 1 ? '' : 's'} (no fees)</label>
          {appt.depositStatus === 'paid' && e.selectedTenant?.bookingPolicies?.seriesMoveDeposit !== false && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>If this is cancelled in good time, their deposit is kept as credit and moves to the next visit.</p>}
        </Card>}
        <Card><div className="flex items-center justify-between gap-2"><p className="text-[14px] font-semibold">What {first} will be told</p><label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={tell} onChange={(ev) => setTell(ev.target.checked)} /> Send</label></div>
          {tell ? <ul className="list-disc space-y-1 pl-5 text-[14px]">{cancellationOutcomeLines(outcome).map((l) => <li key={l}>{l}</li>)}<li>What happens next: there’s nothing else they need to do, with a “Book again” button for their {svcName}.</li></ul>
            : <p className="text-[13px]" style={{ color: 'var(--muted)' }}>They won’t be messaged — tell them yourself.</p>}</Card>

        {err && <p className="text-[13px] font-semibold" style={{ color: 'var(--warn)' }}>{err}</p>}
        <div className="sticky bottom-0 -mx-5 px-5 pb-1 pt-3" style={{ background: 'var(--paper)' }}>
          <Btn big className="w-full" disabled={!canConfirm} onClick={async () => { setErr(''); try { await r.handleAction(); } catch (x: any) { setErr(x?.message || 'That didn’t save — please try again.'); } }}>
            {r.isSubmitting ? 'Working…' : who === 'no_show' ? `Mark as no-show${due > 0 ? ` · ${collect === 'card' && r.hasCardOnFile ? 'charge' : 'owe'} ${money(due)}` : ''}` : `Cancel appointment${due > 0 ? ` · ${collect === 'card' && r.hasCardOnFile ? 'charge' : 'owe'} ${money(due)}` : ''}`}</Btn>
          {needWaiveWhy && <p className="mt-1 text-center text-[12px]" style={{ color: 'var(--warn)' }}>Add a reason for waiving the fee.</p>}
          {needGiveWhy && <p className="mt-1 text-center text-[12px]" style={{ color: 'var(--warn)' }}>Add a reason for giving the share back.</p>}
        </div>
      </div>
    </Drawer>
  );
}

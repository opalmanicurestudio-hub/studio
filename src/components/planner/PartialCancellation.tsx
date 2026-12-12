'use client';
// PartialCancellation — when the team changes a booking's services and that removes a service, or changes to a smaller
// one, inside the cancellation window, it's a partial cancellation (lib/downgrade, board RP-01) when the business has
// turned that on. Shown before anyone saves: what it comes to and why, then the team's choice. Add it to what they owe,
// apply a courtesy waiver for a late cancellation, say we recommended the change (nothing owed), or waive it with a
// reason. Nothing is charged automatically. Small changes, changes in time and bookings made before the policy say
// why there's nothing to decide.
import { useEffect, useMemo, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { doc, arrayUnion, increment, writeBatch, type Firestore } from 'firebase/firestore';
import { nanoid } from 'nanoid';
import { downgradeAdjustment, downgradeRulesOf, downgradeWhy, type DowngradeAnswer } from '@/lib/downgrade';
import { downgradeServices } from '@/lib/cancel-basis';
import { hoursToDeadline } from '@/lib/change-rules';
import { logAuditClient } from '@/lib/audit-client';

export type PartialChoice = 'charge' | 'waiver' | 'recommended' | 'waive';
export type PartialDecision = { answer: DowngradeAnswer; choice: PartialChoice | null; reason: string; ready: boolean };

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const iso = (v: any): string | null => { if (!v) return null; if (typeof v === 'string') return v; if (typeof v?.toDate === 'function') return v.toDate().toISOString(); if (typeof v?.seconds === 'number') return new Date(v.seconds * 1000).toISOString(); return null; };
/** When the client agreed to the policy: their acceptance, else when it was booked. A repeating booking without its own
 *  acceptance counts as before the policy (its series may have been agreed earlier), so it can only undercharge. */
export const bookedAtOf = (a: any): string | null => iso(a?.policyAcceptance?.acceptedAt) || (a?.seriesId ? null : iso(a?.createdAt) || iso(a?.bookedAt));
const names = (a: DowngradeAnswer) => a.removed.map((s) => s.name || 'a service').join(' and ');

export function PartialCancellation({ tenantId, tenant, appointment, before, after, inventory, staff, clientName, onChange }: {
  tenantId: string; tenant: any; appointment: any; before: any[]; after: any[]; inventory: any[]; staff: any[]; clientName?: string;
  onChange: (d: PartialDecision | null) => void;
}) {
  const rules = downgradeRulesOf(tenant);
  const answer = useMemo(() => {
    const ctx = { tenant, inventory, staff, appointment };
    return downgradeAdjustment(tenant, { before: downgradeServices(before, ctx), after: downgradeServices(after, ctx), bookedAt: bookedAtOf(appointment), hoursUntil: hoursToDeadline(tenant, appointment) });
  }, [tenant, inventory, staff, appointment, before, after]);
  // (Nothing is chosen until the team chooses: a save without a choice is refused, never charged.)
  const [choice, setChoice] = useState<PartialChoice | null>(null);
  const [reason, setReason] = useState('');
  const [grace, setGrace] = useState<any>(null);
  const first = String(clientName || appointment?.clientName || 'them').trim().split(/\s+/)[0];

  useEffect(() => { setGrace(null);
    if (!answer.applies || !appointment?.clientId) return; let live = true;
    (async () => { const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
      const g = await fetch('/api/grace', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
        body: JSON.stringify({ tenantId, action: 'check', event: 'late_cancellation', clientId: appointment.clientId, serviceId: appointment.serviceId || null, staffId: appointment.staffId || null }) }).then((x) => x.json()).catch(() => null);
      if (live && g?.ok) setGrace(g); })();
    return () => { live = false; };
  }, [answer.applies, appointment?.id, tenantId]);   // eslint-disable-line react-hooks/exhaustive-deps

  const waiverOk = !!grace?.enabled && Number(grace.remaining) > 0 && grace.canApply === true;
  const ready = !answer.applies || choice === 'charge' || choice === 'recommended' || (choice === 'waiver' && waiverOk) || (choice === 'waive' && !!reason.trim());
  const removedKey = answer.removed.map((s) => s.id).join(',');
  useEffect(() => { onChange(answer.applies ? { answer, choice, reason: reason.trim(), ready } : null); }, [answer.applies, answer.amount, answer.releasedMinutes, removedKey, choice, reason, ready]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!rules.on || !answer.removed.length) return null;
  if (!answer.applies) return answer.why === 'off' || answer.why === 'not_smaller' ? null : <p className="text-[13px] text-muted-foreground">{downgradeWhy(answer.why)}</p>;
  const option = (v: PartialChoice, label: string, disabled = false) => (
    <label className={`flex min-h-11 items-center gap-3 text-[14px] ${disabled ? 'opacity-50' : ''}`}>
      <input type="radio" name="partial-cancellation" checked={choice === v} disabled={disabled} onChange={() => setChoice(v)} className="h-5 w-5" />{label}
    </label>);
  return (
    <div className="space-y-2 rounded-2xl p-4" style={{ background: 'color-mix(in srgb, var(--warn-ink, #b45309) 10%, transparent)' }} role="group" aria-label="Partial cancellation">
      <p className="text-[15px] font-semibold" style={{ color: 'var(--warn-ink, #b45309)' }}>Partial cancellation: {money(answer.amount)}</p>
      <p className="text-[13.5px]">{names(answer)} removed inside the cancellation window, so your cancellation fee applies to what’s removed ({money(answer.releasedValue)}, {answer.releasedMinutes} minutes released).</p>
      {option('charge', `Add ${money(answer.amount)} to what ${first} owes`)}
      {grace?.enabled && (Number(grace.remaining) > 0
        ? option('waiver', `Apply a courtesy waiver (${grace.remaining} of ${grace.allowance} left)`, grace.canApply !== true)
        : <p className="text-[12.5px] text-muted-foreground">No courtesy waivers left for {first} in this period.</p>)}
      {grace?.enabled && Number(grace.remaining) > 0 && grace.canApply !== true && <p className="text-[12.5px] text-muted-foreground">A manager approves courtesy waivers.</p>}
      {option('recommended', 'We recommended this change, so nothing is owed')}
      {option('waive', 'Waive it')}
      {choice === 'waive' && <input aria-label="Why it’s waived" value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="Why it’s waived" className="h-11 w-full rounded-xl border bg-background px-3 text-[14px]" />}
    </div>
  );
}

/** Records the team's choice when the change is saved: on the booking (what was removed, what it came to, the choice,
 *  by whom), the amount on what the client owes when it's charged, and a courtesy waiver used when that was chosen.
 *  A waiver that can't be applied stops the save, so nothing is half-recorded. */
export async function recordPartialCancellation(firestore: Firestore, tenantId: string, appointment: any, d: PartialDecision | null, by: { name: string; uid?: string | null; role?: string | null }, change: Record<string, any> = {}): Promise<{ ok: boolean; error?: string }> {
  if (!d || !d.answer.applies) return { ok: true };
  if (!d.ready) return { ok: false, error: d.choice === 'waive' ? 'Add a reason for waiving the partial cancellation.' : 'Choose what happens with the partial cancellation.' };
  const a = d.answer; const at = new Date().toISOString(); const what = names(a);
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const grace = (body: any) => fetch('/api/grace', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, ...body }) }).then((x) => x.json()).catch(() => null);
  let useId: string | null = null;
  if (d.choice === 'waiver') {
    const r = await fetch('/api/grace', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
      body: JSON.stringify({ tenantId, action: 'use', event: 'late_cancellation', clientId: appointment.clientId, appointmentId: appointment.id, serviceId: appointment.serviceId || null, staffId: appointment.staffId || null, reason: `Partial cancellation: ${what} removed` }) }).then((x) => x.json()).catch(() => null);
    if (!r?.ok) return { ok: false, error: r?.error || 'The courtesy waiver couldn’t be applied. Please try again.' };
    useId = r.useId || null;
  }
  const charging = d.choice === 'charge' && !!appointment.clientId;
  const b = writeBatch(firestore);
  // The change itself goes in the same write as its record and any charge, so a charge never stands without the change.
  b.update(doc(firestore, 'tenants', tenantId, 'appointments', appointment.id), { ...change, serviceChanges: arrayUnion({ at, by: by.name, byId: by.uid || null, kind: 'partial_cancellation', removed: a.removed.map((s) => s.name || s.id),
    releasedValue: a.releasedValue, releasedMinutes: a.releasedMinutes, amount: a.amount, choice: d.choice, reason: d.reason || null }) });
  if (charging) b.update(doc(firestore, 'tenants', tenantId, 'clients', appointment.clientId), { outstandingBalance: increment(a.amount),
    unpaidFees: arrayUnion({ feeId: nanoid(), appointmentId: appointment.id, appointmentDate: iso(appointment.startTime), feeAmount: a.amount, kind: 'partial_cancellation', reason: `Late service adjustment: partial cancellation, ${what} removed` }) });
  try { await b.commit(); } catch (e: any) {
    // The waiver was used for a change that didn't save: give it back.
    const back = useId ? await grace({ action: 'void', useId, reason: 'The change it covered didn’t save' }) : { ok: true };
    return { ok: false, error: `${e?.message || 'That didn’t save. Please try again.'}${back?.ok ? '' : ' The courtesy waiver was used; a manager can undo it in Settings, Policies.'}` };
  }
  const said = d.choice === 'charge' ? `added ${money(a.amount)} to what they owe` : d.choice === 'waiver' ? 'a courtesy waiver covered it' : d.choice === 'recommended' ? 'we recommended the change, nothing owed' : `waived (${d.reason})`;
  void logAuditClient(firestore, tenantId, { action: 'appointment.partial_cancellation', targetType: 'appointment', targetId: appointment.id, amount: charging ? a.amount : undefined,
    summary: `Partial cancellation for ${appointment.clientName || 'a client'}: ${what} removed, ${money(a.amount)}; ${said}.`, actor: { type: 'user', id: by.uid || null, name: by.name, role: by.role || 'staff', via: 'planner' } } as any);
  return { ok: true };
}

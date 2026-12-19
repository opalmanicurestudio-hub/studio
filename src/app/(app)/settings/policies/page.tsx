'use client';
// src/app/(app)/settings/policies/page.tsx — BOOKING POLICIES, ONE PLACE.
//
// Three questions: What does the client owe? When can they book or change it?
// What do they receive? Every value is the business's own setting (saved as
// it's changed, managers only), read through the one policy engine
// (src/lib/booking-policies.ts) — the same one booking, the desk, cancel and
// reschedule and every email use. The preview shows exactly what clients read.

import { approachOf, approachWho, APPROACH } from '@/lib/arrival-alerts';
import { zonesOf, distanceHint, ZONE_CHOICES } from '@/lib/zones';
import { SettingsPage } from '@/components/settings/settings-ui';
import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import { doc, updateDoc, collection, query, where, type Firestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { useTenant } from '@/context/TenantContext';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { useInventory } from '@/context/InventoryContext';
import { resolvePolicy, sourceLabel, type Source } from '@/lib/booking-policies';
import { bookingPolicyLines, latePolicyParagraph } from '@/lib/policy-copy';
import { GRACE_EVENTS, PERMIT_LABEL, graceRule } from '@/lib/grace';
import { downgradeRulesOf } from '@/lib/downgrade';
import { lateRulesOf, LATE_FEES_LIVE, PAST_GRACE_LABELS, SHORTENED_LABELS, MOVED_LABELS } from '@/lib/late-policy';
import { TeachIcon, WhyNote, type TeachIconName, type TeachTone } from '@/components/teach/Teach';
import { releasedRulesOf } from '@/lib/released-credit';
import { PolicyRecommend } from '@/components/settings/PolicyRecommend';
import { moduleEnabled } from '@/lib/modules';
import { noShowWords, hasOldBoothFee, boothNoShowPolicyOf } from '@/lib/booth-no-show';
import { privacyOf, BREACH_STEPS } from '@/lib/health-privacy';
import { resolveGuardian } from '@/lib/deposit-policy';
import { shapeOf, othersCanTake, rentersOnTeam } from '@/lib/business-shape';

const NEXT = 'starts next update';

type CtxT = { save: (field: string, value: any, label: string) => void; isMgr: boolean; busy: string | null };
const Ctx = React.createContext<CtxT>({ save: () => {}, isMgr: false, busy: null });

const Badge = ({ s }: { s: Source }) => <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold ${s === 'default' ? 'bg-secondary text-muted-foreground' : 'bg-primary/10 text-primary'}`}>{sourceLabel(s)}</span>;
const Soon = () => <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">{NEXT}</span>;
const Row = ({ label, note, children, source, soon, icon, tone }: { label: string; note?: string; children: React.ReactNode; source?: Source; soon?: boolean; icon?: TeachIconName; tone?: TeachTone }) => (
  <div data-setting-row={label} className="space-y-1.5 border-t py-4 first:border-t-0 first:pt-0">
    <p className={`text-sm font-semibold ${icon ? 'flex flex-wrap items-center gap-2' : ''}`}>{icon && <TeachIcon name={icon} tone={tone} size={28} />}<span>{label}</span>{source && <Badge s={source} />}{soon && <Soon />}</p>
    {note && <p className="text-xs text-muted-foreground">{note}</p>}
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </div>
);
const Choice = ({ field, value, options, label }: { field: string; value: any; options: [any, string][]; label: string }) => { const { save, isMgr, busy } = React.useContext(Ctx); return (
  <div className="flex flex-wrap gap-1.5">{options.map(([v, l]) => (
    <button key={String(v)} type="button" disabled={!isMgr || busy === field} onClick={() => save(field, v, label)} aria-pressed={value === v}
      className={`rounded-full border px-3.5 py-1.5 text-sm transition disabled:opacity-60 ${value === v ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted/40'}`}>{l}</button>))}</div>
); };
const Num = ({ field, value, unit, label, min = 0, max = 100000, step = 1 }: { field: string; value: number; unit: string; label: string; min?: number; max?: number; step?: number }) => {
  const { save, isMgr } = React.useContext(Ctx);
  const [v, setV] = useState(String(value ?? '')); useEffect(() => setV(String(value ?? '')), [value]);
  return <label className="flex items-center gap-2 text-sm"><input type="number" inputMode="decimal" min={min} max={max} step={step} value={v} disabled={!isMgr} onChange={(e) => setV(e.target.value)}
    onBlur={() => { const n = Math.min(max, Math.max(min, Number(v) || 0)); if (n !== Number(value)) save(field, n, label); }} className="h-10 w-28 rounded-xl border px-3" /><span className="text-muted-foreground">{unit}</span></label>;
};
const Text = ({ field, value, label, placeholder }: { field: string; value: string; label: string; placeholder: string }) => {
  const { save, isMgr } = React.useContext(Ctx);
  const [v, setV] = useState(value || ''); useEffect(() => setV(value || ''), [value]);
  return <textarea value={v} disabled={!isMgr} placeholder={placeholder} rows={3} onChange={(e) => setV(e.target.value)} onBlur={() => { if ((v || '') !== (value || '')) save(field, v.trim(), label); }} className="w-full rounded-xl border p-3 text-sm" />;
};
const Section = ({ n, q, id, children }: { n: number; q: string; id?: string; children: React.ReactNode }) => (
  <section id={id} className="scroll-mt-24 rounded-3xl border bg-card p-5"><p className="mb-3 text-lg font-semibold"><span className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-sm">{n}</span>{q}</p>{children}</section>
);



/** Recent grace uses (last 30 days) — who, which allowance, what it did, who applied it — with Undo (a manager, with a reason). */
function GraceUses({ tenantId }: { tenantId: string }) {
  const { firestore } = useFirebase() as any;
  const since = React.useMemo(() => new Date(Date.now() - 30 * 864e5).toISOString(), []);
  const q = useMemoFirebase(() => (firestore && tenantId ? query(collection(firestore, `tenants/${tenantId}/graceUses`), where('at', '>=', since)) : null), [firestore, tenantId, since]);
  const { data } = useCollection<any>(q);
  const [undoing, setUndoing] = React.useState<string | null>(null); const [why, setWhy] = React.useState(''); const [msg, setMsg] = React.useState<string | null>(null);
  const list = (data || []).slice().sort((a: any, b: any) => String(b.at).localeCompare(String(a.at)));
  const EV: Record<string, string> = { late_arrival: 'Late arrival', late_cancellation: 'Late cancellation', late_reschedule: 'Late reschedule', no_show: 'No-show', emergency: 'Emergency' };
  const undo = async (id: string) => {
    const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
    const r = await fetch('/api/grace', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, action: 'void', useId: id, reason: why.trim() }) }).then((x) => x.json()).catch(() => ({}));
    setMsg(r?.ok ? 'Undone — the allowance is available again.' : r?.error || 'That didn’t work.'); if (r?.ok) { setUndoing(null); setWhy(''); }
  };
  return (
    <div className="space-y-2 rounded-2xl border p-4">
      <p className="text-sm font-semibold">Grace used in the last 30 days</p>
      {list.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : <ul className="space-y-2">{list.map((u: any) => (
        <li key={u.id} className={`text-sm ${u.voidedAt ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><b>{u.clientName || (u.via ? u.appliedBy : '') || 'Client'}</b> · {EV[u.event] || u.event} · {String(PERMIT_LABEL[u.permit as keyof typeof PERMIT_LABEL] || u.permit || '').toLowerCase()} · {new Date(u.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · {u.via ? 'by the client, online' : `by ${u.appliedBy || 'staff'}`}{u.reason ? ` — “${u.reason}”` : ''}{u.voidedAt ? ` · undone by ${u.voidedBy || 'a manager'}${u.voidReason ? ` (${u.voidReason})` : ''}` : ''}</span>
            {!u.voidedAt && undoing !== u.id && <button type="button" onClick={() => { setUndoing(u.id); setWhy(''); setMsg(null); }} className="rounded-full border px-3 py-1 text-xs">Undo…</button>}
          </div>
          {undoing === u.id && <div className="mt-1 flex flex-wrap gap-2"><input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why? e.g. recorded as the wrong event" className="h-9 flex-1 rounded-full border px-3 text-sm" />
            <button type="button" disabled={!why.trim()} onClick={() => undo(u.id)} className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-50">Undo it</button>
            <button type="button" onClick={() => setUndoing(null)} className="rounded-full border px-3 py-1 text-xs">Cancel</button></div>}
        </li>))}</ul>}
      {msg && <p className="text-sm font-semibold">{msg}</p>}
    </div>
  );
}

/** Privacy: health mode, discreet messages, auto sign-out, the signed agreement for AI features, and record keeping. */
function PrivacySection({ n, t }: { n: number; t: any }) {
  const { save, isMgr, busy } = React.useContext(Ctx);
  const pv = privacyOf(t); const raw = t?.privacy || {};
  const [open, setOpen] = useState(false);
  return (
    <Section n={n} q="Privacy" id="privacy">
      <p className="mb-3 text-sm text-muted-foreground">For businesses that keep health information, such as med spas, clinics and wellness practices. Any business can turn these on.</p>
      <Row label="Health information mode" note="Staff screens sign out when left idle, every time someone opens a client’s private notes or form answers it’s recorded, and AI features stay off for client information until you confirm a signed agreement below.">
        <Choice field="privacy.healthMode" value={pv.healthMode} label="Health information mode" options={[[true, 'On'], [false, 'Off']]} />
        {pv.detected && typeof raw.healthMode !== 'boolean' && <span className="w-full text-xs text-muted-foreground">We think your business handles health information, so this is on.</span>}
      </Row>
      <Row label="Discreet messages" note="Texts and emails say only that there’s an update, with the secure link. Nothing about the service or treatment appears in a lock-screen preview. Verification codes are always sent as written.">
        <Choice field="privacy.discreet" value={pv.discreet} label="Discreet messages" options={[[true, 'On'], [false, 'Off']]} />
      </Row>
      {pv.healthMode && <Row label="Sign staff out when idle" note="After this long without a tap, click or key press, staff are signed out. They get a one-minute warning first.">
        <Choice field="privacy.autoSignOutMin" value={pv.autoSignOutMin} label="Auto sign-out" options={[[5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes']]} />
      </Row>}
      <Row label="Agreement covering AI features" note={pv.healthMode ? 'While health information mode is on, AI features (suggested replies, summaries and automatic answers) stay off for anything about a client until this is checked.' : 'Needed only when health information mode is on.'}>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4" disabled={!isMgr || busy === 'privacy.modelAgreementSigned'} checked={raw.modelAgreementSigned === true}
            onChange={(e) => save('privacy.modelAgreementSigned', e.target.checked, 'Signed agreement')} />
          <span>We have a signed business associate agreement covering the AI features.</span>
        </label>
      </Row>
      <Row label="Keep health and consent records for" note="Most health businesses keep records for at least six years. Check what your state requires.">
        <Choice field="privacy.retentionYears" value={pv.retentionYears} label="Record keeping" options={[[3, '3 years'], [6, '6 years'], [7, '7 years'], [10, '10 years']]} />
      </Row>
      <div className="border-t pt-4">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-sm font-semibold underline underline-offset-2">
          {open ? 'Hide' : 'Show'}: if information reaches the wrong person
        </button>
        {open && <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">{BREACH_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>}
      </div>
    </Section>
  );
}

export default function BookingPoliciesPage() {
  const { selectedTenant, role } = useTenant() as any;
  const { firestore, user } = useFirebase() as any;
  const { toast } = useToast();
  const { services, staff } = useInventory() as any;
  const t: any = selectedTenant || {};
  const tenantId = t.id;
  const isMgr = ['owner', 'admin', 'manager'].includes(String(role || '').toLowerCase()) || (!!t.userId && t.userId === user?.uid);
  const P = useMemo(() => resolvePolicy(t), [t]);
  const othersTake = othersCanTake(shapeOf(t, staff || null));   // one person sees everyone: no "another provider"
  const offersShown = othersTake || rentersOnTeam(staff);          // though renters who opt in can still be offered one
  const dg = downgradeRulesOf(t);
  const lr = lateRulesOf(t); const lateWords = latePolicyParagraph(t);
  const rc = releasedRulesOf(t);
  const dp = P.deposit.outcomes;
  const [busy, setBusy] = useState<string | null>(null);

  const save = async (field: string, value: any, label: string) => {
    if (!firestore || !tenantId || !isMgr) return;
    setBusy(field);
    // Words typed over an old booth fee left at the same field: the fee moves to its own field in the same write.
    const keepBoothFee = field === 'noShowPolicy' && hasOldBoothFee(t) && !t.boothNoShowPolicy ? { boothNoShowPolicy: boothNoShowPolicyOf(t) } : {};
    // Downgrades as partial cancellations apply only to bookings made from the moment it's turned on (lib/downgrade).
    // (Saving it on again while it's already on keeps the original start.)
    const since = field === 'bookingPolicies.downgrades.on' && (value !== true || !downgradeRulesOf(t).on) ? { 'bookingPolicies.downgrades.since': value === true ? new Date().toISOString() : null }
      // (A credit for rebooked time likewise counts only time given back after it's turned on: lib/released-credit.)
      : field === 'bookingPolicies.releasedCredit.on' && (value !== true || !releasedRulesOf(t).on) ? { 'bookingPolicies.releasedCredit.since': value === true ? new Date().toISOString() : null }
      // (The running-late policy likewise counts for bookings made from when it's first set: lib/late-policy.)
      // A fee newly chosen for an adjusted service or a new time starts it again, so a booking only ever counts the fees
      // that were in the policy when it was made.
      : field.startsWith('bookingPolicies.lateRules.') && field !== 'bookingPolicies.lateRules.employeeBreaks' && (!lateRulesOf(t).since || (/\.(shortened|moved)$/.test(field) && !['desk', 'none'].includes(String(value)) && value !== (lateRulesOf(t) as any)[field.split('.').pop() || ''])) ? { 'bookingPolicies.lateRules.since': new Date().toISOString() } : {};
    try { await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { [field]: value, ...keepBoothFee, ...since }); toast({ title: `${label} saved` }); }
    catch (e: any) { toast({ variant: 'destructive', title: `Couldn’t save ${label.toLowerCase()}`, description: e?.message }); }
    finally { setBusy(null); }
  };

  const depositServices = (services || []).filter((s: any) => s.isActive !== false && resolvePolicy(t, s).deposit.required.value);
  const overrides = (services || []).filter((s: any) => s.isActive !== false && (Number(s.cancellationWindowHours) > 0 || (s.cancellationFeeMode && s.cancellationFeeMode !== 'inherit')));
  const preview = bookingPolicyLines(t, null, { depositCents: 2000 });
  const renters = moduleEnabled(t, 'booth_rental');

  return (
    <Ctx.Provider value={{ save, isMgr, busy }}>
    <SettingsPage title="Booking policies" help="Your rules for deposits, changes and cancellations — used by online booking, the front desk and every message clients get.">
      {!isMgr && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Only a manager or the owner can change these.</p>}

      <div className="grid gap-6">
        <div className="space-y-6">
          <PolicyRecommend firestore={(firestore as Firestore) || null} tenantId={tenantId || null} tenant={t} services={services || []} staff={staff || []} canEdit={isMgr}
            onSaved={(n) => toast({ title: n === 1 ? 'Recommendation saved' : `${n} recommendations saved` })} />
          <Section n={1} q="What does the client owe?">
            <Row label="Deposits" note="Set on each service. These services take one:">
              {depositServices.length ? depositServices.map((s: any) => <span key={s.id} className="rounded-full bg-secondary px-3 py-1 text-xs">{s.name} · {resolvePolicy(t, s).deposit.kind.value === 'percent' ? `${s.depositAmount}%` : resolvePolicy(t, s).deposit.kind.value === 'full' ? 'full price' : resolvePolicy(t, s).deposit.kind.value === 'breakeven' ? 'costs covered' : `$${Number(s.depositAmount).toFixed(2)}`}</span>)
                : <span className="text-sm text-muted-foreground">None yet.</span>}
              <Link href="/services" className="text-sm underline underline-offset-2">Edit on services →</Link>
            </Row>
            <Row label="If they cancel with enough notice, their deposit…" note={`“Enough notice” for deposits is ${dp.refundWindowHours} hours.`} source="business">
              <Choice field="depositPolicy.onEarlyCancel" value={dp.onEarlyCancel} label="Early cancel" options={[['rollover', 'Becomes credit'], ['refund', 'Is refunded'], ['forfeit', 'Is kept']]} />
              <Num field="depositPolicy.refundWindowHours" value={dp.refundWindowHours} unit="hours = enough notice" label="Deposit notice" max={720} />
            </Row>
            <Row label="Credit from a deposit lasts">
              <Num field="depositPolicy.rolloverExpiryDays" value={dp.rolloverExpiryDays ?? 0} unit="days (0 = never expires)" label="Credit expiry" max={3650} />
            </Row>
            <Row label="Late cancellation" note="Inside your cancellation window." source={P.cancel.lateConsequence.source}>
              <Choice field="bookingPolicies.lateCancelConsequence" value={P.cancel.lateConsequence.value} label="Late cancellation" options={[['both', 'Fee — the deposit counts toward it'], ['fee', 'Fee only — deposit becomes credit'], ['deposit', 'Keep the deposit, no fee']]} />
            </Row>
            <Row label="Cancellation window" note="Canceling inside this is a late cancellation." source={P.cancel.windowHours.source}>
              <Num field="cancellationWindowHours" value={P.cancel.windowHours.value} unit="hours before" label="Cancellation window" max={720} />
            </Row>
            <Row label="Canceling online" note="Closer than this, clients are asked to call you instead." source="business">
              <Num field="bookingPolicies.onlineCancelCutoffHours" value={Number(t.bookingPolicies?.onlineCancelCutoffHours) || 0} unit="hours before (0 = right up to the start)" label="Online cancel cut-off" max={168} />
            </Row>
            <Row label="Late-cancellation fee" source={P.cancel.feeMode.source}>
              <Choice field="defaultCancellationMode" value={P.cancel.feeMode.value} label="Cancellation fee type" options={[['flat', 'A set amount'], ['percentage', '% of the service'], ['matrix', 'Your costs (time + materials)']]} />
              {P.cancel.feeMode.value === 'flat' && <Num field="cancellationFee" value={P.cancel.feeValue.value} unit="dollars" label="Cancellation fee" step={0.5} />}
              {overrides.length > 0 && <p className="w-full text-xs text-muted-foreground">Different on: {overrides.map((s: any) => s.name).join(', ')}.</p>}
            </Row>
            <Row label="No-show" source={P.noShow.feeMode.source}>
              <Choice field="noShowFeeMode" value={P.noShow.feeMode.value} label="No-show fee" options={[['full_service', 'The full service price'], ['flat', 'A set amount'], ['matrix', 'Your costs'], ['none', 'No fee']]} />
              {P.noShow.feeMode.value === 'flat' && <Num field="flatNoShowFee" value={P.noShow.flatFee.value} unit="dollars" label="No-show fee" step={0.5} />}
              <span className="w-full text-xs text-muted-foreground">Their deposit on a no-show:</span>
              <Choice field="depositPolicy.onNoShow" value={dp.onNoShow} label="No-show deposit" options={[['forfeit', 'Is kept'], ['rollover', 'Becomes credit'], ['refund', 'Is refunded']]} />
              <span className="w-full text-xs text-muted-foreground">Asking the provider to confirm a no-show:</span>
              <Num field="noShowWindowMinutes" value={Number(t.noShowWindowMinutes ?? 15)} unit="minutes after the start with no check-in" label="No-show check" max={120} />
              <Num field="noShowConfirmWindowMinutes" value={Number(t.noShowConfirmWindowMinutes ?? 10)} unit="more minutes before managers are alerted" label="No-show alert" max={120} />
            </Row>
            <Row label="When you cancel on them, their deposit…" source="business">
              <Choice field="depositPolicy.onStudioCancel" value={dp.onStudioCancel} label="Studio cancel" options={[['refund', 'Is refunded'], ['rollover', 'Becomes credit']]} />
            </Row>
          </Section>

          <Section n={2} q="When can they book or change it?">
            <Row label="How far ahead clients can book" note="Members can be given a longer window — or earlier access to the next month." source={P.access.publicDays.source}>
              <Choice field="bookingRelease.mode" value={t.bookingRelease?.mode || 'off'} label="Booking window" options={[['off', 'No limit'], ['rolling', 'A rolling window'], ['monthly', 'Next month opens on a set day']]} />
              {t.bookingRelease?.mode === 'rolling' && <>
                <Num field="bookingRelease.horizonDays" value={t.bookingRelease?.horizonDays ?? 30} unit="days — everyone" label="Booking window" max={365} />
                <Num field="bookingRelease.memberHorizonDays" value={t.bookingRelease?.memberHorizonDays ?? 60} unit="days — members" label="Member booking window" max={365} /></>}
              {t.bookingRelease?.mode === 'monthly' && <>
                <span className="w-full text-xs text-muted-foreground">Next month opens to everyone on day</span>
                <Num field="bookingRelease.releaseDay" value={t.bookingRelease?.releaseDay ?? 25} unit="of the month, at" label="Release day" min={1} max={28} />
                <Num field="bookingRelease.releaseHour" value={t.bookingRelease?.releaseHour ?? 9} unit=":00" label="Release hour" max={23} />
                <span className="w-full text-xs text-muted-foreground">Members get it early — on day</span>
                <Num field="bookingRelease.memberReleaseDay" value={t.bookingRelease?.memberReleaseDay ?? 20} unit="at" label="Member release day" min={1} max={28} />
                <Num field="bookingRelease.memberReleaseHour" value={t.bookingRelease?.memberReleaseHour ?? 9} unit=":00" label="Member release hour" max={23} /></>}
            </Row>
            <Row label="Minimum notice to book online" source={P.access.minNoticeMinutes.source}>
              <Num field="bookingLeadHours" value={Math.round(P.access.minNoticeMinutes.value / 60)} unit="hours" label="Minimum notice" max={336} />
            </Row>
            <Row label="Upcoming bookings one client can hold" source={P.access.maxUpcoming.source}>
              <Num field="bookingPolicies.maxUpcomingBookings" value={P.access.maxUpcoming.value} unit="(0 = no limit)" label="Upcoming bookings" max={50} />
            </Row>
            <Row label="Rescheduling fee" note="Moving a booking inside this window carries the fee." source={P.change.fee.source}>
              <Num field="rescheduleFee" value={P.change.fee.value} unit="dollars" label="Reschedule fee" step={0.5} />
              <Num field="rescheduleFeeWindowHours" value={P.change.feeWindowHours.value} unit="hours before" label="Reschedule fee window" max={720} />
            </Row>
            <Row label="No changes by the client inside" source={P.change.cutoffHours.source}>
              <Num field="bookingPolicies.changeCutoffHours" value={P.change.cutoffHours.value} unit="hours (0 = any time)" label="Change cutoff" max={336} />
            </Row>
            <Row label="Changes allowed" source={P.change.limit.source}>
              <Num field="bookingPolicies.rescheduleLimit" value={P.change.limit.value} unit="times (0 = unlimited), then…" label="Reschedule limit" max={20} />
              <Choice field="bookingPolicies.overLimit" value={P.change.overLimit.value} label="After the limit" options={[['approval', 'They ask us from their link'], ['block', 'No more changes online']]} />
            </Row>
            <Row label="When they move a booking, the notice deadline…" source={P.change.deadline.source}>
              <Choice field="bookingPolicies.rescheduleDeadline" value={P.change.deadline.value} label="Reschedule deadline" options={[['original', 'Stays with the original time'], ['new', 'Moves to the new time']]} />
            </Row>
            <Row label="Service downgrades" note="Off until you turn it on. On, removing a service or changing to a smaller one inside your cancellation window is a partial cancellation, and your cancellation fee applies to what’s removed. It only applies to bookings made after you turn it on, never to a change you make or recommend, and a courtesy waiver for a late cancellation can cover it." source={dg.on ? 'business' : 'default'}>
              <Choice field="bookingPolicies.downgrades.on" value={dg.on} label="Service downgrades" options={[[false, 'Off'], [true, 'Partial cancellations']]} />
              {dg.on && <>
                <Num field="bookingPolicies.downgrades.minMinutes" value={dg.minMinutes} unit="minutes released at least, or" label="Downgrade minimum time" max={480} />
                <Num field="bookingPolicies.downgrades.minDollars" value={dg.minDollars} unit="dollars" label="Downgrade minimum amount" max={1000} />
              </>}
            </Row>
            <Row label="When released time is filled" note="Off until you turn it on. On, when a client cancels or changes late and pays for that time, and someone else books it and pays, part of what they paid comes back to them as a service credit. Never more than the new visit paid for that time, never for a missed appointment or a fee you waived, and only for time given back after you turn it on. It’s added once both are paid, it only pays for services, and the client gets an email. While it’s off, clients never see these credits mentioned." source={rc.on ? 'business' : 'default'}>
              <Choice field="bookingPolicies.releasedCredit.on" value={rc.on} label="Credit for rebooked time" options={[[false, 'Off'], [true, 'Give a service credit']]} />
              {rc.on && <>
                <span className="w-full text-xs text-muted-foreground">Which late changes earn it:</span>
                <Choice field="bookingPolicies.releasedCredit.earnedBy" value={rc.earnedBy} label="Which changes earn it" options={[['both', 'Late cancellations and service downgrades'], ['cancellations', 'Late cancellations'], ['changes', 'Service downgrades']]} />
                <span className="w-full text-xs text-muted-foreground">How much of what they paid for the time:</span>
                <Choice field="bookingPolicies.releasedCredit.pct" value={rc.pct} label="How much comes back" options={[[100, 'All of it'], [75, '75%'], [50, 'Half'], [25, '25%']]} />
                <span className="w-full text-xs text-muted-foreground">When the credit ends (some places limit prepaid credit that ends, so check yours first):</span>
                <Choice field="bookingPolicies.releasedCredit.endsMonths" value={rc.endsMonths} label="When the credit ends" options={[[0, 'Never'], [12, 'After 12 months'], [6, 'After 6 months']]} />
                <span className="w-full text-xs text-muted-foreground">How it’s added. When the desk approves each one, it waits on Today for the owner, managers and the front desk, and nothing is added or emailed until it’s given:</span>
                <Choice field="bookingPolicies.releasedCredit.approve" value={rc.approve} label="How it’s added" options={[[false, 'On its own'], [true, 'The desk approves each one']]} />
                <span className="w-full pt-2 text-xs font-semibold">If a payment is refunded or voided later</span>
                <span className="w-full text-xs text-muted-foreground">The client’s fee, or the new visit that filled the time, refunded or voided: the credit that came from it is taken back if they haven’t used it, and worked out again from what’s still paid. A part refunded takes back that part.</span>
                <span className="w-full text-xs text-muted-foreground">Credit they already used stays used. It shows in your activity log, so you can decide whether anything is owed. The app never asks them to pay it back.</span>
                <span className="w-full text-xs text-muted-foreground">They’re emailed an hour later only if their credit ends up lower than they were told, with what’s left to use. A void you fix straight away (rung up again) sends nothing. The desk is told what was taken back when it voids a sale, and the client’s credit history shows it as taken back, with why.</span>
                <span className="w-full text-xs text-muted-foreground">Clients read it in your policies as: if a payment it came from is later refunded or canceled, the credit is adjusted to match, and anything already used stays theirs.</span>
              </>}
            </Row>
            <Row label="Running late" source={P.late.graceMinutes.source} icon="clock" tone="green" note="Within the grace time, nothing changes: their full visit, no fee. How late is always the client’s own tap on their visit link.">
              <Num field="lateArrivalGracePeriod" value={P.late.graceMinutes.value} unit="minutes grace" label="Grace period" max={120} />
              <Num field="lateArrivalFee" value={P.late.fee.value} unit="dollars late fee after that" label="Late fee" step={0.5} />
            </Row>
            <Row label="Past the grace time" icon="hourglass" tone="amber" note="Their full visit is checked against your real day: the next client, the cleanup the service needs after it, breaks and blocked time, and the end of the day or shift. A squeeze-in never eats into any of them. Used whenever late clients’ choices are worked out (Offer late clients their choices, below) and in the policy clients read.">
              <Choice field="bookingPolicies.lateRules.pastGrace" value={lr.pastGrace} label="Past the grace time" options={PAST_GRACE_LABELS} />
            </Row>
            {lr.pastGrace !== 'reschedule' && <Row label="When the service is adjusted" icon="scissors" tone="blue" soon={!LATE_FEES_LIVE} note="An adjusted service is a partial cancellation: the time removed was reserved for them, and it’s too late to offer it to anyone else. The late service adjustment is your cancellation fee on what’s removed.">
              <Choice field="bookingPolicies.lateRules.shortened" value={lr.shortened} label="When the service is adjusted" options={SHORTENED_LABELS} />
            </Row>}
            <Row label="When they move to a new time" icon="calendar" soon={!LATE_FEES_LIVE} note="Their reserved time can’t be filled at this point. Where a late cancellation keeps the deposit (above), a new time has no added fee.">
              <Choice field="bookingPolicies.lateRules.moved" value={lr.moved} label="When they move to a new time" options={MOVED_LABELS} />
            </Row>
            <Row label="Making room for a late client" icon="shield" note="A provider can choose to fit a late client in through their own cleanup, break or end of day, with Fit them in anyway on the visit. Only that provider can, never anyone else for them. The client taps to keep their full visit.">
              <Choice field="bookingPolicies.lateRules.employeeBreaks" value={lr.employeeBreaks} label="Making room for a late client" options={[[true, 'Employees may give up a break too'], [false, 'Only the owner may give up a break']]} />
            </Row>
            {lateWords && <Row label="How it reads to clients" note={t.lateArrivalPolicy ? 'Your own late arrival words, under What do they receive, show instead while they’re written.' : 'On your booking page and in the policies clients agree to when they book, so it counts for bookings made after you first set it.'}>
              <WhyNote key={lateWords} title="Running late" icon="clock" className="teach-fade w-full">{lateWords}</WhyNote>
            </Row>}
            <Row label="Holding unpaid bookings" source={P.holds.holdMinutes.source}>
              <Num field="bookingMode.holdMinutes" value={P.holds.holdMinutes.value} unit="minutes while paying online" label="Hold time" max={1440} />
              <Num field="bookingMode.paymentGraceHours" value={P.holds.paymentGraceHours.value} unit="hours when a card fails / a link is sent" label="Payment grace" max={168} />
              <Num field="bookingMode.depositProtectHours" value={t?.bookingMode?.depositProtectHours !== undefined && Number.isFinite(Number(t.bookingMode.depositProtectHours)) ? Number(t.bookingMode.depositProtectHours) : 18} unit="hours before the visit: never canceled for an unpaid deposit — the desk decides" label="Protect the visit" max={72} />
              <Num field="voiceAgent.holdHours" value={Number(t.voiceAgent?.holdHours) || 24} unit="hours for a phone-assistant booking to pay its deposit" label="Phone hold" min={1} max={168} />
              <span className="w-full text-xs text-muted-foreground">Optional texts (waitlist offers, “could you come earlier?”, opportunities) — never more than this per client a day:</span>
              <Num field="textBudget.perDay" value={Number(t.textBudget?.perDay) || 2} unit="a day (confirmations, reminders and pay links aren’t counted)" label="Text allowance" min={1} max={10} />
              <span className="w-full text-xs text-muted-foreground">Visits left open after their day:</span>
              <Choice field="autoCloseOut" value={t.autoCloseOut !== false} label="Close out overnight" options={[[true, 'Close them out overnight (shown under “Left open”)'], [false, 'Leave them for me']]} />
            </Row>
            <Row label="Client texts">
              <Choice field="bookingPolicies.textAssist" value={t.bookingPolicies?.textAssist !== false} label="Answer client texts automatically" options={[[true, 'Answer clear requests straight away'], [false, 'A person answers every text']]} />
              <span className="w-full text-xs text-muted-foreground">When a client texts to cancel, reschedule, confirm or say they’re running late, they get a reply in seconds with their link opened to that action. Nothing is canceled from a text alone: any fee is shown before they confirm. Questions, complaints and anything unclear wait in your Inbox for a person.</span>
            </Row>
            <Row label="Who promotional messages leave out">
              <span id="outreach" className="w-full scroll-mt-24 text-xs text-muted-foreground">Clients who are not to be booked, or whose promotional messages are paused, never receive offers, win-back messages, loyalty messages, review requests or waitlist openings. You can also leave out:</span>
              <Choice field="outreachRules.skipOwing" value={t.outreachRules?.skipOwing !== false} label="Balance owed" options={[[true, 'Anyone with a balance owed, until it’s paid'], [false, 'Include them']]} />
              <Choice field="outreachRules.skipPoorHistory" value={t.outreachRules?.skipPoorHistory !== false} label="Missed visits" options={[[true, `Anyone with more missed or canceled visits than the ${resolveGuardian(t).riskThreshold} you allow`], [false, 'Include them']]} />
              <span className="w-full text-xs text-muted-foreground">Confirmations, reminders and receipts always go. A campaign sent to clients you choose by name leaves out only those who are not to be booked or whose promotional messages are paused. Each campaign shows who was left out and why. The number of missed appointments you allow is set in Booking settings.</span>
            </Row>
            <Row label="When a provider can’t come in">
              <span className="w-full text-xs text-muted-foreground">Their clients choose first: the same time with a colleague, one of the provider’s next times (kept for them), first in line, or cancel with no fee. Choose by:</span>
              <Choice field="bookingPolicies.calloutChooseBy" value={t.bookingPolicies?.calloutChooseBy ?? 'evening'} label="Choose-by time" options={[['evening', '6:00 PM the evening before'], [24, '24 hours before'], [12, '12 hours before'], [6, '6 hours before']]} />
              <span className="w-full text-xs text-muted-foreground">Never later than 3 hours before the visit. Anyone who hasn’t chosen by then goes on your call list, and the kept times nobody picked are offered to the waitlist.</span>
              <span className="w-full text-xs text-muted-foreground">How long the provider’s next times are kept for those clients (one time per client still choosing, from the next 7 days; each one is released as soon as a client decides):</span>
              <Num field="bookingPolicies.calloutHoldHours" value={Number(t.bookingPolicies?.calloutHoldHours) || 12} unit="hours at most" label="Keep times for" min={1} max={48} />
            </Row>
          </Section>

          <Section n={3} q="Courtesy waivers, for the occasional slip">
            <p className="mb-3 text-sm text-muted-foreground">A set allowance per client, separate from your standard policy and from a manager’s override. Each event has its own allowance, so a late arrival doesn’t use up their late-cancellation grace. Every use is recorded, and a manager can undo one that was misclassified. Clients see these in your policy wording.</p>
            {GRACE_EVENTS.map((g) => { const r = graceRule(t, g.id); const f = (k: string) => `bookingPolicies.grace.${g.id}.${k}`; return (
              <Row key={g.id} label={g.label} source={r.enabled ? 'business' : 'default'}>
                <Choice field={f('enabled')} value={r.enabled} label={`${g.label} courtesy waiver`} options={[[false, 'Off'], [true, 'On']]} />
                {r.enabled && <>
                  <Num field={f('allowance')} value={r.allowance} unit="per client, every" label="Allowance" min={1} max={12} />
                  <Num field={f('periodMonths')} value={r.periodMonths} unit="months" label="Reset period" min={1} max={36} />
                  <span className="w-full text-xs text-muted-foreground">It lets them:</span>
                  <Choice field={f('permits')} value={r.permits} label="What the waiver does" options={g.permits.map((p) => [p, PERMIT_LABEL[p]]) as any} />
                  {r.permits === 'reduce_fee' && <Num field={f('reducePercent')} value={r.reducePercent} unit="% off the fee" label="Reduction" min={5} max={95} />}
                  {r.permits === 'extend_window' && <Num field={f('extendMinutes')} value={r.extendMinutes} unit="extra minutes" label="Extra time" min={5} max={60} />}
                  <span className="w-full text-xs text-muted-foreground">Counted:</span>
                  <Choice field={f('scope')} value={r.scope} label="Allowance applies" options={[['client', 'Per client'], ['client_service', 'Per client, per service'], ['client_provider', 'Per client, per provider']]} />
                  <span className="w-full text-xs text-muted-foreground">Who can apply it:</span>
                  <Choice field={f('approval')} value={r.approval} label="Who approves the waiver" options={[['staff', 'Any staff'], ['manager', 'A manager']]} />
                  {(g.id === 'late_reschedule' || g.id === 'late_cancellation' || (g.id === 'late_arrival' && r.permits === 'waive_fee')) && <><span className="w-full text-xs text-muted-foreground">Online:</span>
                    <Choice field={f('selfServe')} value={r.selfServe === true} label="Clients use it online" options={[[false, 'Staff apply it'], [true, 'Clients can use it themselves online']]} /></>}
                </>}
              </Row>); })}
            {t.id && <GraceUses tenantId={t.id} />}
          </Section>

          <Section n={4} q="What do they receive, and when?">
            <Row label="Your cancellation policy, in your words" note="Shown on your booking page and in messages. Leave blank to use the wording built from your settings.">
              <Text field="cancellationPolicy" value={t.cancellationPolicy} label="Cancellation policy" placeholder="e.g. We ask for 24 hours’ notice…" />
            </Row>
            <Row label="Late arrivals, in your words"><Text field="lateArrivalPolicy" value={t.lateArrivalPolicy} label="Late arrival policy" placeholder="e.g. After 15 minutes we may need to adjust your service…" /></Row>
            <Row label="Missed appointments, in your words"><Text field="noShowPolicy" value={noShowWords(t)} label="No-show policy" placeholder="e.g. Missed appointments are charged…" /></Row>
            {offersShown && <Row label="Offering another provider" note="When a client can’t be seen as booked, the desk sees a ranked shortlist: free for the whole visit (using each provider’s own recorded time), then a fair turn. The client always chooses.">
              <Choice field="bookingPolicies.providerOffers.who" value={t.bookingPolicies?.providerOffers?.who || 'managers'} label="Who can offer" options={[['managers', 'Managers'], ['desk', 'Managers and front desk']]} />
              <Choice field="bookingPolicies.providerOffers.employees" value={t.bookingPolicies?.providerOffers?.employees || 'assign'} label="Employees" options={[['assign', 'Assign them (the client still chooses)'], ['ask', 'Ask them first']]} />
              <Choice field="bookingPolicies.providerOffers.answerMinutes" value={Number(t.bookingPolicies?.providerOffers?.answerMinutes) || 10} label="Time to answer" options={[[5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes']]} />
              <Choice field="bookingPolicies.providerOffers.onNoAnswer" value={t.bookingPolicies?.providerOffers?.onNoAnswer || 'next'} label="If they decline or don’t answer" options={[['next', 'Ask the next suggestion'], ['manager', 'Tell a manager']]} />
              <Choice field="bookingPolicies.providerOffers.rank" value={t.bookingPolicies?.providerOffers?.rank || 'fair'} label="Suggestions" options={[['fair', 'Fit, then a fair turn'], ['fit', 'Fit only — fastest first']]} />
              <Choice field="bookingPolicies.providerOffers.renters" value={t.bookingPolicies?.providerOffers?.renters !== false} label="Renters" options={[[true, 'Offer to renters who’ve opted in (always asked first)'], [false, 'Never offer to renters']]} />
            </Row>}
            <Row label="Repeat bookings: how the series is secured" note="For visits booked every few weeks at the desk. Each visit still follows your cancellation rules on its own.">
              <Choice field="bookingPolicies.seriesDeposit" value={t.bookingPolicies?.seriesDeposit || 'first'} label="Repeat bookings deposit" options={[
                ['first', 'First visit’s deposit; card on file holds the rest'], ['before_each', 'Each visit’s deposit, taken before it'],
                ['all_now', 'Every visit’s deposit, taken when booked'], ['none', 'Card on file only — no deposits']]} />
              {(t.bookingPolicies?.seriesDeposit || 'first') === 'before_each' && <Num field="bookingPolicies.seriesDepositDaysBefore" value={Number(t.bookingPolicies?.seriesDepositDaysBefore) || 7} unit="days before each visit" label="Days before" min={1} max={30} />}
            </Row>
            <Row label="Repeat bookings: a visit holding the deposit is canceled in good time" note="Clients and the desk can also cancel “this and all later visits” — later visits are canceled with no fees.">
              <Choice field="bookingPolicies.seriesMoveDeposit" value={t.bookingPolicies?.seriesMoveDeposit !== false} label="Move the series deposit" options={[[true, 'Move the deposit to the next visit (kept as credit)'], [false, 'Follow your normal refund or credit rule']]} />
            </Row>
            {(t.bookingPolicies?.seriesDeposit || 'first') === 'before_each' && <Row label="If a repeat visit’s deposit can’t be taken" note="Only that visit is affected — never the rest of the series. It also shows in POS → Needs attention.">
              <Choice field="bookingPolicies.seriesDepositFailed" value={t.bookingPolicies?.seriesDepositFailed || 'link_flag'} label="Failed repeat deposit" options={[
                ['link_flag', 'Send them a pay link and flag it'], ['keep_flag', 'Keep the visit and flag it'], ['release', 'Release that visit']]} />
            </Row>}
            <Row label="Video and phone appointments" note="Paid in full when booked — there’s no desk to pay at afterwards. Needs online payments switched on.">
              <Choice field="bookingPolicies.remotePayInFull" value={t.bookingPolicies?.remotePayInFull !== false} label="Video and phone appointments" options={[[true, 'Paid in full when booked'], [false, 'Your usual deposit rules']]} />
            </Row>
            <Row label="Offer late clients their choices" note={`When a client tells us they’re running late past your grace time and the full visit won’t fit, or your running-late policy says otherwise, work out what still can: an adjusted service (dropping add-ons), ${othersTake ? 'another free provider, ' : ''}or a new time. Nothing changes until they choose.`}>
              <Choice field="bookingPolicies.lateChoices" value={t.bookingPolicies?.lateChoices || 'off'} label="Offer late clients their choices" options={[['off', 'Off — staff decide'], ['prepare', 'Prepare them; staff send'], ['send', 'Send them automatically']]} />
              {(t.bookingPolicies?.lateChoices || 'off') !== 'off' && <Num field="bookingPolicies.lateChoicesWaitMinutes" value={Number(t.bookingPolicies?.lateChoicesWaitMinutes) || 10} unit="minutes to reply, then staff decide" label="Wait for a reply" min={5} max={60} />}
            </Row>
            <Row label="When a guest is close" note={`Guests can share their trip on their visit link. When one is this close, ${othersTake ? 'the desk and their provider get' : 'you get'} a quiet note in the app, never a sound, with any forms still to finish. It never checks them in.`}>
              <Choice field="bookingPolicies.approachAlert" value={t.bookingPolicies?.approachAlert !== false} label="When a guest is close" options={[[true, approachWho(!othersTake)], [false, 'Off']]} />
              {t.bookingPolicies?.approachAlert !== false && <Num field="bookingPolicies.approachAlertMinutes" value={approachOf(t).minutes} unit="minutes away" label="How close" min={APPROACH.min} max={APPROACH.max} />}
            </Row>
            <Row label="Arrival circles" icon="pin" note={`Two circles around where directions take guests, for a guest sharing their trip from their phone. Inside the wider one counts as close, whatever the minutes. Staying in the smaller one counts as arrived: ${othersTake ? 'the desk and their provider get' : 'you get'} a quiet note that they may be parking. Only readings the phone is sure of count, so passing by or a wandering reading doesn’t. It never checks anyone in.`}>
              <div className="w-full space-y-2">
                <p className="text-xs font-medium">Close</p>
                <Choice field="bookingPolicies.zones.approachM" value={zonesOf(t).approachM} label="Close circle" options={ZONE_CHOICES.approachM.map((m) => [m, `Within ${distanceHint(m)}`] as [number, string])} />
                <p className="text-xs font-medium">Arrived</p>
                <Choice field="bookingPolicies.zones.arrivalM" value={zonesOf(t).arrivalM} label="Arrived circle" options={ZONE_CHOICES.arrivalM.map((m) => [m, `Within ${distanceHint(m)}`] as [number, string])} />
                <p className="text-xs font-medium">How long they stay in it first</p>
                <Choice field="bookingPolicies.zones.dwellS" value={zonesOf(t).dwellS} label="Time in the arrived circle" options={ZONE_CHOICES.dwellS.map((n) => [n, n === 0 ? 'Right away' : n < 60 ? `${n} seconds` : `${n / 60} ${n === 60 ? 'minute' : 'minutes'}`] as [number, string])} />
                <p className="text-xs font-medium">How sure the phone must be</p>
                <Choice field="bookingPolicies.zones.accuracyM" value={zonesOf(t).accuracyM} label="How sure the phone must be" options={ZONE_CHOICES.accuracyM.map((m) => [m, `Within ${distanceHint(m)}`] as [number, string])} />
                <p className="text-xs font-medium">Their visit page</p>
                <Choice field="bookingPolicies.arrivalWelcome" value={t.bookingPolicies?.arrivalWelcome !== false} label="Welcome on their visit page" options={[[true, 'Welcome them and ask them to let you know once parked'], [false, 'Nothing on their page']]} />
              </div>
            </Row>
            <Row label="If a change fee can’t be charged" note="Cancel and reschedule fees inside your window are charged to the client’s card on file straight away. When there’s no card, or it’s declined:">
              <Choice field="bookingPolicies.unpaidFeeRule" value={t.bookingPolicies?.unpaidFeeRule || 'next_visit'} label="Unpaid change fee" options={[['next_visit', 'Add it to their next visit'], ['before_booking', 'They pay it before booking again'], ['with_deposit', 'Collect it with their next booking’s deposit'], ['keep_booking', 'Don’t make the change']]} />
            </Row>
            <Row label="Who can decide" note="When a client is running late, a provider is behind, or a payment is due. Owners, admins and managers can always decide; fees and provider changes stay with them.">
              <Choice field="bookingPolicies.staffOpsLevel" value={t.bookingPolicies?.staffOpsLevel || 'decide_own'} label="Who can decide" options={[['decide_own', 'Staff decide for their own clients'], ['recommend', 'Staff can offer a reschedule only'], ['view', 'Staff view only']]} />
            </Row>
            <Row label="Running-over messages" note="When a service runs past its planned time and a later guest is affected, the POS prepares a message for them (keep, reschedule or cancel — no fee).">
              <Choice field="bookingPolicies.overrunMessages" value={t.bookingPolicies?.overrunMessages || 'staff'} label="Running-over messages" options={[['staff', 'Any staff can send it'], ['manager', 'A manager sends it'], ['auto', 'Send automatically (10+ min over)']]} />
            </Row>
            <Row label="When a provider runs late" note="Guests who choose to wait get this as account credit, as a thank-you. 0 = no credit.">
              <Num field="bookingPolicies.providerDelayCredit" value={Number(t.bookingPolicies?.providerDelayCredit) || 0} unit="dollars credit" label="Thank-you credit" step={1} max={500} />
            </Row>
            <Row label="Online check-in" note="Clients can tap “I’m here” on their visit link. Off: they check in at the front desk (running late and “on my way” still work).">
              <Choice field="bookingPolicies.onlineCheckIn" value={t.bookingPolicies?.onlineCheckIn !== false} label="Online check-in" options={[[true, 'On'], [false, 'Off — front desk only']]} />
            </Row>
            <Row label="Messages and automations">
              <Link href="/settings/messages" className="text-sm underline underline-offset-2">Message wording & timing →</Link>
              <Link href="/settings/automations" className="text-sm underline underline-offset-2">Everything that runs automatically →</Link>
            </Row>
          </Section>

          {renters && <Section n={5} q="Renters using your front desk">
            <Row label="Front-desk support for renters" soon source={P.renterDesk.billing.source}>
              <Choice field="bookingPolicies.renterDeskSupport.billing" value={P.renterDesk.billing.value} label="Renter desk support" options={[['included', 'Included with rent'], ['per_booking', 'Per booking'], ['monthly', 'Monthly']]} />
              {P.renterDesk.billing.value !== 'included' && <Num field="bookingPolicies.renterDeskSupport.amount" value={P.renterDesk.amount.value} unit={P.renterDesk.billing.value === 'monthly' ? 'dollars a month' : 'dollars a booking'} label="Desk support fee" step={0.5} />}
            </Row>
          </Section>}

          <PrivacySection n={renters ? 6 : 5} t={t} />
        </div>

        <aside className="lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-3xl border bg-secondary/60 p-5">
            <p className="text-sm font-semibold">What clients see</p>
            <p className="mb-3 text-xs text-muted-foreground">With a $20 deposit, on confirmations and your booking page — updates as you change things.</p>
            <ul className="space-y-2 text-sm">{preview.map((l) => <li key={l} className="rounded-xl bg-card p-3">{l}</li>)}</ul>
          </div>
        </aside>
      </div>
    </SettingsPage>
    </Ctx.Provider>
  );
}

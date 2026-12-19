'use client';
// src/components/settings/KeyDecisions.tsx — YOUR KEY DECISIONS (Settings › Your business; settings audit round S1).
// How the business works (on its own, a small team, a larger team), then the few decisions that really differ between
// businesses (lib/key-decisions): what's set now, the recommended answer and why, and one tap to confirm it or use the
// recommendation. Above them, anything set in a way that works against something else (lib/settings-clashes), with its
// fix. Nothing changes until the owner taps; only the owner can change these.
import * as React from 'react';
import Link from 'next/link';
import { Check, ChevronRight } from 'lucide-react';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import { keyDecisions, forBookings, reviewOf, sizeOf, progressOf, checkWrite, SIZES, HOME_TITLE, type KeyDecision, type DecisionHome, type SetupSize } from '@/lib/key-decisions';
import { clashesOf } from '@/lib/settings-clashes';
import { policyPatch } from '@/lib/policy-write';
import { usePolicyStats } from '@/components/settings/PolicyRecommend';
import { TeachIcon, type TeachIconName } from '@/components/teach/Teach';

const ICON: Record<string, TeachIconName> = {
  arrive: 'calendar', deposits: 'receipt', card: 'shield', calendar: 'calendar', window: 'calendar-x', late_fees: 'receipt', reschedule: 'calendar',
  waiver: 'gift', late: 'clock', tips: 'receipt', tax: 'receipt', quiet: 'bell', reminders: 'bell', forms: 'info', aftercare: 'shield', redo: 'shield',
  contact: 'person', turns: 'person',
};
const INK = '#16171a', MUTED = '#5f6168', LINE = '#ececee', SOFT = '#f5f5f7', OK = '#1f7a4d', OK_SOFT = '#eaf6ef', WARN = '#93450a', WARN_SOFT = '#fff4e5';
const pill = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold';

export function KeyDecisions({ firestore, tenant, services, staff, canEdit }: { firestore: Firestore | null; tenant: any; services: any[]; staff: any[]; canEdit: boolean }) {
  const tenantId: string | null = tenant?.id || null;
  const stats = usePolicyStats(firestore, tenantId);
  const review = reviewOf(tenant); const size = sizeOf(tenant, staff);
  const list = React.useMemo(() => keyDecisions(tenant, { services: services || [], staff: staff || [], stats, size }), [tenant, services, staff, stats, size]);
  const clashes = React.useMemo(() => clashesOf(tenant, services || []), [tenant, services]);
  const prog = progressOf(list, review);
  const [busy, setBusy] = React.useState<string | null>(null); const [msg, setMsg] = React.useState<{ id: string; text: string; bad?: boolean } | null>(null);

  const write = async (key: string, fields: Record<string, any>, done: string) => {
    if (!firestore || !tenantId || !canEdit || busy) return;
    setBusy(key); setMsg(null);
    try { await updateDoc(doc(firestore, 'tenants', tenantId), fields); setMsg({ id: key, text: done }); }
    catch (e: any) { setMsg({ id: key, text: e?.message ? `That didn’t save: ${e.message}` : 'That didn’t save. Please try again.', bad: true }); }
    finally { setBusy(null); }
  };
  const now = () => new Date().toISOString();
  const pickSize = (s: SetupSize) => void write(`size-${s}`, { 'settingsReview.size': s }, 'Saved.');
  const looksRight = (d: KeyDecision) => void write(d.id, checkWrite(d.id, now()), 'Checked.');
  const useRecommended = (d: KeyDecision) => { if (!d.patch) return; const at = now(); void write(d.id, { ...policyPatch(tenant, d.patch, at), ...checkWrite(d.id, at) }, forBookings(d) ? 'Saved. New rules apply to bookings made from now.' : 'Saved.'); };

  const homes = Array.from(new Set(list.map((d) => d.home))) as DecisionHome[];
  return (
    <div className="space-y-8" style={{ color: INK }}>
      {!canEdit && <p className="rounded-2xl p-4 text-[14.5px]" style={{ background: WARN_SOFT, color: WARN }}>Only the owner can change these. You can see what’s set and what’s recommended.</p>}

      <section aria-labelledby="kd-size" className="space-y-3">
        <h2 id="kd-size" className="text-[19px] font-semibold tracking-tight">How you work</h2>
        <div role="radiogroup" aria-labelledby="kd-size" className="grid gap-2 sm:grid-cols-3">
          {SIZES.map((s) => { const on = s.id === size; return (
            <button key={s.id} type="button" role="radio" aria-checked={on} disabled={!canEdit || !!busy} onClick={() => pickSize(s.id)}
              className="flex min-h-[76px] flex-col items-start justify-center gap-1 rounded-2xl px-4 py-3 text-left disabled:cursor-default"
              style={on ? { background: INK, color: '#fff', border: `1px solid ${INK}` } : { background: '#fff', color: INK, border: `1px solid ${LINE}` }}>
              <span className="text-[16px] font-semibold">{s.title}</span>
              <span className="text-[13.5px] leading-snug" style={{ opacity: 0.85 }}>{s.sub}</span>
            </button>); })}
        </div>
        {!review.size && <p className="text-[13.5px]" style={{ color: MUTED }}>Worked out from your team. Choose another if it’s not right.</p>}
      </section>

      {clashes.length > 0 && <section aria-labelledby="kd-clash" className="space-y-3">
        <h2 id="kd-clash" className="text-[19px] font-semibold tracking-tight">Working against each other</h2>
        <div className="space-y-2">
          {clashes.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-2xl p-4" style={{ background: WARN_SOFT }}>
              <TeachIcon name="info" tone="amber" size={36} />
              <p className="min-w-[14rem] flex-1 text-[14.5px] leading-snug" style={{ color: INK }}>{c.words}</p>
              {'patch' in c.fix
                ? <button type="button" disabled={!canEdit || !!busy} onClick={() => { const at = now(); void write(c.id, policyPatch(tenant, (c.fix as any).patch, at), 'Fixed.'); }} className={pill} style={{ background: INK, color: '#fff' }}>{c.fix.label}</button>
                : <Link href={c.fix.href} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>{c.fix.label}</Link>}
              {msg?.id === c.id && <p role="status" className="w-full text-[13.5px]" style={{ color: msg.bad ? WARN : OK }}>{msg.text}</p>}
            </div>))}
        </div>
      </section>}

      <section aria-labelledby="kd-list" className="space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="kd-list" className="text-[19px] font-semibold tracking-tight">Your {list.length} key decisions</h2>
          <span className="text-[14px]" style={{ color: MUTED }}>{prog.checked} of {prog.total} checked</span>
        </div>
        {homes.map((h) => (
          <div key={h} className="space-y-2">
            <h3 className="text-[14px] font-semibold" style={{ color: MUTED }}>{HOME_TITLE[h]}</h3>
            <div className="overflow-hidden rounded-2xl" style={{ border: `1px solid ${LINE}` }}>
              {list.filter((d) => d.home === h).map((d, i) => {
                const checked = !!review.checked[d.id]; const settled = checked || d.matches;
                return (
                  <div key={d.id} className="flex flex-wrap items-start gap-3 px-4 py-4" style={i ? { borderTop: `1px solid ${LINE}` } : undefined}>
                    <TeachIcon name={ICON[d.id] || 'info'} tone={settled ? 'green' : 'amber'} size={36} />
                    <div className="min-w-[14rem] flex-1 space-y-1">
                      <p className="text-[15.5px] font-semibold">{d.q}</p>
                      <p className="text-[14px]"><span style={{ color: MUTED }}>Now: </span>{d.now}</p>
                      {!d.matches && <p className="text-[14px]"><span style={{ color: MUTED }}>Recommended: </span>{d.recommended}</p>}
                      <p className="text-[13.5px] leading-snug" style={{ color: MUTED }}>{d.why}</p>
                      {msg?.id === d.id && <p role="status" className="text-[13.5px]" style={{ color: msg.bad ? WARN : OK }}>{msg.text}</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {settled
                        ? <span className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold" style={{ background: OK_SOFT, color: OK }}><Check className="h-4 w-4" aria-hidden />{d.matches ? 'Recommended' : 'Checked'}</span>
                        : <>
                          <button type="button" disabled={!canEdit || !!busy} onClick={() => looksRight(d)} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>Looks right</button>
                          {d.patch && <button type="button" disabled={!canEdit || !!busy} onClick={() => useRecommended(d)} className={pill} style={{ background: INK, color: '#fff' }}>Use the recommended</button>}
                        </>}
                      <Link href={d.href} aria-label={`Open ${d.q}`} className="inline-flex h-11 w-11 items-center justify-center rounded-full" style={{ background: SOFT, color: INK }}><ChevronRight className="h-4 w-4" aria-hidden /></Link>
                    </div>
                  </div>);
              })}
            </div>
          </div>))}
      </section>
    </div>
  );
}

'use client';
// src/components/pos/desk/DelayPlan.tsx — WHAT FITS WHEN A GUEST IS LATE (the visit link brief, part 8; api/appointments/
// delay-plan, lib/delay-plan). What still works from when they'll arrive, the suggestion first, and who each one would
// move, shown before anything changes. Two sizes:
//   - in the Arrivals tab, for a guest running late: why the full visit doesn't fit and the suggestion, with a button to
//     work it out in the running-late panel
//   - in the running-late panel (DeskDelay): every option, each with the button that does it there
// The estimate from their trip only suggests: deciding is always the panel's, with the business's late policy.
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';
import type { DelayKind, DelayOption, DelayPlan as Plan } from '@/lib/delay-plan';
import { Btn, Icon, Pill } from './kit';

export function useDelayPlan(tenantId: string, appointmentId: string | null, etaAt?: string | null, refresh?: string | number | null) {
  const [plan, setPlan] = React.useState<Plan | null>(null); const [err, setErr] = React.useState<string | null>(null);
  const asked = React.useRef('');
  React.useEffect(() => {
    // (A plan for another visit or other minutes is never shown while the new one comes: its buttons would act on the old
    // time. A newer estimate of the same thing keeps the last one up meanwhile.)
    const key = `${appointmentId}|${etaAt || ''}`; if (asked.current !== key) { setPlan(null); asked.current = key; }
    if (!appointmentId) return;
    let gone = false; setErr(null);
    // (Waits a moment while the minutes are being picked, so one answer comes back, for the last choice.)
    const t = setTimeout(async () => {
      const r: any = await payPost('/api/appointments/delay-plan', { tenantId, appointmentId, ...(etaAt ? { etaAt } : {}) }).catch(() => null);
      if (gone) return;
      if (r?.ok) setPlan(r); else { setPlan(null); setErr(String(r?.error || 'That couldn’t be worked out just now.')); }
    }, 250);
    return () => { gone = true; clearTimeout(t); };
  }, [tenantId, appointmentId, etaAt, refresh]);
  return { plan, err };
}

const SOURCE: Record<Plan['source'], string> = { trip: 'From their trip', told: 'From what they told us', report: 'From their running-late message', desk: 'From the time you picked' };

export function DelayPlanView({ plan, clock, compact, actions, onWorkOut }: {
  plan: Plan; clock: (ms: number) => string; compact?: boolean;
  /** In the running-late panel: the button for each kind of option (none: no button). */
  actions?: Partial<Record<DelayKind, { label: string; run: (o: DelayOption) => void; disabled?: boolean }>>;
  /** In the Arrivals tab: open the running-late panel. */ onWorkOut?: () => void;
}) {
  const shown = compact ? plan.options.slice(0, 1) : plan.options;
  const more = plan.options.length - shown.length;
  return (
    <section aria-label="What fits" className="space-y-2 rounded-2xl p-3" style={{ background: 'color-mix(in srgb, var(--warn) 7%, var(--card))' }}>
      <p className="text-[14px] font-semibold"><Icon name="clock" size={15} className="mr-1.5 inline" style={{ color: 'var(--warn)' }} />
        {plan.lateMin > 0 ? `About ${plan.lateMin} ${plan.lateMin === 1 ? 'minute' : 'minutes'} late, arriving about ${clock(plan.etaMs)}` : `Arriving about ${clock(plan.etaMs)}`}</p>
      <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>{SOURCE[plan.source]}. An estimate: nothing has moved.</p>
      {plan.why && <p className="text-[13.5px]">{plan.why}</p>}
      {plan.note && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{plan.note}</p>}
      <ul className="space-y-2">
        {shown.map((o) => { const act = actions?.[o.kind]; return (
          <li key={o.kind} className="space-y-1.5 rounded-xl p-3" style={{ background: 'var(--card)', border: o.best ? '1.5px solid var(--ink)' : '1px solid var(--line)' }}>
            <div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-semibold">{o.title}</span>{o.best && <Pill tone="ok">Suggested</Pill>}</div>
            <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{o.detail}</p>
            {o.impact.length > 0 && <ul className="space-y-0.5 text-[13px]">
              {o.impact.map((k) => <li key={k.id}>{k.client}, booked {clock(k.bookedMs)}: about {clock(k.newStartMs)}, {k.delayMin} {k.delayMin === 1 ? 'minute' : 'minutes'} later</li>)}
            </ul>}
            {act && <Btn className="!h-11 !px-4" quiet={!o.best} disabled={act.disabled} onClick={() => act.run(o)}>{act.label}</Btn>}
          </li>); })}
      </ul>
      {compact && onWorkOut && <div className="flex flex-wrap items-center gap-3">
        <Btn className="!h-11 !px-4" onClick={onWorkOut}>Work out what to do</Btn>
        {more > 0 && <span className="text-[12.5px]" style={{ color: 'var(--muted)' }}>{more} other {more === 1 ? 'choice' : 'choices'} there</span>}
      </div>}
    </section>);
}

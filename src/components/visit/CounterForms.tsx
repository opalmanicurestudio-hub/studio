'use client';
// src/components/visit/CounterForms.tsx — A GUEST'S FORMS ON THE COUNTER SCREEN (lib/counter-forms). The check-in
// tablet shows this over everything else when a guest's provider puts their forms on it: their first name, the same
// list and form screen as their visit link (components/visit/VisitForms), each form saved as they finish it through
// the screen's own key (api/front-door 'counter-form'). It keeps up with anything they sign on their phone meanwhile,
// thanks them when nothing is left, and puts the forms away when they say they'll finish later or nobody touches the
// screen for a few minutes, so the next person never sees them. A different guest's forms start fresh (nothing typed
// for one person is ever shown to another).
import * as React from 'react';
import { VisitShell, VisitButton, VisitCheck, brandOf } from '@/components/booking/VisitShell';
import { FormsLeft, type VisitFormsView } from '@/components/visit/VisitForms';
import { COUNTER_IDLE_MS } from '@/lib/counter-forms';

export type CounterData = { appointmentId: string; first: string | null; provider: string | null; visit: VisitFormsView; defs: any[]; guardianAsk: boolean; businessName: string };

/** One call to the front door with this screen's key. */
export async function counterCall(tenantId: string, deviceKey: string, payload: any): Promise<any> {
  try {
    const r = await fetch('/api/front-door', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ tenantId, deviceKey, ...payload }) });
    return await r.json().catch(() => ({ ok: false }));
  } catch { return { ok: false, error: 'That didn’t go through. Please try again.' }; }
}

export function CounterForms({ tenantId, tenant, deviceKey, data, onClose }: { tenantId: string; tenant: any; deviceKey: string; data: CounterData; onClose: () => void }) {
  const [d, setD] = React.useState<CounterData>(data);
  const [thanks, setThanks] = React.useState<{ first: string | null; provider: string | null } | null>(null);
  const brand = React.useMemo(() => brandOf(tenant, tenantId), [tenant, tenantId]);
  const closeRef = React.useRef(onClose); closeRef.current = onClose;
  const dRef = React.useRef(d); dRef.current = d;
  // (Set the moment the last form is saved here, so a refresh that finds the screen empty thanks them rather than closing.)
  const doneRef = React.useRef(false);
  // What's on this screen now: the same guest's list again, someone else's, or nothing (finished, or taken off).
  const refresh = React.useCallback(async () => {
    const x = await counterCall(tenantId, deviceKey, { action: 'counter-forms' });
    if (!x?.ok || doneRef.current) return;
    if (x.none) { if (x.finished) setThanks({ first: dRef.current.first, provider: dRef.current.provider }); else closeRef.current(); return; }
    setD({ appointmentId: String(x.appointmentId), first: x.first || null, provider: x.provider || null, visit: x.visit, defs: Array.isArray(x.defs) ? x.defs : [], guardianAsk: !!x.guardianAsk, businessName: String(x.businessName || '') });
  }, [tenantId, deviceKey]);
  React.useEffect(() => { if (thanks) return; const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 8000); return () => clearInterval(t); }, [refresh, thanks]);
  // Untouched for a few minutes: put away. A new guest's forms start the clock again.
  const last = React.useRef(Date.now());
  React.useEffect(() => { last.current = Date.now(); }, [d.appointmentId]);
  React.useEffect(() => {
    if (thanks) return;
    const touch = () => { last.current = Date.now(); };
    const ev = ['pointerdown', 'keydown', 'input'] as const; ev.forEach((e) => document.addEventListener(e, touch, true));
    let ending = false;
    const t = setInterval(() => { if (!ending && Date.now() - last.current >= COUNTER_IDLE_MS) { ending = true;
      void counterCall(tenantId, deviceKey, { action: 'counter-end', appointmentId: dRef.current.appointmentId }).finally(() => closeRef.current()); } }, 5000);
    return () => { ev.forEach((e) => document.removeEventListener(e, touch, true)); clearInterval(t); };
  }, [tenantId, deviceKey, thanks]);
  // The thank-you stays a few seconds, then the screen is the check-in screen again.
  React.useEffect(() => { if (!thanks) return; const t = setTimeout(() => closeRef.current(), 7000); return () => clearTimeout(t); }, [thanks]);
  const [leaving, setLeaving] = React.useState(false);
  const later = async () => { setLeaving(true); await counterCall(tenantId, deviceKey, { action: 'counter-end', appointmentId: dRef.current.appointmentId }); closeRef.current(); };
  // Each form for the guest this screen is showing (the server refuses it if someone else's forms have been put here since).
  const send = React.useCallback(async (body: any) => {
    const who = dRef.current;
    const r = await counterCall(tenantId, deviceKey, { action: 'counter-form', appointmentId: who.appointmentId, form: body?.action, formId: body?.formId, formData: body?.formData, signedName: body?.signedName, acknowledged: body?.acknowledged, guardian: body?.guardian });
    if (r?.ok && r.done) { doneRef.current = true; setThanks({ first: who.first, provider: who.provider }); }
    if (!r?.ok && r?.code === 'changed') void refresh();
    return r;
  }, [tenantId, deviceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto" role="dialog" aria-modal="true" aria-label={thanks ? 'All done' : 'Your forms'}>
      {thanks ? (
        <VisitShell brand={brand} kicker={thanks.first ? `Thank you, ${thanks.first}` : 'Thank you'} title={<>You’re <b>all set</b></>}
          subtitle={thanks.provider ? `${thanks.provider} has everything now.` : 'The team has everything now.'}>
          <div className="grid place-items-center py-6" style={{ color: 'var(--good)' }}><VisitCheck size={56} /></div>
          <VisitButton quiet onClick={() => closeRef.current()}>Done</VisitButton>
        </VisitShell>
      ) : (
        <VisitShell brand={brand} kicker={d.first ? `Welcome in, ${d.first}` : 'Welcome in'}>
          <FormsLeft key={d.appointmentId} brand={brand} visit={d.visit} forms={d.defs} token="" tenantId={tenantId} guardianAsk={d.guardianAsk} businessName={d.businessName || String(tenant?.name || '')}
            onChanged={() => void refresh()} onAllDone={() => void refresh()} send={send} heading="h1" provider={d.provider} shared
            footnote={d.provider ? `${d.provider} sees each one the moment you’re done.` : 'The team sees each one the moment you’re done.'} />
          <VisitButton quiet onClick={() => void later()} disabled={leaving}>{leaving ? 'Putting them away…' : 'I’ll finish them later'}</VisitButton>
        </VisitShell>
      )}
    </div>
  );
}

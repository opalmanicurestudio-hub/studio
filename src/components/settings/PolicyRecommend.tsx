'use client';
// PolicyRecommend — RECOMMENDED FOR YOUR BUSINESS, at the top of Settings, Policies (board RP-01). Starting points that
// protect the business's time (lib/policy-recommend), from its own visits and history, each with the reason in one
// line. The owner ticks the ones they want and taps once; nothing changes until then. A new rule still only applies to
// bookings made after it.
import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getCountFromServer, query, updateDoc, where, type Firestore } from 'firebase/firestore';
import { recommendPolicies, patchFor, type PolicyStats } from '@/lib/policy-recommend';

const CHK = <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3L9.5 3.8" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** The business's history so far, for recommendations: finished visits, cancellations, missed visits, partial cancellations. */
export function usePolicyStats(firestore: Firestore | null, tenantId: string | null): PolicyStats {
  const [stats, setStats] = useState<PolicyStats>({ visits: 0, cancels: 0, noShows: 0, downgrades: 0 });
  useEffect(() => { if (!firestore || !tenantId) return; let live = true;
    const appts = collection(firestore, 'tenants', tenantId, 'appointments');
    const n = (q: any) => getCountFromServer(q).then((s: any) => Number(s.data().count) || 0).catch(() => 0);
    // (A missed appointment is mostly recorded as canceled with the no-show marked on it; a few screens mark the status.)
    void Promise.all([n(query(appts, where('status', '==', 'completed'))), n(query(appts, where('status', '==', 'cancelled'))), n(query(appts, where('status', '==', 'canceled'))),
      n(query(appts, where('status', '==', 'no_show'))), n(query(appts, where('cancellationAudit.actorType', '==', 'no_show'))),
      n(query(collection(firestore, 'tenants', tenantId, 'auditLogs'), where('action', '==', 'appointment.partial_cancellation')))])
      .then(([visits, c1, c2, ns1, ns2, downgrades]) => { if (live) setStats({ visits, cancels: Math.max(0, c1 + c2 - ns2), noShows: ns1 + ns2, downgrades }); });
    return () => { live = false; };
  }, [firestore, tenantId]);
  return stats;
}

export function PolicyRecommend({ firestore, tenantId, tenant, services, staff, canEdit, onSaved }: {
  firestore: Firestore | null; tenantId: string | null; tenant: any; services: any[]; staff: any[]; canEdit: boolean; onSaved: (n: number) => void;
}) {
  const stats = usePolicyStats(firestore, tenantId);
  const solo = (staff || []).filter((m: any) => !m.archived && m.isActive !== false && m.role !== 'renter' && !m.isRenter && m.role !== 'front_desk').length <= 1;
  const recs = useMemo(() => recommendPolicies(tenant, services, stats, { solo }), [tenant, services, stats, solo]);
  const open = recs.filter((r) => !r.done && r.patch);
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = picked ?? open.filter((r) => r.preselect).map((r) => r.id);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  if (!recs.length) return null;
  const use = async () => {
    if (!firestore || !tenantId || !canEdit || busy) return; const patch = patchFor(recs, chosen, new Date().toISOString());
    if (!Object.keys(patch).length) return; setBusy(true); setErr('');
    try { await updateDoc(doc(firestore, 'tenants', tenantId), patch); setPicked(null); onSaved(chosen.length); }
    catch (e: any) { setErr(e?.message || 'That didn’t save. Please try again.'); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="recommended-heading" className="rounded-[22px] border bg-card p-5">
      <h2 id="recommended-heading" className="text-[18px] font-semibold">Recommended for your business</h2>
      <p className="mt-1 text-[13.5px] text-muted-foreground">Starting points that protect your time, from your own visits{stats.visits ? ` (${stats.visits} so far)` : ''}. Nothing changes until you choose. Service downgrades only apply to bookings made after you turn them on; the rest apply from the moment you save, to bookings already made too.</p>
      <ul className="mt-3 divide-y">
        {recs.map((r) => { const Row: any = r.patch && !r.done ? 'label' : 'div'; return (
          <li key={r.id}><Row className={`flex min-h-11 items-start gap-3 py-3 ${Row === 'label' && canEdit ? 'cursor-pointer' : ''}`}>
            {r.done ? <span aria-hidden className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full" style={{ background: 'color-mix(in srgb, var(--ok-ink, #1f7a4d) 14%, transparent)', color: 'var(--ok-ink, #1f7a4d)' }}>{CHK}</span>
              : r.patch ? <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={chosen.includes(r.id)} disabled={!canEdit}
                  onChange={(ev) => setPicked((p) => { const cur = p ?? open.filter((x) => x.preselect).map((x) => x.id); return ev.target.checked ? [...cur, r.id] : cur.filter((x) => x !== r.id); })} />
              : <span aria-hidden className="mt-0.5 h-6 w-6 shrink-0" />}
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">{r.title}</p>
              <p className="text-[13.5px]">{r.done ? `Already set: ${r.now}` : r.now ? `${r.now}, we suggest ${r.suggest.charAt(0).toLowerCase()}${r.suggest.slice(1)}` : r.suggest}</p>
              <p className="text-[13px] text-muted-foreground">{r.why}</p>
              {!r.patch && <p className="text-[13px] text-muted-foreground">Set it on each service, in Services.</p>}
            </div>
          </Row></li>); })}
      </ul>
      {open.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={use} disabled={!canEdit || busy || !chosen.length} className="h-11 rounded-full bg-foreground px-5 text-[14.5px] font-semibold text-background disabled:opacity-40">
          {busy ? 'Saving' : chosen.length === open.length ? 'Use all of these' : `Use ${chosen.length} of these`}</button>
        {!canEdit && <span className="text-[13px] text-muted-foreground">Only a manager or the owner can change these.</span>}
      </div>}
      {err && <p role="alert" className="mt-2 text-[13.5px]" style={{ color: 'var(--warn-ink, #b45309)' }}>{err}</p>}
    </section>
  );
}

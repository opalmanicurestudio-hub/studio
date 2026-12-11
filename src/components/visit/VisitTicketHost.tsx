'use client';
// src/components/visit/VisitTicketHost.tsx — mounted once in the app shell: any page opens a visit with
// openVisit(appointmentId) (lib/visit-client). Staff only (it's inside the signed-in app).
// ONE VISIT EVERYWHERE: the full Visit (five tabs — Now · Client · Service · Money · History) opens wherever you are.
// Start, moving it to another time, waiving a fee and printing its ticket happen in place. On the front desk (which
// offers its own actions, lib/visit-client) Finished, cancel, rebook and booking the next visit stay on the desk too,
// and the visit opens beside the turns rail (canvas DK-01, D2). Anywhere else, and for editing the booking itself,
// deleting it or a manager's override, you're taken to the planner with this visit open. A walk-in, or a visit too
// old to be loaded here, opens the quick visit ticket instead.
import { hourlyRate } from '@/lib/product-cost';
import { startBlocker } from '@/lib/visit-requests';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Drawer } from '@/components/pos/desk/kit';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { useAppointmentById } from '@/hooks/use-appointments';
import { useClient } from '@/hooks/use-clients';
import { useFirebase } from '@/firebase';
import { doc, writeBatch, increment } from 'firebase/firestore';
import { VisitTicket } from '@/components/visit/VisitTicket';
import dynamic from 'next/dynamic';
import { pageAccent } from '@/lib/studio-page';
import { visitActions } from '@/lib/visit-client';
import { printVisitTicket } from '@/lib/visit-ticket-print';
import { useToast } from '@/hooks/use-toast';
// Loaded only when a visit is opened — the host sits on every page, the full Visit is large.
const AppointmentDetailsSheet: any = dynamic(() => import('@/components/planner/AppointmentDetailsSheet').then((m) => m.AppointmentDetailsSheet), { ssr: false });

export function VisitTicketHost() {
  const { selectedTenant } = useTenant() as any;
  const { services } = useInventory() as any;
  const { firestore } = useFirebase() as any;
  const router = useRouter();
  const { toast } = useToast();
  const [id, setId] = React.useState<string | null>(null);
  React.useEffect(() => { const open = (e: any) => setId(String(e?.detail?.appointmentId || '') || null); window.addEventListener('cf:open-visit', open); return () => window.removeEventListener('cf:open-visit', open); }, []);
  React.useEffect(() => { const shut = () => setId(null); window.addEventListener('cf:close-visit', shut); return () => window.removeEventListener('cf:close-visit', shut); }, []);
  const tenantId = selectedTenant?.id || null;
  const accent = pageAccent(selectedTenant) || selectedTenant?.brandColor || null;
  const onPlanner = typeof window !== 'undefined' && window.location.pathname.startsWith('/planner');
  // Only the visit that was opened is read.
  const { appointment: appt } = useAppointmentById(id) as { appointment: any };
  const { client: apptClient } = useClient(appt?.clientId || null);   // just this visit's client
  // On the planner itself, the planner's own Visit handles it (it reads ?visit=).
  React.useEffect(() => { if (id && onPlanner && appt) { router.push(`/planner?visit=${encodeURIComponent(id)}`); setId(null); } }, [id, onPlanner, appt, router]);
  const toPlanner = () => { if (!id) return; const v = id; setId(null); router.push(`/planner?visit=${encodeURIComponent(v)}`); };
  // The page's own way to do it when it offers one (the front desk), closing the visit first; else the planner.
  const here = <K extends 'finish' | 'cancel' | 'bookNext'>(k: K) => visitActions()[k];
  // (Run first: a page that can't do it after all says false, and the planner takes it.)
  const viaPage = (run: (() => boolean | void) | null) => { if (!run || run() === false) { toPlanner(); return; } setId(null); };
  const printIt = (aid: string) => { if (!tenantId || !aid) return; void printVisitTicket(String(tenantId), aid, { size: 'studio' }).then((err) => { if (err) toast({ variant: 'destructive', title: err }); }); };

  if (appt && !onPlanner && !String(appt.id).startsWith('apt-walkin-')) {
    return <AppointmentDetailsSheet
      open={!!id} onOpenChange={(o: boolean) => { if (!o) setId(null); }} appointment={appt}
      client={apptClient} service={(services || []).find((s: any) => s.id === appt.serviceId) || null}
      tmhr={hourlyRate(selectedTenant)} transactions={[]}
      onStartService={(aid: string) => { if (!firestore || !tenantId) return; const a: any = appt && appt.id === aid ? appt : null; if (!a) return;
        if (startBlocker(a, (services || []).find((s: any) => s.id === a.serviceId), (apptClient as any), undefined, selectedTenant)) return;   // the sheet shows why
        const now = new Date().toISOString(); const b = writeBatch(firestore);
        b.update(doc(firestore, 'tenants', tenantId, 'appointments', aid), { status: 'servicing', actualStartTime: now }); if (a.checkInToken) b.set(doc(firestore, 'appointmentCheckIns', a.checkInToken), { status: 'servicing', tenantId }, { merge: true });
        if (a.staffId) b.set(doc(firestore, 'tenants', tenantId, 'staff', a.staffId), { status: 'busy' }, { merge: true }); void b.commit(); }}
      inset={visitActions().inset?.() || 0}
      onFinishService={(a: any) => { const f = here('finish'); viaPage(f ? () => f(String(a?.id || appt.id)) : null); }}
      onCancel={(aid: string, walkIn?: boolean) => { const f = here('cancel'); viaPage(f && !walkIn ? () => f(String(aid || appt.id)) : null); }}
      onRebook={(a: any) => { const f = here('bookNext'); viaPage(f ? () => f(String(a?.id || appt.id), a?.clientId || appt.clientId || null, a?.serviceId || appt.serviceId || null) : null); }}
      onBookNewForClient={(clientId: string) => { const f = here('bookNext'); viaPage(f ? () => f(String(appt.id), clientId || appt.clientId || null, appt.serviceId || null) : null); }}
      onPrintTicket={(a: any) => printIt(String(a?.id || appt.id))}
      onEdit={toPlanner} onDelete={toPlanner} onOverride={toPlanner}
      onWaiveFee={(aid: string, aut: any, res: string) => { if (!firestore || !tenantId) return; const a: any = appt && appt.id === aid ? appt : null; if (!a) return; const b = writeBatch(firestore);
        b.update(doc(firestore, `tenants/${tenantId}/appointments`, aid), { cancellationFeeWaived: true, waivedBy: aut?.id || null, waivedReason: res, waivedAt: new Date().toISOString() });
        b.update(doc(firestore, `tenants/${tenantId}/clients`, a.clientId), { outstandingBalance: increment(-(a.cancellationFeeApplied || 0)) }); void b.commit(); }}
    />;
  }
  return <Drawer accent={accent} open={!!id && !!tenantId && !(onPlanner && appt)} onClose={() => setId(null)} title="Visit">
    {id && tenantId ? <VisitTicket key={id} tenantId={tenantId} appointmentId={id} onClose={() => setId(null)} /> : null}
  </Drawer>;
}

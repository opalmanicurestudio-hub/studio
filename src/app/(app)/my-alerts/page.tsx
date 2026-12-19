'use client';
// /my-alerts — YOUR ALERTS, in the app (the team's portal has the same under Me): which kinds of alert buzz your phone,
// quiet hours, away, and what waits while you're with a client (components/staff-portal/AlertSettings, lib/attention).
import { useRouter } from 'next/navigation';
import { useFirebase } from '@/firebase';
import { useTenant } from '@/context/TenantContext';
import { useCurrentStaff } from '@/hooks/use-current-staff';
import { moduleEnabled } from '@/lib/modules';
import { AlertSettings } from '@/components/staff-portal/AlertSettings';

export default function MyAlertsPage() {
  const router = useRouter();
  const { firestore } = useFirebase() as any;
  const t: any = useTenant(); const tenant: any = t.selectedTenant; const tenantId = String(tenant?.id || '');
  const { currentStaff, isLoading, isManager } = useCurrentStaff();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-6 sm:py-10">
      {isLoading ? <p className="text-[15px] text-muted-foreground">Loading…</p>
        : !currentStaff || !tenantId ? <p className="text-[15px]">Your alerts are kept with your place on the team. Add yourself on the Team page (or ask the owner to), and they’ll be here.</p>
        : <AlertSettings firestore={firestore} tenantId={tenantId} staffId={currentStaff.id} isManager={isManager || ['owner', 'admin', 'manager'].includes(String((currentStaff as any).role || '').toLowerCase())} isRenter={false}
            hasRent={moduleEnabled(tenant, 'booth_rental')} onDone={() => router.back()} />}
    </main>);
}

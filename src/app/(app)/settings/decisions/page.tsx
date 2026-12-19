'use client';
// src/app/(app)/settings/decisions/page.tsx — YOUR KEY DECISIONS (settings audit round S1). The handful of choices that
// really differ between businesses, checked once, with what's recommended for how the business works
// (components/settings/KeyDecisions). Everything else in Settings keeps its recommended answer until it's changed.
import * as React from 'react';
import { useTenant } from '@/context/TenantContext';
import { useFirebase } from '@/firebase';
import { useInventory } from '@/context/InventoryContext';
import { SettingsPage } from '@/components/settings/settings-ui';
import { KeyDecisions } from '@/components/settings/KeyDecisions';

export default function KeyDecisionsPage() {
  const { selectedTenant, role } = useTenant() as any;
  const { firestore, user } = useFirebase() as any;
  const { services, staff } = useInventory() as any;
  const t: any = selectedTenant || null;
  // (Only the owner can change the business's own record.)
  const isOwner = String(role || '').toLowerCase() === 'owner' || (!!t?.userId && t.userId === user?.uid);
  return (
    <SettingsPage title="Your key decisions" help="The few choices that make your business yours. Each shows what’s set, what’s recommended and why. Everything else keeps its recommended answer until you change it.">
      {t ? <KeyDecisions firestore={firestore || null} tenant={t} services={services || []} staff={staff || []} canEdit={isOwner} /> : null}
    </SettingsPage>
  );
}

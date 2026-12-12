'use client';
// src/components/clients/ShopCreditNote.tsx — A client's credit in the online shop, on their record (board CR-01, every
// credit counted). Credit the shop gives (returns, goodwill, claims) is kept by email (lib/credit-pools) until it moves onto
// their account (lib/shop-credit-move), so the team sees what hasn't moved yet: store credit only, from what's left on
// it, never a booking's deposit. Read only.
import * as React from 'react';
import { collection, getDocs, query, where, type Firestore } from 'firebase/firestore';
import { creditLeftCents, isStoreCredit, spendable } from '@/lib/credit-pools';

const money = (c: number) => `$${(Math.round(c) / 100).toFixed(2)}`;

export function ShopCreditNote({ firestore, tenantId, clientId, email, shopOn = true }: { firestore: Firestore | null; tenantId: string | null; clientId: string | null; email?: string | null; /** The business has the online shop (lib/modules): without it, nothing about the shop shows. */ shopOn?: boolean }) {
  const [cents, setCents] = React.useState(0);
  React.useEffect(() => {
    let live = true; const e = String(email || '').trim().toLowerCase();
    if (!shopOn || !firestore || !tenantId || (!clientId && !e)) { setCents(0); return; }
    const col = collection(firestore, 'tenants', tenantId, 'depositCredits');
    const asks = [clientId ? getDocs(query(col, where('clientId', '==', clientId), where('status', '==', 'available'))) : null, e ? getDocs(query(col, where('clientEmail', '==', e), where('status', '==', 'available'))) : null].filter(Boolean) as Promise<any>[];
    Promise.all(asks).then((snaps) => {
      if (!live) return; const seen = new Map<string, any>();
      for (const s of snaps) for (const d of s.docs) seen.set(d.id, d.data() || {});
      setCents(Array.from(seen.values()).filter((c) => isStoreCredit(c) && spendable(c)).reduce((n, c) => n + creditLeftCents(c), 0));
    }).catch(() => { if (live) setCents(0); });
    return () => { live = false; };
  }, [firestore, tenantId, clientId, email, shopOn]);
  if (!shopOn || !(cents > 0)) return null;
  return (
    <div className="mt-4 rounded-2xl border border-border bg-card p-4 text-foreground">
      <p className="text-[13px] text-muted-foreground">Online shop credit</p>
      <p className="text-[22px] font-light">{money(cents)}</p>
      <p className="text-[12.5px] text-muted-foreground">Kept for the online shop under an email, and used there. It moves onto this account on its own when that email matches theirs and no other client has it.</p>
    </div>
  );
}

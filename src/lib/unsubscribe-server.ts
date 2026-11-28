// src/lib/unsubscribe-server.ts — an email unsubscribe holds for the address, not one record (the client records audit).
// A STOP reply already stops texts by phone number across every record. The email link was signed for one record, so
// a duplicate, or a second record added at the café or from a booking with the same address, kept getting campaigns.
// Now the business's own records with that address are unsubscribed too (a renter's clients stay with the renter).

import { sameEmail, sameOwner } from '@/lib/client-keep';

export async function unsubscribeEverywhere(db: any, tenantId: string, clientId: string, via: string, at: string): Promise<number> {
  const ref = db.doc(`tenants/${tenantId}/clients/${clientId}`);
  const patch = { marketingOptOut: true, reconnectOptOut: true, marketingOptOutAt: at, marketingOptOutVia: via };
  await ref.set(patch, { merge: true });
  let n = 0;
  try {
    const me = (await ref.get()).data() || {};
    const email = String(me.email || '').trim();
    if (!email.includes('@')) return 0;
    const seen = new Set<string>([clientId]);
    const col = db.collection(`tenants/${tenantId}/clients`);
    // The search keys hold the address folded to lowercase (lib/client-search, up to 40 characters), so any
    // capitalization matches; the exact-text queries cover records saved before search keys existed.
    const key = email.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().slice(0, 40);
    const queries = [col.where('searchKeys', 'array-contains', key).limit(50), ...Array.from(new Set([email, email.toLowerCase()])).map((e) => col.where('email', '==', e).limit(50))];
    for (const q of queries) {
      const snap = await q.get();
      for (const d of snap.docs) {
        if (seen.has(d.id)) continue; seen.add(d.id);
        const x = d.data() || {};
        if (!sameOwner(me, x) || !sameEmail(me, x) || x.marketingOptOut === true) continue;
        await d.ref.set({ ...patch, marketingOptOutVia: `${via}_same_email` }, { merge: true }); n++;
      }
    }
  } catch { /* the record they unsubscribed from is already saved */ }
  return n;
}

'use client';
// src/components/inventory/AgeSection.tsx — SOLD ONLY TO ADULTS (lib/id-age). A product (and each of its variants) can ask
// for ID: 18 and over, or 21 and over. At the desk, a sale with it in checks their ID before the payment (scanned or by
// eye; components/pos/desk/AgeGate), and the sale keeps that it was checked, never their ID. Saved on the product itself.
// A refreshment (`refreshment`): ordered from the lounge, it's checked as it's handed over (components/kitchen/IdCheck),
// and guests see it on the menu before they order.
import * as React from 'react';
import { AGE_CHOICES } from '@/lib/id-age';

export function AgeSection({ product, onSave, refreshment = false }: { product: any; onSave: (patch: any) => Promise<void> | void; refreshment?: boolean }) {
  const cur = (AGE_CHOICES as readonly number[]).includes(Number(product?.ageMin)) ? Number(product.ageMin) : 0;
  const [v, setV] = React.useState<number>(cur); const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { setV(cur); }, [cur]);
  const set = async (n: number) => {
    const was = v; setV(n); setBusy(true);
    try { await onSave({ ageMin: n || null }); } catch { setV(was); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-[1.5rem] border-2 p-5">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">Check ID when it’s sold</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{refreshment
          ? 'For something only for adults. Guests see it on the menu before they order, and their ID is checked as it’s handed over: the barcode on the back of the card is scanned, or it’s checked by eye. Only that it was checked is kept, never their ID.'
          : 'For something sold only to adults. At the desk, their ID is checked before they pay: the barcode on the back of the card is scanned, or it’s checked by eye. Only that it was checked is kept, never their ID.'}</p>
      </div>
      <label className="sr-only" htmlFor={`age-${product?.id}`}>Check ID when it’s sold</label>
      <select id={`age-${product?.id}`} value={v} disabled={busy} onChange={(e) => void set(Number(e.target.value))} className="h-11 rounded-xl border px-3 text-[15px] outline-none">
        <option value={0}>No</option>
        {AGE_CHOICES.map((n) => <option key={n} value={n}>{n} and over</option>)}
      </select>
    </div>
  );
}

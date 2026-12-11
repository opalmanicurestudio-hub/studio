'use client';
// src/components/staff/UsualStation.tsx — WHERE SOMEONE USUALLY WORKS (WK-07), on their card: one of the business's
// stations (its rooms, lib/where-to-go). Roll call can change it for a day and the desk for one visit; the wall, the team
// board and guests' links show whichever applies. Part of the edit form: it sets `usualStationId`. Hidden at a business
// with no rooms set up, and at a food business (whose cooks have kitchen stations instead, components/staff/JobPicker).
import * as React from 'react';
import { useFormContext } from 'react-hook-form';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { isFoodBusiness } from '@/lib/food-setup';
import { stationsById } from '@/lib/where-to-go';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', SOFT = '#f5f5f7';

export function UsualStation() {
  const { selectedTenant } = useTenant();
  const { resources } = useInventory() as any;
  const { watch, setValue } = useFormContext<any>();
  const rooms = [...stationsById(resources || []).values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const value = String(watch('usualStationId') || '');
  if (isFoodBusiness(selectedTenant) || rooms.length === 0) return null;
  const pick = (id: string) => setValue('usualStationId', id, { shouldDirty: true });
  return (
    <section aria-label="Usual station" className="space-y-2 text-left">
      <p className="text-[13px] font-semibold" style={{ color: INK }}>Usual station</p>
      <p className="text-[13px]" style={{ color: MUTED }}>Where they usually work. Roll call can change it for a day; the lobby wall shows it so guests find their seat.</p>
      <div role="radiogroup" aria-label="Usual station" className="flex flex-wrap gap-1.5">
        {[{ id: '', name: 'None' }, ...rooms].map((r) => { const on = value === r.id;
          return <button key={r.id || 'none'} type="button" role="radio" aria-checked={on} onClick={() => pick(r.id)}
            className="min-h-[44px] min-w-[44px] rounded-full px-4 text-[14px] font-semibold" style={on ? { background: INK, color: '#fff' } : { background: SOFT, color: INK, border: `1px solid ${LINE}` }}>{r.name}</button>; })}
      </div>
    </section>
  );
}

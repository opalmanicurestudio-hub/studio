'use client';
// src/lib/kitchen-client.ts — A SIGNED-IN TEAM MEMBER MOVING A TICKET: the front desk, the dashboard and the host stand
// take the very same server step as the kitchen screen (api/kitchen 'act'), under their own name. So a lounge order is
// handed over once, its stock taken once, its perk and visit counted once, however many screens it shows on.
import { getAuth } from 'firebase/auth';
import type { KitchenCol, KitchenStep } from '@/lib/kitchen';
import type { AgeCheck } from '@/lib/id-age';

/** `idCheck`: the guest's ID checked for an order sold only to adults (lib/id-age), sent with handing it over; asked for
 *  when the answer says `idNeeded` (components/kitchen/IdCheck). */
export async function kitchenStep(tenantId: string, col: KitchenCol, id: string, step: KitchenStep, o: { idCheck?: AgeCheck | null } = {}): Promise<{ ok: boolean; already?: boolean; error?: string; allergy?: boolean; idNeeded?: number; item?: string }> {
  try {
    const tk = await getAuth().currentUser?.getIdToken();
    const r = await fetch('/api/kitchen', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) },
      body: JSON.stringify({ action: 'act', tenantId, col, id, step, ...(o.idCheck ? { idCheck: o.idCheck } : {}) }) });
    const d = await r.json().catch(() => ({}));
    return d.ok ? { ok: true, already: !!d.already } : { ok: false, error: d.error || 'That didn’t go through. Try again.', allergy: d.allergy === true, ...(Number(d.idNeeded) ? { idNeeded: Number(d.idNeeded), item: String(d.item || '') } : {}) };
  } catch { return { ok: false, error: 'No connection. Try again.' }; }
}

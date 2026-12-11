// src/lib/no-deposit-client.ts — the screens' one call to change your no-deposit list (api/clients/no-deposit; board
// RX-02 R1): Settings › Booking, the client's profile and Needs you. Managers and the owner only (the route checks).
import { staffAuthHeader } from '@/lib/staff-fetch';

export async function noDepositPost(body: { tenantId: string; clientId?: string; action: 'add' | 'remove' | 'keep' | 'list'; why?: string | null }): Promise<{ ok: boolean; error?: string; noDeposit?: any; clients?: any[] }> {
  try {
    const r = await fetch('/api/clients/no-deposit', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify(body) });
    return await r.json();
  } catch { return { ok: false, error: 'We couldn’t reach the server. Check your connection and try again.' }; }
}

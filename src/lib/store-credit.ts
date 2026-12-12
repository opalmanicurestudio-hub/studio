// src/lib/store-credit.ts — STORE CREDIT, used when a sale is paid (never before). The client's credits live on their
// record (client.storeCredits + totalStoreCredit). Checkout (/api/checkout/complete) uses credit only once the sale is
// recorded, so an abandoned or failed sale never costs the client anything. Soonest-ending first; a credit bigger than
// what's needed is used for that much and the rest stays available with the same end date.
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : Number(v) || 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function availableCredits(client: any, now = Date.now()): any[] {
  const list = Array.isArray(client?.storeCredits) ? client.storeCredits : [];
  return list.filter((c: any) => (!c.status || c.status === 'available') && !c.usedAt && !(c.expiresAt && ms(c.expiresAt) < now) && Number(c.amount) > 0)
    .sort((a: any, b: any) => (ms(a.expiresAt) || Infinity) - (ms(b.expiresAt) || Infinity) || ms(a.createdAt) - ms(b.createdAt));
}
export const creditBalance = (client: any, now = Date.now()) => r2(availableCredits(client, now).reduce((n: number, c: any) => n + (Number(c.amount) || 0), 0));

// SERVICE CREDIT (board CR-01): a credit with appliesTo 'services' (from a released hour, when the business gives
// credits) only ever comes off services, never products or anything else. Everything else is spendable on anything.
export const servicesOnly = (c: any) => c?.appliesTo === 'services';
/** How much of the client's credit a sale can use, when `servicesDue` of it is services. */
export function usableCredit(client: any, servicesDue: number, now = Date.now()): number {
  const list = availableCredits(client, now); const svc = list.filter(servicesOnly).reduce((n: number, c: any) => n + (Number(c.amount) || 0), 0);
  const any = list.filter((c: any) => !servicesOnly(c)).reduce((n: number, c: any) => n + (Number(c.amount) || 0), 0);
  return r2(Math.min(svc, Math.max(0, Number(servicesDue) || 0)) + any);
}

/** What using up to `amount` dollars of the client's credit does (pure): how much it covers, which credits, and the
 *  client record's new credits. Used inside a step that read the client: useCredit below, and the counter's payment
 *  (lib/counter-server payOrder), which takes the credit in the same step as the sale. */
export function creditPlan(c: any, amount: number, o: { appointmentId?: string | null; checkoutSessionId?: string | null }, now = Date.now(), servicesDue = 0): { applied: number; ids: string[]; patch: any | null } {
  const want = r2(Math.max(0, Number(amount) || 0)); if (!want) return { applied: 0, ids: [], patch: null };
  const at = new Date(now).toISOString(); const all = Array.isArray(c?.storeCredits) ? c.storeCredits : [];
  // Service credit first, and only up to what's services on this sale; then the rest, soonest-ending first.
  const avail = availableCredits(c, now); const order = [...avail.filter(servicesOnly), ...avail.filter((x: any) => !servicesOnly(x))];
  let svcLeft = r2(Math.max(0, Number(servicesDue) || 0)); let left = want; const ids: string[] = []; const extra: any[] = [];
  const byId = new Map<string, any>();
  for (const x of order) { if (left <= 0.0001) break; const amt = Number(x.amount) || 0; const cap = servicesOnly(x) ? Math.min(left, svcLeft) : left; if (cap <= 0.0001) continue;
    const take = r2(Math.min(amt, cap)); left = r2(left - take); if (servicesOnly(x)) svcLeft = r2(svcLeft - take); ids.push(x.id);
    const rest = r2(amt - take);
    byId.set(x.id, { ...x, status: 'used', usedAt: at, usedOnAppointmentId: o.appointmentId || null, usedOnCheckout: o.checkoutSessionId || null, ...(rest > 0 ? { amount: take, amountCents: Math.round(take * 100), originalAmount: amt } : {}) });
    if (rest > 0) extra.push({ ...x, id: `${x.id}_r${now.toString(36)}`, amount: rest, amountCents: Math.round(rest * 100), status: 'available', usedAt: null, usedOnAppointmentId: null, splitFrom: x.id }); }
  const applied = r2(want - left); if (!applied) return { applied: 0, ids: [], patch: null };
  return { applied, ids, patch: { storeCredits: [...all.map((x: any) => byId.get(x.id) || x), ...extra], totalStoreCredit: Math.max(0, r2((Number(c?.totalStoreCredit) || 0) - applied)) } };
}
/** A voided sale's store credit, back on the client's account (pure): every credit it marked used on that sale is
 *  available again, with what it was (a credit split on that sale comes back as the part it used). The ledger line it
 *  wrote is reversed with the sale's other payment lines. */
export function restoreCredits(c: any, checkoutSessionId: string, ref: string, at: string): { applied: number; list: any[]; total: number } {
  const all = Array.isArray(c?.storeCredits) ? c.storeCredits : []; let applied = 0;
  const list = all.map((x: any) => { if (!checkoutSessionId || x?.status !== 'used' || x.usedOnCheckout !== checkoutSessionId) return x;
    applied += Number(x.amount) || 0;
    // (One that ended meanwhile gets 30 days from now, so the client never loses credit to a void.)
    const ended = x.expiresAt && ms(x.expiresAt) < ms(at); const until = ended ? new Date(ms(at) + 30 * 86400000).toISOString() : x.expiresAt;
    return { ...x, status: 'available', usedAt: null, usedOnAppointmentId: null, usedOnCheckout: null, restoredByVoid: ref, restoredAt: at, ...(ended ? { expiresAt: until, extendedByVoid: true } : {}) }; });
  return { applied: r2(applied), list, total: r2((Number(c?.totalStoreCredit) || 0) + applied) };
}
/** The record of credit used on a sale (a ledger line). */
export const creditLine = (tenantId: string, id: string, clientId: string, applied: number, ids: string[], o: { appointmentId?: string | null; checkoutSessionId?: string | null; by?: string | null }, at: string) =>
  ({ id, tenantId, appointmentId: o.appointmentId || null, checkoutSessionId: o.checkoutSessionId || null, clientId, type: 'store_credit_redemption', category: 'Store Credit Applied', amount: -applied, amountCents: -Math.round(applied * 100), status: 'applied', creditIdsUsed: ids, appliedBy: o.by || 'checkout', createdAt: at });

/** Use up to `amount` dollars of the client's credit for this sale. Returns what was actually used. */
export async function useCredit(db: any, tenantId: string, clientId: string, amount: number, o: { appointmentId?: string | null; checkoutSessionId?: string | null; by?: string | null; servicesDue?: number }, now = Date.now()): Promise<{ applied: number; ids: string[] }> {
  const want = r2(Math.max(0, Number(amount) || 0)); if (!want || !clientId) return { applied: 0, ids: [] };
  const ref = db.doc(`tenants/${tenantId}/clients/${clientId}`); const at = new Date(now).toISOString();
  const run = async (tx: any) => {
    const snap = await tx.get(ref); const c: any = snap.data() || {};
    const plan = creditPlan(c, want, o, now, o.servicesDue ?? 0); if (!plan.applied) return { applied: 0, ids: [] };
    await tx.set(ref, plan.patch, { merge: true });
    return { applied: plan.applied, ids: plan.ids };
  };
  const res = db.runTransaction ? await db.runTransaction(run) : await run({ get: (r: any) => r.get(), set: (r: any, v: any, opt: any) => r.set(v, opt) });
  if (res.applied > 0) {
    const tx = db.collection(`tenants/${tenantId}/transactions`).doc();
    await tx.set(creditLine(tenantId, tx.id, clientId, res.applied, res.ids, o, at)).catch(() => {});
  }
  return res;
}

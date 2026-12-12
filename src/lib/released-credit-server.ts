// src/lib/released-credit-server.ts — THE SERVICE CREDIT FOR RELEASED TIME, ADDED AND TAKEN BACK (lib/released-credit,
// board RP-01).
//   - What was really collected for released time is written down where it's paid (noteFeesCollected): a fee paid at the
//     desk (api/checkout/complete), by card, link or automatic collection (lib/fee-pay), marked paid at the desk
//     (api/clients/balance), with a gift card online (api/portal/pay-balance), or charged when the visit was cancelled
//     (lib/cancellation-events). A deposit kept is read from its decision. A fee waived, written off or never collected
//     is never written down, so it never earns a credit.
//   - Then, and after every desk sale (a visit paid there may fill time someone gave back late), settleReleasedTime gives
//     the client who gave the time back their service credit, when the business gives these: once per visit that filled
//     it, in one step with its ledger line (on the returns side: part of what they paid comes back) and its record
//     (tenants/{t}/private/released_{visit}_{part}, with each filling visit's note at releasedFill_{visit}), then an
//     email in the business's own words (Settings, Messages).
//   - A voided sale takes back what it gave that's still unused (revokeReleasedFor) and what it paid stops counting
//     (unnoteFeesCollected), so the time can earn it again from the next paid visit. A refund from Money does the same
//     (takeBackForRefund): a fee refunded stops counting, and a filling visit refunded counts only for what it still paid.
//     Each payment's note is found again by its key (releasedPaidBy_{key}).
import { feePart, fillCents, newCredits, owesFor, releasedExpiry, releasedParts, releasedRulesOf, type ReleasedPart, type ReleasedRules } from './released-credit';
import { formatDay, tenantTimeZone, visitWhen } from './tenant-time';

const DAY = 86400000;
const iso = (n: number) => new Date(n).toISOString();
const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'object' && typeof v.toDate === 'function') return v.toDate().getTime(); const t = Date.parse(String(v)); return Number.isFinite(t) ? t : NaN; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const safe = (s: unknown) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
const money = (cents: number) => `$${(Math.round(cents) / 100).toFixed(2)}`;
const sumOf = (m: any) => Object.values(m && typeof m === 'object' ? m : {}).reduce((s: number, c: any) => s + Math.max(0, Math.round(Number(c) || 0)), 0);
/** A credit and every part of it left after it was partly used (lib/store-credit creditPlan names them id_r…). */
const lineage = (x: any, id: string) => !!x && (x.id === id || String(x.id || '').startsWith(`${id}_r`));
const paidRef = (db: any, T: string, appointmentId: string) => db.doc(`${T}/private/releasedPaid_${safe(appointmentId)}`);
/** The credit's ledger line: what it gave, on the returns side. */
const LINE_CATEGORY = 'Rebooked time credit';

export type ReleasedIssued = { clientId: string; appointmentId: string; part: string; creditId: string; cents: number };
export type FeeCollected = { appointmentId: string; part: 'cancel' | 'change'; key: string; cents: number };

/** Owed fees paid in full, as what was collected for the visits they were for. `key` names the payment. */
export function collectedFromFees(fees: any[], key: string): FeeCollected[] {
  return (Array.isArray(fees) ? fees : []).filter((f) => f && f.appointmentId && Number(f.feeAmount) > 0)
    .map((f) => ({ appointmentId: String(f.appointmentId), part: feePart(f), key: safe(`${key}_${f.feeId || ''}`), cents: Math.round(Number(f.feeAmount) * 100) }));
}

/** Money collected for released time, written down (only when the business gives these credits), then the credit it
 *  makes possible. Never throws. */
export async function noteFeesCollected(db: any, tenantId: string, items: FeeCollected[], o: { tenant?: any; settle?: boolean } = {}): Promise<ReleasedIssued[]> {
  try {
    const list = (items || []).filter((x) => x && x.appointmentId && x.key && x.cents > 0); if (!list.length) return [];
    const T = `tenants/${tenantId}`; const tenant = o.tenant || ((await db.doc(T).get()).data() || {});
    if (!releasedRulesOf(tenant).on) return [];
    for (const x of list) {
      // (Written again for the same payment: any refund of it already taken into account still comes off.)
      const iRef = db.doc(`${T}/private/releasedPaidBy_${safe(x.key)}`); const i0: any = (await iRef.get()).data() || {};
      const first = Math.round(Number(i0.original ?? x.cents) || 0); const still = Math.max(0, first - Object.values(i0.refunds || {}).reduce((n: number, c: any) => n + (Number(c) || 0), 0));
      if (still > 0) await paidRef(db, T, x.appointmentId).set({ [x.part]: { [safe(x.key)]: still }, updatedAt: iso(Date.now()) }, { merge: true });
      await iRef.set({ appointmentId: x.appointmentId, part: x.part, key: safe(x.key), original: first, cents: still, at: iso(Date.now()) }, { merge: true }); }
    if (o.settle === false) return [];
    return settleReleasedTime(db, tenantId, { tenant, feeAppointmentIds: Array.from(new Set(list.map((x) => x.appointmentId))) });
  } catch (e) { console.error('[released-credit] collected not noted', e); return []; }
}

/** A payment undone (a voided sale): what it collected for released time stops counting. Never throws. */
export async function unnoteFeesCollected(db: any, tenantId: string, items: FeeCollected[]): Promise<void> {
  const T = `tenants/${tenantId}`;
  for (const x of (items || []).filter((y) => y && y.appointmentId && y.key)) {
    try { const ref = paidRef(db, T, x.appointmentId);
      await db.runTransaction(async (tx: any) => { const s = await tx.get(ref); if (!s.exists) return; const d: any = s.data() || {};
        const part = { ...(d[x.part] || {}) }; if (!(safe(x.key) in part)) return; delete part[safe(x.key)]; tx.set(ref, { ...d, [x.part]: part, updatedAt: iso(Date.now()) }); });
    } catch (e) { console.error('[released-credit] collected not taken off', e); }
  }
}

/** A refund from Money (lib/money-refund recordSaleRefund), once it's recorded: a fee payment refunded stops counting
 *  for the time it was for, and a filling visit's services refunded count only for what it still paid. The credit is
 *  taken back while unused and worked out again from what's left. Never throws. */
export async function takeBackForRefund(db: any, tenantId: string, line: any, refundedCents: number, ref: string): Promise<{ usedCents: number }> {
  let usedCents = 0;
  try {
    const T = `tenants/${tenantId}`; if (!line || !(refundedCents > 0)) return { usedCents };
    const rk = safe(ref); const at = () => iso(Date.now());
    const fids = [line.feeId, ...(Array.isArray(line.feeIds) ? line.feeIds : [])].map((x) => String(x || '')).filter(Boolean);
    const pi = line.stripePaymentIntentId ? safe(line.stripePaymentIntentId) : '';
    const keys = Array.from(new Set<string>([safe(line.id), ...(pi ? [`pi_${pi}`, ...fids.map((f) => safe(`feepay_${pi}_${f}`))] : []),
      ...(line.checkoutSessionId ? fids.map((f) => safe(`${line.checkoutSessionId}_${f}`)) : []), ...fids.map((f) => safe(`${line.id}_${f}`))].filter(Boolean))).sort();
    // Each payment's note keeps what it first paid and every refund of it by the refund's name, so what's still paid is
    // the first less the refunds. The refund goes on the note and comes off what counts in one step, marked as still to
    // work out (pending) until the credit is worked out again: asked again, or caught up by the five-minute check, a
    // refund already on the note changes nothing, and one stopped partway is finished.
    const found: { ref: any; d: any; key: string }[] = [];
    for (const k of keys) { const r0 = db.doc(`${T}/private/releasedPaidBy_${k}`); const d: any = (await r0.get()).data(); if (d?.appointmentId) found.push({ ref: r0, d, key: k }); }
    const firstOf = (d: any) => Math.max(0, Math.round(Number(d.original ?? d.cents) || 0));
    // (A part refunded comes off each fee the payment paid in step: shares worked out over all of them.)
    const total = found.reduce((n, f) => n + firstOf(f.d), 0); let left = Math.round(refundedCents);
    const shares = found.map((f, i) => { const sh = i === found.length - 1 ? left : Math.min(left, Math.round((refundedCents * firstOf(f.d)) / Math.max(1, total))); left -= sh; return sh; });
    const toWork = new Set<string>();
    for (const [i, f] of found.entries()) {
      const pRef = paidRef(db, T, String(f.d.appointmentId)); const part = f.d.part === 'change' ? 'change' : 'cancel';
      const due = await db.runTransaction(async (tx: any) => {
        const ns = await tx.get(f.ref); const ps = await tx.get(pRef); const d: any = ns.data() || {}; const pd: any = ps.exists ? ps.data() || {} : {};
        if (d.refunds && Object.prototype.hasOwnProperty.call(d.refunds, rk)) return !!d.pending?.[rk];
        const refunds = { ...(d.refunds || {}), [rk]: shares[i] };
        const still = Math.max(0, firstOf(d) - Object.values(refunds).reduce((n: number, c: any) => n + (Number(c) || 0), 0));
        tx.set(f.ref, { original: firstOf(d), refunds, cents: still, pending: { ...(d.pending || {}), [rk]: true }, at: at() }, { merge: true });
        const m = { ...(pd[part] || {}) }; if (still > 0) m[f.key] = still; else delete m[f.key]; tx.set(pRef, { ...pd, [part]: m, updatedAt: at() });
        return true;
      });
      if (due) toWork.add(String(f.d.appointmentId));
    }
    const aids = Array.from(toWork);
    if (aids.length) usedCents += (await revokeReleasedFor(db, tenantId, { feeAppointmentIds: aids, ref, why: 'refund' })).usedCents;
    // A filling visit's own services refunded: what it still paid is all it counts for now (each refund counted once,
    // and marked still to work out until it is).
    const vid = String(line.appointmentId || ''); let refilled: any = null; const vRef = vid ? db.doc(`${T}/appointments/${vid}`) : null;
    if (vRef && String(line.type || '') === 'income' && !fids.length) {
      const f: any = (await db.doc(`${T}/private/releasedFill_${safe(vid)}`).get()).data();
      if (f && Object.keys(f.items || {}).length) {
        refilled = await db.runTransaction(async (tx: any) => { const s2 = await tx.get(vRef); if (!s2.exists) return null; const v: any = s2.data() || {};
          const seen = { ...(v.revenueRefunds || {}) };
          if (Object.prototype.hasOwnProperty.call(seen, rk)) return v.releasedPending?.[rk] ? { id: vid, ...v } : null;
          seen[rk] = Math.round(refundedCents);
          const back = r2(Object.values(seen).reduce((n: number, c: any) => n + (Number(c) || 0), 0) / 100);
          tx.set(vRef, { revenueRefunds: seen, revenueRefunded: back, releasedPending: { ...(v.releasedPending || {}), [rk]: true } }, { merge: true }); return { id: vid, ...v, revenueRefunded: back }; });
        if (refilled) usedCents += (await revokeReleasedFor(db, tenantId, { visitIds: [vid], ref, why: 'refund' })).usedCents;
      }
    }
    if (aids.length || refilled) {
      await settleReleasedTime(db, tenantId, { feeAppointmentIds: aids, visits: refilled ? [refilled] : [] });
      // Worked out: no longer still to do.
      for (const f of found) if (toWork.has(String(f.d.appointmentId))) await db.runTransaction(async (tx: any) => { const ns = await tx.get(f.ref); const d: any = ns.data() || {};
        if (d.pending?.[rk]) { const pend = { ...d.pending }; delete pend[rk]; tx.set(f.ref, { ...d, pending: pend }); } });
      if (refilled && vRef) await db.runTransaction(async (tx: any) => { const s2 = await tx.get(vRef); const v: any = s2.data() || {};
        if (v.releasedPending?.[rk]) { const pend = { ...v.releasedPending }; delete pend[rk]; tx.set(vRef, { releasedPending: pend }, { merge: true }); } });
    }
    // Credit already used stays used: the owner sees it in the activity log, to decide whether anything is owed.
    if (usedCents > 0) { try { const { logAuditAdmin } = await import('./audit');
      await logAuditAdmin(db, tenantId, { action: 'credit.released_time_used', targetType: 'transaction', targetId: String(line.id || ''), amount: usedCents / 100,
        summary: `${money(usedCents)} of service credit for rebooked time was already used when ${line.description ? `“${String(line.description).slice(0, 80)}”` : 'a payment'} was refunded, so it stays used. A manager decides whether anything is owed.`, actor: { type: 'system', name: 'released-time credit' } });
    } catch { /* noted where it can be */ } }
  } catch (e) { console.error('[released-credit] refund not taken into account', e); }
  return { usedCents };
}

/** The five-minute check (lib/money-sweep): a service credit for rebooked time left lower than the client was told
 *  about, an hour after the refund or void that lowered it (a mistake fixed straight away puts it back and sends
 *  nothing). She gets one email in the business's words (Settings, Messages), once: what it's told about is then what
 *  it is. Never asks her for anything back. */
export async function tellLoweredCredits(db: any, tenantId: string, tenant: any, o: { now?: number } = {}): Promise<{ checked: number; recorded: number }> {
  if (!releasedRulesOf(tenant).on) return { checked: 0, recorded: 0 };
  const T = `tenants/${tenantId}`; const now = o.now || Date.now(); const cutoff = iso(now - 3600e3);
  const docs = (await db.collection(`${T}/private`).where('loweredAt', '<=', cutoff).get()).docs.filter((d: any) => String(d.id).startsWith('released_')).slice(0, 50);
  let told = 0;
  for (const d of docs) {
    const r = await db.runTransaction(async (tx: any) => {
      const s2 = await tx.get(d.ref); const rec: any = s2.data() || {};
      if (!rec.loweredAt || rec.loweredAt > cutoff) return null;
      const given = Object.values(rec.fills || {}).reduce((n: number, c2: any) => n + (Number(c2) || 0), 0); const was = Math.round(Number(rec.toldCents) || 0);
      if (given >= was) { tx.set(d.ref, { loweredAt: null, loweredWhy: null }, { merge: true }); return null; }
      tx.set(d.ref, { toldCents: given, loweredAt: null, loweredWhy: null, loweredToldAt: iso(now) }, { merge: true });
      return { given, was, clientId: String(rec.clientId || ''), start: String(rec.start || ''), why: rec.loweredWhy === 'refund' ? 'refund' : 'void', credits: Object.keys(rec.credits || {}) };
    });
    if (!r || !r.clientId) continue; told++;
    const client: any = (await db.doc(`${T}/clients/${r.clientId}`).get()).data() || {};
    // What's left of it to use (what she used stays hers, and isn't counted again here).
    const leftCents = (Array.isArray(client.storeCredits) ? client.storeCredits : []).filter((x: any) => (!x.status || x.status === 'available') && !x.usedAt && r.credits.some((id: string) => lineage(x, id)))
      .reduce((n: number, x: any) => n + Math.round((Number(x.amount) || 0) * 100), 0);
    const when = visitWhen(r.start, tenant) || '';
    try { const { logAuditAdmin } = await import('./audit');
      await logAuditAdmin(db, tenantId, { action: 'credit.released_time_lowered', targetType: 'client', targetId: r.clientId, amount: r.given / 100,
        summary: `${client.name || 'A client'}’s service credit for the time they gave back${when ? ` on ${when}` : ''} is now ${money(r.given)} in all (they were told ${money(r.was)}), ${money(leftCents)} left to use, after a ${r.why === 'refund' ? 'refund' : 'void'}.`, actor: { type: 'system', name: 'released-time credit' } });
    } catch { /* told either way */ }
    const email = String(client.email || '').trim(); if (!email) continue;
    try {
      const { resolveMessage } = await import('./message-policy');
      const tokens = { client_first: String(client.name || '').trim().split(/\s+/)[0] || 'there', amount: money(leftCents), when, studio: String(tenant.name || '').trim(),
        reason: r.why === 'refund' ? 'a payment it came from was refunded' : 'a payment it came from was voided' };
      // (Only to someone who'd have been told about it: never while "Service credit for rebooked time" is off.)
      if (!resolveMessage(tenant, 'released_credit', { ...tokens, ends_part: '' }, 'email').send) continue;
      const m = resolveMessage(tenant, 'released_credit_lowered', tokens, 'email'); if (!m.send || !m.body) continue;
      const { sendNotification } = await import('./notify'); const { brandedEmailHtml } = await import('./email-template');
      const subject = m.subject || 'Your service credit has changed';
      await sendNotification(db, { tenantId, channel: 'email', to: email, kind: 'released_credit_lowered', tokens, wordingDone: true, subject,
        html: brandedEmailHtml({ studioName: String(tenant.name || ''), title: subject, bodyLines: m.body.split('\n').filter(Boolean) } as any),
        clientId: r.clientId, clientName: client.name || null, recipientType: 'client', recipientId: r.clientId, recipientName: client.name || null } as any);
    } catch (e) { console.error('[released-credit] lowered email not sent', e); }
  }
  return { checked: docs.length, recorded: told };
}

/** The five-minute check (lib/money-sweep): refunds recorded in the last few hours, taken into account in case the
 *  screen that recorded one never said so. Safe to run again and again: each refund counts once. */
export async function catchUpReleasedRefunds(db: any, tenantId: string, tenant: any, o: { now?: number } = {}): Promise<{ checked: number; recorded: number }> {
  if (!releasedRulesOf(tenant).on) return { checked: 0, recorded: 0 };
  const T = `tenants/${tenantId}`; const since = iso((o.now || Date.now()) - 3 * 3600e3);
  const lines = (await db.collection(`${T}/transactions`).where('date', '>=', since).get()).docs.map((d: any) => d.data() || {})
    .filter((x: any) => x.type === 'reversal' && x.reversalOf && x.category === 'Refunds').slice(0, 50);
  let recorded = 0;
  for (const l of lines) { const r = await takeBackForRecordedRefund(db, tenantId, String(l.reversalOf)); if (r.ok) recorded++; }
  return { checked: lines.length, recorded };
}

/** A refund recorded on Money's own screen (cash, or a payment with no card): found again from its records and taken
 *  into account as above. Only a sale that really was refunded, with its refund line. */
export async function takeBackForRecordedRefund(db: any, tenantId: string, transactionId: string): Promise<{ ok: boolean; usedCents?: number }> {
  const T = `tenants/${tenantId}`;
  const sale: any = (await db.doc(`${T}/transactions/${safe(transactionId)}`).get()).data();
  if (!sale?.refundedAt || !sale.refundTransactionId) return { ok: false };
  const line: any = (await db.doc(`${T}/transactions/${safe(sale.refundTransactionId)}`).get()).data();
  if (!line || String(line.reversalOf || '') !== String(transactionId)) return { ok: false };
  const r = await takeBackForRefund(db, tenantId, { id: safe(transactionId), ...sale }, Math.round((Number(line.amount) || 0) * 100), String(sale.refundTransactionId));
  return { ok: true, usedCents: r.usedCents };
}

/** After a sale is saved, or a fee for released time is paid: the released time its paid visits filled, and the visits
 *  it paid for. Never throws. */
export async function settleReleasedTime(db: any, tenantId: string, o: { visits?: any[]; feeAppointmentIds?: string[]; tenant?: any }): Promise<ReleasedIssued[]> {
  const issued: ReleasedIssued[] = [];
  try {
    const T = `tenants/${tenantId}`;
    const tenant = o.tenant || ((await db.doc(T).get()).data() || {});
    const rules = releasedRulesOf(tenant); if (!rules.on) return issued;
    const ids = new Set<string>((o.feeAppointmentIds || []).map((x) => String(x || '')).filter(Boolean));
    for (const v of (o.visits || []).slice(0, 20)) {
      const s = ms(v?.startTime), e = ms(v?.endTime); if (!v?.staffId || !(e > s)) continue;
      const near = await db.collection(`${T}/appointments`).where('startTime', '>=', iso(s - DAY)).where('startTime', '<', iso(e)).get();
      for (const d of near.docs) { const a: any = d.data() || {};
        if (d.id === v.id || String(a.staffId || '') !== String(v.staffId)) continue;
        // Only one whose released time this visit is in: its own time (cancelled), or the time taken off its end.
        const changeMin = (Array.isArray(a.serviceChanges) ? a.serviceChanges : []).filter((c: any) => c?.kind === 'partial_cancellation').reduce((n: number, c: any) => n + Math.max(0, Number(c.releasedMinutes) || 0), 0);
        if (a.status !== 'cancelled' && !changeMin) continue;
        const s0 = a.status === 'cancelled' ? ms(a.startTime) : ms(a.endTime), e0 = ms(a.endTime) + changeMin * 60000;
        if (Math.min(e0, e) - Math.max(s0, s) > 0) ids.add(d.id); }
    }
    for (const id of Array.from(ids).slice(0, 40)) issued.push(...await settleOne(db, tenantId, tenant, rules, id));
  } catch (e) { console.error('[released-credit] not settled', e); }
  return issued;
}

/** The deposit kept when that visit was cancelled late (never a no-show's), in cents. */
async function keptDepositCents(db: any, T: string, appointmentId: string): Promise<number> {
  const snap = await db.collection(`${T}/depositDecisions`).where('appointmentId', '==', appointmentId).get().catch(() => null);
  return Math.round((snap?.docs || []).map((d: any) => d.data() || {}).filter((x: any) => x.outcome === 'forfeit' && x.trigger !== 'no_show')
    .reduce((s: number, x: any) => s + Math.max(0, Number(x.amountDollars) || 0) * 100, 0));
}

/** Nothing is due for that time any more (no paid visit fills it now, its fee was refunded or voided, or the client
 *  owes again): nothing waits for the desk for it either. */
async function clearWaiting(db: any, T: string, appointmentId: string, part: 'cancel' | 'change'): Promise<void> {
  const ref = db.doc(`${T}/private/released_${safe(appointmentId)}_${part}`);
  try { await db.runTransaction(async (tx: any) => { const s = await tx.get(ref); if (!s.exists || !(Number((s.data() || {}).waitingCents) > 0)) return;
    tx.set(ref, { waitingList: [], waitingCents: 0, waitingSince: null, updatedAt: new Date().toISOString() }, { merge: true }); }); } catch { /* cleared at the next settle */ }
}

async function settleOne(db: any, tenantId: string, tenant: any, rules: ReleasedRules, appointmentId: string): Promise<ReleasedIssued[]> {
  const T = `tenants/${tenantId}`;
  const a: any = (await db.doc(`${T}/appointments/${appointmentId}`).get()).data();
  const clearAll = async () => { for (const k of ['cancel', 'change'] as const) await clearWaiting(db, T, appointmentId, k); };
  if (!a?.clientId) { await clearAll(); return []; }
  const cRef = db.doc(`${T}/clients/${a.clientId}`); const c0: any = (await cRef.get()).data(); if (!c0) { await clearAll(); return []; }
  const kept = a.status === 'cancelled' ? await keptDepositCents(db, T, appointmentId) : 0;
  const paid: any = (await paidRef(db, T, appointmentId).get()).data() || {};
  const parts = releasedParts({ ...a, id: appointmentId }, { rules, keptDepositCents: kept, owes: owesFor(c0, appointmentId), collected: { cancel: sumOf(paid.cancel), change: sumOf(paid.change) } });
  const out: ReleasedIssued[] = [];
  for (const k of ['cancel', 'change'] as const) if (!parts.some((p) => p.key === k)) await clearWaiting(db, T, appointmentId, k);
  for (const p of parts) {
    const near = await db.collection(`${T}/appointments`).where('startTime', '>=', iso(p.start - DAY)).where('startTime', '<', iso(p.end)).get();
    const fills = near.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).map((v: any) => ({ id: String(v.id), cents: fillCents(p, v), at: ms(v.checkedOutAt) || ms(v.completedAt) || 0, sale: v.checkoutSessionId || null }))
      .filter((f: any) => f.cents > 0).sort((x: any, y: any) => x.at - y.at || (x.id < y.id ? -1 : 1));
    if (!fills.length) { await clearWaiting(db, T, appointmentId, p.key); continue; }
    const got = await addCredits(db, tenantId, tenant, rules, p, fills, cRef);
    if (got.items.length) { out.push(...got.items); await afterAdded(db, tenantId, tenant, rules, p, got.items, got.tellCents, c0); }
  }
  return out;
}

/** In one step: the credits not yet given for this released time, on the client's account, with their ledger lines
 *  and records. Read again inside the step, so a second sale saved at the same moment never gives it twice. Each credit
 *  gets a fresh id (one taken back after a void stays on their account as it was). `tellCents`: what's more than the
 *  client was ever told about for this time (toldCents), so credit worked out again after a refund or a void, up to what
 *  they already heard about, is never emailed as new money. */
async function addCredits(db: any, tenantId: string, tenant: any, rules: ReleasedRules, p: ReleasedPart, fills: { id: string; cents: number; sale: string | null }[], cRef: any): Promise<{ items: ReleasedIssued[]; tellCents: number }> {
  const T = `tenants/${tenantId}`;
  const recRef = db.doc(`${T}/private/released_${safe(p.appointmentId)}_${p.key}`);
  const now = Date.now(); const at = iso(now); const expiresAt = releasedExpiry(rules, now);
  const when = visitWhen(iso(p.start), tenant) || 'your visit';
  return db.runTransaction(async (tx: any) => {
    const rs = await tx.get(recRef); const cs = await tx.get(cRef);
    const rec: any = rs.exists ? rs.data() || {} : {}; const c: any = cs.data() || {};
    if (!cs.exists || owesFor(c, p.appointmentId)) {
      if (Number(rec.waitingCents) > 0) tx.set(recRef, { waitingList: [], waitingCents: 0, waitingSince: null, updatedAt: at }, { merge: true });
      return { items: [], tellCents: 0 };
    }
    const counted: Record<string, number> = rec.fills && typeof rec.fills === 'object' ? rec.fills : {};
    const list: any[] = Array.isArray(c.storeCredits) ? c.storeCredits : [];
    // Never for a visit the desk chose not to give it for. When the business approves each one, what isn't approved yet
    // waits for the desk (Today), worked out again each time, so it always says what approving would give now.
    const declined: Record<string, any> = rec.declined && typeof rec.declined === 'object' ? rec.declined : {};
    const approved: Record<string, any> = rec.approved && typeof rec.approved === 'object' ? rec.approved : {};
    const due = newCredits(p, fills.filter((f) => !declined[f.id]), counted);
    const add = rules.approve ? due.filter((x) => approved[x.id]) : due; const wait = rules.approve ? due.filter((x) => !approved[x.id]) : [];
    const waitCents = wait.reduce((s2, x) => s2 + x.cents, 0);
    const waiting = { waitingList: wait.map((x) => ({ fillId: x.id, cents: x.cents })), waitingCents: waitCents, waitingSince: waitCents > 0 ? rec.waitingSince || at : null, clientName: String(c.name || '').slice(0, 80), whenLabel: when };
    if (!add.length) {
      if (waitCents > 0 || Number(rec.waitingCents) > 0) tx.set(recRef, { appointmentId: p.appointmentId, clientId: p.clientId, part: p.key, staffId: p.staffId, start: iso(p.start), end: iso(p.end), paidCents: p.paidCents, capCents: p.capCents,
        ...waiting, createdAt: rec.createdAt || at, updatedAt: at }, { merge: true });
      return { items: [], tellCents: 0 };
    }
    const idFor = (fillId: string) => { const base = `rt_${safe(p.appointmentId)}_${p.key}_${safe(fillId)}`; const re = new RegExp(`^${base}(_\\d+)?$`);
      const n = list.filter((y: any) => re.test(String(y?.id || ''))).length; return n ? `${base}_${n + 1}` : base; };
    const entries = add.map((x) => ({ id: idFor(x.id), tenantId, clientId: p.clientId, appointmentId: p.appointmentId,
      amountCents: x.cents, amount: x.cents / 100, type: 'courtesy', source: 'released_time', appliesTo: 'services',
      reason: `The time you gave back on ${when} was booked`, createdBy: 'system', expiresAt, createdAt: at,
      usedAt: null, usedOnAppointmentId: null, status: 'available', filledBy: x.id, filledBySale: fills.find((f) => f.id === x.id)?.sale || null }));
    const sum = entries.reduce((s, e) => s + e.amountCents, 0);
    tx.set(cRef, { storeCredits: [...list, ...entries], totalStoreCredit: r2((Number(c.totalStoreCredit) || 0) + sum / 100) }, { merge: true });
    const fillsAfter = { ...counted, ...Object.fromEntries(entries.map((e) => [e.filledBy, Math.max(0, Math.round(Number(counted[e.filledBy]) || 0)) + e.amountCents])) };
    const givenAfter = Object.values(fillsAfter).reduce((n: number, c2: any) => n + (Number(c2) || 0), 0); const told = Math.max(0, Math.round(Number(rec.toldCents) || 0));
    tx.set(recRef, { appointmentId: p.appointmentId, clientId: p.clientId, part: p.key, staffId: p.staffId, start: iso(p.start), end: iso(p.end), paidCents: p.paidCents, capCents: p.capCents,
      fills: fillsAfter, toldCents: Math.max(told, givenAfter), ...waiting,
      // (Back to what she was told about, a lowered credit is no longer anything to tell her.)
      loweredAt: givenAfter >= told ? null : rec.loweredAt || null, loweredWhy: givenAfter >= told ? null : rec.loweredWhy || null,
      credits: { ...(rec.credits || {}), ...Object.fromEntries(entries.map((e) => [e.id, { fillId: e.filledBy, cents: e.amountCents }])) }, createdAt: rec.createdAt || at, updatedAt: at });
    for (const e of entries) {
      tx.set(db.doc(`${T}/private/releasedFill_${safe(e.filledBy)}`), { items: { [e.id]: { record: recRef.id, clientId: p.clientId, appointmentId: p.appointmentId, part: p.key, cents: e.amountCents, at } } }, { merge: true });
      // Part of what they paid for the time coming back to them: on the returns side of the books.
      tx.set(db.doc(`${T}/transactions/credit_${e.id}`), { id: `credit_${e.id}`, tenantId, clientId: p.clientId, clientOrVendor: c.name || 'Client', appointmentId: p.appointmentId,
        date: at, type: 'expense', category: LINE_CATEGORY, taxBucket: 'refund', amount: e.amount, amountCents: e.amountCents, paymentMethod: 'Store credit', hasReceipt: false, creditId: e.id,
        description: `Service credit for rebooked time: ${when}`, notes: 'Time the client gave back late was booked and paid by another visit, so part of what they paid for it came back as a service credit.' });
    }
    return { items: entries.map((e) => ({ clientId: p.clientId, appointmentId: p.appointmentId, part: p.key, creditId: e.id, cents: e.amountCents })), tellCents: Math.max(0, givenAfter - told) };
  });
}

/** Once added: the record in the activity log, and the client's email in the business's own words, only for what's more
 *  than they were already told about (credit worked out again after a refund or a void is recorded, not emailed). */
async function afterAdded(db: any, tenantId: string, tenant: any, rules: ReleasedRules, p: ReleasedPart, got: ReleasedIssued[], tellCents: number, client: any) {
  const added = got.reduce((s, g) => s + g.cents, 0); const cents = Math.min(added, Math.max(0, Math.round(tellCents)));
  const when = visitWhen(iso(p.start), tenant) || '';
  try { const { logAuditAdmin } = await import('./audit');
    await logAuditAdmin(db, tenantId, cents > 0
      ? { action: 'credit.released_time', targetType: 'client', targetId: p.clientId, amount: cents / 100,
        summary: `${money(cents)} service credit for ${client.name || 'a client'}: the time they gave back${when ? ` on ${when}` : ''} was booked and paid.`, actor: { type: 'system', name: 'released-time credit' } }
      : { action: 'credit.released_time_again', targetType: 'client', targetId: p.clientId, amount: added / 100,
        summary: `${client.name || 'A client'}’s service credit for the time they gave back${when ? ` on ${when}` : ''} was worked out again after a refund or a void: ${money(added)} on their account.`, actor: { type: 'system', name: 'released-time credit' } });
  } catch { /* the credit is added either way */ }
  if (!(cents > 0)) return;
  const email = String(client.email || '').trim(); if (!email) return;
  try {
    const { resolveMessage } = await import('./message-policy');
    const expiresAt = releasedExpiry(rules, Date.now());
    const tokens = { client_first: String(client.name || '').trim().split(/\s+/)[0] || 'there', amount: money(cents), when, studio: String(tenant.name || '').trim(),
      ends_part: expiresAt ? ` It can be used until ${formatDay(expiresAt, tenantTimeZone(tenant))}.` : '' };
    const m = resolveMessage(tenant, 'released_credit', tokens, 'email'); if (!m.send || !m.body) return;
    const { sendNotification } = await import('./notify'); const { brandedEmailHtml } = await import('./email-template');
    const subject = m.subject || `A ${money(cents)} service credit`;
    await sendNotification(db, { tenantId, channel: 'email', to: email, kind: 'released_credit', tokens, wordingDone: true, subject,
      html: brandedEmailHtml({ studioName: String(tenant.name || ''), title: subject, bodyLines: m.body.split('\n').filter(Boolean) } as any),
      clientId: p.clientId, clientName: client.name || null, recipientType: 'client', recipientId: p.clientId, recipientName: client.name || null } as any);
  } catch (e) { console.error('[released-credit] email not sent (the credit is added)', e); }
}

/** A voided sale: the released-time credit its visits earned, or that its fees made possible, taken back while unused,
 *  so the time can earn it again. Credit already used stays used, still counts against the time's share, and is said.
 *  The ledger gets a line undoing what was taken back. Never throws. */
export async function revokeReleasedFor(db: any, tenantId: string, o: { visitIds?: string[]; feeAppointmentIds?: string[]; ref: string; why?: 'void' | 'refund' }): Promise<{ takenCents: number; usedCents: number; names: string[] }> {
  const T = `tenants/${tenantId}`; const res = { takenCents: 0, usedCents: 0, names: [] as string[] };
  try {
    // What to take back: the credit each visit of the sale earned, and every credit for time whose fee the sale paid.
    const items: { record: string; clientId: string; creditId: string; fillId: string }[] = [];
    for (const vid of (o.visitIds || []).map(String).filter(Boolean).slice(0, 20)) {
      const f: any = (await db.doc(`${T}/private/releasedFill_${safe(vid)}`).get()).data();
      for (const [creditId, x] of Object.entries<any>(f?.items || {})) if (x?.record && x.clientId && !x.done) items.push({ record: String(x.record), clientId: String(x.clientId), creditId, fillId: vid });
    }
    for (const aid of (o.feeAppointmentIds || []).map(String).filter(Boolean).slice(0, 20)) for (const part of ['cancel', 'change']) {
      const rid = `released_${safe(aid)}_${part}`; const r: any = (await db.doc(`${T}/private/${rid}`).get()).data();
      for (const [creditId, x] of Object.entries<any>(r?.credits || {})) if (x?.fillId && !x.done) items.push({ record: rid, clientId: String(r.clientId || ''), creditId, fillId: String(x.fillId) });
    }
    const seen = new Set<string>();
    for (const it of items) {
      if (!it.clientId || seen.has(it.creditId)) continue; seen.add(it.creditId);
      const cRef = db.doc(`${T}/clients/${it.clientId}`); const recRef = db.doc(`${T}/private/${it.record}`); const fillRef = db.doc(`${T}/private/releasedFill_${safe(it.fillId)}`);
      const lineRef = db.doc(`${T}/transactions/credit_${it.creditId}`); const backRef = db.doc(`${T}/transactions/void__credit_${safe(it.creditId)}`);
      const r = await db.runTransaction(async (tx: any) => {
        const cs = await tx.get(cRef); const rs = await tx.get(recRef); const fs = await tx.get(fillRef); const ls = await tx.get(lineRef); const bs = await tx.get(backRef);
        const c: any = cs.data() || {}; const list: any[] = Array.isArray(c.storeCredits) ? c.storeCredits : [];
        let taken = 0; let used = 0; const at = iso(Date.now());
        const next = list.map((x: any) => { if (!lineage(x, it.creditId)) return x;
          if ((!x.status || x.status === 'available') && !x.usedAt) { taken += Math.round((Number(x.amount) || 0) * 100); return { ...x, status: 'voided', voidedAt: at, voidedBy: o.ref, voidedWhy: o.why === 'refund' ? 'refund' : 'void' }; }
          // (Turned into a refund to their card, or on its way there: given, like credit used.)
          if (x.status === 'used') used += Math.round((Number(x.amount) || 0) * 100);
          else if (x.status === 'refunded' || x.status === 'refunding') used += Math.round(Number(x.status === 'refunded' ? x.refundedCents : x.refundingCents) || (Number(x.amount) || 0) * 100);
          return x; });
        if (cs.exists && taken) tx.set(cRef, { storeCredits: next, totalStoreCredit: Math.max(0, r2((Number(c.totalStoreCredit) || 0) - taken / 100)) }, { merge: true });
        // What was used still counts against the time's share; the rest can be earned again.
        if (rs.exists) { const rec: any = rs.data() || {}; const fills = { ...(rec.fills || {}) }; const credits = { ...(rec.credits || {}) };
          // (This credit's part of what the visit counted for comes off; what of it was used stays.)
          const was = Math.round(Number(credits[it.creditId]?.cents) || 0) || taken + used; const still = Math.max(0, Math.round(Number(fills[it.fillId]) || 0) - was + used);
          if (still > 0) fills[it.fillId] = still; else delete fills[it.fillId];
          if (used > 0) credits[it.creditId] = { ...(credits[it.creditId] || { fillId: it.fillId }), cents: used, done: true }; else delete credits[it.creditId];
          // Now less than she was told about: noted, and told an hour on if it stays that way (tellLoweredCredits).
          const given = Object.values(fills).reduce((n: number, c2: any) => n + (Number(c2) || 0), 0);
          const lowered = given < Math.round(Number(rec.toldCents) || 0) ? { loweredAt: rec.loweredAt || at, loweredWhy: o.why === 'refund' ? 'refund' : (rec.loweredWhy || 'void') } : {};
          tx.set(recRef, { ...rec, fills, credits, ...lowered, updatedAt: at }); }
        if (fs.exists) { const f: any = fs.data() || {}; const kept = { ...(f.items || {}) }; if (used > 0 && kept[it.creditId]) kept[it.creditId] = { ...kept[it.creditId], cents: used, done: true }; else delete kept[it.creditId]; tx.set(fillRef, { ...f, items: kept }); }
        // The books: a line undoing what was taken back, as every void does.
        if (ls.exists && taken && !bs.exists) { const l: any = ls.data() || {};
          tx.set(backRef, { id: backRef.id, tenantId, date: at, description: `VOID: ${l.description || 'Service credit for rebooked time'}`, clientOrVendor: l.clientOrVendor || null, clientId: l.clientId || null,
            type: 'income', context: 'Business', category: 'Void', taxBucket: 'refund', amount: taken / 100, amountCents: taken, paymentMethod: 'Store credit', voidOf: lineRef.id, voidType: 'expense',
            voidCategory: l.category || LINE_CATEGORY, voidTaxBucket: l.taxBucket || 'refund', notes: `Taken back: ${o.why === 'refund' ? 'the payment behind it was refunded' : 'the sale it came from was voided'} (${o.ref}).`, hasReceipt: false, creditId: it.creditId });
          tx.set(lineRef, { takenBackCents: taken, takenBackAt: at }, { merge: true }); }
        return { taken, used, name: String(c.name || 'A client') };
      });
      res.takenCents += r.taken; res.usedCents += r.used; if (r.taken || r.used) res.names.push(r.name);
    }
  } catch (e) { console.error('[released-credit] not taken back', e); }
  return res;
}

// ── WHEN THE DESK APPROVES EACH ONE (Policies, "How it’s added") ─────────────────────────────────────────────────────
// What waits is kept on the time's own record (tenants/{t}/private/released_{visit}_{part}: waitingList, waitingCents),
// which only the server reads; Today lists it for whoever sees every booking (api/released-credit).
export type ReleasedWaiting = { id: string; clientId: string; clientName: string; when: string; cents: number; since: string | null };
const REC = /^released_[A-Za-z0-9_-]{1,200}_(cancel|change)$/;

/** Every credit waiting for the desk, oldest first. */
export async function releasedWaiting(db: any, tenantId: string): Promise<ReleasedWaiting[]> {
  const snap = await db.collection(`tenants/${tenantId}/private`).where('waitingCents', '>', 0).limit(60).get();
  // The business stopped approving each one: what was waiting is given on its own now (worked out again), not listed.
  const tenant = (await db.doc(`tenants/${tenantId}`).get()).data() || {}; const rules = releasedRulesOf(tenant);
  // (Turned off altogether: no credit for rebooked time is given, so none waits.)
  if (!rules.on) return [];
  if (!rules.approve) {
    const visits: string[] = Array.from(new Set<string>((snap.docs || []).filter((d: any) => REC.test(d.id)).map((d: any) => String((d.data() || {}).appointmentId || '')).filter(Boolean))).slice(0, 10);
    for (const id of visits) { try { await settleOne(db, tenantId, tenant, rules, id); } catch { /* the next look */ } }
    return [];
  }
  return (snap.docs || []).filter((d: any) => REC.test(d.id)).map((d: any) => { const r: any = d.data() || {};
    return { id: d.id, clientId: String(r.clientId || ''), clientName: String(r.clientName || ''), when: String(r.whenLabel || ''), cents: Math.max(0, Math.round(Number(r.waitingCents) || 0)), since: r.waitingSince || null }; })
    .filter((x: ReleasedWaiting) => x.cents > 0 && x.clientId).sort((a: ReleasedWaiting, b: ReleasedWaiting) => (ms(a.since) || 0) - (ms(b.since) || 0)).slice(0, 40);
}

/** The desk gives it: what's waiting on this record is approved and added now, worked out again from what's paid now
 *  (a visit since voided or refunded gives less, or nothing), with the client's email. Returns what was added. */
export async function approveReleased(db: any, tenantId: string, recordId: string, by: { id?: string; name: string }): Promise<{ ok: boolean; cents?: number; error?: string }> {
  if (!REC.test(recordId)) return { ok: false, error: 'That credit isn’t there any more.' };
  const T = `tenants/${tenantId}`; const recRef = db.doc(`${T}/private/${recordId}`);
  const rec: any = (await recRef.get()).data() || null;
  const list: any[] = Array.isArray(rec?.waitingList) ? rec.waitingList : [];
  if (!rec?.appointmentId || !list.length) return { ok: false, error: 'Nothing is waiting here any more. It was given or turned down already.' };
  const at = new Date().toISOString();
  await recRef.set({ approved: Object.fromEntries(list.map((x: any) => [String(x.fillId), { by: String(by.name || 'The desk').slice(0, 80), at }])) }, { merge: true });
  const tenant = (await db.doc(T).get()).data() || {};
  const issued = await settleOne(db, tenantId, tenant, releasedRulesOf(tenant), String(rec.appointmentId));
  const cents = issued.filter((g) => g.part === rec.part).reduce((n, g) => n + g.cents, 0);
  try { const { logAuditAdmin } = await import('./audit');
    await logAuditAdmin(db, tenantId, { action: 'credit.released_time_approved', targetType: 'client', targetId: String(rec.clientId || ''), amount: cents / 100,
      summary: cents > 0 ? `${by.name || 'The desk'} gave ${rec.clientName || 'a client'} a ${money(cents)} service credit for the time they gave back${rec.whenLabel ? ` on ${rec.whenLabel}` : ''}.`
        : `${by.name || 'The desk'} approved ${rec.clientName || 'a client'}’s service credit, but nothing was left to give: what booked the time was voided or refunded.`, actor: { type: 'user', id: by.id, name: by.name || 'The desk' } });
  } catch { /* given either way */ }
  return { ok: true, cents };
}

/** The desk doesn't give it: what's waiting on this record is turned down for those visits, and never offered again. */
export async function declineReleased(db: any, tenantId: string, recordId: string, by: { id?: string; name: string }): Promise<{ ok: boolean; cents?: number; error?: string }> {
  if (!REC.test(recordId)) return { ok: false, error: 'That credit isn’t there any more.' };
  const recRef = db.doc(`tenants/${tenantId}/private/${recordId}`); const at = new Date().toISOString();
  const out = await db.runTransaction(async (tx: any) => {
    const rec: any = (await tx.get(recRef)).data() || null; const list: any[] = Array.isArray(rec?.waitingList) ? rec.waitingList : [];
    if (!rec || !list.length) return { cents: 0, rec };
    tx.set(recRef, { declined: Object.fromEntries(list.map((x: any) => [String(x.fillId), { by: String(by.name || 'The desk').slice(0, 80), at, cents: Math.round(Number(x.cents) || 0) }])),
      waitingList: [], waitingCents: 0, waitingSince: null, updatedAt: at }, { merge: true });
    return { cents: list.reduce((n: number, x: any) => n + Math.round(Number(x.cents) || 0), 0), rec };
  });
  if (out.cents > 0) { try { const { logAuditAdmin } = await import('./audit');
    await logAuditAdmin(db, tenantId, { action: 'credit.released_time_declined', targetType: 'client', targetId: String(out.rec?.clientId || ''), amount: out.cents / 100,
      summary: `${by.name || 'The desk'} chose not to give ${out.rec?.clientName || 'a client'} a ${money(out.cents)} service credit for the time they gave back${out.rec?.whenLabel ? ` on ${out.rec.whenLabel}` : ''}.`, actor: { type: 'user', id: by.id, name: by.name || 'The desk' } });
  } catch { /* turned down either way */ } }
  return { ok: true, cents: out.cents };
}

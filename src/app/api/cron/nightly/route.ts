// src/app/api/cron/nightly/route.ts
//
// Nightly bank sync — runs the same engine as the "Sync now" button for
// every tenant with a connected bank, so learned rules auto-book overnight
// and the review inbox is already populated when the owner opens the app.
//
// Vercel setup:
//   1. vercel.json →  { "crons": [{ "path": "/api/cron/nightly",
//                                   "schedule": "0 7 * * *" }] }
//      (07:00 UTC ≈ 2–3am Eastern)
//   2. Env var CRON_SECRET — Vercel automatically sends it as
//      "Authorization: Bearer <CRON_SECRET>" on cron invocations.
//      Requests without it are rejected, so nobody can trigger a sync
//      storm from outside.

import { automationOn, noteAutomation } from '@/lib/automation-switches';
import { applyAllOpenCredits } from '@/lib/rent-credits';
import { grantLeasePerks } from '@/lib/lease-perks';
import { nextTermEnd } from '@/lib/lease-builder';
import { creditLabel } from '@/lib/rent-payment-plan';
import { isRentCredit } from '@/lib/booth-rental-types';
import { recordCronRun } from '@/lib/cron-heartbeat';
import { refuseCron } from '@/lib/cron-auth';
import { linkOrigin } from '@/lib/app-origin';
import { mintRenterLink, clearOldPortalTokens } from '@/lib/renter-link';
import { moveLegacyCosts } from '@/lib/renter-service-costs';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { syncTenantBankFeed, listBankFeedTenants } from '@/lib/plaid-sync';
import { moduleEnabled } from '@/lib/modules';
import { generateBillInstances } from '@/lib/bills-recurrence';
import { joinBills } from '@/lib/bills-join';
import { movePersonalLines } from '@/lib/personal-lines';
import { recomputeFloor } from '@/lib/hourly-floor-server';
import { applyDue } from '@/lib/what-if-server';
import { logAuditAdmin } from '@/lib/audit';
import { runReminderSweep } from '@/lib/reminders';
import { brandedEmailHtml } from '@/lib/email-template';
import { buildRentInvoice, leasesToInvoice, invoiceKey, billDocId, monthAlreadyBilled } from '@/lib/rent-invoices';
import { resolveCollectionsPolicy, dunningStepsDue, daysLate } from '@/lib/collections-policy';
import { resolveLeavePolicy, leaveCovering, rentUnderLeave, leavesDueToEnd, addDays, SUBLET_CLEAR_FIELDS, leaveForLease } from '@/lib/leave-policy';
import { ticketAcknowledged, respondByFor } from '@/lib/maintenance';
import { staffMirrorFields, mirrorDiffers } from '@/lib/renter-identity';
import { sweepNoShows } from '@/lib/no-show';
import { todayIn, tenantTimeZone } from '@/lib/tenant-time';
import { remindRenterTaxes } from '@/lib/renter-taxes-server';
import { remindOwnerTaxes } from '@/lib/owner-taxes-server';
import { sweepExpiredRequests, sweepPendingRequestNudge, sweepUnpaidAccepted } from '@/lib/retail-sweeps';
import { onTeam } from '@/lib/team-member';
import { renterBusinessCard } from '@/lib/space-stripe';

export const maxDuration = 300; // allow up to 5 min on Vercel Pro


// Branded rent emails ride the same Resend + RESEND_FROM address the rest of
// the app's mail uses — tenant name as display name, fail-soft everywhere.
/**
 * Rent mail goes through sendNotification like every other message. It used
 * to POST straight to Resend from here, so it never appeared in the delivery
 * log, was never tracked to delivered/opened, and could not be switched or
 * reworded in message settings. The kind names already existed in the
 * catalogue; the sends simply bypassed them.
 */
async function sendRentEmail(opts: {
  db: any; tenantId: string; to: string; fromName: string; subject: string; html: string;
  kind: string; recipientId?: string | null; recipientName?: string | null;
}): Promise<boolean> {
  if (!opts.to) return false;
  try {
    const { sendNotification } = await import('@/lib/notify');
    const r = await sendNotification(opts.db, {
      tenantId: opts.tenantId, channel: 'email', to: opts.to,
      subject: opts.subject, html: opts.html, kind: opts.kind,
      recipientType: 'renter',
      recipientId: opts.recipientId || null,
      recipientName: opts.recipientName || null,
    });
    return r.ok;
  } catch {
    return false;
  }
}

// A renter's personal portal link: a fresh one for each message, working for 30 days (lib/renter-link).
async function renterPortalLink(db: any, tenantId: string, renterId: string, r: any): Promise<string | null> {
  try {
    const base = linkOrigin(((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {});
    if (!base) return null;
    return await mintRenterLink(db, tenantId, renterId, base, { renter: r });
  } catch { return null; }
}


// ── Lease-window stamp ───────────────────────────────────────────────────────
// A money-free copy of what a renter's lease actually holds — days, times,
// station, turnover — kept on their STAFF doc so the availability engine can
// enforce it at read time. It has to live there because the PUBLIC booking page
// reads staff but must never read leases: leases carry rent.
//
// Duplicated (not imported) in /api/portal/renter, which stamps the same shape
// when a renter opens their portal or saves hours. A route is an endpoint, not
// a module; this nightly pass is the safety net that catches the case nobody is
// around for — the owner edits a lease and the renter never opens the portal.
const DEFAULT_TURNOVER_MINUTES = 15;

function leaseWindowStamp(lease: any, boothBufferMinutes: any, tenant: any): any {
  if (!lease) return null;
  const slot = lease.scheduleSlot;
  const days = Array.isArray(slot?.days) && slot.days.length > 0
    ? slot.days.map((d: any) => Number(d)).filter((n: number) => n >= 0 && n <= 6)
    : null;
  const raw = boothBufferMinutes ?? tenant?.boothTurnoverMinutes ?? DEFAULT_TURNOVER_MINUTES;
  const turnoverMinutes = Math.max(0, Math.min(120, Number(raw) || 0));
  return {
    days,
    startTime: slot?.startTime || '',
    endTime: slot?.endTime || '',
    boothId: lease.boothId || null,
    turnoverMinutes,
  };
}

/** True when the stored stamp already says exactly this — skip a pointless write. */
function sameLeaseWindow(a: any, b: any): boolean {
  if (!a || !b) return (!a && !b);
  return JSON.stringify(a) === JSON.stringify(b);
}

const AUTOCOLLECT_FIXED_FROM = '2026-10-03';   // first due date the one autopay collected auto-collect leases

export async function GET(req: NextRequest) {
  // ── Auth: only Vercel Cron (or someone holding the secret) may run this. No secret set: nobody may. ──
  const refused = refuseCron(req); if (refused) return refused;
  void recordCronRun('nightly');   // HQ → System: "did it run?"
  // v70 — Plaid being unconfigured no longer aborts the whole run: bank
  // sync is skipped, but bill scheduling below still runs for everyone.
  const plaidConfigured = !!(process.env.PLAID_CLIENT_ID && process.env.PLAID_SECRET);

  const db = getAdminDb();
  const tenants = plaidConfigured ? await listBankFeedTenants(db) : [];
  const results: Record<string, any> = {};
  let totals = { pulled: 0, matched: 0, autoBooked: 0, needsReview: 0 };
  if (!plaidConfigured) results['bank-sync'] = { skipped: 'Plaid not configured' };

  for (const tenantId of tenants) {
    try {
      // Bank feeds are part of Automated bookkeeping: while it isn't part of the plan, nothing new is pulled in (lib/tool-lock).
      if (!moduleEnabled((await db.doc(`tenants/${tenantId}`).get()).data() || {}, 'money')) { results[tenantId] = { skipped: 'Automated bookkeeping is off' }; continue; }
      const r = await syncTenantBankFeed(db, tenantId);
      results[tenantId] = r;
      totals = {
        pulled: totals.pulled + r.pulled,
        matched: totals.matched + r.matched,
        autoBooked: totals.autoBooked + r.autoBooked,
        needsReview: totals.needsReview + r.needsReview,
      };
      // Stamp the tenant so the UI can show "last synced overnight"
      await db.doc(`tenants/${tenantId}`).set(
        { bankFeed: { lastAutoSyncAt: new Date().toISOString(), lastAutoSyncResult: r } },
        { merge: true },
      );
    } catch (e: any) {
      // One tenant's failure must never block the rest
      results[tenantId] = { error: String(e?.message || e).slice(0, 200) };
    }
  }

  // ── Private details off the public business record ──────────────────────
  // Personal details that once sat on the business record (the owner's mobile, the ship-from address, the guest Wi-Fi,
  // the invite code, HQ's pause note) move to the business's private place (lib/tenant-private). The list is only a
  // first look: each move reads the record fresh. Runs until none are left.
  let privateMoved = 0;
  {
    const { movePrivateFields } = await import('@/lib/tenant-private');
    const { stripPrivate } = await import('@/lib/tenant-private-fields');
    const hasAddonGranter = (t: any) => Object.values(t?.addons || {}).some((a: any) => a && typeof a === 'object' && 'grantedBy' in a);
    for (const tDoc of (await db.collection('tenants').get()).docs) {
      const td: any = tDoc.data() || {};
      if (JSON.stringify(stripPrivate(td)) === JSON.stringify(td) && !hasAddonGranter(td)) continue;
      try { if (await movePrivateFields(db, tDoc.id)) privateMoved++; } catch (e) { console.error('[nightly] private fields', tDoc.id, e); }
    }
  }
  results.privateMoved = privateMoved;

  // ── Renter client back-tag — one pass per tenant, then never again ───────
  // Before ownership existed, every client a renter brought in was written
  // into the studio's book. This hands them back: a client whose bookings
  // are ALL renter bookings through ONE renter is that renter's client.
  // Anyone with mixed history stays with the studio — the only honest call
  // when the record can't say. Stamped on the tenant so it runs once.
  let clientsBacktagged = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try {
      const td = tDoc.data() as any;
      if (td.renterClientsBacktaggedAt) continue;
      const [apSnap, stSnap] = await Promise.all([
        db.collection(`tenants/${tDoc.id}/appointments`).where('isRenterBooking', '==', true).get(),
        db.collection(`tenants/${tDoc.id}/staff`).get(),
      ]);
      const renterIdByStaff = new Map<string, string>();
      for (const d of stSnap.docs) { const x = d.data() as any; if (x.isRenter && x.renterId) renterIdByStaff.set(d.id, String(x.renterId)); }
      // clientId → set of renter provider staffIds seen
      const byClient = new Map<string, Set<string>>();
      for (const d of apSnap.docs) {
        const a = d.data() as any;
        if (!a.clientId || !a.renterProviderId) continue;
        const set = byClient.get(a.clientId) || new Set<string>();
        set.add(String(a.renterProviderId));
        byClient.set(a.clientId, set);
      }
      for (const [clientId, providers] of byClient) {
        if (providers.size !== 1) continue;
        const staffId = [...providers][0];
        const renterId = renterIdByStaff.get(staffId);
        if (!renterId) continue;
        const cRef = db.doc(`tenants/${tDoc.id}/clients/${clientId}`);
        const cSnap = await cRef.get();
        if (!cSnap.exists) continue;
        const c = cSnap.data() as any;
        if (c.ownerRenterId) continue;
        // Any studio (non-renter) appointment for this client keeps them with the studio.
        const studioAp = await db.collection(`tenants/${tDoc.id}/appointments`).where('clientId', '==', clientId).limit(25).get();
        if (studioAp.docs.some((d) => !(d.data() as any).isRenterBooking)) continue;
        await cRef.set({ ownerRenterId: renterId, ownerStaffId: staffId, ownerAssignedAt: new Date().toISOString(), ownerAssignedBy: 'backtag' }, { merge: true });
        clientsBacktagged++;
      }
      await tDoc.ref.set({ renterClientsBacktaggedAt: new Date().toISOString() }, { merge: true });
    } catch (e) { console.error('[cron/nightly] client backtag', tDoc.id, e); }
  }
  results.clientsBacktagged = clientsBacktagged;

  // ── Renter identity back-fill — one pass per tenant, then never again ────
  // Name, photo, bio and contact live on the renter doc; the booking page
  // reads the PROVIDER doc. Every renter created before those two were kept
  // in step has a provider record carrying whatever was true the day it was
  // made. This walks them once. Nothing is invented: only fields the renter
  // record actually has are copied, and a provider already matching is
  // skipped, so a renter who has since set their own photo or bio from the
  // portal is left exactly as they are.
  let identitiesSynced = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try {
      if ((tDoc.data() as any).renterIdentityBackfilledAt) continue;
      const [stSnap, rSnap] = await Promise.all([
        db.collection(`tenants/${tDoc.id}/staff`).where('isRenter', '==', true).get(),
        db.collection(`tenants/${tDoc.id}/renters`).get(),
      ]);
      const renters = new Map(rSnap.docs.map((d) => [d.id, { id: d.id, ...(d.data() as any) }]));
      for (const d of stSnap.docs) {
        const st = d.data() as any;
        const r: any = st.renterId ? renters.get(String(st.renterId)) : null;
        if (!r) continue;
        const mirror = staffMirrorFields(r);
        if (Object.keys(mirror).length === 0 || !mirrorDiffers(mirror, st)) continue;
        await d.ref.set(mirror, { merge: true });
        identitiesSynced++;
      }
      await tDoc.ref.set({ renterIdentityBackfilledAt: new Date().toISOString() }, { merge: true });
    } catch (e) { console.error('[cron/nightly] renter identity backfill', tDoc.id, e); }
  }
  results.identitiesSynced = identitiesSynced;

  // ── Scheduled rent changes — a signed renewal whose start date has come ─
  // The renter signed the new rent weeks ago; the lease waited. Today the
  // number moves, once, with the old one kept beside it. Runs BEFORE
  // invoicing so the first invoice on or after the start date is at the new
  // rate — no "we'll fix it next month".
  let rentChangesApplied = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try {
      const today = todayIn(tenantTimeZone(tDoc.data() as any));
      const snap = await db.collection(`tenants/${tDoc.id}/leases`).where('scheduledRent.from', '<=', today).get();
      for (const d of snap.docs) {
        const l = d.data() as any;
        const sr = l.scheduledRent;
        if (!sr || !Number.isFinite(Number(sr.cents)) || Number(sr.cents) <= 0) continue;
        await d.ref.set({
          rentAmountCents: Math.round(Number(sr.cents)), previousRentAmountCents: Number(l.rentAmountCents) || 0,
          rentChangedAt: new Date().toISOString(), rentChangedFromDocumentId: sr.documentId || null, scheduledRent: null,
        }, { merge: true });
        await logAuditAdmin(db, tDoc.id, {
          action: 'lease.rent_changed', targetType: 'lease', targetId: d.id,
          summary: `Rent moved to ${(Number(sr.cents) / 100).toFixed(2)} per the signed renewal (from ${sr.from})`,
          actor: { type: 'system', name: 'renewal-scheduler' },
        });
        rentChangesApplied++;
      }
    } catch (e) { console.error('[cron/nightly] scheduled rent', tDoc.id, e); }
  }
  results.rentChangesApplied = rentChangesApplied;

  // ── Rent invoices — one per lease per due day, made for the owner ────────
  // The late sweep below, the due reminder, the planner and the renter portal
  // all read rentInvoices; until now nothing wrote it, so none of them ever
  // had anything to act on. Runs first so today's invoices exist before the
  // sweep judges them. Idempotent on leaseId+dueDate. Starts clean: no
  // back-fill of months that were never invoiced.
  let rentInvoiced = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try {
      const tenantData = tDoc.data() as any;
      const today = todayIn(tenantTimeZone(tenantData));
      const leasesSnap = await db.collection(`tenants/${tDoc.id}/leases`).where('status', '==', 'active').get();
      if (leasesSnap.empty) continue;
      const leases = leasesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
      const existingSnap = await db.collection(`tenants/${tDoc.id}/rentInvoices`).where('dueDate', '==', today).get();
      const existing = new Set(existingSnap.docs.map((d) => invoiceKey(String((d.data() as any).leaseId || ''), today)));
      const dueAll = leasesToInvoice(leases, today, existing);
      // A month already billed on another day isn't billed again (the same guard as the catch-up, lib/rent-invoices).
      const due: any[] = [];
      for (const l of dueAll) {
        if ((l.frequency || 'monthly') === 'monthly') {
          const bills = (await db.collection(`tenants/${tDoc.id}/rentInvoices`).where('leaseId', '==', l.id).get()).docs.map((d) => d.data());
          if (monthAlreadyBilled(l, today, bills)) continue;
        }
        due.push(l);
      }
      if (due.length === 0) continue;

      // Approved leave changes what is invoiced — paused, reduced, or full —
      // and only APPROVED leave: a request still waiting on the owner is
      // invoiced as normal, so a slow reply never silently costs the shop.
      const leavePolicy = resolveLeavePolicy(tenantData);
      const leavesSnap = await db.collection(`tenants/${tDoc.id}/renterLeaves`).where('status', '==', 'approved').get();
      const leaves = leavesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));

      const nowIso = new Date().toISOString();
      const names: string[] = []; let made = 0;
      const tellDue: { rd: any; inv: any; creditApplied: number; renterId: string }[] = [];
      for (const lease of due) {
        const leave = leaveCovering(leaves, lease.id, today);
        // Their own lease's time-away terms where it states them (lib/leave-policy leaveForLease).
        const myLeave = leaveForLease(leavePolicy, lease);
        const treat = rentUnderLeave(leave, Number(lease.rentAmountCents) || 0, myLeave);
        if (treat === null) {
          // Paused: no invoice. Count the day toward the lease extension.
          await db.doc(`tenants/${tDoc.id}/renterLeaves/${leave!.id}`).set({ pausedDays: (Number(leave!.pausedDays) || 0) + 1, lastPausedDue: today }, { merge: true });
          continue;
        }
        if (leave?.treatment === 'bank') {
          await db.doc(`tenants/${tDoc.id}/renterLeaves/${leave.id}`).set({ bankedDays: (Number(leave.bankedDays) || 0) + myLeave.bankDaysPerWeek, lastBankedDue: today }, { merge: true });
        }
        // One bill per write, with the credits it uses: a bill that already exists (another run made it a moment ago)
        // leaves that lease alone and never holds up anyone else's.
        const batch = db.batch();
        const [renterSnap, boothSnap] = await Promise.all([
          db.doc(`tenants/${tDoc.id}/renters/${lease.renterId}`).get(),
          db.doc(`tenants/${tDoc.id}/booths/${lease.boothId}`).get(),
        ]);
        // The bill's own id for the day (lib/rent-invoices), created, never overwritten.
        const ref = db.doc(`tenants/${tDoc.id}/rentInvoices/${billDocId(lease.id, today)}`);
        const inv = buildRentInvoice({
          id: ref.id, lease: { ...lease, rentAmountCents: treat.amountCents }, renter: renterSnap.data(), booth: boothSnap.data(),
          dueDate: today, source: 'nightly', nowIso,
        });
        if (leave) (inv as any).leaveId = leave.id, (inv as any).leaveNote = treat.label;

        // ── CREDITS COME OFF THE BILL ────────────────────────────────────
        // An abatement, a leave credit or sublet income was posted to the
        // renter's ledger and then… sat there. The invoice was still for full
        // rent, and the renter had to notice and ask. Now every unapplied
        // credit is drawn down, oldest first, against this invoice — the
        // invoice records what it was before and how much credit paid it.
        let creditApplied = 0;
        const creditLines: string[] = [];
        try {
          const credSnap = await db.collection(`tenants/${tDoc.id}/rentLedger`).where('renterId', '==', lease.renterId).get();
          const creds = credSnap.docs.map((d) => ({ ref: d.ref, ...(d.data() as any) }))
            .filter((c: any) => isRentCredit(c))
            .map((c: any) => ({ ...c, remaining: Math.abs(Number(c.amountCents) || 0) - (Number(c.appliedCents) || 0) }))
            .filter((c: any) => c.remaining > 0)
            .sort((a: any, b: any) => String(a.date || a.createdAt || '').localeCompare(String(b.date || b.createdAt || '')));
          let due = inv.amountCents;
          for (const c of creds) {
            if (due <= 0) break;
            const take = Math.min(c.remaining, due);
            due -= take; creditApplied += take;
            batch.set(c.ref, { appliedCents: (Number(c.appliedCents) || 0) + take, lastAppliedInvoiceId: ref.id, lastAppliedAt: nowIso }, { merge: true });
            creditLines.push(`${creditLabel(String(c.type))} $${(take / 100).toFixed(2)}`);
          }
          if (creditApplied > 0) {
            (inv as any).grossCents = inv.amountCents;
            (inv as any).creditAppliedCents = creditApplied;
            (inv as any).creditNote = creditLines.join(', ');
            inv.amountCents = Math.max(0, inv.amountCents - creditApplied);
            if (inv.amountCents === 0) { (inv as any).status = 'paid'; (inv as any).paidAt = nowIso; (inv as any).paidVia = 'credit'; }
            try {
              const aRef = db.collection(`tenants/${tDoc.id}/renterAlerts`).doc();
              batch.set(aRef, { id: aRef.id, renterId: lease.renterId, kind: 'credit_applied', tab: 'rent', tone: 'green', at: nowIso,
                text: inv.amountCents === 0 ? `Your rent due ${today} has been fully covered by your credits ($${(creditApplied / 100).toFixed(2)}). There is nothing to pay.` : `$${(creditApplied / 100).toFixed(2)} of credit has been applied to your rent due ${today}. $${(inv.amountCents / 100).toFixed(2)} remains to be paid.` });
            } catch { /* alert is best-effort */ }
          }
        } catch (e) { console.error('[cron/nightly] credit application', tDoc.id, lease.renterId, e); }

        batch.create(ref, inv);
        // Already made by another run: nothing to add. Anything else is tried once more, then logged (the catch-up later in
        // this run fills in a bill that still isn't there).
        let saved = false;
        for (let attempt = 0; attempt < 2 && !saved; attempt++) {
          try { await batch.commit(); saved = true; }
          catch (e: any) {
            if (Number(e?.code) === 6 || /already exists/i.test(String(e?.message || ''))) break;
            if (attempt === 1) console.error('[cron/nightly] could not save rent bill', tDoc.id, lease.id, e?.message);
          }
        }
        if (!saved) continue;
        if (names.length < 3) names.push(inv.renterName);
        rentInvoiced++; made++;

        // Tell the renter it's due today, once the bill is saved (below). Autopay renters with a card the business can
        // charge are told there's nothing to do; everyone else gets their own sign-in link to pay. Switchable and
        // rewordable in message settings as 'rent_invoiced'.
        const rd = renterSnap.data() as any;
        if (rd && String(rd.email || '').includes('@')) tellDue.push({ rd, inv: { ...inv }, creditApplied, renterId: String(lease.renterId) });
      }
      if (made === 0) continue;
      const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
      await nRef.set({
        id: nRef.id, type: 'rent_invoiced', read: false, createdAt: nowIso, link: '/rent',
        message: made === 1
          ? `Rent has been invoiced for ${names[0]} and is due today.`
          : `Rent has been invoiced for ${made} renters (${names.join(', ')}${made > 3 ? ', …' : ''}) and is due today.`,
      });
      for (const t of tellDue) {
        try {
          const { sendNotification } = await import('@/lib/notify');
          const { spacePayAccount } = await import('@/lib/space-stripe');
          const { rd, inv, creditApplied } = t;
          const first = String(rd.firstName || '').trim() || 'there';
          const amount = creditApplied > 0
            ? (inv.amountCents === 0 ? `$0.00 (your $${(creditApplied / 100).toFixed(2)} credit covered it)` : `$${(inv.amountCents / 100).toFixed(2)} after $${(creditApplied / 100).toFixed(2)} credit`)
            : `$${(inv.amountCents / 100).toFixed(2)}`;
          const onAutopay = rd.autopayEnabled === true && !!renterBusinessCard(rd, spacePayAccount(tenantData));
          const payUrl = onAutopay ? '' : ((await renterPortalLink(db, tDoc.id, t.renterId, rd).catch(() => null)) || `${linkOrigin(tenantData)}/rent/${tDoc.id}`);
          const studio = String(tenantData.name || tenantData.businessName || '').trim() || 'The business';
          await sendNotification(db, {
            tenantId: tDoc.id, channel: 'email', to: rd.email,
            subject: `Your rent of ${amount} is due today`,
            html: brandedEmailHtml({ studioName: studio, title: 'Your rent is due today', bodyLines: [
              `Hi ${first},`,
              `This is a friendly reminder that your rent of ${amount} for ${inv.boothName} is due today.`,
              onAutopay
                ? 'You’re on autopay, so there’s nothing you need to do. We’ll send you a receipt once the payment goes through.'
                : 'You can pay securely from your portal with the button below, or in person. Thank you.',
              `Kind regards, ${studio}`,
            ], ...(onAutopay ? {} : { cta: { label: 'Pay now', url: payUrl } }), footerNote: `Sent by ${studio}.` }),
            kind: 'rent_invoiced', recipientType: 'renter', recipientId: t.renterId, recipientName: inv.renterName,
            tokens: { renter_first: first, amount, when: today, link: payUrl, studio },
          });
        } catch { /* the bill stands */ }
      }
      await logAuditAdmin(db, tDoc.id, {
        action: 'rent.invoice', targetType: 'rentInvoice',
        summary: `Invoiced ${made} lease${made === 1 ? '' : 's'} for ${today}`,
        actor: { type: 'system', name: 'rent-invoicer' },
      });
    } catch (e) { console.error('[cron/nightly] rent invoicing', tDoc.id, e); }
  }
  results.rentInvoiced = rentInvoiced;

  // ── Credits onto bills already open ──────────────────────────────────
  // A credit posted after a bill went out (a closure credit, money paid ahead, gift cards they took, their shop sales)
  // comes off that open bill tonight instead of waiting for the next one (lib/rent-credits), before the late sweep
  // judges it. Its own loop, so one business's trouble here never stops another's bills.
  // Perks a lease from the builder promises are posted first, on the day they're due (lib/lease-perks), so they come
  // off open bills in the same step.
  let rentCreditsAppliedCents = 0; let perksGiven = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try { perksGiven += (await grantLeasePerks(db, tDoc.id, todayIn(tenantTimeZone(tDoc.data() || {})))).given; }
    catch (e) { console.error('[cron/nightly] lease perks', tDoc.id, e); }
    try { rentCreditsAppliedCents += (await applyAllOpenCredits(db, tDoc.id)).appliedCents; }
    catch (e) { console.error('[cron/nightly] open-bill credits', tDoc.id, e); }
  }
  results.rentCreditsAppliedCents = rentCreditsAppliedCents; results.leasePerksGiven = perksGiven;

  // ── Renters' estimated tax reminders ─────────────────────────────────────
  // The week before each of the year's four dates, an email to renters who asked for one on their Taxes to set aside
  // page, once per date (lib/renter-taxes-server). Its own loop, so one business's trouble never stops another's.
  // The owner's too (lib/owner-taxes-server): an email to their own address, if they asked.
  let renterTaxEmails = 0, ownerTaxEmails = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try { renterTaxEmails += await remindRenterTaxes(db, tDoc.id, tDoc.data() || {}); }
    catch (e) { console.error('[cron/nightly] renter tax reminders', tDoc.id, e); }
    try { ownerTaxEmails += await remindOwnerTaxes(db, tDoc.id, tDoc.data() || {}); }
    catch (e) { console.error('[cron/nightly] owner tax reminders', tDoc.id, e); }
  }
  results.renterTaxEmails = renterTaxEmails; results.ownerTaxEmails = ownerTaxEmails;

  // ── Leave lifecycle — bring people home on the day they said ────────────
  // Runs AFTER invoicing so a leave's last day is still honoured by the run
  // that closes it. The direction matters: this restores normal rent rather
  // than suspending it, which is why it is the one automation here that
  // defaults on. A shop that turns autoEnd off gets a decision raised
  // instead — never silence, because a leave nobody closes invoices nothing
  // forever and that is how a chair sits empty and unbilled for a year.
  let leavesEnded = 0, returnsDue = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try {
      const tenantData = tDoc.data() as any;
      const today = todayIn(tenantTimeZone(tenantData));
      const lp = resolveLeavePolicy(tenantData);
      const snap = await db.collection(`tenants/${tDoc.id}/renterLeaves`).where('status', '==', 'approved').get();
      const openLeaves = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
      const overdue = leavesDueToEnd(openLeaves, today);
      if (overdue.length === 0) continue;
      const nowIso = new Date().toISOString();

      for (const leave of overdue) {
        if (!lp.autoEnd) {
          if (leave.returnDueNotifiedAt) continue;
          await db.doc(`tenants/${tDoc.id}/renterLeaves/${leave.id}`).set({ returnDueNotifiedAt: nowIso }, { merge: true });
          const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
          await nRef.set({
            id: nRef.id, type: 'renter_leave', read: false, createdAt: nowIso, link: '/rent',
            message: `Action needed: ${leave.renterName || 'A renter'} was due back from leave on ${leave.endDate}. Please end their leave to return their rent to normal.`,
          });
          returnsDue++;
          continue;
        }

        const leaseRef = db.doc(`tenants/${tDoc.id}/leases/${leave.leaseId}`);
        const leaseSnap = await leaseRef.get();
        const lease = (leaseSnap.data() as any) || {};

        // A paused leave owes the renter the days it took. The lease end date
        // moves out by exactly the number of due days that raised no invoice
        // — a counted fact, not an estimate from the calendar.
        const pausedDays = Number(leave.pausedDays) || 0;
        const leasePatch: Record<string, any> = { status: 'active', leaveId: null, leaveEndedAt: nowIso };
        if (leave.treatment === 'pause' && pausedDays > 0 && typeof lease.endDate === 'string' && lease.endDate) {
          leasePatch.endDate = addDays(lease.endDate, pausedDays);
          leasePatch.endDateExtendedByLeaveDays = (Number(lease.endDateExtendedByLeaveDays) || 0) + pausedDays;
        }
        if (leaseSnap.exists) await leaseRef.set(leasePatch, { merge: true });

        // The sublet window closes with the leave. It is a date range, so it
        // has already stopped selling on its own — this only tidies the booth
        // so the next sublet starts from a clean field.
        if (leave.treatment === 'sublet' && lease.boothId) {
          await db.doc(`tenants/${tDoc.id}/booths/${lease.boothId}`).set(SUBLET_CLEAR_FIELDS, { merge: true }).catch(() => null);
        }

        await db.doc(`tenants/${tDoc.id}/renterLeaves/${leave.id}`).set({
          status: 'ended', endedAt: nowIso, endedBy: 'system',
          leaseExtendedDays: leave.treatment === 'pause' ? pausedDays : 0,
        }, { merge: true });
        await db.doc(`tenants/${tDoc.id}/renters/${leave.renterId}`).set({ status: 'active', leaveId: null }, { merge: true });

        const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
        await nRef.set({
          id: nRef.id, type: 'renter_leave', read: false, createdAt: nowIso, link: '/rent',
          message: `${leave.renterName || 'A renter'} is back from leave, and their rent has returned to normal${leasePatch.endDate ? `. Their lease now ends on ${leasePatch.endDate}` : ''}.`,
        });
        await logAuditAdmin(db, tDoc.id, {
          action: 'renter.leave_ended', targetType: 'renterLeave', targetId: leave.id,
          summary: `Leave ended on schedule (${leave.startDate} to ${leave.endDate})${pausedDays > 0 ? `, lease extended ${pausedDays} day${pausedDays === 1 ? '' : 's'}` : ''}`,
          actor: { type: 'system', name: 'leave-sweeper' },
        });
        // Tell them, in the same voice everything else uses. A renter whose
        // rent silently restarts finds out from an invoice; that is how a
        // return becomes an argument.
        try {
          const rSnap = await db.doc(`tenants/${tDoc.id}/renters/${leave.renterId}`).get();
          const renter = (rSnap.data() as any) || {};
          const to = String(renter.email || '').trim();
          if (to.includes('@')) {
            const { sendNotification } = await import('@/lib/notify');
            const studio = String(tenantData.name || tenantData.businessName || '').trim() || 'The studio';
            const banked = Math.max(0, (Number(leave.bankedDays) || 0) - (Number(leave.redeemedDays) || 0));
            const lines = [
              `Hi ${String(renter.firstName || '').trim() || 'there'},`,
              `Welcome back. Your time away ended on ${leave.endDate}, and your rent returns to normal from this point.`,
            ];
            if (leasePatch.endDate) lines.push(`As your rent was paused, your lease now runs to ${leasePatch.endDate}. The ${pausedDays} day${pausedDays === 1 ? '' : 's'} you were away ${pausedDays === 1 ? 'has' : 'have'} been added back.`);
            if (banked > 0) lines.push(`You have ${banked} banked rental day${banked === 1 ? '' : 's'} available. You can request to use them from your portal at any time.`);
            lines.push(`Kind regards, ${studio}`);
            await sendNotification(db, {
              tenantId: tDoc.id, channel: 'email', to,
              subject: 'Welcome back. Your rent has returned to normal',
              html: brandedEmailHtml({ studioName: studio, title: 'Welcome back', bodyLines: lines, footerNote: `Sent by ${studio}.` }),
              kind: 'leave_ended', recipientType: 'renter', recipientId: leave.renterId,
              recipientName: `${renter.firstName || ''} ${renter.lastName || ''}`.trim() || null,
            });
          }
        } catch { /* the leave still ended */ }
        leavesEnded++;
      }
    } catch (e) { console.error('[cron/nightly] leave lifecycle', tDoc.id, e); }
  }
  results.leavesEnded = leavesEnded;
  results.leaveReturnsDue = returnsDue;

  // ── Collections — escalation and barring, per the SHOP's policy ─────────
  // Runs after the late sweep so it only ever sees invoices already judged
  // late. With the default policy this block does nothing at all: no steps,
  // no auto-bar. Every consequence below exists only because the owner
  // switched it on in /rent → Collections.
  let dunningSent = 0, autoBarred = 0;
  for (const tDoc of (await db.collection('tenants').get()).docs) {
    try {
      const tenantData = tDoc.data() as any;
      const policy = resolveCollectionsPolicy(tenantData);
      if (policy.dunningDays.length === 0 && policy.autoBarAfterDaysLate === null && !policy.autoBarOnLeaseEndOwing) continue;
      const today = todayIn(tenantTimeZone(tenantData));
      const studio = String(tenantData.name || tenantData.businessName || '').trim() || 'The studio';
      const origin = process.env.NEXT_PUBLIC_APP_URL || 'https://studio-one-blue.vercel.app';
      const lateSnap = await db.collection(`tenants/${tDoc.id}/rentInvoices`).where('status', '==', 'late').get();
      if (lateSnap.empty && !policy.autoBarOnLeaseEndOwing) continue;

      // Each renter's own lease can give a later day (lib/collections-policy autoBarDayFor).
      const { autoBarDayFor } = await import('@/lib/collections-policy');
      // The leases the late bills are for, whatever their status now (one that has ended still says what it said).
      const leaseIds = [...new Set(lateSnap.docs.map((d: any) => String((d.data() as any).leaseId || '')).filter(Boolean))];
      const leaseById = new Map<string, any>();
      for (const id of leaseIds) { const l = await db.doc(`tenants/${tDoc.id}/leases/${id}`).get(); if (l.exists) leaseById.set(id, l.data()); }
      // The kindest day across a renter's late bills' leases (none if any of them gives none).
      const barDayOf = (invs: any[]) => { let best: number | null | undefined; for (const i of invs) { const d = autoBarDayFor(policy.autoBarAfterDaysLate, leaseById.get(String(i.leaseId || ''))); if (d === null) return null; best = best === undefined || best === null ? d : Math.max(best, d); } return best === undefined ? policy.autoBarAfterDaysLate : best; };
      const byRenter = new Map<string, any[]>();
      for (const d of lateSnap.docs) {
        const inv = { id: d.id, ...(d.data() as any) };
        const list = byRenter.get(inv.renterId) || []; list.push(inv); byRenter.set(inv.renterId, list);
      }

      for (const [renterId, invs] of byRenter) {
        const rSnap = await db.doc(`tenants/${tDoc.id}/renters/${renterId}`).get();
        const renter = (rSnap.data() as any) || {};
        const first = String(renter.firstName || '').trim() || 'there';
        const owedCents = invs.reduce((n, i) => n + (Number(i.amountCents) || 0) + (Number(i.lateFeeCents) || 0) - (Number(i.paidCents) || 0), 0);
        const oldestDays = Math.max(...invs.map((i) => daysLate(String(i.dueDate || ''), today)));
        const payUrl = `${origin}/rent/${tDoc.id}`;
        // The day their bookings pause: the shop's setting, no earlier than the day their own lease gives.
        const barDay = barDayOf(invs);

        // Escalating notices — one per step per invoice, ever.
        for (const inv of invs) {
          const sent: number[] = Array.isArray(inv.dunningSentDays) ? inv.dunningSentDays : [];
          const due = dunningStepsDue(policy, String(inv.dueDate || ''), today, sent);
          if (due.length === 0) continue;
          const step = Math.max(...due);
          const { sendNotification } = await import('@/lib/notify');
          const amount = `$${(((Number(inv.amountCents) || 0) + (Number(inv.lateFeeCents) || 0) - (Number(inv.paidCents) || 0)) / 100).toFixed(2)}`;
          const bodyLines = [
            `Hi ${first},`,
            `Our records show that your rent of ${amount}, which was due on ${inv.dueDate}, is now ${step} days overdue.`,
            barDay !== null && step < barDay
              ? `As outlined in our collections policy, if the balance has not been paid by ${barDay} days after the due date, booking with us will be paused until it is paid.`
              : 'Please pay the balance at your earliest convenience. If you need to make an arrangement, please reply to this email and we will be glad to discuss it.',
            `Kind regards, ${studio}`,
          ];
          if (String(renter.email || '').includes('@')) {
            await sendNotification(db, {
              tenantId: tDoc.id, channel: 'email', to: renter.email,
              subject: `Your rent of ${amount} is ${step} days overdue`,
              html: brandedEmailHtml({ studioName: studio, title: `Your rent is ${step} days overdue`, bodyLines, cta: { label: 'Pay now', url: payUrl }, footerNote: `Sent by ${studio}.` }),
              kind: 'rent_dunning', recipientType: 'renter', recipientId: renterId,
              recipientName: `${renter.firstName || ''} ${renter.lastName || ''}`.trim() || null,
              tokens: { renter_first: first, amount, days_late: step, when: String(inv.dueDate || ''), studio, link: payUrl },
            });
          }
          if (String(renter.phone || '').replace(/[^0-9]/g, '').length >= 10) {
            await sendNotification(db, {
              tenantId: tDoc.id, channel: 'sms', to: renter.phone,
              text: `Hi ${first}, our records show that your rent of ${amount} (due ${inv.dueDate}) is now ${step} days overdue. You can pay securely here: ${payUrl}`,
              kind: 'rent_dunning', recipientType: 'renter', recipientId: renterId,
            });
          }
          await db.doc(`tenants/${tDoc.id}/rentInvoices/${inv.id}`).set({ dunningSentDays: [...sent, ...due], updatedAt: new Date().toISOString() }, { merge: true });
          dunningSent++;
        }

        // Automatic bar — only if the shop set a day (no earlier than their lease's), and only once.
        if (barDay !== null && oldestDays >= barDay && renter.doNotRent !== true && owedCents > 0) {
          const nowIso = new Date().toISOString();
          await rSnap.ref.set({ doNotRent: true, doNotRentAt: nowIso, doNotRentReason: `Rent ${oldestDays} days late (automatic, per collections policy)`, doNotRentBy: 'system' }, { merge: true });
          const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
          await nRef.set({ id: nRef.id, type: 'renter_barred', read: false, createdAt: nowIso, link: '/rent',
            message: `${renter.firstName || 'A renter'} ${renter.lastName || ''} has been barred from booking because their rent is ${oldestDays} days overdue, as set in your collections policy.`.replace(/\s+/g, ' ') });
          if (policy.notifyOnBar && String(renter.email || '').includes('@')) {
            const { sendNotification } = await import('@/lib/notify');
            await sendNotification(db, {
              tenantId: tDoc.id, channel: 'email', to: renter.email,
              subject: `Booking paused: outstanding rent with ${studio}`,
              html: brandedEmailHtml({ studioName: studio, title: 'Booking is paused', bodyLines: [
                `Hi ${first},`,
                `As outlined in our collections policy, booking is paused when rent is overdue. As your rent is now ${oldestDays} days overdue, booking with us is paused until the balance has been paid.`,
                'Once the balance is paid, booking will reopen right away. If something is going on, please reply to this email. We would rather know so that we can help.',
                `Kind regards, ${studio}`,
              ], cta: { label: 'Pay now', url: payUrl }, footerNote: `Sent by ${studio}.` }),
              kind: 'renter_barred_notice', recipientType: 'renter', recipientId: renterId,
              tokens: { renter_first: first, amount: `$${(owedCents / 100).toFixed(2)}`, link: payUrl, studio },
            });
          }
          autoBarred++;
        }
      }

      // Lease ended owing — bar automatically if the shop chose that.
      if (policy.autoBarOnLeaseEndOwing) {
        const renterIds = new Set(Array.from(byRenter.keys()));
        for (const renterId of renterIds) {
          const activeLease = await db.collection(`tenants/${tDoc.id}/leases`).where('renterId', '==', renterId).where('status', '==', 'active').limit(1).get();
          if (!activeLease.empty) continue;
          const rRef = db.doc(`tenants/${tDoc.id}/renters/${renterId}`);
          const r = (await rRef.get()).data() as any;
          if (!r || r.doNotRent === true) continue;
          await rRef.set({ doNotRent: true, doNotRentAt: new Date().toISOString(), doNotRentReason: 'Lease ended with rent owing (automatic, per collections policy)', doNotRentBy: 'system' }, { merge: true });
          autoBarred++;
        }
      }
    } catch (e) { console.error('[cron/nightly] collections', tDoc.id, e); }
  }
  results.dunningSent = dunningSent;
  results.autoBarred = autoBarred;

  // ── v70: recurring bill scheduler — for EVERY tenant (bills exist
  // without banks), ensure each bill definition has its next unpaid
  // instance on its own cadence (daily/weekly/bi-weekly/monthly/
  // quarterly/annual). One pending instance per bill at a time.
  let billsScheduled = 0;
  const allTenantsSnap = await db.collection('tenants').get();
  for (const tDoc of allTenantsSnap.docs) {
    try {
      // (Once per business: the bills follow Pricing foundation, personal ones kept private to the owner: lib/bills-join.)
      if (!(tDoc.data() as any)?.billsJoinedAt) await joinBills(db, tDoc.id);
      // (Personal lines that reached the books go to the owner's private Family spending: lib/personal-lines.)
      await movePersonalLines(db, tDoc.id).catch((e: any) => console.error('[nightly] personal lines', tDoc.id, e?.message));
      // (What ifs the owner chose to make real on a day that's come switch now: lib/what-if-server.)
      await applyDue(db, tDoc.id).catch((e: any) => console.error('[nightly] what if', tDoc.id, e?.message));
      // (A floor counted at the hours booked follows how full the owner's calendar has been: lib/hourly-floor-server.)
      if ((tDoc.data() as any)?.floorBooked?.on === true) await recomputeFloor(db, tDoc.id).catch((e: any) => console.error('[nightly] floor', tDoc.id, e?.message));
      const created = await generateBillInstances(db, tDoc.id);
      if (created > 0) {
        billsScheduled += created;
        await logAuditAdmin(db, tDoc.id, {
          action: 'bill.generate', targetType: 'bill',
          summary: `Scheduled ${created} upcoming bill due date${created === 1 ? '' : 's'} on their cadence`,
          actor: { type: 'system', name: 'bill-scheduler' },
        });
      }
    } catch (e) {
      results[`bills:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  // ── v84: late-rent sweep — 'due' invoices past dueDate + grace flip to
  // 'late' and the lease's late-fee policy is applied ONCE. Only manual-
  // collection leases: auto-collect leases are latened by their own
  // charger (grace 3 → fee + retry → final retry day 7). Policy disabled
  // still marks late after a default 3-day grace — just without a fee.
  let rentMarkedLate = 0;
  let leasesRenewed = 0;
  let leaseWindowsSynced = 0;
  let profileMirrorsSynced = 0;
  let rentalDaysGranted = 0;
  let toursFlagged = 0;
  for (const tDoc of allTenantsSnap.docs) {
    try {
      // "Today" belongs to the studio, not to the server. This ran at 07:00
      // UTC, which is 2am Eastern and 11pm Pacific the PREVIOUS day — so a
      // west-coast studio had rent marked late, and leases renewed, a day
      // early. Computed per tenant for the same reason.
      const todayStr = todayIn(tenantTimeZone(tDoc.data() as any));
      const leasesSnap = await db.collection(`tenants/${tDoc.id}/leases`).get();
      const leaseById = new Map(leasesSnap.docs.map((d: any) => [d.id, d.data()]));

      // ── Lease-window sync — push each active lease's shape onto the renter's
      // staff doc so the booking engine (and the public page) can honor it.
      // Without this, a lease edited by the owner never reaches the booking
      // grid: the renter's saved hours were clamped when THEY saved them, and
      // nothing rewrote them afterwards, so the chair kept selling old days.
      try {
        const tenantData = tDoc.data() as any;
        const renterStaffSnap = await db.collection(`tenants/${tDoc.id}/staff`).where('isRenter', '==', true).get();
        const boothBuffer = new Map<string, any>();
        for (const sd of renterStaffSnap.docs) {
          const st = sd.data() as any;
          if (!st.renterId) continue;
          const lease = leasesSnap.docs
            .map((d: any) => ({ id: d.id, ...(d.data() as any) }))
            .find((l: any) => l.renterId === st.renterId && ['active', 'on_leave'].includes(String(l.status)));
          let bufferMinutes: any = undefined;
          if (lease?.boothId) {
            if (!boothBuffer.has(lease.boothId)) {
              try {
                const b = await db.doc(`tenants/${tDoc.id}/booths/${lease.boothId}`).get();
                boothBuffer.set(lease.boothId, b.exists ? (b.data() as any)?.dayUseBufferMinutes : undefined);
              } catch { boothBuffer.set(lease.boothId, undefined); }
            }
            bufferMinutes = boothBuffer.get(lease.boothId);
          }
          const next = leaseWindowStamp(lease, bufferMinutes, tenantData);
          if (!sameLeaseWindow(st.leaseWindow || null, next)) {
            await sd.ref.set({ leaseWindow: next }, { merge: true });
            leaseWindowsSynced++;
          }
        }
      } catch (e) { console.error('[cron/nightly] lease-window sync', e); }
      // ── Profile mirror + day-rental availability reconcile ────────────────
      // Two things elsewhere are written best-effort and would otherwise stay
      // wrong forever if their write happened to fail: the public half of a
      // renter's profile (mirrored onto the staff doc, which is what the
      // booking page reads) and the availability a confirmed day rental buys.
      // Both are cheap to recompute and only written when they actually differ,
      // so this stays quiet after the first pass.
      try {
        const renterSnap = await db.collection(`tenants/${tDoc.id}/renters`).get();
        const rentersById = new Map<string, any>();
        renterSnap.docs.forEach((d: any) => rentersById.set(d.id, d.data()));
        const staffSnap2 = await db.collection(`tenants/${tDoc.id}/staff`).where('isRenter', '==', true).get();

        for (const sd of staffSnap2.docs) {
          const st = sd.data() as any;
          const r = st.renterId ? rentersById.get(st.renterId) : null;
          if (!r) continue;
          const want = {
            bio: r.bio || '',
            instagram: r.instagram || '',
            photoUrl: r.photoUrl || '',
            externalBookingUrl: r.externalBookingUrl || '',
            listExternally: r.listExternally === true,
            bookingOptOut: r.bookingMode === 'own',
          };
          const drifted = Object.entries(want).some(([k, v]) => (st as any)[k] !== v && !((st as any)[k] === undefined && (v === '' || v === false)));
          if (drifted) {
            await sd.ref.set(want, { merge: true });
            profileMirrorsSynced++;
          }
        }

        // Confirmed rentals whose dates are still ahead of us should be
        // reflected in the booking system. Never touches a swap override.
        const DAY_NAMES_N = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        const tenantData2 = tDoc.data() as any;
        const activeWeek = Array.isArray(tenantData2?.scheduleProfiles)
          ? (tenantData2.scheduleProfiles.find((x: any) => x.isActive)?.week || null) : null;
        const resSnap2 = await db.collection(`tenants/${tDoc.id}/boothReservations`)
          .where('status', '==', 'confirmed').get();
        const staffByRenter = new Map<string, any>();
        staffSnap2.docs.forEach((d: any) => {
          const x = d.data() as any;
          if (x.renterId && !staffByRenter.has(x.renterId)) staffByRenter.set(x.renterId, d);
        });

        for (const rd of resSnap2.docs) {
          const r: any = rd.data() || {};
          if (!r.renterId || !r.startDate) continue;
          if (String(r.endDate || r.startDate) < todayStr) continue;
          const sdoc = staffByRenter.get(r.renterId);
          if (!sdoc) continue;
          const sdata = sdoc.data() as any;
          if (sdata.bookingOptOut === true) continue;
          const isHourly = r.bookingType === 'hourly' && r.startTime && r.endTime;
          const dates = (() => {
            const out: string[] = [];
            const last = String(r.endDate || r.startDate);
            const d = new Date(`${r.startDate}T12:00:00Z`);
            while (out.length < 31) {
              const k = d.toISOString().slice(0, 10);
              out.push(k);
              if (k >= last) break;
              d.setUTCDate(d.getUTCDate() + 1);
            }
            return out;
          })();
          const flat: Record<string, any> = {};
          for (const dk of dates) {
            if (dk < todayStr) continue;
            const existing = sdata?.availability?.dates?.[dk];
            if (existing && existing.reason === 'swap') continue;
            if (existing && existing.reason === 'day_rental' && existing.reservationId === rd.id) continue;
            let start = isHourly ? String(r.startTime) : '';
            let end = isHourly ? String(r.endTime) : '';
            if (!isHourly) {
              const row = activeWeek?.[DAY_NAMES_N[new Date(`${dk}T12:00:00Z`).getUTCDay()]];
              if (!row?.enabled || !row?.start || !row?.end) continue;
              start = String(row.start); end = String(row.end);
            }
            flat[`availability.dates.${dk}`] = {
              enabled: true, start, end, reason: 'day_rental', reservationId: rd.id,
              setAt: new Date().toISOString(),
            };
            rentalDaysGranted++;
          }
          if (Object.keys(flat).length > 0) await sdoc.ref.update(flat);
        }
      } catch (e) { console.error('[cron/nightly] profile/rental reconcile', e); }


      // ── v85: lease renewals — auto-renew leases extend by one full term
      // the day after they end; everyone else gets ONE "lease ended" nudge.
      for (const ld of leasesSnap.docs) {
        const l = ld.data() as any;
        if (l.status !== 'active' || !l.endDate || String(l.endDate).slice(0, 10) >= todayStr) continue;
        if (l.autoRenew) {
          // One more term of the same length (lib/lease-builder nextTermEnd, shared with the owner's Renew button).
          const nt = nextTermEnd(l);
          if (!nt) continue;
          const newEnd = nt.end;
          await ld.ref.set({ endDate: newEnd, renewedAt: new Date().toISOString(), ...(nt.termDays ? { termDays: nt.termDays } : {}) }, { merge: true });
          // A renewed term takes what comes with the space as it is today, held for the new term (lib/renter-offers).
          if (l.renterId) {
            try {
              const rRef = db.doc(`tenants/${tDoc.id}/renters/${l.renterId}`); const rd: any = (await rRef.get()).data() || {};
              if (rd.signedOffers && (!rd.signedOffers.leaseId || rd.signedOffers.leaseId === ld.id)) {
                const { signedOffersFrom, resolveOffers: ro } = await import('@/lib/renter-offers');
                const now = ro(tDoc.data() || {});
                const so = signedOffersFrom(now.modes, now.prices, newEnd, { leaseId: ld.id, at: new Date().toISOString(), from: 'renewal' });
                if (so) await rRef.update({ signedOffers: so });
              }
            } catch (e) { console.error('[cron/nightly] renewal tools', tDoc.id, ld.id, e); }
          }
          leasesRenewed++;
          await logAuditAdmin(db, tDoc.id, {
            action: 'lease.renewed', targetType: 'lease', targetId: ld.id,
            summary: `Lease auto-renewed through ${newEnd} (one full term)`,
            actor: { type: 'system', name: 'lease-renewals' },
          });
          const nR = db.collection(`tenants/${tDoc.id}/notifications`).doc();
          await nR.set({
            id: nR.id, userId: null, read: false, createdAt: new Date().toISOString(),
            type: 'lease', link: '/renters',
            message: `A lease has renewed automatically through ${newEnd}.`,
          });
        } else if (!l.expiryNotifiedAt) {
          await ld.ref.set({ expiryNotifiedAt: new Date().toISOString() }, { merge: true });
          await logAuditAdmin(db, tDoc.id, {
            action: 'lease.expired', targetType: 'lease', targetId: ld.id,
            summary: `Lease ended ${String(l.endDate).slice(0, 10)} — renew it or end it in Booths`,
            actor: { type: 'system', name: 'lease-renewals' },
          });
          const nR = db.collection(`tenants/${tDoc.id}/notifications`).doc();
          await nR.set({
            id: nR.id, userId: null, read: false, createdAt: new Date().toISOString(),
            type: 'lease', link: '/renters',
            message: `Action needed: a lease ended on ${String(l.endDate).slice(0, 10)}. Please renew or end it in Booths.`,
          });
        }
      }

      const dueSnap = await db.collection(`tenants/${tDoc.id}/rentInvoices`)
        .where('status', '==', 'due').get();
      if (dueSnap.empty) continue;
      for (const inv of dueSnap.docs) {
        const v = inv.data() as any;
        const lease: any = leaseById.get(v.leaseId);
        if (!lease) continue;   // every lease: an automatic charge that didn't go through is late like any other
        const due = String(v.dueDate || '').slice(0, 10);
        if (!due) continue;
        // Auto-collect leases were never actually charged before this fix, so their older invoices were never the
        // renter's fault — they don't suddenly turn late (no late notices or fees for them). Only invoices due from
        // the day the fix shipped onward are treated like any other. Older ones show in the rent roll for you to review.
        if (lease.autoCollect && due < AUTOCOLLECT_FIXED_FROM) continue;
        const policy = lease.lateFeePolicy || {};
        // A lease from the builder states its grace days even with no fee, so its late notices follow them.
        const graceDays = policy.enabled || lease.leaseFrom === 'builder' ? (Number(policy.graceDays) || 0) : 3;
        const graceEnd = new Date(`${due}T12:00:00Z`);
        graceEnd.setUTCDate(graceEnd.getUTCDate() + graceDays);
        if (todayStr <= graceEnd.toISOString().slice(0, 10)) continue;
        let feeCents = 0;
        // A fee the owner waived stays waived — feeWaivedAt is the stamp, and
        // the sweep never puts a fee back on an invoice that carries it.
        if (policy.enabled && !(v.lateFeeCents > 0) && !v.feeWaivedAt) {
          feeCents = policy.type === 'percent'
            ? Math.round((v.amountCents || 0) * (Number(policy.percent) || 0) / 100)
            : Math.max(0, Math.round(Number(policy.amountCents) || 0));
        }
        await inv.ref.set({
          status: 'late',
          markedLateAt: new Date().toISOString(),
          ...(feeCents > 0 ? { lateFeeCents: feeCents } : {}),
        }, { merge: true });
        rentMarkedLate++;
        let renterName = 'Renter';
        try {
          if (lease.renterId) {
            const r = (await db.doc(`tenants/${tDoc.id}/renters/${lease.renterId}`).get()).data() as any;
            if (r) renterName = `${r.firstName || ''} ${r.lastName || ''}`.trim() || 'Renter';
          }
        } catch { /* name is cosmetic */ }
        const owed = Math.max(0, (v.amountCents || 0) + (feeCents || v.lateFeeCents || 0) - (v.paidCents || 0)) / 100;   // part-payments count
        await logAuditAdmin(db, tDoc.id, {
          action: 'rent.marked_late', targetType: 'rentInvoice', targetId: inv.id,
          summary: `${renterName}'s rent (due ${due}) is now LATE — $${owed.toFixed(2)} owed${feeCents > 0 ? ` (incl. $${(feeCents / 100).toFixed(2)} late fee)` : ''}`,
          amount: owed,
          actor: { type: 'system', name: 'rent-sweep' },
        });
        const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
        await nRef.set({
          id: nRef.id, userId: null, read: false, createdAt: new Date().toISOString(),
          type: 'rent_late', link: '/rent',
          message: `${renterName}'s rent is overdue. $${owed.toFixed(2)} is owed${feeCents > 0 ? ' (late fee applied)' : ''}.`,
        });
        // COLLECTIONS ON AUTOPILOT: the renter hears it the same night,
        // with a one-tap magic link into their portal's Pay button.
        const rentComms: any = { lateNoticeEmail: true, lateNoticeSms: true, ...(((tDoc.data() as any)?.rentComms) || {}) };
        try {
          const { smsConfigured } = await import('@/lib/sms');
          if (rentComms.lateNoticeSms !== false && lease.renterId && smsConfigured()) {
            const rRef = db.doc(`tenants/${tDoc.id}/renters/${lease.renterId}`);
            const r = (await rRef.get()).data() as any;
            if (r?.phone) {
              const link = await renterPortalLink(db, tDoc.id, lease.renterId, r);
              // Through message settings and quiet hours, and on their notice record (lib/renter-text). The email below
              // is its own notice, so this one doesn't fall back to email.
              const { textRenter } = await import('@/lib/renter-text');
              const daysLate = Math.max(1, Math.round((Date.parse(`${todayIn(tenantTimeZone(tDoc.data() as any))}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86400000) || 1);
              await textRenter(db, {
                tenantId: tDoc.id, renterId: lease.renterId, renter: r, kind: 'rent_overdue',
                text: `Our records show that your rent due ${due} is now past due. The amount owed is $${owed.toFixed(2)}${feeCents > 0 ? ', including the late fee' : ''}. You can pay in your portal:${link ? ` ${link}` : ' (the link is in your welcome text)'}`,
                tokens: { renter_first: String(r.firstName || '').trim() || 'there', amount: `$${owed.toFixed(2)}`, days_late: daysLate, link: link || '', studio: String((tDoc.data() as any)?.name || '') },
              });
            }
          }
        } catch { /* renter text is a bonus — the owner notification stands */ }
        // Late notice EMAIL beside the text — some renters never text back,
        // and the branded email carries the same one-tap pay link.
        try {
          if (rentComms.lateNoticeEmail !== false && lease.renterId) {
            const r = (await db.doc(`tenants/${tDoc.id}/renters/${lease.renterId}`).get()).data() as any;
            if (r?.email) {
              const businessName = String((tDoc.data() as any)?.name || 'ClarityFlow');
              const payLink = await renterPortalLink(db, tDoc.id, lease.renterId, r);
              await sendRentEmail({
                db, tenantId: tDoc.id, kind: 'rent_overdue',
                recipientId: lease.renterId || null, recipientName: renterName,
                to: r.email, fromName: businessName,
                subject: `Your rent is past due: $${owed.toFixed(2)} owed`,
                html: brandedEmailHtml({
                  studioName: businessName,
                  title: 'Your rent is past due',
                  bodyLines: [
                    `Hi ${String(r.firstName || '').trim() || 'there'},`,
                    `Our records show that your rent due on ${due} has not yet been received. The amount now owed is $${owed.toFixed(2)}${feeCents > 0 ? ', including the late fee' : ''}.`,
                    'Paying the balance now will prevent any further action.',
                    `Kind regards, ${businessName}`,
                  ],
                  ...(payLink ? { cta: { label: 'Pay in my portal', url: payLink } } : {}),
                  footerNote: `Sent by ${businessName}.`,
                }),
              });
            }
          }
        } catch { /* email is a bonus — the owner notification stands */ }
      }
    } catch (e) {
      results[`rent:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  // ── SELF-SERVE NUDGES — renter-facing money + paperwork, plus the
  // Monday tech digest. Everything idempotent via stamps; everything
  // fail-soft; each tenant isolated.
  const nudgeTotals = { rentDue: 0, credExpiry: 0, techDigests: 0 };
  for (const tDoc of allTenantsSnap.docs) {
    try {
      const tid = tDoc.id;
      const { smsConfigured, sendTenantSms } = await import('@/lib/sms');
      // Renter texts go through message settings and quiet hours, and onto their notice record (lib/renter-text).
      const { textRenter } = await import('@/lib/renter-text');
      const texting = smsConfigured();
      const studioName = String((tDoc.data() as any)?.name || '');
      const tz = tenantTimeZone(tDoc.data() as any);
      const todayStr = todayIn(tz);
      const base = linkOrigin((tDoc.data() as any), '');

      // 1) RENT COMING DUE (3 days out) — friendly nudge with pay link.
      try {
        const dueSnap = await db.collection(`tenants/${tid}/rentInvoices`).where('status', '==', 'due').get();
        const soon = todayIn(tz, new Date(Date.now() + 3 * 86400000));
        for (const inv of dueSnap.docs) {
          if (!automationOn(tDoc.data(), 'rent-due') || !texting) break;   // switched off in Automations, or no texting here (lib/reminders emails it)
          const v = inv.data() as any;
          const due = String(v.dueDate || '').slice(0, 10);
          if (!due || due > soon || due < todayStr || v.renterDueNotifiedAt) continue;
          const lease = v.leaseId ? (await db.doc(`tenants/${tid}/leases/${v.leaseId}`).get()).data() as any : null;
          if (!lease?.renterId) continue;
          const r = (await db.doc(`tenants/${tid}/renters/${lease.renterId}`).get()).data() as any;
          if (!r?.phone) continue;
          // Renters who'll be charged automatically (autopay on, or the lease set to auto-collect, with a card) aren't asked to pay.
          // (A card saved on the platform's account before the move can't be charged by autopay, so they're asked; lib/space-stripe.)
          if ((r.autopayEnabled === true || lease.autoCollect === true) && renterBusinessCard(r, (tDoc.data() as any)?.stripeAccountId || null)) continue;
          const link = await renterPortalLink(db, tid, lease.renterId, r);
          const amount = `$${((v.amountCents || 0) / 100).toFixed(2)}`;
          const sent = await textRenter(db, {
            tenantId: tid, renterId: lease.renterId, renter: r, kind: 'renter_rent_due',   // the email reminder is its own (lib/reminders)
            text: `Hi ${String(r.firstName || '').trim() || 'there'}, this is a friendly reminder that your rent of ${amount} is due ${due === todayStr ? 'today' : `on ${due}`}. You can pay securely in your portal:${link ? ` ${link}` : ''}`,
            tokens: { renter_first: String(r.firstName || '').trim() || 'there', amount, when: due === todayStr ? 'today' : `on ${due}`, link: link || '', studio: studioName },
          });
          if (sent.ok) { await inv.ref.set({ renterDueNotifiedAt: new Date().toISOString() }, { merge: true }); nudgeTotals.rentDue++; await noteAutomation(db, tid, 'rent-due'); }
          // Switched off in message settings, or they replied STOP: asking again tomorrow won't change it (and each try
          // would be another line on their record).
          else if (sent.final) await inv.ref.set({ renterDueNotifiedAt: new Date().toISOString(), renterDueTextNotSent: String(sent.error || 'not sent').slice(0, 120) }, { merge: true });
        }
      } catch { /* isolated */ }

      // 2) CREDENTIAL EXPIRY — the renter uploads the renewal THEMSELVES
      // via their portal; you get a notification, not a filing task.
      try {
        const renters = await db.collection(`tenants/${tid}/renters`).get();
        const cutoff = todayIn(tz, new Date(Date.now() + 14 * 86400000));
        for (const rDoc of renters.docs) {
          if (!automationOn(tDoc.data(), 'renter-paperwork')) break;   // switched off in Automations
          const r = rDoc.data() as any;
          if ((!r?.phone && !r?.email) || r.status === 'former') continue;
          // Required-but-never-provided: one ask per 30 days, only when the
          // shop's own onboarding rules say the document must be on file.
          // Not required → not chased; a missing document is then just a
          // fact on the Coverage tab.
          const reqRules = ((tDoc.data() as any)?.bookingPageSettings?.automationRules || {}) as any;
          for (const [kind, urlField, reqFlag] of [['insurance', 'insuranceDocUrl', 'requireInsurance'], ['license', 'licenseDocUrl', 'requireLicense']] as const) {
            if (reqRules[reqFlag] !== true || r[urlField] || r.status === 'pending') continue;
            const stamp = `${kind}MissingNaggedAt`;
            const last = String(r[stamp] || '').slice(0, 10);
            if (last && last > todayIn(tz, new Date(Date.now() - 30 * 86400000))) continue;
            const link = await renterPortalLink(db, tid, rDoc.id, r);
            const sent = await textRenter(db, {
              tenantId: tid, renterId: rDoc.id, renter: r, kind: 'renter_paperwork_missing', emailFallback: true, subject: `We need a copy of your ${kind} on file`,
              text: `Hi ${String(r.firstName || '').trim() || 'there'}, we need a copy of your ${kind} on file to rent here. Please add it in your portal (Insurance & license) with the expiration date and a photo:${link ? ` ${link}` : ''}`,
              tokens: { renter_first: String(r.firstName || '').trim() || 'there', document: kind, link: link || '', studio: studioName },
            });
            if (sent.ok) { await rDoc.ref.set({ [stamp]: todayStr }, { merge: true }); nudgeTotals.credExpiry++; await noteAutomation(db, tid, 'renter-paperwork'); }
          }
          for (const [field, label] of [['licenseExpiry', 'license'], ['insuranceExpiry', 'insurance']] as const) {
            const exp = String(r[field] || '').slice(0, 10);
            if (!exp || exp > cutoff) continue;
            const stampField = `credNotified_${field}`;
            if (r[stampField] === exp) continue;
            const link = await renterPortalLink(db, tid, rDoc.id, r);
            const sent = await textRenter(db, {
              tenantId: tid, renterId: rDoc.id, renter: r, kind: 'renter_credential_expiring', emailFallback: true, subject: `Your ${label} ${exp < todayStr ? 'expired' : 'expires soon'}`,
              text: `Hi ${String(r.firstName || '').trim() || 'there'}, your ${label} on file ${exp < todayStr ? 'expired' : 'expires'} on ${exp}. Please upload the renewed copy in your portal (Insurance & license):${link ? ` ${link}` : ''}`,
              tokens: { renter_first: String(r.firstName || '').trim() || 'there', document: label, expiry: exp, link: link || '', studio: studioName },
            });
            if (sent.ok) { await rDoc.ref.set({ [stampField]: exp }, { merge: true }); nudgeTotals.credExpiry++; await noteAutomation(db, tid, 'renter-paperwork'); }
          }
        }
      } catch { /* isolated */ }

      // 3) MONDAY TECH DIGEST — each worker's week at a glance, once/week.
      try {
        const isMonday = new Date().getUTCDay() === 1;
        const lastDigest = String((tDoc.data() as any)?.lastTechDigestAt || '').slice(0, 10);
        if (texting && isMonday && lastDigest !== todayStr && automationOn(tDoc.data(), 'weekly-digest')) {
          const [ws, ts] = await Promise.all([
            db.collection(`tenants/${tid}/maintenanceWorkers`).get(),
            db.collection(`tenants/${tid}/tickets`).get(),
          ]);
          const tickets = ts.docs.map((d: any) => d.data() as any);
          const nowIso = new Date().toISOString();
          for (const wDoc of ws.docs) {
            const w = wDoc.data() as any;
            if (!w?.phone || w.active === false) continue;
            const mine = tickets.filter((t: any) => t.assigneeId === wDoc.id && ['open', 'in_progress'].includes(t.status));
            const overdue = mine.filter((t: any) => t.dueAt && t.dueAt < nowIso).length;
            const owed = (Math.max(0, Number(w.unpaidLaborCents) || 0) + Math.max(0, Number(w.unpaidMaterialsCents) || 0)) / 100;
            if (mine.length === 0 && owed === 0) continue;
            const link = base ? ` Queue: ${base}/maintain/${tid}?t=${w.token}` : '';
            const r = await sendTenantSms(db, tid, w.phone,
              `Week ahead: ${mine.length} open job${mine.length === 1 ? '' : 's'}${overdue ? ` (${overdue} overdue)` : ''}${owed > 0 ? ` · $${owed.toFixed(2)} owed to you` : ''}.${link}`,
              { email: w.email || null, subject: 'Your week ahead' });
            if (r.ok) nudgeTotals.techDigests++;
          }
          await tDoc.ref.set({ lastTechDigestAt: todayStr }, { merge: true });
        }
      } catch { /* isolated */ }
    } catch (e) {
      results[`nudges:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }
  results.selfServeNudges = nudgeTotals;


  // ─── Tours that were never closed out ──────────────────────────────────────
  // A tour is the most expensive lead in this business: somebody drove over,
  // somebody walked them round. Every other stage of the funnel has a chaser —
  // rent has late sweeps, applications sit in a review queue — but a tour that
  // happened and was never written up simply evaporated. Nobody was told, and
  // the lead went cold in silence.
  //
  // This flags the tour, once, the day after it was due. It does not decide the
  // outcome: only the person who gave the tour knows whether it was a no-show,
  // a maybe, or a signature waiting to happen. The flag just makes sure the
  // question gets asked while the answer is still worth having.
  for (const tDoc of allTenantsSnap.docs) {
    if (!automationOn(tDoc.data(), 'tour-followup')) continue;   // switched off in Automations
    try {
      const tz = tenantTimeZone(tDoc.data() as any);
      const todayLocal = todayIn(tz);
      const appsSnap = await db.collection(`tenants/${tDoc.id}/boothApplications`)
        .where('kind', '==', 'tour').get();

      const stale: any[] = [];
      for (const ad of appsSnap.docs) {
        const a: any = ad.data() || {};
        // Only tours with a real date. A "time to confirm" enquiry has no
        // moment to have passed, so there is nothing to chase yet.
        const startIso = String(a.tourStartIso || (a.tourDate ? `${a.tourDate}T00:00:00` : ''));
        if (!startIso || startIso.length < 10) continue;
        const tourDay = startIso.slice(0, 10);
        if (tourDay >= todayLocal) continue;                 // still ahead of us
        // An outcome of any kind means somebody dealt with it.
        const st = String(a.status || 'new');
        if (!['new', 'in_review'].includes(st)) continue;
        if (a.tourOutcome) continue;
        if (a.followUpFlaggedAt) continue;                    // flagged already — never nag twice
        stale.push({ ref: ad.ref, id: ad.id, name: a.name || 'Someone', day: tourDay });
      }
      if (stale.length === 0) continue;

      const nowIso = new Date().toISOString();
      for (const x of stale) {
        await x.ref.set({ followUpFlaggedAt: nowIso, followUpNeeded: true }, { merge: true });
        toursFlagged++; void noteAutomation(db, tDoc.id, 'tour-followup');
      }

      // ONE notification for the batch. A row per tour would be the fastest
      // way to teach somebody to swipe these away without reading them.
      const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
      const names = stale.slice(0, 3).map((x) => x.name).join(', ');
      await nRef.set({
        id: nRef.id, type: 'tour_followup', read: false, createdAt: nowIso, link: '/pipeline',
        message: stale.length === 1
          ? `Action needed: ${names} toured on ${stale[0].day}, and the outcome has not been recorded yet. Please record it in Pipeline.`
          : `Action needed: ${stale.length} tours have no recorded outcome yet (${names}${stale.length > 3 ? ', …' : ''}). Please record the outcomes in Pipeline.`,
      });
    } catch (e) { console.error('[cron/nightly] tour follow-up', tDoc.id, e); }
  }
  results.tourFollowUps = toursFlagged;

  // ── Requests nobody answered ──────────────────────────────────────────────
  // With approval switched on, a tour request the owner never decides on sits
  // at "Awaiting your OK" past its own date, forever — still blocking the slot
  // in the checker, still on the pipeline as if a decision were coming. Worse,
  // the person who asked is still waiting. The day after the requested time
  // has gone, this closes it as expired, frees the slot, and tells them —
  // warmly, with the link to pick a fresh time. Once, never twice.
  let toursExpired = 0;
  for (const tDoc of allTenantsSnap.docs) {
    try {
      const tenantData = tDoc.data() as any;
      const tz = tenantTimeZone(tenantData);
      const todayLocal = todayIn(tz);
      const toursSnap = await db.collection(`tenants/${tDoc.id}/tours`)
        .where('status', '==', 'requested').get();
      if (toursSnap.empty) continue;

      const studio = String(tenantData.name || tenantData.businessName || '').trim() || 'The studio';
      const origin = process.env.NEXT_PUBLIC_APP_URL || 'https://studio-one-blue.vercel.app';
      const nowIso = new Date().toISOString();
      let expiredHere = 0;
      const names: string[] = [];

      for (const td of toursSnap.docs) {
        const t: any = td.data() || {};
        if (!t.date || String(t.date) >= todayLocal) continue;     // still ahead of us
        if (t.expiredAt) continue;

        await td.ref.set({ status: 'expired', expiredAt: nowIso }, { merge: true });
        // The lead follows the tour: an expired request is a decision that was
        // never made, which is its own kind of answer.
        const appId = String(t.applicationId || '');
        if (appId) {
          await db.doc(`tenants/${tDoc.id}/boothApplications/${appId}`)
            .set({ status: 'expired', expiredAt: nowIso, followUpNeeded: true }, { merge: true })
            .catch(() => { /* the tour is already closed */ });
        }

        // Tell them. They asked for a time and heard nothing; silence past the
        // date reads as "we ignored you". A message with the door open reads
        // as "we missed it, come back".
        const to = String(t.email || '').trim();
        if (to.includes('@')) {
          try {
            const { sendNotification } = await import('@/lib/notify');
            const first = String(t.name || '').trim().split(' ')[0] || 'there';
            await sendNotification(db, {
              tenantId: tDoc.id, channel: 'email', to,
              subject: 'We apologize for missing your visit request',
              html: brandedEmailHtml({
                studioName: studio,
                title: 'We apologize for missing your request',
                bodyLines: [
                  `Hi ${first},`,
                  `Thank you for asking to visit us on ${t.date}${t.time ? ` at ${t.time}` : ''}. Unfortunately, we did not respond to your request in time, and we sincerely apologize for that.`,
                  'We would still be glad to show you around. Please choose any time that suits you using the button below, and it will be added directly to our calendar.',
                  `Kind regards, ${studio}`,
                ],
                cta: { label: 'Choose a new time', url: `${origin}/tour/${tDoc.id}` },
                footerNote: `Sent by ${studio}. You’re receiving this because you asked to visit us.`,
              }),
              kind: 'tour_request_expired',
              recipientType: 'contact', recipientId: td.id, recipientName: t.name || null,
              eventConfirmed: false,
            });
          } catch { /* best-effort */ }
        }
        expiredHere++; toursExpired++;
        if (names.length < 3) names.push(t.name || 'Someone');
      }

      if (expiredHere > 0) {
        // The owner hears about it too — a request that slipped is a process
        // problem worth noticing, not just a record to tidy.
        const nRef = db.collection(`tenants/${tDoc.id}/notifications`).doc();
        await nRef.set({
          id: nRef.id, type: 'tour_request_expired', read: false, createdAt: nowIso, link: '/pipeline',
          message: expiredHere === 1
            ? `${names[0]}'s tour request was not answered before its date and has expired. We have apologized and invited them to choose a new time.`
            : `${expiredHere} tour requests were not answered before their dates and have expired (${names.join(', ')}${expiredHere > 3 ? ', …' : ''}). Each person has been invited to choose a new time.`,
        });
      }
    } catch (e) { console.error('[cron/nightly] tour request expiry', tDoc.id, e); }
  }
  results.tourRequestsExpired = toursExpired;

  // ── Reminder suite — for EVERY tenant, emit idempotent in-app reminders for
  // upcoming tours, rent coming due, credential/license expiry, and leases up
  // for renewal. Isolated in its own loop + try/catch so a reminder failure can
  // never affect bank sync, bill scheduling, or the late-rent sweep above.
  const reminderTotals = { tourReminders: 0, balanceDue: 0, licenseExpiry: 0, leaseRenewal: 0, contactFollowUps: 0 };
  const nowForReminders = new Date();
  for (const tDoc of allTenantsSnap.docs) {
    try {
      const c = await runReminderSweep(db, tDoc.id, nowForReminders);
      reminderTotals.tourReminders += c.tourReminders;
      reminderTotals.balanceDue += c.balanceDue;
      reminderTotals.licenseExpiry += c.licenseExpiry;
      reminderTotals.leaseRenewal += c.leaseRenewal;
      reminderTotals.contactFollowUps += c.contactFollowUps;
    } catch (e) {
      results[`reminders:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  // ── Old renter secrets — the plain portal links once kept on renter records (any staff member could read them;
  // they stopped working when personal links moved to lib/renter-link), and product costs once kept on the public
  // service record (lib/renter-service-costs). Cleared once; after that there's nothing to find.
  const tidied = { oldLinks: 0, costsMoved: 0 };
  for (const tDoc of allTenantsSnap.docs) {
    try { tidied.oldLinks += await clearOldPortalTokens(db, tDoc.id); }
    catch (e) { results[`renterLinksTidy:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) }; }
    try { tidied.costsMoved += await moveLegacyCosts(db, tDoc.id, (await db.collection(`tenants/${tDoc.id}/renterServices`).get()).docs); }
    catch (e) { results[`renterCostsTidy:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) }; }
  }
  if (tidied.oldLinks || tidied.costsMoved) results.renterTidy = tidied;

  // ── No-show sweep — for EVERY tenant, flag confirmed reservations whose booked
  // window fully elapsed without a check-in, and (only if the owner enabled it
  // with a fee and a card is on file) charge the no-show fee. Isolated loop so a
  // charge failure can never affect anything above it.
  const noShowTotals = { swept: 0, feesCharged: 0, feesDeclined: 0, feesNoCard: 0, feeCentsCharged: 0 };
  for (const tDoc of allTenantsSnap.docs) {
    try {
      const c = await sweepNoShows(db, tDoc.id, nowForReminders);
      noShowTotals.swept += c.swept;
      noShowTotals.feesCharged += c.feesCharged;
      noShowTotals.feesDeclined += c.feesDeclined;
      noShowTotals.feesNoCard += c.feesNoCard;
      noShowTotals.feeCentsCharged += c.feeCentsCharged;
    } catch (e) {
      results[`noshow:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  // ── Preventive maintenance plans — for EVERY tenant, open the scheduled
  // tickets whose nextRunAt has arrived. IDEMPOTENT: the nextRunAt advance
  // is written in the same pass as the ticket, so a rerun the same night
  // creates nothing twice. Generated tickets are completely normal tickets:
  // same queue, same SLA, same portals, same notifications.
  const planTotals: { ticketsOpened: number; assigneeTexts: number; staffTexts?: number; renterTexts?: number } = { ticketsOpened: 0, assigneeTexts: 0, staffTexts: 0, renterTexts: 0 };
  for (const tDoc of allTenantsSnap.docs) {
    try {
      const tid = tDoc.id;
      const todayStr = todayIn(tenantTimeZone(tDoc.data() as any));
      const planRules = (tDoc.data() as any)?.maintenanceRules || null;
      const plansSnap = await db.collection(`tenants/${tid}/maintenancePlans`).get();
      for (const pDoc of plansSnap.docs) {
        const p = pDoc.data() as any;
        if (p.active === false) continue;
        if (!p.nextRunAt || String(p.nextRunAt).slice(0, 10) > todayStr) continue;
        const nowIso = new Date().toISOString();
        const { dueAtFor, addDaysISO } = await import('@/lib/maintenance');
        const every = Math.max(1, Math.round(Number(p.everyDays) || 30));
        const tRef = db.collection(`tenants/${tid}/tickets`).doc();
        // Advance the schedule FIRST-in-same-batch semantics: both writes
        // together, so no partial state survives a crash between them.
        const batch = db.batch();
        batch.set(tRef, {
          id: tRef.id, tenantId: tid, locationId: null,
          title: p.title, description: p.description || '',
          category: p.category || 'other', priority: p.priority || 'normal', status: 'open',
          boothId: p.boothId || null, boothName: p.boothName || null,
          resourceId: p.resourceId || null, resourceName: p.resourceName || null,
          photoUrls: [],
          reporter: { type: 'staff', name: 'Preventive plan' },
          assigneeId: p.assigneeId || null, assigneeName: p.assigneeName || null,
          planId: pDoc.id,
          updates: [{ at: nowIso, by: 'Preventive plan', byType: 'system', note: `Scheduled ${every}-day maintenance`, status: 'open' }],
          createdAt: nowIso, updatedAt: nowIso, dueAt: dueAtFor(p.priority || 'normal', nowIso, planRules), respondBy: respondByFor(p.priority || 'normal', nowIso, planRules), resolvedAt: null,
        });
        batch.set(pDoc.ref, {
          lastRunAt: todayStr,
          nextRunAt: addDaysISO(String(p.nextRunAt).slice(0, 10), every),
          runCount: Math.max(0, Math.round(Number(p.runCount) || 0)) + 1,
        }, { merge: true });
        await batch.commit();
        planTotals.ticketsOpened += 1;
        // No pre-assigned worker on the plan? Rotation picks one (and texts
        // them) so scheduled work never sits ownerless.
        let rotatedName: string | null = null;
        if (!p.assigneeId) {
          try {
            const { autoAssignTicket } = await import('@/lib/maintenance-server');
            const assigned = await autoAssignTicket(db, tid, tRef.id, { title: p.title, boothName: p.boothName, priority: p.priority || 'normal' });
            rotatedName = assigned?.assigneeName || null;
          } catch { /* stays unassigned for manual triage */ }
        }
        const nRef = db.collection(`tenants/${tid}/notifications`).doc();
        await nRef.set({ id: nRef.id, type: 'maintenance', read: false, createdAt: nowIso, link: '/maintenance',
          message: `Scheduled maintenance opened: "${p.title}"${p.boothName ? ` (${p.boothName})` : ''}${p.assigneeName ? ` — assigned to ${p.assigneeName}` : rotatedName ? ` — auto-assigned to ${rotatedName}` : ' — needs a worker'}.` });
        if (p.assigneeId) {
          try {
            const { smsConfigured, sendTenantSms } = await import('@/lib/sms');
            if (smsConfigured()) {
              const w = await db.doc(`tenants/${tid}/maintenanceWorkers/${p.assigneeId}`).get();
              const phone = w.exists ? (w.data() as any)?.phone : null;
              if (phone) {
                const r = await sendTenantSms(db, tid, phone, `Scheduled job today: "${p.title}"${p.boothName ? ` at ${p.boothName}` : ''}. It's in your portal queue.`);
                if (r.ok) planTotals.assigneeTexts += 1;
              }
            }
          } catch { /* text is a bonus */ }
        }
        // The RENTER whose station gets worked on hears about it the
        // morning of — nobody should arrive to find someone under their
        // sink unannounced. Any priority: it's their space.
        if (p.boothId) {
          try {
            const { smsConfigured, sendTenantSms } = await import('@/lib/sms');
            if (smsConfigured()) {
              const leases = await db.collection(`tenants/${tid}/leases`).where('boothId', '==', p.boothId).get();
              const lease = leases.docs.map((d: any) => d.data() as any).find((l: any) => ['active', 'on_leave'].includes(l.status));
              if (lease?.renterId) {
                const r = (await db.doc(`tenants/${tid}/renters/${lease.renterId}`).get()).data() as any;
                if (r?.phone) {
                  // Through message settings and quiet hours, and on their notice record (lib/renter-text).
                  const { textRenter } = await import('@/lib/renter-text');
                  const sent = await textRenter(db, {
                    tenantId: tid, renterId: lease.renterId, renter: r, kind: 'renter_ticket_update',
                    text: `Hi ${String(r.firstName || '').trim() || 'there'}, please note that scheduled maintenance will take place at ${p.boothName || 'your station'} today ("${p.title}")${p.assigneeName ? `. ${p.assigneeName} will be handling it` : ''}. If you have any questions, please reply to this message or ask the front desk.`,
                    tokens: { renter_first: String(r.firstName || '').trim() || 'there', ticket: `"${p.title}"`, status: `scheduled for today at ${p.boothName || 'your station'}`, link: '', studio: String((tDoc.data() as any)?.name || '') },
                  });
                  if (sent.ok) planTotals.renterTexts = (planTotals.renterTexts || 0) + 1;
                }
              }
            }
          } catch { /* renter text is a bonus */ }
        }
        // BLOCKING scheduled work takes the space out of service, so the
        // TEAM hears about it too — every active staff member with a phone
        // gets one text. Normal/low plans (cleaning, filters) don't disrupt
        // anyone's day, so they stay quiet and just show on the planner.
        if (['urgent', 'high'].includes(String(p.priority || '')) && (p.boothName || p.resourceName)) {
          try {
            const { smsConfigured, sendTenantSms } = await import('@/lib/sms');
            if (smsConfigured()) {
              const staffSnap = await db.collection(`tenants/${tid}/staff`).get();
              for (const sDoc of staffSnap.docs) {
                const s = sDoc.data() as any;
                if (!onTeam(s)) continue;
                const sPhone = s.phone || s.phoneNumber || null;
                if (!sPhone) continue;
                await sendTenantSms(db, tid, sPhone,
                  `Heads up: ${p.boothName || p.resourceName} is out of service today for scheduled maintenance ("${p.title}"). It's on the planner — plan around it.`);
                planTotals.staffTexts = (planTotals.staffTexts || 0) + 1;
              }
            }
          } catch { /* staff texts are a bonus — the planner block is the source of truth */ }
        }
      }
    } catch (e) {
      results[`plans:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  // ── Maintenance SLA sweep — for EVERY tenant, flag open tickets past
  // their SLA deadline exactly ONCE (overdueNotifiedAt stamp): a notification
  // for the owner, and — when SMS is configured — a nudge text to the
  // assigned worker. Isolated loop; ticket failures never touch money jobs.
  const slaTotals = { overdueFlagged: 0, techNudges: 0, responseFlagged: 0 };
  for (const tDoc of allTenantsSnap.docs) {
    if (!automationOn(tDoc.data(), 'maintenance-overdue')) continue;   // switched off in Automations
    try {
      const tid = tDoc.id;
      const nowIso = new Date().toISOString();
      const snap = await db.collection(`tenants/${tid}/tickets`).get();
      for (const d of snap.docs) {
        const t = d.data() as any;
        const openish = t.status === 'open' || t.status === 'in_progress';
        // Response clock — a ticket nobody has acknowledged past the shop's
        // own promise. Flagged once. This is the "silence" failure the
        // protocol exists to catch; the fix clock below is the other one.
        if (openish && t.respondBy && t.respondBy < nowIso && !t.responseNotifiedAt && !ticketAcknowledged(t)) {
          await d.ref.set({ responseNotifiedAt: nowIso }, { merge: true });
          slaTotals.responseFlagged += 1;
          const rRef = db.collection(`tenants/${tid}/notifications`).doc();
          await rRef.set({ id: rRef.id, type: 'maintenance', read: false, createdAt: nowIso, link: '/maintenance',
            message: `Nobody has answered "${t.title}"${t.boothName ? ` (${t.boothName})` : ''} — ${t.priority} priority, reported ${String(t.createdAt).slice(0, 10)}${t.reporter?.type === 'renter' ? ' by a renter who can see the clock' : ''}. Assign it or add a note.` });
        }
        if (!openish || !t.dueAt || t.dueAt >= nowIso || t.overdueNotifiedAt) continue;
        await d.ref.set({ overdueNotifiedAt: nowIso }, { merge: true });
        slaTotals.overdueFlagged += 1; void noteAutomation(db, tDoc.id, 'maintenance-overdue');
        const nRef = db.collection(`tenants/${tid}/notifications`).doc();
        await nRef.set({ id: nRef.id, type: 'maintenance', read: false, createdAt: nowIso, link: '/maintenance',
          message: `Ticket OVERDUE: "${t.title}"${t.boothName ? ` (${t.boothName})` : ''} — ${t.priority} priority, due ${String(t.dueAt).slice(0, 16).replace('T', ' ')}${t.assigneeName ? `, assigned to ${t.assigneeName}` : ', UNASSIGNED'}.` });
        if (t.assigneeId) {
          try {
            const { smsConfigured, sendTenantSms } = await import('@/lib/sms');
            if (smsConfigured()) {
              const w = await db.doc(`tenants/${tid}/maintenanceWorkers/${t.assigneeId}`).get();
              const phone = w.exists ? (w.data() as any)?.phone : null;
              if (phone) {
                const r = await sendTenantSms(db, tid, phone, `Reminder: ticket "${t.title}"${t.boothName ? ` at ${t.boothName}` : ''} is past due. Please update it in your portal.`);
                if (r.ok) slaTotals.techNudges += 1;
              }
            }
          } catch { /* nudge is a bonus */ }
        }
      }
    } catch (e) {
      results[`sla:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  // ── STOCK AND THE SHOP: their own nightly run now (api/cron/retail-nightly), so a long night here can't cut them
  // off: stock holds, gift cards and credit back on cancellations, returns never sent, expiring stock, curbside,
  // parcels that stopped moving, claim windows and stale cases.

  // ── NOTHING LEFT OPEN AFTER ITS TIME (lib/stale-sweep): visits never finished, shift and booking requests whose
  // day has gone, calls nobody closed, notices past their expiry.
  for (const tDoc of allTenantsSnap.docs) {
    try { const { sweepStale } = await import('@/lib/stale-sweep'); const r = await sweepStale(db, tDoc.id, tDoc.data() || {});
      if (r.visits || r.shiftRequests || r.bookingRequests || r.calls || r.notifications) results[`stale:${tDoc.id}`] = r; }
    catch (e) { results[`stale:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) }; }
  }

  // ── Courtesy waivers a late client used for a visit that then moved or didn't happen: given back (lib/late-choices).
  for (const tDoc of allTenantsSnap.docs) {
    try { const { returnUnusedLateWaivers } = await import('@/lib/late-choices'); const n = await returnUnusedLateWaivers(db, tDoc.id); if (n) results[`lateWaivers:${tDoc.id}`] = n; }
    catch (e) { results[`lateWaivers:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) }; }
  }

  // ── Booking requests: expire what died, nudge about what hasn't, and accepted bookings whose deposit never landed
  // (retry, remind, release). Each is marker-guarded inside the sweep, so a re-run sends nothing twice.
  const requestTotals = { requestsExpired: 0, requestNudges: 0, unpaidHandled: 0 };
  for (const tDoc of allTenantsSnap.docs) {
    try {
      const [expired, nudge, unpaid] = await Promise.all([
        sweepExpiredRequests(db, tDoc.id),
        sweepPendingRequestNudge(db, tDoc.id),
        sweepUnpaidAccepted(db, tDoc.id),
      ]);
      requestTotals.requestsExpired += expired.actioned;
      requestTotals.requestNudges += nudge.emailed;
      requestTotals.unpaidHandled += unpaid.actioned;
      if (expired.actioned || nudge.emailed || unpaid.actioned) results[`requests:${tDoc.id}`] = { expired, nudge, unpaid };
    } catch (e) {
      results[`requests:${tDoc.id}`] = { error: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  console.log('[cron/nightly] synced', tenants.length, 'tenants', totals, '· bills scheduled', billsScheduled, '· rent marked late', rentMarkedLate, '· leases renewed', leasesRenewed, '· lease windows synced', leaseWindowsSynced, '· profile mirrors', profileMirrorsSynced, '· rental days granted', rentalDaysGranted, '· tours flagged', toursFlagged, '· reminders', reminderTotals, '· no-shows', noShowTotals, '· plans', planTotals, '· sla', slaTotals, '· booking requests', requestTotals);
  // ── Repeat bookings: take each visit's scheduled deposit when it's due (Booking policies → Repeat bookings).
  // A failure never touches the rest of the series; it follows the business's choice for that one visit.
  let seriesDepositsTaken = 0, seriesDepositsFailed = 0;
  try {
    const { internalPost, internalOrigin } = await import('@/lib/message-policy');
    const { seriesDepositFailedOf } = await import('@/lib/booking-policies');
    for (const tDoc of (await db.collection('tenants').get()).docs) {
      const t: any = tDoc.data() || {}; const T = `tenants/${tDoc.id}`;
      const due = await db.collection(`${T}/appointments`).where('depositStatus', '==', 'scheduled').limit(200).get();
      for (const d of due.docs) {
        const a: any = d.data();
        if (a.status !== 'confirmed' || !(Date.parse(a.depositDueAt || '') <= Date.now())) continue;
        const origin = internalOrigin(t, req.nextUrl.origin);
        const r = await internalPost(origin, '/api/appointments/desk-deposit', { tenantId: tDoc.id, appointmentId: d.id, action: 'charge' }, { retries: 0 });
        if (r.ok && r.data?.ok) { seriesDepositsTaken++; continue; }
        seriesDepositsFailed++;
        const rule = seriesDepositFailedOf(t); const nowIso = new Date().toISOString();
        const why = String(r.data?.error || 'the card didn’t go through').slice(0, 200);
        const D = await import('@/lib/deposit-release');
        // Inside the visit's protected window it's never released — it's flagged for the desk like any unpaid deposit.
        if (rule === 'release' && Date.parse(a.startTime || '') - Date.now() < D.protectHoursOf(t) * 3600e3) {
          await d.ref.set({ depositStatus: 'failed', depositFailedAt: nowIso, depositFailedReason: why, needsAttention: 'deposit_unpaid', needsAttentionAt: nowIso, depositDeskHold: true, depositDeskAt: nowIso }, { merge: true });
          await D.tellTeam(db, tDoc.id, { id: d.id, ...a }, 'Series deposit not received', `Action needed: ${a.clientName || 'A client'}’s deposit for their repeat visit was not received (${why}). The appointment has been kept. Please take payment, waive the deposit, or release the appointment.`).catch(() => {});
          continue;
        }
        if (rule === 'release') {
          const f = { status: 'cancelled', cancelledAt: nowIso, cancellationReason: `Deposit not received — ${why}`, cancelledBy: 'system', depositStatus: 'failed' };
          await d.ref.set(f, { merge: true });
          if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(f, { merge: true }).catch(() => {}), db.doc(`${T}/appointmentCheckIns/${a.checkInToken}`).set(f, { merge: true }).catch(() => {})]);
          // Released: the client is told (nothing charged, book again) and so are the desk and the provider.
          await D.tellClientReleased(db, tDoc.id, { id: d.id, ...a }).catch(() => {});
          await D.tellTeam(db, tDoc.id, { id: d.id, ...a }, 'Series appointment released', `${a.clientName || 'A client'}’s repeat visit has been released because the deposit was not received (${why}). The client has been notified.`).catch(() => {});
        } else {
          if (rule === 'link_flag') await internalPost(origin, '/api/appointments/desk-deposit', { tenantId: tDoc.id, appointmentId: d.id, action: 'link' }, { retries: 0 });
          await d.ref.set({ depositStatus: 'failed', depositFailedAt: nowIso, depositFailedReason: why, needsAttention: 'series_deposit_failed', needsAttentionAt: nowIso }, { merge: true });
        }
      }
    }
  } catch (e) { console.error('[nightly] series deposits', e); }
  results.seriesDeposits = { taken: seriesDepositsTaken, failed: seriesDepositsFailed };

  // ── One rent record: fold any old ledger charges into invoices (once), and catch up missing invoices ────────
  let rentCycle = { migratedCharges: 0, created: 0 };
  try { const { runRentCycle, migrateLedger } = await import('@/lib/rent-cycle'); const { todayIn, tenantTimeZone } = await import('@/lib/tenant-time');
    for (const tDoc of (await db.collection('tenants').get()).docs) { try { const t: any = tDoc.data() || {}; if (t.modules?.booth_rental === false) continue; const today = todayIn(tenantTimeZone(t));
      if (!t.rentLedgerMigratedAt) { const m = await migrateLedger(db, tDoc.id, today); rentCycle.migratedCharges += m.charges; await db.doc(`tenants/${tDoc.id}`).set({ rentLedgerMigratedAt: new Date().toISOString() }, { merge: true }); }
      const r = await runRentCycle(db, tDoc.id, today); rentCycle.created += r.created; } catch (e: any) { console.error('[nightly] rent cycle', tDoc.id, e?.message); } }
  } catch { /* never stops the rest of the night */ }
  // ── Typical times per provider and service (last 120 days, honest visits only) ───────────────────────────
  let timingGroups = 0;
  try { const { buildTimingStats } = await import('@/lib/timing-stats');
    for (const tDoc of (await db.collection('tenants').get()).docs) { try { const r = await buildTimingStats(db, tDoc.id, tDoc.data() || {}); timingGroups += r.groups; } catch (e: any) { console.error('[nightly] timing stats', tDoc.id, e?.message); } }
  } catch { /* never stops the rest of the night */ }
  // Making it right: last month's report is ready (on the 1st, business time); low Google reviews to follow up; reviews
  // left waiting 14 days shown.
  let mirReports = 0;
  try { const { monthlyReportNotice } = await import('@/lib/mir-report-server');
    const { reviewSweep } = await import('@/lib/review-watch');
    for (const tDoc of (await db.collection('tenants').get()).docs) { try { if (await monthlyReportNotice(db, tDoc.id, tDoc.data())) mirReports++; } catch (e) { console.error('[nightly] mir report', tDoc.id, e); }
      try { const { giftReminderSweep } = await import('@/lib/gift-cards'); await giftReminderSweep(db, tDoc.id, tDoc.data()); } catch (e) { console.error('[nightly] gift reminders', tDoc.id, e); }
      try { const { monthReviewNotice } = await import('@/lib/month-review'); await monthReviewNotice(db, tDoc.id, tDoc.data()); } catch (e) { console.error('[nightly] month review', tDoc.id, e); }
      // Records: the month before's stock value, kept on the business's first days of a month unless a manager kept one.
      try { const { stockSnapshotSweep } = await import('@/lib/records-server'); await stockSnapshotSweep(db, tDoc.id, tDoc.data()); } catch (e) { console.error('[nightly] stock value', tDoc.id, e); }
      // The inspection binder: a reminder 60 and 14 days before a certificate or permit runs out, and once it has.
      try { const { permitSweep } = await import('@/lib/food-safety-server'); await permitSweep(db, tDoc.id, tDoc.data()); } catch (e) { console.error('[nightly] permits', tDoc.id, e); }
      if ((tDoc.data() as any)?.loyalty?.on === true) { try { const { expirySweep } = await import('@/lib/loyalty-server'); await expirySweep(db, tDoc.id, tDoc.data()); } catch (e) { console.error('[nightly] loyalty', tDoc.id, e); } }
      if ((tDoc.data() as any)?.makingItRight?.reviews?.on) { try { await reviewSweep(db, tDoc.id, tDoc.data()); } catch (e) { console.error('[nightly] reviews', tDoc.id, e); } }
      // Problem reports nobody has decided on in two days: one note to the people who can decide (lib/claim-reminder).
      try { const { remindWaitingClaims } = await import('@/lib/claim-reminder'); await remindWaitingClaims(db, tDoc.id, { tenant: tDoc.data() }); } catch (e) { console.error('[nightly] waiting reports', tDoc.id, e); }
      // An approved report whose loss didn't get recorded straight after: recorded now (lib/claim-loss).
      try { const { sweepClaimLosses } = await import('@/lib/claim-loss'); await sweepClaimLosses(db, tDoc.id); } catch (e) { console.error('[nightly] report losses', tDoc.id, e); }
      // Reviews nobody decided on show on their own after 14 days, with a heads-up three days before (lib/reviews-server).
      try { const { sweepWaitingReviews } = await import('@/lib/reviews-server'); const w = await sweepWaitingReviews(db, tDoc.id, { tenant: tDoc.data() }); if (w.shopShown) { const { revalidateTag } = await import('next/cache'); revalidateTag(`shop:${tDoc.id}`); } } catch (e) { console.error('[nightly] waiting reviews', tDoc.id, e); } } } catch (e) { console.error('[nightly] mir reports', e); }
  // Delivery app orders (lib/app-orders-server appNightly): codes from days ago cleared, and an order still waiting at the
  // counter from an earlier day told to the managers once, so it ends as picked up or cancelled. Hot food deliveries the
  // same (lib/food-delivery-server deliveryNightly).
  let appOrdersTold = 0, deliveriesTold = 0;
  try { const { appNightly } = await import('@/lib/app-orders-server');
    const { deliveryNightly } = await import('@/lib/food-delivery-server');
    for (const tDoc of (await db.collection('tenants').get()).docs) { const t: any = tDoc.data() || {};
      // Hot food paid for and never settled (lib/food-delivery-server), told to the managers once.
      // (Also once it's been turned off: what was paid before still needs settling.)
      if (t.orderAhead?.delivery !== undefined) { try { deliveriesTold += (await deliveryNightly(db, tDoc.id, t)).told; } catch (e) { console.error('[nightly] deliveries', tDoc.id, e); } }
      if (!t.appOrders) continue;
      try { appOrdersTold += (await appNightly(db, tDoc.id, t)).told; } catch (e) { console.error('[nightly] app orders', tDoc.id, e); } }
  } catch { /* never stops the rest of the night */ }
  results.appOrders = { told: appOrdersTold }; results.deliveries = { told: deliveriesTold };
  return NextResponse.json({ ok: true, timingGroups, mirReports, tenants: tenants.length, totals, billsScheduled, rentMarkedLate, leasesRenewed, leaseWindowsSynced, profileMirrorsSynced, rentalDaysGranted, toursFlagged, reminderTotals, noShowTotals, planTotals, slaTotals, requestTotals, results });
}

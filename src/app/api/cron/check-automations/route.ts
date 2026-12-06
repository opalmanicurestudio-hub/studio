import { NextRequest, NextResponse } from 'next/server';
import { initializeApp, getApps, cert, type App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { nanoid } from 'nanoid';
import { applyDueAll } from '@/lib/what-if-server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// ─── Types (mirrors src/lib/data.ts) ──────────────────────────────────────────
type AutomationSeverity = 'warn' | 'require' | 'auto_cancel';

type AutomationTrigger = {
  enabled: boolean;
  severity: AutomationSeverity;
  firstWindowHours: number;
  secondWindowHours?: number;
  canDisable: boolean;
};

type AppointmentAutomations = {
  depositNotPaid: AutomationTrigger;
  consentFormUnsigned: AutomationTrigger;
  noCardOnFile: AutomationTrigger;
  referencePhotosMissing: AutomationTrigger;
  healthFormMissing: AutomationTrigger;
  outstandingBalance: AutomationTrigger;
};

// ─── Firebase Admin init ───────────────────────────────────────────────────
function getAdminApp(): App {
  /* Named, like every other route here. `getApps()[0]` returns whichever app
   * a previously-run route happened to create, which is a different set of
   * credentials and options depending only on traffic order — a source of
   * failures that appear and disappear with no code change. */
  const APP_NAME = 'admin-check-automations';
  const existing = getApps().find((a: any) => a.name === APP_NAME);
  if (existing) return existing;
  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_ADMIN_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: (process.env.FIREBASE_ADMIN_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
    }),
  }, APP_NAME);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function toDate(val: any): Date {
  if (!val) return new Date();
  if (val instanceof Date) return val;
  if (typeof val?.toDate === 'function') return val.toDate();
  if (typeof val === 'string') return new Date(val);
  if (typeof val === 'object' && 'seconds' in val) return new Date(val.seconds * 1000);
  return new Date(val);
}

function hoursUntil(startTime: any, now: Date): number {
  return (toDate(startTime).getTime() - now.getTime()) / (1000 * 60 * 60);
}

type WindowResult = {
  updates: Record<string, any>;
  shouldSendReminder: boolean;
  shouldCancel: boolean;
  shouldActivateGate: boolean;
};

function evaluateWindow(
  trigger: AutomationTrigger | undefined,
  missing: boolean,
  hrsUntil: number,
  automationState: Record<string, any>,
  reminderField: string,
  escalationField?: string,
  reminderCountField?: string,
): WindowResult {
  const result: WindowResult = { updates: {}, shouldSendReminder: false, shouldCancel: false, shouldActivateGate: false };
  if (!trigger?.enabled || !missing) return result;

  const nowIso = new Date().toISOString();

  if (hrsUntil <= trigger.firstWindowHours && !automationState[reminderField]) {
    result.updates[`automationState.${reminderField}`] = nowIso;
    if (reminderCountField) {
      result.updates[`automationState.${reminderCountField}`] = (automationState[reminderCountField] || 0) + 1;
    }
    result.shouldSendReminder = true;
  }

  if (
    escalationField &&
    trigger.secondWindowHours !== undefined &&
    hrsUntil <= trigger.secondWindowHours &&
    !automationState[escalationField]
  ) {
    result.updates[`automationState.${escalationField}`] = nowIso;
    if (trigger.severity === 'auto_cancel') result.shouldCancel = true;
    else if (trigger.severity === 'require') result.shouldActivateGate = true;
  }

  return result;
}

async function notifyOwner(db: FirebaseFirestore.Firestore, tenantId: string, ownerUserId: string | undefined, title: string, message: string) {
  if (!ownerUserId) return;
  const id = nanoid();
  await db.collection('tenants').doc(tenantId).collection('notifications').doc(id).set({
    id,
    userId: ownerUserId,
    type: 'automation',
    message: `${title}: ${message}`,
    link: '/planner',
    createdAt: new Date().toISOString(),
    read: false,
  });
}

// ─── Main handler ──────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = getFirestore(getAdminApp());
  const now = new Date(); const startedAt = Date.now();
  const summary: any[] = [];
  const errors: any[] = [];

  const tenantsSnap = await db.collection('tenants').get();

  // The forms each business asks for, read once per run (lib/forms needs their wording to know if it changed).
  const formCache = new Map<string, Map<string, any>>();
  const firstVisitCache = new Map<string, boolean | undefined>();
  for (const tenantDoc of tenantsSnap.docs) {
    const tenant = tenantDoc.data() as any;
    const automations: AppointmentAutomations | undefined = tenant.appointmentAutomations;
    if (!automations) continue; // tenant has never configured automations — skip entirely

    const tenantId = tenantDoc.id;

    let aptsSnap;
    try {
      aptsSnap = await db
        .collection('tenants').doc(tenantId).collection('appointments')
        .where('status', 'in', ['confirmed', 'deposit_pending'])
        .get();
    } catch (e: any) {
      errors.push({ tenantId, stage: 'fetch_appointments', error: e.message });
      continue;
    }

    for (const aptDoc of aptsSnap.docs) {
      try {
        const apt = aptDoc.data() as any;
        const hrsUntil = hoursUntil(apt.startTime, now);
        if (hrsUntil < 0) continue; // appointment already started/passed

        const [serviceSnap, clientSnap] = await Promise.all([
          apt.serviceId
            ? db.collection('tenants').doc(tenantId).collection('services').doc(apt.serviceId).get()
            : Promise.resolve(null),
          apt.clientId
            ? db.collection('tenants').doc(tenantId).collection('clients').doc(apt.clientId).get()
            : Promise.resolve(null),
        ]);
        const service = serviceSnap?.exists ? (serviceSnap.data() as any) : null;
        const client = clientSnap?.exists ? (clientSnap.data() as any) : null;

        const automationState = apt.automationState || {};
        const readinessFlags = { ...(apt.readinessFlags || {}) };
        const updates: Record<string, any> = {};
        const cancelReasons: string[] = [];
        const notifications: { title: string; message: string }[] = [];

        // ── depositNotPaid ──────────────────────────────────────────────
        {
          const missing = (apt.depositAmountCents || 0) > 0 && apt.depositStatus !== 'paid';
          readinessFlags.depositRequired = missing;
          const r = evaluateWindow(automations.depositNotPaid, missing, hrsUntil, automationState, 'depositReminderSentAt', 'depositAutoCancelledAt', 'depositReminderCount');
          Object.assign(updates, r.updates);
          if (r.shouldSendReminder) {
            notifications.push({ title: 'Deposit reminder', message: `${apt.clientName || 'A client'}'s deposit for their upcoming appointment has not been received yet. We have sent them a link to pay it.` });
            // The CLIENT gets the reminder too, with the link to pay (it used to go only to the owner).
            try { const { tellClientDepositDue } = await import('@/lib/deposit-release'); await tellClientDepositDue(db, tenantId, { id: aptDoc.id, ...apt }); } catch (e) { console.error('[check-automations] remind', e); }
          }
          if (r.shouldCancel) {
            // Never inside the visit's protected window (lib/deposit-release): the desk decides instead.
            const { protectHoursOf, tellDeskDeposit } = await import('@/lib/deposit-release');
            if (hrsUntil < protectHoursOf(tenant)) { if (!apt.depositDeskAt) await tellDeskDeposit(db, tenantId, { id: aptDoc.id, ...apt }, 'desk', now.getTime()).catch(() => {}); }
            else cancelReasons.push('unpaid deposit');
          }
        }

        // An intake form (an intake questionnaire, or any form with private answers) this visit's service asks for that's
        // still needed: what the intake reminder below goes on. A business with no such forms is never told about one.
        let healthMissing = false;

        // ── consentFormUnsigned ──────────────────────────────────────────
        // A service with its own forms rule (Settings › Forms and documents) is handled by lib/forms-release instead.
        if (service?.requiredFormIds?.length && !(service?.formsRule && typeof service.formsRule === 'object')) {
          // The service's own forms (as before: a form the team added to one visit never cancels it), signed for this
          // visit or still current on file (lib/forms): a form signed online or at the kiosk counts, so nobody is
          // reminded, held or canceled over a form already signed.
          const { formsStillNeeded, formRulesOf, isIntakeLike } = await import('@/lib/forms');
          const ids = [...new Set((service.requiredFormIds || []).map(String))] as string[];
          if (!formCache.has(tenantId)) formCache.set(tenantId, new Map());
          const fc = formCache.get(tenantId)!;
          // A read that fails isn't remembered (it isn't "deleted"): this visit is left as it was until the next run.
          let unread = false;
          for (const id of ids) if (!fc.has(id)) { try { const d = await db.doc(`tenants/${tenantId}/consentForms/${id}`).get(); fc.set(id, d.exists ? { id, ...(d.data() || {}) } : null); } catch { unread = true; } }
          if (!unread) {
          // Only forms that still exist: a deleted form never reminds, holds or cancels anyone.
          const live = ids.filter((id) => !!fc.get(id));
          // A first-visit form: whether this is their first visit, worked out once per client a run when the visit and
          // their record don't say (a regular is never held or canceled over one).
          const { firstVisitOf, scheduleOf } = await import('@/lib/forms');
          let firstVisit = firstVisitOf(apt, client);
          if (firstVisit === undefined && apt?.clientId && live.some((id) => scheduleOf(fc.get(id), formRulesOf(tenant)).ask === 'first_visit')) {
            const key = `${tenantId}/${apt.clientId}/${apt.startTime || ''}`;
            if (!firstVisitCache.has(key)) { try { const { isFirstVisit } = await import('@/lib/forms-server'); firstVisitCache.set(key, await isFirstVisit(db, tenantId, String(apt.clientId), apt)); } catch { firstVisitCache.set(key, undefined); } }
            firstVisit = firstVisitCache.get(key);
          }
          const need = formsStillNeeded({ apt, ids: live, client, forms: live.map((id) => fc.get(id)), rules: formRulesOf(tenant), firstVisit });
          const missing = need.length > 0;
          healthMissing = need.some((id) => isIntakeLike(fc.get(id)));
          readinessFlags.formGateActive = missing;
          const r = evaluateWindow(automations.consentFormUnsigned, missing, hrsUntil, automationState, 'formReminderSentAt', 'formGateActiveAt', 'formReminderCount');
          Object.assign(updates, r.updates);
          if (r.shouldSendReminder) notifications.push({ title: 'Consent form reminder', message: `${apt.clientName || 'A client'} has not yet signed a required consent form.` });
          if (r.shouldCancel) cancelReasons.push('unsigned consent form');
          if (r.shouldActivateGate) notifications.push({ title: 'Check-in on hold', message: `${apt.clientName || 'A client'}'s consent form must be signed before their service can begin.` });
          }
        }

        // ── noCardOnFile ─────────────────────────────────────────────────
        {
          const missing = !client?.cardOnFile;
          readinessFlags.cardRequired = missing;
          const r = evaluateWindow(automations.noCardOnFile, missing, hrsUntil, automationState, 'cardReminderSentAt', 'cardRequiredAt');
          Object.assign(updates, r.updates);
          if (r.shouldSendReminder) notifications.push({ title: 'No card on file', message: `${apt.clientName || 'A client'} has not yet saved a card on file ahead of their appointment.` });
          if (r.shouldCancel) cancelReasons.push('no card on file');
          if (r.shouldActivateGate) notifications.push({ title: 'Check-in on hold', message: `${apt.clientName || 'A client'} needs a card on file before their service can begin.` });
        }

        // ── referencePhotosMissing (reminder only — no escalation window in this trigger) ──
        {
          const photoReq = (apt.requirementFiles || []).find((f: any) => f.requirementId === 'inspo');
          const missing = !!photoReq && (!photoReq.files || photoReq.files.length === 0);
          const r = evaluateWindow(automations.referencePhotosMissing, missing, hrsUntil, automationState, 'photoReminderSentAt');
          Object.assign(updates, r.updates);
          if (r.shouldSendReminder) notifications.push({ title: 'Reference photos missing', message: `${apt.clientName || 'A client'} has not yet uploaded the reference photos you requested.` });
        }

        // ── healthFormMissing (one reminder; its saved name): only an intake form the service asks for and that's still needed, and only
        // while the business has it switched on (Settings › Automations).
        {
          const t = automations.healthFormMissing;
          const missing = healthMissing && t?.enabled !== false;
          readinessFlags.healthGateActive = missing;
          if (t?.enabled && missing && hrsUntil <= t.firstWindowHours && !automationState.healthGateActiveAt) {
            updates['automationState.healthGateActiveAt'] = now.toISOString();
            notifications.push({ title: 'Intake form not filled in', message: `${apt.clientName || 'A client'} hasn’t filled in the intake form for their visit yet.` });
          }
        }

        // ── outstandingBalance (notify only — doesn't gate this appointment, see note above) ──
        {
          const missing = (client?.outstandingBalance || 0) > 0;
          readinessFlags.balanceRequired = missing;
          const t = automations.outstandingBalance;
          if (t?.enabled && missing && !automationState.balanceNotifiedAt) {
            updates['automationState.balanceNotifiedAt'] = now.toISOString();
            notifications.push({ title: 'Outstanding balance', message: `${apt.clientName || 'A client'} has an outstanding balance of $${(client?.outstandingBalance || 0).toFixed(2)}.` });
          }
        }

        if (Object.keys(updates).length === 0) continue;

        updates['automationState.lastCheckedAt'] = now.toISOString();
        updates['readinessFlags'] = readinessFlags;

        if (cancelReasons.length > 0) {
          updates['status'] = 'cancelled';
          updates['checkInStatus'] = 'auto_cancelled';
          updates['cancellationReason'] = 'automation';
          notifications.push({ title: 'Appointment cancelled automatically', message: `${apt.clientName || 'A client'}'s appointment was cancelled automatically because of ${cancelReasons.join(' and ')}.` });
        }

        await db.collection('tenants').doc(tenantId).collection('appointments').doc(aptDoc.id).update(updates);

        for (const n of notifications) {
          await notifyOwner(db, tenantId, tenant.userId, n.title, n.message);
        }
        if (cancelReasons.length > 0) {
          // A cancelled visit is cancelled everywhere: the client's own link, the client (told why, nothing charged),
          // and the desk and the provider — not just the owner.
          const a = { id: aptDoc.id, ...apt };
          if (apt.checkInToken) { await db.doc(`appointmentCheckIns/${apt.checkInToken}`).set({ status: 'cancelled', checkInStatus: 'auto_cancelled', tenantId }, { merge: true }).catch(() => {});
            await db.doc(`tenants/${tenantId}/appointmentCheckIns/${apt.checkInToken}`).set({ status: 'cancelled' }, { merge: true }).catch(() => {}); }
          try {
            const D = await import('@/lib/deposit-release');
            if (cancelReasons.includes('unpaid deposit')) await D.tellClientReleased(db, tenantId, a);
            else { const { sendCancellationNotice } = await import('@/lib/cancel-notice'); const { internalOrigin } = await import('@/lib/message-policy'); await sendCancellationNotice(db, tenantId, aptDoc.id, { who: 'studio' } as any, internalOrigin(tenant, null) || '', a); }
            await D.tellTeam(db, tenantId, a, 'Appointment cancelled automatically', `${apt.clientName || 'A client'}’s appointment was cancelled automatically because of ${cancelReasons.join(' and ')}. The client has been notified.`, now.getTime());
          } catch (e) { console.error('[check-automations] tell', e); }
        }

        summary.push({ tenantId, appointmentId: aptDoc.id, fieldsUpdated: Object.keys(updates), cancelled: cancelReasons.length > 0 });
      } catch (e: any) {
        errors.push({ tenantId, appointmentId: aptDoc.id, error: e.message });
      }
    }
  }

  // What ifs made real for a day that has just come where the business is (lib/what-if-server), within the hour. After
  // the visits, and only while the run has time left (it ends at 60 seconds): any left switch on the next hour.
  const whatIfs = await applyDueAll(db, now, startedAt + 50_000).catch((e: any) => { errors.push({ whatIf: e?.message || String(e) }); return null; });
  return NextResponse.json({ checkedAt: now.toISOString(), appointmentsUpdated: summary.length, summary, errors, whatIfs });
}

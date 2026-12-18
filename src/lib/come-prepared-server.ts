// src/lib/come-prepared-server.ts — THE ASKS FROM lib/come-prepared, SENT. Runs from the hourly reminders job.
// For each visit in the next two days with an ask due (lib/come-prepared prepStepDue) and something still left
// (prepItems): one text and one email, however the client likes to hear from the business, with their visit link and
// only what's left. In the business's own words when they wrote them (Settings, Messages: "Getting ready for their
// visit"). Marked on the visit first, so two runs can't both send it; if nothing could go (no way to reach them, or the
// message service failed) the mark comes off for one more try the next hour, twice at most. What went, how, and what
// it asked for is on the visit (prepAsks), which its Activity shows. A paused or closed business asks for nothing.
// Automations: "Ask for what’s still needed before a visit" (clientNotify.comePrepared). Server side only.
import { FieldValue } from 'firebase-admin/firestore';
import { prepItems, prepStepDue, type PrepStep } from './come-prepared';
import { ITEM_WORDS, type RequestItem } from './visit-requests';

const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** Sent, or held to go out after quiet hours (on its way either way). */
const went = (r: any) => !!r && (r.ok === true || r.held === true);

/** The message itself: ours, and the details the business's own wording can use. */
export function prepMessage(o: { first: string; studio: string; when: string; items: RequestItem[]; link: string; step: PrepStep }) {
  const asks = list(o.items.map((i) => ITEM_WORDS[i]?.ask).filter(Boolean) as string[]);
  const tokens = { client_first: o.first || 'there', studio: o.studio, when: o.when, asks, link: o.link };
  const text = `Hi ${tokens.client_first}, to be all set for your visit with ${o.studio} on ${o.when}, could you please ${asks}? It takes a minute: ${o.link}`;
  const lines = [`Hi ${tokens.client_first},`, `To be all set for your visit on ${o.when}, could you please ${asks}? It only takes a minute.`, `Thank you, ${o.studio}`];
  const subject = o.step === 'morning' ? `Before your visit today with ${o.studio}` : `Getting ready for your visit with ${o.studio}`;
  return { tokens, text, lines, subject };
}

/** Sends one ask. Says which ways it went (text, email), empty when it couldn't go. */
export async function sendPrepAsk(db: any, tenantId: string, tenant: any, a: any, step: PrepStep, items: RequestItem[], cl: any): Promise<string[]> {
  const { prefOf, first } = await import('./forms-remind');
  const pref = prefOf(tenant, cl); if (pref === 'none') return [];
  const email = pref === 'sms' ? '' : String(a.clientEmail || cl?.email || '').trim(); const phone = pref === 'email' ? '' : String(a.clientPhone || cl?.phone || '').trim();
  const { linkOrigin } = await import('./app-origin'); const base = linkOrigin(tenant, '') || process.env.NEXT_PUBLIC_APP_URL || ''; if (!base) return [];
  const link = `${base}/check-in/${a.checkInToken}`;
  const studio = String(tenant?.name || tenant?.businessName || 'Your studio');
  const { visitWhen } = await import('./tenant-time');
  const m = prepMessage({ first: first(a.clientName || cl?.name), studio, when: visitWhen(a.startTime, tenant) || 'your booked day', items, link, step });
  const { sendNotification } = await import('./notify');
  const common = { tenantId, kind: 'visit_prepare', tokens: m.tokens, recipientType: 'client', recipientId: a.clientId || null, recipientName: a.clientName || null, appointmentId: a.id || null };
  const via: string[] = [];
  if (phone) {
    let textOn = false; try { const { smsConfigured } = await import('./sms'); textOn = smsConfigured(); } catch { /* email only */ }
    if (textOn && went(await sendNotification(db, { ...common, channel: 'sms', to: phone, text: m.text } as any).catch(() => null))) via.push('text');
  }
  if (email.includes('@')) {
    const { brandedEmailHtml, emailLookOf } = await import('./email-template');
    const ring = '<span style="display:inline-block;width:16px;height:16px;border-radius:50%;border:2px solid #b45309"></span>';
    // (In the guest's own words: "Sign your form", "Confirm you’re coming".)
    const rows = items.map((i) => { const w = ITEM_WORDS[i]?.ask || ''; return w ? `<tr><td width="30" style="padding:8px 0;vertical-align:middle">${ring}</td><td style="padding:8px 0;font-size:14.5px;color:#16171a">${esc(w.charAt(0).toUpperCase() + w.slice(1))}</td></tr>` : ''; }).join('');
    const html = brandedEmailHtml({ studioName: studio, brand: emailLookOf(tenant), eyebrow: step === 'morning' ? 'Your visit today' : 'Before your visit', title: 'Getting ready for', titleBold: 'your visit',
      preheader: `To be all set: ${m.tokens.asks}.`, bodyLines: m.lines,
      bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f7;border-radius:16px;padding:6px 16px 8px">${rows}</table>`,
      cta: { label: 'Get ready now', url: link }, smallPrint: 'Already done? Thank you, there’s nothing more to do.' } as any);
    if (went(await sendNotification(db, { ...common, channel: 'email', to: email, subject: m.subject, html, text: m.lines.join('\n') } as any).catch(() => null))) via.push('email');
  }
  return via;
}

export async function comePreparedSweep(db: any, tenantId: string, tenant: any, now = new Date()): Promise<number> {
  const { automationOn } = await import('./automation-switches');
  if (!automationOn(tenant, 'come-prepared') || tenant?.clientNotify?.enabled === false) return 0;
  const { accessLockOf } = await import('./tenant-access'); if (accessLockOf(tenant, now.getTime()).locked) return 0;
  const nowMs = now.getTime(); const T = `tenants/${tenantId}`;
  const snap = await db.collection(`${T}/appointments`).where('startTime', '>=', new Date(nowMs).toISOString()).where('startTime', '<=', new Date(nowMs + 49 * 3600e3).toISOString()).limit(800).get();
  const due = snap.docs.map((d: any) => ({ d, a: { id: d.id, ...(d.data() || {}) }, step: null as PrepStep | null })).map((x: any) => ({ ...x, step: prepStepDue(x.a, nowMs, tenant) })).filter((x: any) => x.step);
  if (!due.length) return 0;
  const { askOn } = await import('./confirm-ask'); const confirmOn = askOn(tenant);
  // The business's forms, and each service and client, read once a run.
  let forms: any[] | undefined; try { forms = (await db.collection(`${T}/consentForms`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })); } catch { forms = undefined; }
  const cache = new Map<string, Promise<any>>();
  const once = (path: string) => { if (!cache.has(path)) cache.set(path, db.doc(path).get().then((s: any) => (s.exists ? { id: s.id, ...(s.data() || {}) } : null)).catch(() => null)); return cache.get(path)!; };
  let sent = 0;
  for (const { d, a, step } of due) {
    try {
      const [svc, cl] = await Promise.all([a.serviceId ? once(`${T}/services/${a.serviceId}`) : Promise.resolve(null), a.clientId ? once(`${T}/clients/${a.clientId}`) : Promise.resolve(null)]);
      const items = prepItems(a, svc, cl, tenant, forms, confirmOn); if (!items.length) continue;
      const at = new Date(nowMs).toISOString();
      // Marked first, so two runs at once can't both send it.
      const took = await db.runTransaction(async (tx: any) => { const r = await tx.get(d.ref); const cur = (r.data && r.data()) || {}; if (cur.prepAsks?.[step]) return false; tx.set(d.ref, { prepAsks: { [step]: { at, items, via: [], sent: false } } }, { merge: true }); return true; });
      if (!took) continue;
      let via: string[] = []; try { via = await sendPrepAsk(db, tenantId, tenant, a, step, items, cl); } catch (e) { console.error('[come-prepared] send', tenantId, a.id, e); }
      if (via.length) {
        sent++;
        // (Asking them to confirm is the follow-up to confirm, too: no separate one after it.)
        await d.ref.set({ prepAsks: { [step]: { at, items, labels: items.map((i: RequestItem) => ITEM_WORDS[i]?.label || i), via, sent: true } }, lastRequirementsRequestedAt: at, requirementsSentVia: via.includes('text') ? 'sms' : 'email', requestedItems: items,
          ...(items.includes('confirm') ? { confirmNudgedAt: a.confirmNudgedAt || at, ...(a.confirmAskedAt ? {} : { confirmAskedAt: at }) } : {}) }, { merge: true });
      } else await d.ref.update({ [`prepAsks.${step}`]: FieldValue.delete(), [`prepTries.${step}`]: FieldValue.increment(1) });
    } catch (e) { console.error('[come-prepared]', tenantId, a.id, e); }
  }
  if (sent) { try { const { noteAutomation } = await import('./automation-switches'); await noteAutomation(db, tenantId, 'come-prepared', sent); } catch { /* counts only */ } }
  return sent;
}

// ── The desk's list: who isn't ready yet, today and tomorrow ──────────────────────────────────────────────────────────
export type NotReadyRow = {
  id: string; client: string; service: string; startTime: string; day: 'today' | 'tomorrow'; provider: string | null;
  /** What's still left, in the business's words, and whether the visit can't start without it. */
  items: { key: RequestItem; label: string; needed: boolean }[];
  /** The last time they were asked (by the app or the team), how, and whether they've opened their link since. */
  asked: { at: string; by: 'app' | 'team'; via: string | null; opened: boolean } | null;
  /** The app's own ask still to come today or tomorrow (the morning of the visit), when it's on. */
  next: 'two_days' | 'morning' | null;
};

/** Today's and tomorrow's visits that still need something from the guest, for the person asking: everyone's for whoever
 *  sees every visit, otherwise their own; never a renter's. Server side, so the screen gets only these rows. */
export async function notReadyFor(db: any, tenantId: string, actor: any, o: { now?: number } = {}): Promise<{ rows: NotReadyRow[]; canSend: boolean; auto: boolean }> {
  const now = o.now ?? Date.now(); const T = `tenants/${tenantId}`;
  const tenant: any = (await db.doc(T).get()).data() || {};
  const { tenantTimeZone, dayKey, endOfDay, addDays, hourIn } = await import('./tenant-time');
  const { actorMay } = await import('./permissions');
  const { askOn } = await import('./confirm-ask'); const { automationOn } = await import('./automation-switches');
  const { readinessOf } = await import('./visit-readiness'); const { renterVisit, PREP_LIVE, MORNING_FROM_HOUR } = await import('./come-prepared');
  const zone = tenantTimeZone(tenant); const today = dayKey(new Date(now), zone); const tomorrow = addDays(today, 1);
  const until = endOfDay(tomorrow, zone).getTime();
  const seesAll = actor?.isOwner === true || actorMay(actor, 'bookings.all');
  const canSend = actor?.isOwner === true || actorMay(actor, 'messages.links');
  const auto = automationOn(tenant, 'come-prepared') && tenant?.clientNotify?.enabled !== false;
  const [apSnap, stSnap] = await Promise.all([
    db.collection(`${T}/appointments`).where('startTime', '>=', new Date(now).toISOString()).where('startTime', '<=', new Date(until).toISOString()).get(),
    db.collection(`${T}/staff`).get().catch(() => ({ docs: [] })),
  ]);
  const staff = new Map<string, any>((stSnap.docs || []).map((x: any) => [x.id, { id: x.id, ...(x.data() || {}) }]));
  const renterStaff = (m: any) => m?.role === 'renter' || m?.isRenter === true;
  const visits = (apSnap.docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }))
    .filter((a: any) => PREP_LIVE.includes(String(a.status || 'confirmed')) && !renterVisit(a) && !renterStaff(staff.get(String(a.staffId || ''))))
    .filter((a: any) => a.checkInStatus !== 'arrived' && !a.checkedInAt && !a.actualStartTime)
    .filter((a: any) => seesAll || (!!actor?.staffId && String(a.staffId || '') === actor.staffId))
    .slice(0, 120);
  if (!visits.length) return { rows: [], canSend, auto };
  let forms: any[] | undefined; try { forms = (await db.collection(`${T}/consentForms`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })); } catch { forms = undefined; }
  const cache = new Map<string, Promise<any>>();
  const once = (path: string) => { if (!cache.has(path)) cache.set(path, db.doc(path).get().then((s: any) => (s.exists ? { id: s.id, ...(s.data() || {}) } : null)).catch(() => null)); return cache.get(path)!; };
  const confirmOn = askOn(tenant);
  const msOf = (v: any) => { const t = typeof v?.toMillis === 'function' ? v.toMillis() : Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; };
  const rows: NotReadyRow[] = [];
  for (const a of visits) {
    const [svc, cl] = await Promise.all([a.serviceId ? once(`${T}/services/${a.serviceId}`) : Promise.resolve(null), a.clientId ? once(`${T}/clients/${a.clientId}`) : Promise.resolve(null)]);
    const keys = prepItems(a, svc, cl, tenant, forms, confirmOn); if (!keys.length) continue;
    const r = readinessOf(a, svc, cl, tenant, forms);
    const needed = new Set(r.items.filter((i) => i.rule === 'block' && i.state !== 'done' && i.request).map((i) => i.request!));
    // The last ask: the app's own, the team's, or the forms reminder.
    const apps = Object.values(a.prepAsks || {}).filter((x: any) => x?.sent === true) as any[];
    const app = apps.sort((p, q) => msOf(q.at) - msOf(p.at))[0] || null;
    const cand = [app ? { at: msOf(app.at), by: 'app' as const, via: Array.isArray(app.via) ? app.via.join(' and ') : null } : null,
      msOf(a.lastRequirementsRequestedAt) && (!app || msOf(a.lastRequirementsRequestedAt) !== msOf(app.at)) ? { at: msOf(a.lastRequirementsRequestedAt), by: 'team' as const, via: a.requirementsSentVia === 'sms' ? 'text' : a.requirementsSentVia === 'email' ? 'email' : null } : null,
      msOf(a.formsReminderSentAt) ? { at: msOf(a.formsReminderSentAt), by: 'app' as const, via: null } : null].filter(Boolean) as { at: number; by: 'app' | 'team'; via: string | null }[];
    const last = cand.sort((p, q) => q.at - p.at)[0] || null;
    const openedAt = Math.max(msOf(a.completionLinkFirstViewedAt), msOf(a.linkViews?.visit?.last), msOf(a.linkViews?.before?.last));
    const start = msOf(a.startTime); const isToday = dayKey(new Date(start), zone) === today;
    const pr = staff.get(String(a.staffId || ''));
    rows.push({ id: a.id, client: String(a.clientName || 'Guest'), service: String(a.serviceName || ''), startTime: new Date(start).toISOString(), day: isToday ? 'today' : 'tomorrow',
      provider: pr ? String(pr.name || pr.displayName || '').split(' ')[0] || null : null,
      items: keys.map((k) => ({ key: k, label: ITEM_WORDS[k]?.label || k, needed: needed.has(k) })),
      asked: last ? { at: new Date(last.at).toISOString(), by: last.by, via: last.via, opened: openedAt >= last.at } : null,
      // (The morning ask is still to come: tomorrow's visit, or today's before the morning one goes.)
      next: auto && !a.prepAsks?.morning && start - now > 3600e3 && (!isToday || hourIn(new Date(now), zone) < MORNING_FROM_HOUR) ? 'morning' : null });
  }
  return { rows, canSend, auto };
}

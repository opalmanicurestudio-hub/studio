// src/lib/forms-remind.ts — ONE REMINDER, THEN THANKS (board FormsAfter). A client with forms or documents still left
// gets one text and email the evening before they're due (6 PM the day before, on the business's clock), only if
// something is still left then, and only if they booked before that evening (anyone booking later was just asked).
// The email lists what's done and what isn't, with one button to the visit link. Once everything's done, a reminded
// client gets a short thank-you. Never more than one reminder per visit. Runs from the hourly reminders job.
// Automations: "Remind clients to finish their forms" (clientNotify.formsReminder). Server side only.
import { automationOn } from './automation-switches';
import { tenantTimeZone, dayKey, addDays, wallToUtc, formatTime } from './tenant-time';
import { toMs } from './forms';

const LIVE = ['confirmed', 'scheduled', 'deposit_pending'];
export const first = (n: any) => { const f = String(n || '').trim().split(/\s+/)[0] || ''; return /^(guest|client|customer|walk-?in)$/i.test(f) ? '' : f; };

/** 6 PM, the evening before forms are due, on the business's clock. */
export function remindAt(dueIso: string, zone: string): Date {
  return wallToUtc(addDays(dayKey(new Date(dueIso), zone), -1), 18, 0, zone);
}

/** "Fri at 3:30 PM" (or "Friday at 3:30 PM" when long). */
export function dueWords(iso: string, zone: string, long = false): string {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: long ? 'long' : 'short' }).format(d);
  return `${day} at ${formatTime(d, zone)}`;
}

/** Every visit whose request is still waiting on forms or documents: reminded once, the evening before they're due. */
export async function formsReminderSweep(db: any, tenantId: string, tenant: any, now = new Date()): Promise<number> {
  if (!automationOn(tenant, 'forms-reminder')) return 0;
  if (tenant?.clientNotify?.enabled === false) return 0;
  const snap = await db.collection(`tenants/${tenantId}/bookingCompletions`).where('status', '==', 'pending').limit(1000).get();
  const zone = tenantTimeZone(tenant);
  let sent = 0;
  // Each service and form read once a run, so when a visit's forms are due is known before anything else is read.
  const svcs = new Map<string, Promise<any>>(); const defs = new Map<string, Promise<any>>();
  const once = (m: Map<string, Promise<any>>, path: string) => { if (!m.has(path)) m.set(path, db.doc(path).get().then((d: any) => (d.exists ? { id: d.id, ...(d.data() || {}) } : null)).catch(() => null)); return m.get(path)!; };
  // A handful at a time, so a busy business doesn't hold up everyone else's reminders.
  const one = async (d: any) => {
    const rec: any = d.data() || {}; const token = d.id;
    if (rec.formsReminderSentAt || !rec.appointmentId || (Number(rec.formsReminderTries) || 0) >= 2) return;
    // A request for a visit long past isn't read again.
    if (toMs(rec.appointmentStartTime) && toMs(rec.appointmentStartTime) < now.getTime() - 30 * 864e5) return;
    try {
      // The visit's own time (a reschedule moves it; the request keeps the time it was made for).
      const appt: any = ((await db.doc(`tenants/${tenantId}/appointments/${rec.appointmentId}`).get()).data()) || null;
      const start = toMs(appt?.startTime); if (!start || start <= now.getTime()) return;
      if (!appt || !LIVE.includes(String(appt.status || 'confirmed')) || appt.formsReminderSentAt || !appt.checkInToken || appt.linkRevokedAt) return;
      // The team sent one by hand in the last 4 hours: this one waits for a later run, and isn't sent at all if that
      // would be after the forms are due (they were just reminded).
      if (toMs(appt.formsNudgedAt) > now.getTime() - 4 * 3600e3) return;
      const { formsDueAt, visitFormsRule } = await import('./forms'); const { visitForms } = await import('./forms-visit');
      // When the request's forms are due (each form's own timing, or its service's: lib/forms visitFormsRule), from the
      // service and forms read once a run. The visit's full forms are read only inside the evening-to-due window.
      const ids: string[] = (Array.isArray(rec.requiredConsentFormIds) ? rec.requiredConsentFormIds : []).map(String).slice(0, 30);
      const [svc, ...fdefs] = await Promise.all([once(svcs, `tenants/${tenantId}/services/${String(appt.serviceId || '_')}`), ...ids.map((id) => once(defs, `tenants/${tenantId}/consentForms/${id}`))]);
      // A window wide enough for any of them: from the evening before the earliest any could be due (every form on the
      // request), to the latest any form can be due before the visit (a day before). Then exactly, from what's still
      // left (a form signed or waived since can make it later).
      const first0 = formsDueAt(appt.startTime, appt.createdAt || rec.createdAt, visitFormsRule(svc, fdefs.filter(Boolean)).dueHours); if (!first0) return;
      const last0 = formsDueAt(appt.startTime, appt.createdAt || rec.createdAt, 24);
      if (now.getTime() < remindAt(first0, zone).getTime() || now.getTime() >= toMs(last0)) return;
      const state = await visitForms(db, tenantId, { ...appt, id: rec.appointmentId }, { tenant, rec });
      const due = state.dueAt; if (!due) return;
      const at = remindAt(due, zone);
      if (now.getTime() < at.getTime() || now.getTime() >= toMs(due)) return;
      // Booked after that evening: they were just asked when they booked.
      if (toMs(rec.createdAt || appt.createdAt) > at.getTime()) return;
      // Nothing left (signed at the desk, or a save whose last step didn't finish): the request is closed now instead.
      if (state.left <= 0) { const { closeIfDone } = await import('./forms-visit'); await closeIfDone(db, tenantId, token, { ...appt, id: rec.appointmentId }, rec, state, tenant); return; }
      // Marked first, so two runs at once can't both send it. If nothing could be sent (no way to reach them, or the
      // message service failed), the mark comes off for one more try the next hour.
      const took = await db.runTransaction(async (tx: any) => { const r = await tx.get(d.ref); if ((r.data() || {}).formsReminderSentAt) return false; tx.set(d.ref, { formsReminderSentAt: now.toISOString() }, { merge: true }); return true; });
      if (!took) return;
      let sentOk = false; try { sentOk = await sendFormsReminder(db, tenantId, { ...appt, id: rec.appointmentId }, tenant, state, due); } catch (e) { console.error('[forms-remind] send', e); }
      if (sentOk) {
        sent++; await db.doc(`tenants/${tenantId}/appointments/${rec.appointmentId}`).set({ formsReminderSentAt: now.toISOString() }, { merge: true });
      } else await d.ref.set({ formsReminderSentAt: null, formsReminderTries: (Number(rec.formsReminderTries) || 0) + 1 }, { merge: true });
    } catch (e) { console.error('[forms-remind]', tenantId, token, e); }
  };
  for (let k = 0; k < snap.docs.length; k += 10) await Promise.all(snap.docs.slice(k, k + 10).map(one));
  if (sent) { try { const { noteAutomation } = await import('./automation-switches'); await noteAutomation(db, tenantId, 'forms-reminder', sent); } catch { /* counts only */ } }
  return sent;
}

/** Sent, or held to go out after quiet hours (it's on its way either way). */
const went = (r: any) => !!r && (r.ok === true || r.held === true);
/** How this client wants reminders (set on their visit link), when the business lets them choose: 'sms', 'email', 'none'
 *  or both (a phone call isn't how forms are asked for, so it means both here). */
export const prefOf = (tenant: any, cl: any) => { const p = tenant?.notificationDefaults?.allowClientOverride === false ? 'both' : String(cl?.notificationPreferences?.reminderChannel || 'both'); return ['sms', 'email', 'none'].includes(p) ? p : 'both'; };
/** Can the one reminder reach this client at all: they haven't turned reminders off, and there's an email to send to,
 *  or a number while texting is on. (The visit link says "one reminder" only when this is true.) */
export async function remindReachable(tenant: any, appt: any, cl: any): Promise<boolean> {
  const pref = prefOf(tenant, cl); if (pref === 'none') return false;
  const email = pref === 'sms' ? '' : String(appt?.clientEmail || cl?.email || '').trim();
  if (email.includes('@')) return true;
  const phone = pref === 'email' ? '' : String(appt?.clientPhone || cl?.phone || '').trim();
  if (!phone) return false;
  try { const { smsConfigured } = await import('./sms'); return smsConfigured(); } catch { return false; }
}
const escHtml = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The reminder text: a greeting, the visit (service, provider, day and time), what's left, when it's due, what happens
 *  if it isn't done, and the link (docs/message-voice.md). Straight apostrophes keep a text to as few parts as possible. */
export function formsReminderText(o: { first: string; service: string; provider: string; visitAt: string; list: string; n: number; due: string; then: string; link: string }): string {
  const it = o.n === 1 ? 'it' : 'them';
  return `Hi ${o.first}, before your ${o.service || 'appointment'}${o.provider ? ` with ${o.provider}` : ''} on ${o.visitAt}, there ${o.n === 1 ? 'is one thing' : `are ${o.n} things`} to finish: ${o.list}. Please complete ${it} by ${o.due}. ${o.then} You can do ${it} here: ${o.link}`;
}
/** What happens if the forms aren't done by the due time: the same words as the email's small print. */
export const formsThen = (hasForms: boolean, release: any) => hasForms && release === 'auto' ? "If your forms aren't done by then, we'll have to release your appointment time." : hasForms && release === 'ask' ? "If your forms aren't done by then, your appointment time may be released." : "If it isn't done by then, we'll go through it with you when you arrive.";
/** The thank-you once everything is done. */
export function formsDoneText(o: { first: string; service: string; provider: string; when: string }): string {
  return `Hi ${o.first}, thank you for completing your forms. Everything is ready for your ${o.service || 'appointment'}${o.provider ? ` with ${o.provider}` : ''} on ${o.when}. We're looking forward to seeing you.`;
}
const minutesWords = (m: any) => { const n = Math.max(1, Math.round(Number(m) || 1)); return `about ${n} minute${n === 1 ? '' : 's'}`; };

/** The reminder's words and where it goes, worked out once: what opens first when someone sends it by hand (board MS-01)
 *  and what's sent. `text` is the business's own wording (Settings, Messages, "Forms still to finish") when it wrote
 *  one, filled the way sending fills it, otherwise ours. Null when it can't go (they chose no messages, or no link). */
export async function formsReminderParts(db: any, tenantId: string, appt: any, tenant: any, state: any, dueIso: string) {
  const cl: any = appt.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${appt.clientId}`).get()).data() || {}) : {};
  const pref = prefOf(tenant, cl);
  if (pref === 'none') return null;
  const email = pref === 'sms' ? '' : String(appt.clientEmail || cl.email || '').trim(); const phone = pref === 'email' ? '' : String(appt.clientPhone || cl.phone || '').trim();
  const zone = tenantTimeZone(tenant);
  const { linkOrigin } = await import('./app-origin'); const base = linkOrigin(tenant, '') || process.env.NEXT_PUBLIC_APP_URL || ''; if (!base) return null;
  const link = `${base}/check-in/${appt.checkInToken}`;
  const studio = String(tenant?.name || tenant?.businessName || 'Your studio');
  const name = first(appt.clientName || cl.name);
  const visitAt = dueWords(appt.startTime, zone);
  const forms = (state.asks || []).filter((a: any) => a.ask === 'sign' || a.ask === 'sign_again');
  const files = (state.files || []).filter((f: any) => !f.done && !f.optional);
  const n = forms.length + files.length;
  const what = [...forms.map((f: any) => `${f.title} (${minutesWords(f.minutes)})`), ...files.map((f: any) => f.label)];
  const list = what.length > 2 ? `${what.slice(0, 2).join(', ')} and ${what.length - 2} more` : what.join(' and ');
  const lead = n === 1 ? 'One thing to finish' : `${n} things to finish`;
  const service = String(appt.serviceName || 'appointment').toLowerCase(); const provider = first(appt.staffName || '');
  const due = dueWords(dueIso, zone); const then = formsThen(forms.length > 0, state.release);
  // Tokens for an owner's own wording: the service as they named it, and "us" when the visit has no provider on it.
  const tokens = { client_first: name || 'there', service: String(appt.serviceName || 'appointment'), staff: provider || 'us', when: visitAt, due, then, link, studio, what: list };
  const ours = formsReminderText({ first: name || 'there', service, provider, visitAt, list, n, due, then, link });
  const { resolveMessage, resolveMessagePolicy } = await import('./message-policy');
  const own = resolveMessage(tenant, 'forms_reminder', tokens, 'sms');
  const text = own.custom ? own.body.replace(/\s*\n+\s*/g, ' ').trim() : ours;
  // The email's own words, as it would go: the business's email wording when it wrote one, or ours (the list of what's
  // left and the button come with it either way).
  const ownEmail = resolveMessage(tenant, 'forms_reminder', tokens, 'email');
  const oursEmail = [`Hi ${name || 'there'},`, `Before your ${service}${provider ? ` with ${provider}` : ''} on ${dueWords(appt.startTime, zone, true)}, please complete the following by ${due}.`];
  const emailText = ownEmail.custom ? ownEmail.body.trim() : oursEmail.join('\n');
  // (The subject: the business's own when it wrote one, as sending would give it; otherwise ours.)
  const subject = resolveMessagePolicy(tenant, 'forms_reminder', 'email').subject && ownEmail.subject ? ownEmail.subject : `${lead} before ${new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(new Date(appt.startTime))}`;
  return { cl, email, phone, zone, link, studio, name, service, provider, due, forms, files, n, lead, tokens, ours, text, emailText, oursEmail, subject };
}

/** The reminder itself: the text above, and an email with the list ticked off and one button. `said`: words someone
 *  changed for this one client when it opened first (board MS-01), sent as the email's words (the list and button kept)
 *  and by text, with their link added to a text that lost it. Unchanged, each goes in its own wording, as always. */
export async function sendFormsReminder(db: any, tenantId: string, appt: any, tenant: any, state: any, dueIso: string, said?: string | null,
  /** Text, email or both, as chosen when it opened (lib/reach); a text that doesn't go falls back to email. */ use?: { email: boolean; text: boolean } | null): Promise<boolean> {
  const p = await formsReminderParts(db, tenantId, appt, tenant, state, dueIso); if (!p) return false;
  const { email, phone, zone, link, studio, due, forms, files, lead, tokens, ours, oursEmail, subject } = p;
  const own = String(said || '').trim();
  const { sendNotification } = await import('./notify');
  let ok = false;
  if (phone && (!use || use.text)) ok = went(await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'forms_reminder', tokens, ...(own ? { wordingDone: true } : {}),
    text: own ? ((line) => (line.includes(link) ? line : `${line} ${link}`))(own.replace(/\s*\n+\s*/g, ' ')) : ours,
    recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null } as any).catch(() => null)) || ok;
  if (email.includes('@') && (!use || use.email || !ok)) {
    const { brandedEmailHtml, emailLookOf } = await import('./email-template');
    const tick = '<span style="display:inline-block;width:20px;height:20px;border-radius:50%;background:#eaf6ef;color:#1f7a4d;text-align:center;line-height:20px;font-size:12px;font-weight:700">&#10003;</span>';
    const ring = '<span style="display:inline-block;width:16px;height:16px;border-radius:50%;border:2px solid #b45309"></span>';
    const row = (done: boolean, label: string, note: string) => `<tr><td width="30" style="padding:8px 0;vertical-align:middle">${done ? tick : ring}</td><td style="padding:8px 0;font-size:14.5px;color:#16171a">${escHtml(label)}</td><td align="right" style="padding:8px 0;font-size:13px;color:#6d7075;white-space:nowrap">${escHtml(note)}</td></tr>`;
    const rows = [
      ...(state.asks || []).map((a: any) => row(a.ask === 'done' || a.ask === 'confirm', a.title, a.ask === 'sign' || a.ask === 'sign_again' ? minutesWords(a.minutes) : a.ask === 'confirm' ? 'on file' : 'done')),
      ...(state.files || []).map((f: any) => row(f.done, f.label, f.done ? (f.onFile ? 'on file' : 'done') : '')),
    ].join('');
    const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(new Date(appt.startTime));
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f7;border-radius:16px;padding:6px 16px 8px">${rows}</table>`;
    ok = went(await sendNotification(db, { tenantId, channel: 'email', to: email, kind: 'forms_reminder', tokens, ...(own ? { wordingDone: true } : {}),
      subject: own ? subject : `${lead} before ${day}`,
      html: brandedEmailHtml({ studioName: studio, brand: emailLookOf(tenant), eyebrow: 'Before your visit', title: `${lead} before`, titleBold: day, preheader: forms.length === 1 && !files.length ? `The ${forms[0].title.toLowerCase()} takes about ${forms[0].minutes} minute${forms[0].minutes === 1 ? '' : 's'}.` : 'It takes a few minutes.',
        bodyLines: own ? own.split(/\n+/).map((l) => l.trim()).filter(Boolean) : oursEmail,
        bodyHtml, cta: { label: 'Finish now', url: link }, smallPrint: `Due ${due}. ${forms.length && state.release === 'auto' ? 'If your forms aren’t done by then, we’ll have to release your appointment time.' : forms.length && state.release === 'ask' ? 'If your forms aren’t done by then, your appointment time may be released.' : 'If it isn’t done by then, we’ll go through it with you when you arrive.'}` }),
      recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null } as any).catch(() => null)) || ok;
  }
  return ok;
}

/** "Ask for different photos" (the appointment's Before the visit): one text or email with the team's note and the
 *  visit link, where the client adds new ones. Sent however the client asked to hear from the business. Says whether it
 *  went: 'off' (messages switched off, or the client chose none), 'no_contact' (no number or email), or 'failed'. */
export async function askForPhotos(db: any, tenantId: string, appt: any, tenant: any, note: string, byFirst: string | null): Promise<'sent' | 'off' | 'no_contact' | 'failed'> {
  if (tenant?.clientNotify?.enabled === false || appt?.linkRevokedAt || !appt?.checkInToken) return 'off';
  const cl: any = appt.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${appt.clientId}`).get()).data() || {}) : {};
  const pref = prefOf(tenant, cl); if (pref === 'none') return 'off';
  const email = pref === 'sms' ? '' : String(appt.clientEmail || cl.email || '').trim(); const phone = pref === 'email' ? '' : String(appt.clientPhone || cl.phone || '').trim();
  const { linkOrigin } = await import('./app-origin'); const base = linkOrigin(tenant, '') || process.env.NEXT_PUBLIC_APP_URL || ''; if (!base) return 'failed';
  if (!phone && !email.includes('@')) return 'no_contact';
  const link = `${base}/check-in/${appt.checkInToken}`;
  const studio = String(tenant?.name || tenant?.businessName || 'Your studio');
  const name = first(appt.clientName || cl.name); const who = byFirst || studio;
  const visitAt = dueWords(appt.startTime, tenantTimeZone(tenant));
  const ask = `${who} would like a different inspiration photo for your ${String(appt.serviceName || 'visit').toLowerCase()} on ${visitAt}${note ? `: “${note}”` : ''}.`;
  const { sendNotification } = await import('./notify');
  let ok = false;
  if (phone) ok = went(await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'photos_again',
    text: `${studio}: Hi ${name || 'there'}, ${ask} You can add one here: ${link}`,
    recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null } as any).catch(() => null)) || ok;
  if (email.includes('@')) {
    const { brandedEmailHtml, emailLookOf } = await import('./email-template');
    ok = went(await sendNotification(db, { tenantId, channel: 'email', to: email, kind: 'photos_again', subject: 'A different inspiration photo',
      html: brandedEmailHtml({ studioName: studio, brand: emailLookOf(tenant), eyebrow: 'Before your visit', title: 'A different', titleBold: 'inspiration photo',
        bodyLines: [`Hi ${name || 'there'},`, ask, 'Add it from your visit link. It only takes a moment.'], cta: { label: 'Add a photo', url: link } }),
      recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null } as any).catch(() => null)) || ok;
  }
  return ok ? 'sent' : 'failed';
}

/** The team marked up the client's inspiration photos (lib/markup/team): "Mia looked at your photos", with the visit
 *  link, where the marks are. By text and by email, the way they chose to hear from the business; the same answers as
 *  askForPhotos. */
export async function tellPhotosMarked(db: any, tenantId: string, appt: any, tenant: any, byFirst: string | null): Promise<'sent' | 'off' | 'no_contact' | 'failed'> {
  if (tenant?.clientNotify?.enabled === false || appt?.linkRevokedAt || !appt?.checkInToken) return 'off';
  const cl: any = appt.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${appt.clientId}`).get()).data() || {}) : {};
  const pref = prefOf(tenant, cl); if (pref === 'none') return 'off';
  const email = pref === 'sms' ? '' : String(appt.clientEmail || cl.email || '').trim(); const phone = pref === 'email' ? '' : String(appt.clientPhone || cl.phone || '').trim();
  const { linkOrigin } = await import('./app-origin'); const base = linkOrigin(tenant, '') || process.env.NEXT_PUBLIC_APP_URL || ''; if (!base) return 'failed';
  if (!phone && !email.includes('@')) return 'no_contact';
  const link = `${base}/check-in/${appt.checkInToken}`;
  const studio = String(tenant?.name || tenant?.businessName || 'Your studio');
  const name = first(appt.clientName || cl.name); const who = byFirst || studio;
  const visitAt = dueWords(appt.startTime, tenantTimeZone(tenant));
  const said = `${who} looked at your inspiration photos for your ${String(appt.serviceName || 'visit').toLowerCase()} on ${visitAt} and added ${byFirst ? 'their' : 'some'} marks.`;
  const { sendNotification } = await import('./notify');
  let ok = false;
  if (phone) ok = went(await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'photos_marked',
    text: `${studio}: Hi ${name || 'there'}, ${said} See them here: ${link}`,
    recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null } as any).catch(() => null)) || ok;
  if (email.includes('@')) {
    const { brandedEmailHtml, emailLookOf } = await import('./email-template');
    ok = went(await sendNotification(db, { tenantId, channel: 'email', to: email, kind: 'photos_marked', subject: `${who} looked at your photos`,
      html: brandedEmailHtml({ studioName: studio, brand: emailLookOf(tenant), eyebrow: 'Before your visit', title: `${who} looked at`, titleBold: 'your photos',
        bodyLines: [`Hi ${name || 'there'},`, said, 'See them on your visit link, and tell us if it looks right.'], cta: { label: 'See the marks', url: link } }),
      recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null } as any).catch(() => null)) || ok;
  }
  return ok ? 'sent' : 'failed';
}

/** Once everything's done: "Thanks, Dana. You're all set for Saturday at 3:30 PM." By text when they have a number (and
 *  take texts), otherwise by email, the way they chose to be reminded. Only to clients who were reminded. */
export async function sendFormsThanks(db: any, tenantId: string, appt: any, tenant: any, rec?: any): Promise<boolean> {
  if (!automationOn(tenant, 'forms-reminder') || tenant?.clientNotify?.enabled === false || appt?.linkRevokedAt) return false;
  const cl: any = appt.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${appt.clientId}`).get()).data() || {}) : {};
  const pref = prefOf(tenant, cl); if (pref === 'none') return false;
  const email = pref === 'sms' ? '' : String(appt.clientEmail || rec?.clientEmail || cl.email || '').trim(); const phone = pref === 'email' ? '' : String(appt.clientPhone || cl.phone || '').trim();
  const zone = tenantTimeZone(tenant); const name = first(appt.clientName || cl.name);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(new Date(appt.startTime));
  const at = `${day} at ${formatTime(new Date(appt.startTime), zone)}`; const service = String(appt.serviceName || 'appointment').toLowerCase(); const provider = first(appt.staffName || '');
  const text = formsDoneText({ first: name || 'there', service, provider, when: at });
  const tokens = { client_first: name || 'there', service: String(appt.serviceName || 'appointment'), staff: provider || 'us', when: at, studio: String(tenant?.name || '') };
  const { sendNotification } = await import('./notify');
  const base = { tenantId, kind: 'forms_done', tokens, recipientType: 'client', recipientId: appt.clientId || null, recipientName: appt.clientName || null, appointmentId: appt.id || null };
  if (phone && went(await sendNotification(db, { ...base, channel: 'sms', to: phone, text } as any).catch(() => null))) return true;
  if (email.includes('@')) {
    const { brandedEmailHtml, emailLookOf } = await import('./email-template');
    return went(await sendNotification(db, { ...base, channel: 'email', to: email, subject: `Thank you for completing your forms`,
      html: brandedEmailHtml({ studioName: String(tenant?.name || 'Your studio'), brand: emailLookOf(tenant), eyebrow: 'Thank you', title: 'Everything is ready for', titleBold: day, bodyLines: [text] }) } as any).catch(() => null));
  }
  return false;
}

// src/lib/visit-activity.ts — ONE TIMELINE FOR A VISIT (board VS-01, "Activity"). Pure.
// Booked, reminders and every other message with how far it got, forms, messages both ways (their running-late note and
// their texts), arrived, started, hand-offs, finished, paid, and any change with who made it, oldest first, in plain
// words. Each line has a kind (its icon) and, when a team member did it, who (their photo). The activity log
// (tenants/{t}/auditLogs for this visit) is the record of who did what; lines that say the same thing at the same minute
// as a field on the visit are shown once. Their phone number is never part of a line.
import { PREP_STEPS, prepAskLine } from './come-prepared-words';

export type ActivityTone = 'plain' | 'good' | 'warn';
export type ActivityKind = 'booked' | 'email' | 'text' | 'opened' | 'reply' | 'form' | 'arrived' | 'onTheWay' | 'started' | 'handoff' | 'assigned'
  | 'finished' | 'paid' | 'refund' | 'moved' | 'canceled' | 'noShow' | 'goal' | 'check' | 'note' | 'change';
export type ActivityBy = { id: string | null; name: string };
export type ActivityItem = { at: string; title: string; detail?: string; tone: ActivityTone; kind: ActivityKind; by?: ActivityBy };

const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); return Date.parse(String(v)); };
const clip = (v: any, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const first = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';
const words = (k: any) => { const s = String(k || '').replace(/[_-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '')}`;
/** Where a booking came from that the client made themselves. */
const ONLINE = ['online', 'client_self_service', 'booking-page', 'booking_page', 'client-portal', 'client_portal', 'link', 'widget'];
export const bookedOnline = (a: any) => ONLINE.includes(String(a?.source || ''));

export type ActivityInput = {
  appointment: any;
  messages?: any[];          // messageLog for this visit
  activity?: any[];          // auditLogs for this visit
  /** The cancellation's own record (tenants/{t}/auditLog, entityType 'appointment_cancellation'), when there is one. */
  cancelRecord?: any;
  transactions?: any[];      // payments on this visit
  texts?: any[];             // their texts in (smsInbox for this client)
  staff?: any[];
  clientName?: string;
  /** A deposit's refund decision, and the cancellation fee's outcome, when there are any. */
  depositDecision?: any;
  cancellation?: any;
  /** What the business calls its check, for its line when the record has no name. */
  checkTitle?: string;
  /** How to show a time inside a detail ("6:14 PM"); the list shows each line's own time. */
  clock?: (iso: string) => string;
};

export function visitActivity(o: ActivityInput): ActivityItem[] {
  const a = o.appointment; if (!a) return [];
  const staff = o.staff || []; const who = first(o.clientName || a.clientName) || 'They';
  const clock = o.clock || ((iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
  const member = (id: any): ActivityBy | undefined => { if (!id) return undefined; const m = staff.find((s: any) => s?.id === id); return m ? { id: String(id), name: first(m.name) || 'Team member' } : undefined; };
  const named = (id: any, name: any): ActivityBy | undefined => member(id) || (name ? { id: id ? String(id) : null, name: first(name) } : undefined);
  const nameOf = (id: any) => member(id)?.name || '';
  const out: ActivityItem[] = [];
  const add = (at: any, title: string, kind: ActivityKind, detail?: string, tone: ActivityTone = 'plain', by?: ActivityBy) => {
    const t = ms(at); if (!Number.isFinite(t) || t <= 0 || !title) return;
    out.push({ at: new Date(t).toISOString(), title, kind, tone, ...(detail ? { detail } : {}), ...(by ? { by } : {}) });
  };

  // Booked, and by whom.
  const src = String(a.source || '');
  add(a.createdAt, 'Booked', 'booked', bookedOnline(a) ? `By ${who} online` : (a.isWalkIn || src === 'walk-in') ? 'A walk-in' : undefined, 'plain',
    bookedOnline(a) ? undefined : named(a.bookedBy?.id || a.createdBy?.id, a.bookedBy?.name || a.createdBy?.name));

  // Every message about the visit, one line each with how far it got.
  for (const m of o.messages || []) {
    const sms = m.channel === 'sms'; const how = sms ? 'by text' : 'by email';
    const label = clip(m.subject, 60) || words(m.kind || 'message');
    const failed = !!(m.bouncedAt || m.status === 'failed'); const skipped = m.status === 'skipped_no_provider';
    const steps = failed ? [`Sent ${how}, didn’t arrive${m.failureDetail || m.error ? `: ${clip(m.failureDetail || m.error, 80)}` : ''}`]
      : skipped ? [`Not sent ${how}: it isn’t set up`]
      : [`Sent ${how}`, m.deliveredAt ? 'delivered' : '', !sms && m.openedAt ? `opened ${clock(new Date(ms(m.openedAt)).toISOString())}` : '', m.clickedAt ? `link tapped ${clock(new Date(ms(m.clickedAt)).toISOString())}` : ''].filter(Boolean);
    add(m.sentAt || m.createdAt, label, sms ? 'text' : 'email', steps.join(', '), failed || skipped ? 'warn' : m.deliveredAt || m.openedAt || m.clickedAt ? 'good' : 'plain', named(m.sentBy?.id || m.sentById, m.sentBy?.name || m.sentByName));
  }
  const LINK: Record<string, string> = { visit: 'their visit page', before: 'their before-the-visit page', aftercare: 'their aftercare page', feedback: 'their feedback page' };
  for (const [k, v] of Object.entries(a.linkViews || {}) as [string, any][]) {
    const n = Number(v?.count) || 0; if (!n) continue;
    add(v?.last || v?.first, `${who} opened ${LINK[k] || 'their link'}`, 'opened', n > 1 ? `${n} times` : undefined, 'good');
  }
  // (Older visits kept only the first time the visit link was opened.)
  if (a.completionLinkFirstViewedAt && !Number(a.linkViews?.visit?.count)) add(a.completionLinkFirstViewedAt, `${who} opened their visit page`, 'opened', undefined, 'good');

  // What was asked of them before the visit, and what they did.
  const auto = a.automationState || {};
  if (auto.depositReminderSentAt) add(auto.depositReminderSentAt, 'Deposit reminder sent', 'email');
  if (auto.formReminderSentAt) add(auto.formReminderSentAt, 'Forms reminder sent', 'email');
  if (auto.cardReminderSentAt) add(auto.cardReminderSentAt, 'Card reminder sent', 'email');
  if (auto.photoReminderSentAt) add(auto.photoReminderSentAt, 'Photo reminder sent', 'email');
  if (auto.balanceNotifiedAt) add(auto.balanceNotifiedAt, 'Balance reminder sent', 'email');
  // Asked for what's still needed: each ask the app made by itself (lib/come-prepared), when, what for and how, and the
  // team's own (the line for the latest is the app's when it was one of those).
  const prep = a.prepAsks && typeof a.prepAsks === 'object' ? a.prepAsks : {};
  const prepAt = new Set<number>();
  for (const step of PREP_STEPS) { const rec = prep[step]; if (!rec || rec.sent !== true) continue; const l = prepAskLine(step, rec); prepAt.add(ms(rec.at)); add(rec.at, l.title, 'email', l.detail); }
  if (a.lastRequirementsRequestedAt && !prepAt.has(ms(a.lastRequirementsRequestedAt))) add(a.lastRequirementsRequestedAt, 'Asked for what’s still needed', 'email');
  if (a.requirementsCompletedAt) add(a.requirementsCompletedAt, 'Everything asked for is done', 'form', undefined, 'good');
  if (a.healthDisclosedAt) add(a.healthDisclosedAt, 'Health questions answered', 'form', undefined, 'good');
  if (a.cardUpdatedViaLinkAt) add(a.cardUpdatedViaLinkAt, 'Card added from their link', 'form', undefined, 'good');
  if (a.emergencyContactCapturedAt) add(a.emergencyContactCapturedAt, 'Emergency contact added', 'form');
  if (a.marketingConsentAnsweredAt) add(a.marketingConsentAnsweredAt, a.marketingConsentAnswer ? 'Agreed to photos for marketing' : 'Said no to photos for marketing', 'form');
  if (a.acknowledgedAt) add(a.acknowledgedAt, 'Read the before-the-visit instructions', 'form', (a.acknowledgedItems || []).slice(0, 3).map((x: any) => clip(x, 40)).join(', ') || undefined, 'good');

  // Forms, agreements and files.
  if (a.policyAcceptance?.acceptedAt) add(a.policyAcceptance.acceptedAt, `${who} agreed to the booking policy`, 'form', a.policyAcceptance.policyVersion ? `Version ${a.policyAcceptance.policyVersion}` : undefined, 'good');
  const forms = (Array.isArray(a.signedForms) ? a.signedForms : []).filter((f: any) => f && f.signedAt);
  for (const f of forms) add(f.signedAt, `${clip(f.formTitle, 60) || 'A form'} signed`, 'form', f.version ? `Version ${f.version}` : undefined, 'good');
  const files = (Array.isArray(a.requirementFiles) ? a.requirementFiles : []).map((f: any) => clip(f?.label, 40)).filter(Boolean);
  if (a.completionConsentsAt && (!forms.length || files.length)) add(a.completionConsentsAt, files.length ? 'Files sent from their link' : 'Forms signed', 'form', files.length ? files.slice(0, 4).join(', ') : undefined, 'good');

  // Messages from them: their running-late note, and their texts while the visit was coming up.
  if (a.clientRunningLateAt) add(a.clientRunningLateAt, a.clientLateNote ? `“${clip(a.clientLateNote, 160)}”` : `${who} said they’re running late`, 'reply',
    [a.clientLateNote ? `From ${who}` : '', Number(a.clientLateMinutes) > 0 ? `about ${Number(a.clientLateMinutes)} minutes` : ''].filter(Boolean).join(', ') || undefined, 'warn');
  const from = ms(a.createdAt) || ms(a.startTime) - 30 * 86400000; const until = (ms(a.actualEndTime) || ms(a.endTime) || ms(a.startTime)) + 6 * 3600000;
  for (const t of o.texts || []) {
    const at = ms(t.at); if (!Number.isFinite(at) || at < from || at > until || !t.body) continue;
    add(t.at, `“${clip(t.body, 160)}”`, 'reply', `Text from ${who}`);
  }

  // At the visit.
  const status = String(a.checkInStatus || '');
  if (status && status !== 'arrived' && a.checkInStatusTimestamp) add(a.checkInStatusTimestamp, status === 'on_my_way' || status === 'on_the_way' ? `${who} is on the way` : status === 'running_late' ? `${who} is running late` : words(status), 'onTheWay', undefined, status === 'running_late' ? 'warn' : 'plain');
  const arrived = a.arrivedAt || (status === 'arrived' || a.status === 'checked_in' ? a.checkedInAt || a.checkInStatusTimestamp : null);
  add(arrived, 'Arrived', 'arrived', undefined, 'good', named(a.checkedInBy?.id || a.checkedInById, a.checkedInBy?.name));
  add(a.actualStartTime, 'Started', 'started', undefined, 'good', named(a.startedBy?.id || a.staffId, a.startedBy?.name));
  for (const p of Array.isArray(a.providerAssignments) ? a.providerAssignments : []) {
    if (!p) continue;
    if (p.isMidServiceHandoff) {
      add(p.assignedAt, `Handed to ${nameOf(p.staffId) || 'another provider'}`, 'handoff', [p.previousStaffId ? `From ${nameOf(p.previousStaffId) || 'their provider'}` : '', p.serviceName ? clip(p.serviceName, 60) : '', p.reason ? `“${clip(p.reason, 100)}”` : ''].filter(Boolean).join(', ') || undefined, 'plain', member(p.staffId));
    } else {
      add(p.assignedAt, `${clip(p.serviceName, 60) || 'An add-on'} with ${nameOf(p.staffId) || 'another provider'}`, 'assigned', p.isConcurrent ? 'At the same time as the main service' : undefined, 'plain', member(p.staffId));
    }
  }
  add(a.actualEndTime, 'Finished', 'finished', undefined, 'good', named(a.finishedBy?.id, a.finishedBy?.name));

  // Paid. A checkout: what the visit came to (after its share of any discounts, as checkout keeps it), with the deposit
  // that checkout took off and how it was paid; the deposit when it was paid, a tip, a card fee and a refund each on
  // their own line. Payments with no checkout of their own are each a line.
  const tx = (o.transactions || []).filter((t: any) => t && t.voided !== true && !t.voidOf);
  const isDeposit = (t: any) => t.category === 'Retainers' || /deposit/i.test(String(t.description || ''));
  const isTip = (t: any) => /tip|gratuity/i.test(String(t.category || ''));
  const isFee = (t: any) => /surcharge|card fee|processing fee|convenience/i.test(`${t.category || ''} ${t.description || ''}`);
  const income = tx.filter((t: any) => (!t.type || t.type === 'income') && !t.reversalOf && !t.refundOf && (Number(t.amount) || 0) > 0);
  const staffByName = (n: any) => { const f = first(n).toLowerCase(); return f ? staff.find((m: any) => first(m?.name).toLowerCase() === f)?.id || null : null; };
  const howPaid = (lines: any[]) => { const card = lines.find((t: any) => t.cardLast4)?.cardLast4; const m = lines.find((t: any) => t.paymentMethod || t.method);
    return card ? `card ending ${clip(card, 4)}` : m ? clip(m.paymentMethod || m.method, 30).replace(/_/g, ' ') : ''; };
  const cap = (x: string) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
  for (const t of income.filter(isDeposit)) add(t.date || t.createdAt, `Deposit paid ${money(Number(t.amount) || 0)}`, 'paid', t.cardLast4 ? `Card ending ${clip(t.cardLast4, 4)}` : undefined, 'good');
  for (const t of income.filter((x: any) => !isDeposit(x) && isFee(x))) add(t.date || t.createdAt, `Card fee ${money(Number(t.amount) || 0)}`, 'paid');
  const done = new Set<string>();
  const ses = String(a.checkoutSessionId || '');
  const came = Number(a.revenuePaid ?? a.revenue);
  if (a.checkedOutAt && Number.isFinite(came)) {
    const lines = income.filter((t: any) => ses && String(t.checkoutSessionId || '') === ses && !isDeposit(t) && !isFee(t));
    const applied = tx.filter((t: any) => t.type === 'expense' && /deposit applied/i.test(String(t.category || '')) && (!ses || String(t.checkoutSessionId || '') === ses)).reduce((s: number, t: any) => s + Math.abs(Number(t.amount) || 0), 0);
    const tips = lines.filter(isTip).reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);
    add(a.checkedOutAt, `Checked out, ${money(came)}`, 'paid', cap([applied > 0 ? `the ${money(applied)} deposit taken off` : '', howPaid(lines.filter((t: any) => !isTip(t)))].filter(Boolean).join(', ')) || undefined, 'good', named(staffByName(a.checkedOutBy), a.checkedOutBy));
    if (tips > 0) add(a.checkedOutAt, `Tip ${money(tips)}`, 'paid', undefined, 'good');
    if (ses) done.add(ses);
  }
  const rest = income.filter((t: any) => !isDeposit(t) && !isFee(t) && !(t.checkoutSessionId && done.has(String(t.checkoutSessionId))));
  const groups = new Map<string, any[]>();
  rest.forEach((t: any, i: number) => { const k = String(t.checkoutSessionId || `one_${t.id || i}`); groups.set(k, [...(groups.get(k) || []), t]); });
  for (const lines of Array.from(groups.values())) {
    const at = lines.map((t: any) => String(t.date || t.createdAt || '')).filter(Boolean).sort()[0];
    const tips = lines.filter(isTip).reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0); const paid = lines.filter((t: any) => !isTip(t)).reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);
    if (paid > 0) add(at, `Paid ${money(paid)}`, 'paid', cap(howPaid(lines)) || undefined, 'good');
    if (tips > 0) add(at, `Tip ${money(tips)}`, 'paid', undefined, 'good');
  }
  for (const t of tx) {
    if (!(t.type === 'refund' || t.type === 'reversal' || t.category === 'Refunds' || ((t.reversalOf || t.refundOf) && (Number(t.amount) || 0) < 0))) continue;
    add(t.date || t.createdAt, `Refunded ${money(Math.abs(Number(t.amount) || 0))}`, 'refund', t.description ? clip(t.description, 80) : undefined);
  }

  // Running late or not coming.
  if (a.suspectedNoShowAt) add(a.suspectedNoShowAt, 'Not here yet, flagged', 'noShow', Number(a.lateTimeMinutes) > 0 ? `${Number(a.lateTimeMinutes)} minutes past the start` : undefined, 'warn');
  if (a.noShowEscalatedAt) add(a.noShowEscalatedAt, 'A manager was asked about the no-show', 'noShow', undefined, 'warn');
  if (a.suspectedNoShowClearedAt) add(a.suspectedNoShowClearedAt, 'No-show flag cleared', 'noShow', undefined, 'plain', member(a.suspectedNoShowClearedBy));
  if (a.noShowConfirmedAt) add(a.noShowConfirmedAt, 'Marked as a no-show', 'noShow', undefined, 'warn', member(a.noShowConfirmedBy));
  if (!a.isEscalated && a.resolvedAt) add(a.resolvedAt, 'The issue was resolved', 'change', a.resolutionNotes ? clip(a.resolutionNotes, 100) : undefined, 'good', member(a.resolvedBy));
  if (a.incident?.date) add(a.incident.date, `Incident: ${clip(a.incident.type, 60) || 'logged'}`, 'note', a.incident.severity ? clip(a.incident.severity, 20) : undefined, 'warn');
  if (a.sessionNote?.addedAt) add(a.sessionNote.addedAt, 'Session note added', 'note', undefined, 'plain', member(a.sessionNote.addedBy));
  if (a.visitOutcome?.recordedAt) add(a.visitOutcome.recordedAt, 'How it went recorded', 'note', [a.visitOutcome.satisfactionRating ? `${a.visitOutcome.satisfactionRating} of 5` : '', a.visitOutcome.adverseReaction ? 'a reaction noted' : ''].filter(Boolean).join(', ') || undefined);

  // Deposit and fee outcomes.
  if (a.depositForfeitedAt) add(a.depositForfeitedAt, 'Deposit kept', 'paid', a.depositForfeitedReason ? clip(a.depositForfeitedReason, 80) : undefined, 'warn');
  if (a.depositConvertedToCreditAt) add(a.depositConvertedToCreditAt, 'Deposit turned into store credit', 'paid', undefined, 'good');
  if (a.depositRefundedAt) add(a.depositRefundedAt, `Deposit refunded${Number(a.depositRefundedAmountCents) > 0 ? ` ${money(Number(a.depositRefundedAmountCents) / 100)}` : ''}`, 'refund');
  const dd = o.depositDecision;
  if (dd?.decidedAt) add(dd.decidedAt, `Deposit decision: ${words(dd.outcome).toLowerCase()}`, 'paid', Number(dd.amountDollars) > 0 ? money(Number(dd.amountDollars)) : undefined, 'plain', member(dd.decidedBy));
  if (dd?.resolvedAt) add(dd.resolvedAt, `Deposit ${words(dd.outcome).toLowerCase()}, done`, 'paid', undefined, 'good', member(dd.resolvedBy));
  if (a.waivedAt) add(a.waivedAt, 'Cancellation fee waived', 'paid', undefined, 'good', member(a.waivedBy));
  const ce = o.cancellation;
  if (ce?.processedAt && ce?.chargeStatus) {
    const W: Record<string, string> = { charged: 'Cancellation fee charged', failed: 'Cancellation fee didn’t go through', uncollected: 'No card on file, fee added to their balance', waived: 'Cancellation fee waived', balance: 'Fee added to their balance' };
    add(ce.processedAt, W[ce.chargeStatus] || 'Cancellation fee handled', 'paid', undefined, ce.chargeStatus === 'charged' || ce.chargeStatus === 'waived' ? 'plain' : 'warn');
  }

  // Changes, and who made them.
  if (a.lastRescheduledAt) add(a.lastRescheduledAt, 'Moved to a new time', 'moved', Number(a.rescheduleCount) > 1 ? `Moved ${Number(a.rescheduleCount)} times in all` : undefined, 'plain', member(a.lastRescheduledBy));
  if (a.todayGoal?.at && a.todayGoal?.text) add(a.todayGoal.at, 'Today’s goal set', 'goal', undefined, 'plain', named(a.todayGoal.by, a.todayGoal.byName));
  const ck = a.visitCheck;
  if (ck?.at) add(ck.at, `${clip(ck.name, 60) || o.checkTitle || 'Check before starting'} done`, 'check', ck.okay === 'no' ? 'Not okay to go ahead' : ck.okay === 'adjusted' ? 'Okay with changes' : undefined, ck.okay === 'no' ? 'warn' : 'plain', named(ck.by, ck.byName));
  // The cancellation: its own record says who canceled and how; else the visit's fields.
  const cr = o.cancelRecord;
  if (cr && (cr.timestamp || cr.at || cr.createdAt)) add(cr.timestamp || cr.at || cr.createdAt, clip(cr.summary, 160) || 'Canceled', 'canceled', undefined, 'warn', cr.actor?.type === 'system' ? undefined : named(cr.actor?.id || cr.userId, cr.actor?.name || cr.userName));
  else if (a.cancelledAt) add(a.cancelledAt, 'Canceled', 'canceled', a.cancellationReason ? words(a.cancellationReason) : undefined, 'warn', member(a.cancelledBy));
  for (const e of o.activity || []) {
    const act = String(e.action || '');
    const title = clip(e.summary, 160) || words(act.replace(/[.]/g, ' '));
    const kind: ActivityKind = /cancel/.test(act) ? 'canceled' : /reschedul|move/.test(act) ? 'moved' : /refund/.test(act) ? 'refund' : /deposit|fee|charge|paid|payment|credit/.test(act) ? 'paid'
      : /check.?in|arriv/.test(act) ? 'arrived' : /no.?show/.test(act) ? 'noShow' : /link|sent|message|text|email/.test(act) ? 'email' : /book/.test(act) ? 'booked' : 'change';
    add(e.at || e.createdAt || e.timestamp, title, kind, undefined, /cancel|no.?show|waiv|override|declin|fail/.test(act) ? 'warn' : 'plain', e.actor?.type === 'system' ? undefined : named(e.actor?.id, e.actor?.name));
  }

  // Oldest first; the same kind of line at the same minute once (a field and its log line).
  out.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
  const seen = new Set<string>();
  return out.filter((i) => { const k = `${i.title.toLowerCase()}|${i.at.slice(0, 16)}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

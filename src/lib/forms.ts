// src/lib/forms.ts — ONE RULE FOR "WHAT DOES THIS VISIT STILL NEED SIGNED?" (Forms and documents, boards FormsBook,
// FormsAfter, FormsOwner). Every screen asks here: the booking sheet, the visit link, the desk, the planner sheet, the
// staff portal, the walk-in kiosk, phone bookings and the reminders. Before, each had its own copy (18 months in some,
// forever in others), so a form signed online counted as missing at the desk.
//
// The rule: a form a client signed stays on file until its WORDING changes (each wording has its own version, below)
// or the business's time limit passes (Settings: "A signed form lasts", 12 months unless the business chooses), unless
// the form must be signed at every visit. A form that asks "anything changed?" (its own choice; older Intake forms do)
// gets that one question at the next booking instead of the whole form again (Settings: Forms on file). Each form says
// what kind it is (RX-01 S1: intake, consultation, consent, waiver, service questions, eligibility, policy, custom) and
// whether its answers are private, for any kind of business. Works in the browser and on the server.
//
// Each form can also keep its own schedule (the form's page, board BQ-01): asked at every visit, at a client's first
// visit only, the first time they book one of its services, once (until its wording changes), or again every so many
// months; when it's due (with the booking, two days or a day before, or at check-in); and what happens if it isn't
// done (asked at check-in, the team asked, or the time let go). A form without its own keeps the rules above.

export type FormRules = {
  /** How long a signed form lasts, in months; 0 = until its wording changes. */
  lastsMonths: number;
  /** Forms on file that ask "anything changed?": ask that at each booking, or the whole form each time. */
  health: 'changed' | 'every';
  /** Signing for someone under 18 asks for the guardian's name and how they're related. */
  guardian: boolean;
  /** Forms signed on paper: what they wrote can be read for the team to check (uses AI credits; off until turned on). */
  readHandwriting?: boolean;
};
export const FORM_RULES_DEFAULT: FormRules = { lastsMonths: 12, health: 'changed', guardian: true, readHandwriting: false };
export const LASTS_CHOICES = [0, 6, 12, 18, 24] as const;

export function formRulesOf(tenant: any): FormRules {
  const r = tenant?.formRules || {};
  const m = Number(r.lastsMonths);
  return {
    lastsMonths: (LASTS_CHOICES as readonly number[]).includes(m) ? m : FORM_RULES_DEFAULT.lastsMonths,
    health: r.health === 'every' ? 'every' : 'changed',
    guardian: r.guardian !== false,
    readHandwriting: r.readHandwriting === true,
  };
}

// ── A form's own schedule (board BQ-01) ─────────────────────────────────────────────────────────────────────────────
/** When it's asked: at every visit; only at a client's first visit with the business (anyone who's been before is never
 *  asked); the first time they book one of its services, then kept; once, until its wording changes; or again every
 *  `months` months. */
export type FormAskWhen = 'every' | 'first_visit' | 'first_service' | 'once' | 'months';
/** When it's due: signed to book; 48 or 24 hours before; or asked at check-in instead of before the visit. */
export type FormSend = 'booking' | 48 | 24 | 'checkin';
/** If it isn't done by then: asked at check-in, the team asked, or the time let go. */
export type FormIfLate = 'checkin' | 'ask' | 'release';
export const FORM_MONTHS = [6, 12, 18, 24] as const;
export type FormSchedule = { ask: FormAskWhen; months: number; send: FormSend | null; ifLate: FormIfLate | null; own: boolean };
const ASK_WHENS: FormAskWhen[] = ['every', 'first_visit', 'first_service', 'once', 'months'];
/** A form's schedule: its own, or (before it has one) the business's rules, so nothing changes until someone sets it.
 *  `send` and `ifLate` are null unless the form sets them: then each service's own rule decides (formsRuleOf). */
export function scheduleOf(form: any, rules: FormRules = FORM_RULES_DEFAULT): FormSchedule {
  const s = form?.schedule && typeof form.schedule === 'object' ? form.schedule : null;
  const m = Number(s?.months);
  const months = (FORM_MONTHS as readonly number[]).includes(m) ? m : rules.lastsMonths > 0 ? rules.lastsMonths : 12;
  const send: FormSend | null = s?.send === 'booking' || s?.send === 'checkin' ? s.send : Number(s?.send) === 48 ? 48 : Number(s?.send) === 24 ? 24 : null;
  const ifLate: FormIfLate | null = s?.ifLate === 'checkin' || s?.ifLate === 'ask' || s?.ifLate === 'release' ? s.ifLate : null;
  if (s && ASK_WHENS.includes(s.ask)) return { ask: s.ask, months, send, ifLate, own: true };
  return { ask: form?.requiresEveryAppointment ? 'every' : rules.lastsMonths > 0 ? 'months' : 'once', months, send, ifLate, own: false };
}
/** What a form's schedule saves as (the form's page). requiresEveryAppointment follows it, for anything that still reads that. */
export function schedulePatch(s: { ask: FormAskWhen; months?: number; send?: FormSend | null; ifLate?: FormIfLate | null }): Record<string, any> {
  const months = (FORM_MONTHS as readonly number[]).includes(Number(s.months)) ? Number(s.months) : 12;
  return { schedule: { ask: s.ask, ...(s.ask === 'months' ? { months } : {}), send: s.send ?? null, ifLate: s.ifLate ?? null }, requiresEveryAppointment: s.ask === 'every' };
}
/** The schedule in a few words, for lists: "Once, kept on file", "Every 12 months"… */
export function scheduleWords(s: FormSchedule): string {
  return s.ask === 'every' ? 'Every visit' : s.ask === 'first_visit' ? 'First visit only' : s.ask === 'first_service' ? 'First time for one of its services'
    : s.ask === 'once' ? 'Once, kept on file' : `Again every ${s.months} months`;
}

/** The version of a form's wording: changes whenever anything a client reads or answers changes (the title, the
 *  wording, a question, its choices, whether it's required), and never otherwise (so re-saving the same words keeps it). */
export function formVersion(form: any): string {
  const f = form || {};
  const words = JSON.stringify([
    String(f.title || '').trim(), String(f.content || '').trim(), !!f.requiresSignature, !!f.requiresGuardianSignature,
    (Array.isArray(f.fields) ? f.fields : []).map((x: any) => [String(x?.type || ''), String(x?.label || '').trim(), (Array.isArray(x?.options) ? x.options : []).map((o: any) => String(o).trim()), !!x?.required]),
  ]);
  let h = 0x811c9dc5;   // FNV-1a, 32 bits: the same answer in every browser and on the server
  for (let i = 0; i < words.length; i++) { h ^= words.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `v${h.toString(36)}`;
}

/** What kind of form it is, for any business (RX-01 S1). Older forms say it with their category (Intake, Waiver, Release). */
export type FormType = 'intake' | 'consultation' | 'consent' | 'waiver' | 'service' | 'eligibility' | 'policy' | 'custom';
export const FORM_TYPES: { type: FormType; label: string; help: string }[] = [
  { type: 'intake', label: 'Intake questionnaire', help: 'About them, asked once and kept' },
  { type: 'consultation', label: 'Consultation', help: 'Before a first or complex service' },
  { type: 'consent', label: 'Consent', help: 'Agreeing to a service' },
  { type: 'waiver', label: 'Liability waiver', help: 'Signed, with a copy kept' },
  { type: 'service', label: 'Service questions', help: 'What the provider needs to know' },
  { type: 'eligibility', label: 'Eligibility', help: 'Whether a service can go ahead' },
  { type: 'policy', label: 'Policy acknowledgment', help: 'Read and agreed' },
  { type: 'custom', label: 'Custom', help: 'Anything else' },
];
const LEGACY_INTAKE = (form: any) => String(form?.category || '') === 'Intake';
export function formTypeOf(form: any): FormType {
  const t = form?.formType; if (FORM_TYPES.some((x) => x.type === t)) return t as FormType;
  const c = String(form?.category || ''); return c === 'Intake' ? 'intake' : c === 'Waiver' ? 'waiver' : c === 'Release' ? 'consent' : 'custom';
}
export const formTypeLabel = (form: any) => FORM_TYPES.find((x) => x.type === formTypeOf(form))!.label;
/** Private answers: seen only by people allowed to see private notes, and every opening is recorded. A form's own
 *  choice; an older Intake form is private. */
export const isPrivateForm = (form: any) => (typeof form?.privateAnswers === 'boolean' ? form.privateAnswers : LEGACY_INTAKE(form));
/** On file, it asks "anything changed?" instead of the whole form, until it's renewed. A form's own choice; an older
 *  Intake form does. */
export const asksChanged = (form: any) => (typeof form?.askChanged === 'boolean' ? form.askChanged : LEGACY_INTAKE(form));
/** Counts as the visit's intake (reminders, starting a visit): an intake questionnaire, or any form with private answers. */
export const isIntakeLike = (form: any) => formTypeOf(form) === 'intake' || isPrivateForm(form);
/** The category older screens and records read, kept in step with the type (a custom form keeps its own name). */
export function categoryForType(type: FormType, was?: any): string {
  if (type === 'intake') return 'Intake'; if (type === 'waiver') return 'Waiver'; if (type === 'consent') return 'Release';
  return was && !['Intake', 'Waiver', 'Release'].includes(String(was)) ? String(was) : 'General';
}

// ── Is a form finished? (the booking sheet's form screen, and the server checking what it was sent) ──────────────
/** Who completes a form for someone under 18: their name, how they're related, and their tick that they agree. */
export type Guardian = { on: boolean; name: string; relationship: string; consent?: boolean };
const NOT_QUESTION = new Set(['heading', 'paragraph']);
/** A signature typed instead of drawn: kept as the words, marked as typed. */
export const TYPED = 'typed:';
/** The form screen's own marks, kept beside the answers and never sent as answers (a question's own id can start with
 *  "__" too, so only these are left out). */
export const FORM_META: ReadonlySet<string> = new Set(['__signedName', '__read', '__seen']);
/** A real signature: a drawn picture (not a blank pad) or typed words. */
export const isSignature = (v: any) => typeof v === 'string' && ((/^data:image\/png;base64,/.test(v) && v.length >= 80) || (v.startsWith(TYPED) && v.slice(TYPED.length).trim().length > 0));
const answered = (f: any, v: any) => f?.type === 'signature' ? isSignature(v)
  : v !== undefined && v !== null && !(typeof v === 'string' && !v.trim()) && !(Array.isArray(v) && v.length === 0);
/** A form's fields: its own (with a signature added when it asks for one and has none), or its plain wording. */
export function fieldsOf(form: any): any[] {
  const fs: any[] = Array.isArray(form?.fields) ? form.fields.filter(Boolean) : [];
  const sign = { id: 'signature', type: 'signature', label: 'Your signature' };
  if (fs.length) return form?.requiresSignature && !fs.some((f) => f?.type === 'signature') ? [...fs, sign] : fs;
  return [...(form?.content ? [{ id: 'content', type: 'paragraph', label: String(form.content) }] : []), ...(form?.requiresSignature ? [sign] : [])];
}
export const hasSignature = (form: any) => fieldsOf(form).some((f) => f.type === 'signature');
export const questionsOf = (form: any) => fieldsOf(form).filter((f) => !NOT_QUESTION.has(f.type));
/** A form with wording and nothing to answer or sign: it asks "I've read this". */
export const wordingOnly = (form: any) => questionsOf(form).length === 0;
/** About how long a form takes, in minutes (reading at 200 words a minute, a few seconds a question). */
export function formMinutes(form: any): number {
  const fs = fieldsOf(form);
  const words = fs.filter((f) => NOT_QUESTION.has(f.type)).reduce((n, f) => n + String(f.label || '').split(/\s+/).length, 0);
  const secs = words * 0.3 + questionsOf(form).filter((f) => f.type !== 'signature').length * 12 + (hasSignature(form) ? 20 : 0);
  return Math.max(1, Math.round(secs / 60));
}
/** Is a guardian completing this form? Always for a form that needs one; otherwise when they say so (and the business asks). */
export const guardianSigns = (form: any, g?: Guardian | null, guardianAsk = true) => !!form?.requiresGuardianSignature || (guardianAsk && !!g?.on && hasSignature(form));
/** What's still missing on a form: questions without an answer, a real signature and the signer's name, the guardian's
 *  details and consent, "I've read this" on a form with only wording, and (on a form with nothing it requires) opening
 *  it at all. Answers keep their own keys; "__signedName", "__read" and "__seen" are the form screen's own. */
export function formLeft(form: any, a: Record<string, any> = {}, g?: Guardian | null, guardianAsk = true): number {
  const req = questionsOf(form).filter((f) => f.required !== false);
  let n = req.filter((f) => !answered(f, a[f.id])).length;
  if (hasSignature(form) && !String(a.__signedName || '').trim()) n++;
  if (wordingOnly(form) && a.__read !== true) n++;
  if (guardianSigns(form, g, guardianAsk) && !(String(g?.name || '').trim() && String(g?.relationship || '').trim() && g?.consent === true)) n++;
  if (!req.length && !wordingOnly(form) && !hasSignature(form) && a.__seen !== true) n++;
  return n;
}
// ── When forms are due (board FormsAfter) ─────────────────────────────────────────────────────────────────────────
/** Forms are due a day before the visit, so the team sees them in time (a service can ask for two days). */
export const FORMS_DUE_HOURS = 24;
/** When a visit's forms are due: `hours` before it starts (a day unless the service says otherwise), or at its start for
 *  a visit booked after that. */
export function formsDueAt(startIso: any, bookedIso?: any, hours: number = FORMS_DUE_HOURS): string | null {
  const s = toMs(startIso); if (!s) return null;
  const due = s - (hours === 48 ? 48 : FORMS_DUE_HOURS) * 3600e3; const b = toMs(bookedIso);
  return new Date(b && due < b ? s : due).toISOString();
}

// ── A service's own rule for its forms (Settings › Forms and documents, board FormsOwner) ─────────────────────────────
/** When: 'booking' (online, they're done to book; a visit the team books is due a day before), or 24 / 48 hours before.
 *  If they aren't done by then: 'off' (check-in goes through them, or a reminder only, as service.readiness.forms says),
 *  'auto' (the time is released, nothing charged) or 'ask' (the team is asked whether to release it). own: the service
 *  set its own rule (otherwise Automations' "consent form unsigned" applies, as before). */
export type FormsDue = 'booking' | 24 | 48;
export type FormsRule = { due: FormsDue; dueHours: number; release: 'off' | 'auto' | 'ask'; own: boolean };
export function formsRuleOf(service: any): FormsRule {
  const r = service?.formsRule && typeof service.formsRule === 'object' ? service.formsRule : null;
  const due: FormsDue = r?.due === 'booking' ? 'booking' : Number(r?.due) === 48 ? 48 : 24;
  const release = r?.release === 'auto' || r?.release === 'ask' ? r.release : 'off';
  return { due, dueHours: due === 48 ? 48 : 24, release, own: !!r };
}
/** One visit's forms, timed together: each form's own "when it's due" and "if it isn't done" where it has them, the
 *  service's rule for the rest. Forms asked at check-in (atCheckin) are left out of the rest: they never set a due
 *  time, a reminder or a release. atBooking: forms that must be signed to book online. The earliest due wins, and the
 *  firmest "if it isn't done" among the forms due before the visit: let the time go, then ask the team. */
export type VisitFormsRule = FormsRule & { atCheckin: string[]; atBooking: string[] };
export function visitFormsRule(service: any, forms: any[] = []): VisitFormsRule {
  const base = formsRuleOf(service);
  const list = (forms || []).filter(Boolean);
  if (!list.length) return { ...base, atCheckin: [], atBooking: [] };
  const rel = (l: FormIfLate | null): 'off' | 'auto' | 'ask' => (l === 'release' ? 'auto' : l === 'ask' ? 'ask' : l === 'checkin' ? 'off' : base.release);
  // A first-visit form is never needed to book: a booking can't know yet whether it's their first visit, so it's asked
  // on the visit link once the visit does (a day before).
  const timed = list.map((f) => { const s = scheduleOf(f); const send = (s.send ?? base.due) as FormSend;
    return { id: String(f.id || ''), send: s.ask === 'first_visit' && send === 'booking' ? 24 : send, release: rel(s.ifLate), own: s.send !== null || s.ifLate !== null }; });
  const atCheckin = timed.filter((x) => x.send === 'checkin').map((x) => x.id);
  const before = timed.filter((x) => x.send !== 'checkin');
  const atBooking = before.filter((x) => x.send === 'booking').map((x) => x.id);
  const due: FormsDue = atBooking.length ? 'booking' : before.some((x) => x.send === 48) ? 48 : before.length ? 24 : base.due;
  const release = before.some((x) => x.release === 'auto') ? 'auto' : before.some((x) => x.release === 'ask') ? 'ask' : 'off';
  return { due, dueHours: due === 48 ? 48 : 24, release, own: base.own || timed.some((x) => x.own), atCheckin, atBooking };
}

/** Does this service offer inspiration photos when it's booked? Yes unless the business switched them off for it. */
export const asksInspirationPhotos = (service: any) => service?.inspirationPhotos !== 'off';

/** Does a visit's request ask for more than its forms and documents (a card or deposit, a policy, an emergency contact,
 *  a marketing choice, things to confirm)? Then the visit link's "Send" finishes it; otherwise the last form does. */
export const requestAsksMore = (rec: any) => !!rec && (rec.skipCardStep !== true || rec.requestMarketingConsent === true || rec.requestEmergencyContact === true || (Array.isArray(rec.acknowledgments) && rec.acknowledgments.length > 0));

/** A form as the server was sent it (answers, the name it was signed in, "I've read this", the guardian): finished? */
export function sentFormDone(form: any, f: { formData?: any; signedName?: any; acknowledged?: any; guardian?: any }, rules: FormRules = FORM_RULES_DEFAULT): boolean {
  const g = f.guardian && f.guardian.confirmed === true ? { on: true, name: String(f.guardian.name || ''), relationship: String(f.guardian.relationship || ''), consent: true } : null;
  return formLeft(form, { ...(f.formData || {}), __signedName: f.signedName || '', __read: f.acknowledged === true, __seen: true }, g, rules.guardian) === 0;
}

export type OnFile = { signedAt?: any; version?: string | null; everyVisit?: boolean; guardian?: boolean; formTitle?: string | null; confirmedAt?: string | null; source?: string | null; appointmentId?: string | null };

/** What the client record says about one form: the signedForms map (formId → when, which version), the field the
 *  kiosk used to write by mistake ("signedForms.<id>" stored as one literal name), or an older list of ids. */
export function onFileEntry(client: any, formId: string): OnFile | null {
  const map = client?.signedForms && typeof client.signedForms === 'object' && !Array.isArray(client.signedForms) ? client.signedForms : {};
  const asEntry = (e: any): OnFile | null => {
    if (!e) return null;
    const bare = typeof e !== 'object' || e instanceof Date || typeof e.toDate === 'function' || 'seconds' in e || '_seconds' in e;
    return bare ? { signedAt: e } : (e as OnFile);
  };
  // The map, or the dotted field the kiosk wrote by mistake: whichever was signed more recently.
  const a = asEntry(map[formId]), b = asEntry(client?.[`signedForms.${formId}`]);
  const e = a && b ? (toMs(b.signedAt) > toMs(a.signedAt) ? b : a) : a || b;
  if (e) return e;
  const ids: string[] = [...(Array.isArray(client?.signedConsentIds) ? client.signedConsentIds : []), ...(Array.isArray(client?.signedFormIds) ? client.signedFormIds : [])].map(String);
  return ids.includes(formId) ? { signedAt: null } : null;
}

/** A date as stored anywhere (an ISO string, a Firestore Timestamp, {seconds}, a number, a Date): milliseconds, or 0. */
export function toMs(v: any): number {
  if (!v) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v instanceof Date) return v.getTime() || 0;
  if (typeof v?.toDate === 'function') { try { return v.toDate().getTime() || 0; } catch { return 0; } }
  if (typeof v === 'object' && Number.isFinite(Number(v.seconds ?? v._seconds))) return Number(v.seconds ?? v._seconds) * 1000;
  const t = Date.parse(String(v)); return Number.isFinite(t) ? t : 0;
}

/** When this rule began. A form signed before it (no version on file) counts its time from here, so nobody who signed
 *  under the old rules is suddenly asked again (or held up at the desk) the day it starts. */
export const RULES_BEGAN = Date.parse('2026-11-03T00:00:00Z');

// Whole months between two moments, by the calendar in UTC (so the server and every browser agree).
const monthsBetween = (a: Date, b: Date) => (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - (b.getUTCDate() < a.getUTCDate() ? 1 : 0);

export type FormState = 'current' | 'changed' | 'expired' | 'every' | 'none' | 'skip';
/** Where one form stands for one client. The form itself (when a screen has it) tells whether its wording changed
 *  since they signed, whether it's signed at every visit, whether it needs a guardian, and its own schedule. 'skip': not
 *  asked of this client at all (a first-visit form, for someone who's been before). ctx.firstVisit: whether this visit
 *  is the client's first with the business; unknown, a first-visit form is asked as usual. */
export function formStateOf(form: any | null, entry: OnFile | null, rules: FormRules = FORM_RULES_DEFAULT, now = new Date(), ctx: { firstVisit?: boolean } = {}): FormState {
  const sch = form ? scheduleOf(form, rules) : null;
  // Asked only at a first visit: anyone who's been before is never asked, and never held up by it.
  if (sch?.ask === 'first_visit' && ctx.firstVisit === false) return 'skip';
  if (!entry) return 'none';
  // Signed at every visit: the form as it is now decides (a flag stored when they signed only counts without it).
  if (sch ? sch.ask === 'every' : !!entry.everyVisit) return 'every';
  // A form that asks "anything changed?", which the business asks in full at every booking instead (unless the form has
  // a schedule of its own).
  if (form && asksChanged(form) && rules.health === 'every' && !sch?.own) return 'every';
  const versioned = !!entry.version;
  // Signed the first time they booked one of its services (or at their first visit): kept as it is, wording and all.
  if (sch && (sch.ask === 'first_service' || sch.ask === 'first_visit')) return form?.requiresGuardianSignature && versioned && !entry.guardian ? 'none' : 'current';
  if (form && versioned && entry.version !== formVersion(form)) return 'changed';   // from the words themselves, never a stored label
  // Signed before versions began, and the wording has changed since (the builder stamps when it does).
  if (form && !versioned && toMs(form.versionedAt) > toMs(entry.signedAt)) return 'changed';
  // A form that needs a guardian, signed (under this rule) without one: not on file.
  if (form?.requiresGuardianSignature && versioned && !entry.guardian) return 'none';
  // How long it lasts: the form's own months, kept until its wording changes, or the business's limit for one without.
  const lasts = sch ? (sch.ask === 'months' ? sch.months : 0) : rules.lastsMonths;
  if (lasts > 0) {
    let at = toMs(entry.signedAt);
    if (!versioned) at = Math.max(at, RULES_BEGAN);          // signed before this rule: counted from when it began
    if (!at) return 'expired';                               // a date that can't be read is never taken as current
    if (monthsBetween(new Date(at), now) >= lasts) return 'expired';
  }
  return 'current';
}
/** Is a form on file enough for this visit (nothing to sign)? Current, or not asked of this client at all. */
export const formOnFileEnough = (st: FormState) => st === 'current' || st === 'skip';
/** Whether a visit is the client's first: not, when the visit says so or the client record says they've been before
 *  (kept once the server has seen a finished visit: it never changes back); otherwise unknown. */
export const firstVisitOf = (apt: any, client?: any): boolean | undefined => (apt?.firstVisit === false || client?.beenBefore === true ? false : undefined);

/** The forms one visit asks for: its service's, any add-on's, and any the team added to the visit. */
export function formsAskedFor(apt: any, services: any[] = []): string[] {
  const ids = new Set<string>();
  for (const s of services) for (const x of (s?.requiredFormIds || s?.consentFormIds || [])) ids.add(String(x));
  for (const x of [...(apt?.requiredFormIds || []), ...(apt?.extraFormIds || [])]) ids.add(String(x));
  return [...ids].filter(Boolean);
}

/** Forms the team waived for this visit, with why (appointment.formsWaived: formId → { by, reason, at }). A waived form
 *  doesn't hold the visit up and isn't asked for again on it; it isn't on file, so the next visit asks as usual. */
export const waivedOnVisit = (apt: any): Map<string, { by?: string; reason?: string; at?: string }> => {
  const w = apt?.formsWaived && typeof apt.formsWaived === 'object' && !Array.isArray(apt.formsWaived) ? apt.formsWaived : {};
  return new Map(Object.entries(w).filter(([, v]) => v && typeof v === 'object').map(([k, v]: [string, any]) => [k, v]));
};
/** What the client reads for a form the team waived (never who waived it or why). */
export const CLIENT_WAIVED = 'Not needed this time';
/** Forms already signed for this visit (on the visit itself). */
export const signedOnVisit = (apt: any) => new Set<string>((Array.isArray(apt?.signedForms) ? apt.signedForms : []).map((f: any) => String(typeof f === 'string' ? f : f?.formId || f?.id || '')).filter(Boolean));

/** The forms this visit still needs signed: asked for, not signed on this visit, and not current on file. */
export function formsStillNeeded(o: { apt?: any; services?: any[]; ids?: string[]; client?: any; forms?: any[]; rules?: FormRules; now?: Date; firstVisit?: boolean }): string[] {
  const asked = o.ids || formsAskedFor(o.apt, o.services || []);
  const here = signedOnVisit(o.apt); const waived = waivedOnVisit(o.apt);
  const rules = o.rules || FORM_RULES_DEFAULT; const firstVisit = o.firstVisit ?? firstVisitOf(o.apt, o.client);
  return asked.filter((id) => !here.has(id) && !waived.has(id) && !formOnFileEnough(formStateOf((o.forms || []).find((f: any) => f?.id === id) || null, onFileEntry(o.client, id), rules, o.now, { firstVisit })));
}

export type FormAsk = { formId: string; title: string; ask: 'sign' | 'sign_again' | 'confirm' | 'done'; why: string; waived?: true; atCheckin?: true };
/** What a client is asked for each form, in plain words: sign it, sign it again (its wording changed, or it's been a
 *  while), confirm nothing's changed (a form on file that asks "anything changed?"), or nothing (on file, or signed for
 *  this visit). */
export function formAsks(o: { apt?: any; services?: any[]; ids?: string[]; client?: any; forms: any[]; rules?: FormRules; now?: Date; firstVisit?: boolean }): FormAsk[] {
  const asked = o.ids || formsAskedFor(o.apt, o.services || []);
  const here = signedOnVisit(o.apt); const rules = o.rules || FORM_RULES_DEFAULT;
  const confirmedHere = new Set<string>(Array.isArray(o.apt?.healthConfirmed) ? o.apt.healthConfirmed.map(String) : []);
  const firstVisit = o.firstVisit ?? firstVisitOf(o.apt, o.client);
  // A first-visit form isn't shown to someone who's been before at all.
  const shown = asked.filter((id) => here.has(id) || formStateOf(o.forms.find((f: any) => f?.id === id) || null, onFileEntry(o.client, id), rules, o.now, { firstVisit }) !== 'skip');
  return shown.map((id): FormAsk => {
    const form = o.forms.find((f: any) => f?.id === id) || null;
    const title = String(form?.title || 'Form');
    if (here.has(id)) return { formId: id, title, ask: 'done', why: 'Signed for this visit' };
    const w = waivedOnVisit(o.apt).get(id);
    // The team's reason is for the team: anything the client sees says only that it isn't needed this time (CLIENT_WAIVED).
    if (w) return { formId: id, title, ask: 'done', waived: true, why: `Waived${w.by ? ` by ${String(w.by).split(' ')[0]}` : ''}${w.reason ? `: ${String(w.reason).slice(0, 80)}` : ''}` };
    const entry = onFileEntry(o.client, id);
    const st = formStateOf(form, entry, rules, o.now, { firstVisit });
    // A form asked at check-in: still shown (it can be done early), and never holding anything up before the visit.
    const cin = form && scheduleOf(form, rules).send === 'checkin' ? { atCheckin: true as const } : {};
    if (st === 'none') return { formId: id, title, ask: 'sign', why: form?.requiresSignature || (form?.fields || []).some((f: any) => f?.type === 'signature') ? 'Read and sign' : 'A few questions', ...cin };
    if (st === 'every') return { formId: id, title, ask: 'sign', why: asksChanged(form) && rules.health === 'every' && !form?.requiresEveryAppointment ? 'Asked at every visit' : 'Signed at every visit', ...cin };
    if (st === 'changed') return { formId: id, title, ask: 'sign_again', why: 'The wording has changed since you signed', ...cin };
    if (st === 'expired') return { formId: id, title, ask: 'sign_again', why: 'It’s been a while since you signed', ...cin };
    const day = toMs(entry?.signedAt) ? new Date(toMs(entry?.signedAt)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
    if (asksChanged(form) && !confirmedHere.has(id)) return { formId: id, title, ask: 'confirm', why: day ? `On file since ${day}` : 'On file' };
    return { formId: id, title, ask: 'done', why: day ? `Signed ${day}, still current` : 'On file' };
  });
}

/** Documents a service asks for (photo ID and the like) that this client doesn't already have on file. */
export function filesStillNeeded(service: any, client: any): any[] {
  const reqs: any[] = Array.isArray(service?.requiredFileRequirements) ? service.requiredFileRequirements : [];
  const onFile: any[] = Array.isArray(client?.profileDocuments) ? client.profileDocuments : [];
  return reqs.filter((r) => r && (!r.persistToProfile || !onFile.some((d) => d?.requirementId === r.id && (d.files || []).length)));
}

/** Adds documents to a client's profile without dropping the ones already there: same requirement → the new files. */
export function mergeProfileDocuments(existing: any[], incoming: any[]): any[] {
  const out = [...(Array.isArray(existing) ? existing : [])];
  for (const d of incoming || []) {
    if (!d?.requirementId) continue;
    const i = out.findIndex((x) => x?.requirementId === d.requirementId);
    if (i >= 0) out[i] = d; else out.push(d);
  }
  return out.slice(-30);
}

/** A visit's list of signed forms kept within what one record can hold: when the answers together grow large, the older
 *  entries keep their name and date, and their answers move to the visit's own formAnswers records (moved: what the
 *  caller writes there, in the same batch). Nothing is dropped. */
export function fitOnVisit(list: any[], newest: number): { list: any[]; moved: any[] } {
  const out = Array.isArray(list) ? [...list] : [];
  if (JSON.stringify(out).length <= 500_000) return { list: out, moved: [] };
  const moved: any[] = [];
  const kept = out.map((x, i) => {
    if (i < out.length - newest && x && typeof x === 'object' && x.formData && Object.keys(x.formData).length) { moved.push(x); return { ...x, formData: {}, answersMoved: true }; }
    return x;
  });
  return { list: kept, moved };
}

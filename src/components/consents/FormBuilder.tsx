'use client';
// src/components/consents/FormBuilder.tsx — A FORM, BUILT IN PLAIN PIECES (board FormsBuilder, 16E). Settings › Forms
// and documents › a form. About it: its name, what kind it is (RX-01 S1: an intake questionnaire, a consultation,
// consent, a liability waiver, service questions, eligibility, a policy acknowledgment or custom, for any business),
// whether its answers are private, whether it asks "anything changed?" once it's on file, and whether a parent or
// guardian always signs. When it's asked
// (board BQ-01): at every visit, a first visit only, the first time for one of its services, once, or again every so
// many months; when it's due; what happens if it isn't done; and the services that ask for it (lib/forms scheduleOf).
// Then what it says and asks, in order: headings, wording,
// questions (a short or longer answer, one choice, several choices; each needs an answer or is optional), a photo, and a
// signature, each moved up or down or removed. Beside it, the form as clients see it, in the business's color (the same
// form screen the booking sheet and the visit link use). Saving gives changed wording a new version, so clients who
// signed before sign again at their next booking (lib/forms formVersion); a re-save of the same words keeps it.
// Deleting asks first and takes the form off the services that ask for it; what clients signed stays on their records.
import * as React from 'react';
import Link from 'next/link';
import { arrayRemove, arrayUnion, collection, doc, writeBatch, type Firestore } from 'firebase/firestore';
import { useTenant } from '@/context/TenantContext';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { SettingsPage, Toggle } from '@/components/settings/settings-ui';
import { FormRunner, type Guardian } from '@/components/booking/FormRunner';
import { FLOW_CSS } from '@/components/booking/flow-css';
import { PUBLIC_CSS, moodStyle } from '@/components/public/kit';
import { studioPage } from '@/lib/studio-page';
import { formVersion, formMinutes, formRulesOf, scheduleOf, schedulePatch, formsRuleOf, FORM_MONTHS, FORM_TYPES, formTypeOf, isPrivateForm, asksChanged, categoryForType, type FormType, type FormAskWhen, type FormSend, type FormIfLate } from '@/lib/forms';

export type Piece = { id: string; type: string; label: string; options?: string[]; required?: boolean };
const QUESTION_KINDS = [{ value: 'short-text', label: 'A short answer' }, { value: 'long-text', label: 'A longer answer' }, { value: 'multiple-choice', label: 'One choice' }, { value: 'checkboxes', label: 'Several choices' }];
const isQuestion = (t: string) => QUESTION_KINDS.some((q) => q.value === t);
const rid = () => `f_${Math.random().toString(36).slice(2, 10)}`;
/** A new form of these kinds starts with private answers (the owner can change it). */
export const PRIVATE_BY_DEFAULT: FormType[] = ['intake', 'consultation', 'eligibility'];
const PIECE_NAME: Record<string, string> = { heading: 'Heading', paragraph: 'Wording', 'image-upload': 'Photo', signature: 'Signature' };

/** What a form saves as, from the builder's draft. Each field keeps everything it had, with what was changed on top;
 *  a new piece left empty, or a new blank choice, is dropped; anything the form already had stays as it was, so a
 *  re-save of the same words keeps its version (lib/forms formVersion). A legacy plain-text form keeps its wording;
 *  a legacy "requires a signature" stays while a signature is among the pieces. */
export type Draft = { title: string; type: FormType; privateAnswers: boolean; askChanged: boolean; every: boolean; guardian: boolean; pieces: Piece[]; impliedSig: boolean; content?: string | null; contentMoved?: boolean;
  /** The form's own schedule, once it has one or someone sets it (otherwise the business's rules, and `every`). */
  schedule?: { ask: FormAskWhen; months?: number; send?: FormSend | null; ifLate?: FormIfLate | null } };
/** A field as the form had it (an older field without an id is matched by its place, as the builder named it). */
const originalOf = (orig: any[], id: string) => orig.find((f) => f?.id === id) || (/^field_\d+$/.test(id) && !orig[Number(id.slice(6))]?.id ? orig[Number(id.slice(6))] : undefined);
export function formPatch(d: Draft, was?: any): Record<string, any> {
  const orig: any[] = Array.isArray(was?.fields) ? was.fields.filter(Boolean) : [];
  const origOf = (id: string) => originalOf(orig, id);
  // A piece with no wording is kept only when the form already had it that way (a new or cleared one is stopped first).
  const fields = d.pieces.filter((p) => String(p.label || '').trim() || p.type === 'signature' || (origOf(p.id) && !String(origOf(p.id)?.label || '').trim())).map((p) => {
    const o = origOf(p.id); const label = String(p.label || '').trim();
    const f: any = { ...(o || {}), id: p.id, type: p.type, label: label || (p.type === 'signature' && !o ? 'Your signature' : '') };
    if (Array.isArray(p.options)) { const before: string[] = Array.isArray(o?.options) ? o.options.map(String) : []; f.options = p.options.map(String).filter((x) => x.trim() || before.includes(x)).map((x) => x.trim()); }
    if (p.required !== undefined) f.required = p.required; else delete f.required;
    return f;
  });
  return {
    // Its kind, and the two choices that used to come only with “health questions”. The category older screens read
    // follows the kind. None of these changes the wording's version, so no one signs again for them.
    title: d.title.trim(), category: categoryForType(d.type, was?.category), formType: d.type, privateAnswers: d.privateAnswers, askChanged: d.askChanged, fields,
    // "Asks for a signature" stays as it was while a signature is among the pieces (so a re-save asks no one to sign
    // again); with no signature left, it's off.
    requiresEveryAppointment: d.schedule ? d.schedule.ask === 'every' : d.every, requiresGuardianSignature: d.guardian, requiresSignature: d.impliedSig || (!!was?.requiresSignature && fields.some((f: any) => f.type === 'signature')),
    // Wording turned into pieces leaves nothing behind that could come back.
    ...(d.content !== undefined && d.content !== null ? { content: d.content } : d.contentMoved ? { content: '' } : {}),
    // Its schedule never changes its wording's version (lib/forms formVersion), so no one is asked to sign again for it.
    ...(d.schedule ? schedulePatch(d.schedule) : {}),
  };
}
/** What stops a save, in words (or null). */
/** A piece whose wording was cleared (it had some): stopped, so nothing is removed by accident. */
export function clearedPiece(pieces: Piece[], was?: any): Piece | null {
  const orig: any[] = Array.isArray(was?.fields) ? was.fields.filter(Boolean) : [];
  return pieces.find((p) => p.type !== 'signature' && !String(p.label || '').trim() && String(originalOf(orig, p.id)?.label || '').trim()) || null;
}
export function formProblem(p: Record<string, any>): string | null {
  if (!String(p.title || '').trim()) return 'Give the form a name.';
  if (!(p.fields || []).length && !String(p.content || '').trim() && !p.requiresSignature) return 'Add wording or a question first.';
  const choice = (f: any) => f?.type === 'multiple-choice' || f?.type === 'checkboxes';
  const few = (p.fields || []).find((f: any) => (f.type === 'multiple-choice' && (f.options || []).filter((o: string) => o.trim()).length < 2) || (f.type === 'checkboxes' && !(f.options || []).some((o: string) => o.trim())));
  if (few) return few.type === 'checkboxes' ? `“${few.label}” needs a choice to tick.` : `“${few.label}” needs at least two choices.`;
  const twice = (p.fields || []).filter(choice).find((f: any) => { const seen = (f.options || []).map((o: string) => o.trim().toLowerCase()).filter(Boolean); return new Set(seen).size !== seen.length; });
  if (twice) return `“${twice.label}” has the same choice twice.`;
  return null;
}

export function FormBuilderPage() {
  const { selectedTenant, can } = useTenant() as any; const { firestore } = useFirebase();
  const tenantId = String(selectedTenant?.id || '');
  const [want, setWant] = React.useState<{ id: string | null; fresh: boolean } | null>(null);
  React.useEffect(() => { const q = new URLSearchParams(window.location.search); setWant({ id: q.get('id'), fresh: q.get('new') === '1' }); }, []);
  const formQ = useMemoFirebase(() => (firestore && tenantId ? collection(firestore as Firestore, `tenants/${tenantId}/consentForms`) : null), [firestore, tenantId]);
  const svcQ = useMemoFirebase(() => (firestore && tenantId ? collection(firestore as Firestore, `tenants/${tenantId}/services`) : null), [firestore, tenantId]);
  const { data: forms, isLoading, error } = useCollection<any>(formQ);
  const { data: services } = useCollection<any>(svcQ);
  const mayEdit = typeof can === 'function' ? can('services.manage') : false;
  const made = React.useRef<string | null>(null);   // a form just made here (shown while it arrives)
  const keyOf = React.useRef<string | null>(null);   // one editor for this visit, so saving a new form keeps its place
  const last = React.useRef<any>(null);              // the form as last seen (kept on screen while it's being deleted)
  const deleting = React.useRef(false);
  if (error && want?.id) return <SettingsPage title="Form"><p className="text-[15px] cf-muted">This form couldn’t be loaded just now. Check your connection and try again.</p></SettingsPage>;
  if (!want || (want.id && (isLoading || !forms))) return <SettingsPage title="Form"><p className="cf-muted">Loading…</p></SettingsPage>;
  const found = want.id ? (forms || []).find((f: any) => f.id === want.id) || null : null;
  if (found) last.current = found;
  const form = found || (want.id && deleting.current ? last.current : null);
  if (keyOf.current === null) keyOf.current = want.id || 'new';
  if (want.id && !form && made.current !== want.id) return <SettingsPage title="Form"><p className="text-[15px] cf-muted">That form isn’t here anymore. <Link href="/settings/forms" className="underline underline-offset-2">Back to Forms and documents</Link></p></SettingsPage>;
  const live = ((services || []) as any[]).filter((s) => s.status !== 'archived');
  const usedBy = live.filter((s) => form && (s.requiredFormIds || []).map(String).includes(form.id));
  // The form and the services that ask for it, saved in one step (all of it, or none).
  const save = async (patch: Record<string, any>, links: Links = { add: [], remove: [] }): Promise<{ ok: boolean; id?: string; changed?: boolean }> => {
    if (!firestore || !tenantId || !mayEdit) return { ok: false };
    const nowIso = new Date().toISOString();
    try {
      const b = writeBatch(firestore as Firestore);
      // The form, or one just made here that hasn't arrived back yet (never a second copy).
      const target = form || (made.current ? { id: made.current } : null);
      let id: string; let changed = false;
      if (target) {
        const version = formVersion({ ...target, ...patch }); changed = !!form && version !== (form.version || formVersion(form));
        b.update(doc(firestore as Firestore, `tenants/${tenantId}/consentForms/${target.id}`), { ...patch, version, ...(changed || !form ? { versionedAt: nowIso } : {}) });
        id = target.id;
      } else {
        id = `form_${Math.random().toString(36).slice(2, 12)}`;
        b.set(doc(firestore as Firestore, `tenants/${tenantId}/consentForms/${id}`), { ...patch, id, isPasswordProtected: false, notifyOnEdit: false, version: formVersion(patch), versionedAt: nowIso, createdAt: nowIso });
      }
      // Added or taken off in place, so someone changing the same service's forms at the same time keeps their change.
      for (const s of live) {
        if (links.add.includes(s.id)) b.update(doc(firestore as Firestore, `tenants/${tenantId}/services/${s.id}`), { requiredFormIds: arrayUnion(id) });
        if (links.remove.includes(s.id)) b.update(doc(firestore as Firestore, `tenants/${tenantId}/services/${s.id}`), { requiredFormIds: arrayRemove(id) });
      }
      await b.commit();
      if (!target) { made.current = id; window.history.replaceState(null, '', `/settings/forms/form?id=${id}`); setWant({ id, fresh: false }); }
      return { ok: true, id, changed };
    } catch { return { ok: false }; }
  };
  // Deleted in one step with taking it off every service that asks for it (all of it happens, or none).
  const remove = async (): Promise<boolean> => {
    if (!firestore || !tenantId || !form || !mayEdit) return false;
    deleting.current = true;
    try {
      const b = writeBatch(firestore as Firestore);
      for (const s of (services || []) as any[]) if ((s.requiredFormIds || []).map(String).includes(form.id)) b.update(doc(firestore as Firestore, `tenants/${tenantId}/services/${s.id}`), { requiredFormIds: (s.requiredFormIds || []).filter((x: any) => String(x) !== form.id) });
      b.delete(doc(firestore as Firestore, `tenants/${tenantId}/consentForms/${form.id}`));
      await b.commit();
      window.location.assign('/settings/forms'); return true;
    } catch { deleting.current = false; return false; }
  };
  return <FormEditor key={keyOf.current} form={form} usedBy={usedBy} services={live} tenant={selectedTenant} tenantId={tenantId} canEdit={mayEdit} onSave={save} onDelete={remove} />;
}
/** Services to start or stop asking for the form, saved with it. */
export type Links = { add: string[]; remove: string[] };

// ── When it's asked (board BQ-01) ─────────────────────────────────────────────────────────────────────────────────────
export const ASK_CHOICES: { value: FormAskWhen; title: string; sub: string }[] = [
  { value: 'every', title: 'Every visit', sub: 'Asked at each booking, even when it’s on file.' },
  { value: 'first_visit', title: 'First visit only', sub: 'Only a client’s first visit with you. Anyone who’s been before is never asked.' },
  { value: 'first_service', title: 'First time they book one of these services', sub: 'Asked the first time a client books a service below, then kept.' },
  { value: 'once', title: 'Once, then keep it on file', sub: 'Asked again only if you change the wording. Clients see when it’s been on file since.' },
  { value: 'months', title: 'Again every so many months', sub: 'Kept on file, and asked again after the time you choose.' },
];
export const SEND_CHOICES: [FormSend | null, string][] = [[null, 'As each service says'], ['booking', 'With the booking'], [48, '2 days before'], [24, 'The day before'], ['checkin', 'At check-in']];
export const LATE_CHOICES: [FormIfLate | null, string][] = [[null, 'As each service says'], ['checkin', 'Ask at check-in'], ['ask', 'Ask the team'], ['release', 'Let the time go']];
/** What "when it's due" means, in a line. */
export function sendNote(send: FormSend | null, ask: FormAskWhen): string {
  if (send === 'booking' && ask === 'first_visit') return 'A first-visit form is asked on the visit link a day before, once the booking knows it’s their first visit.';
  return send === 'booking' ? 'Signed before they confirm a booking online. A booking the team makes asks for it on the visit link.'
    : send === 'checkin' ? 'Asked when they arrive, at the kiosk, the desk or on their visit link. No reminder, and the time is never released for it.'
    : send === 48 || send === 24 ? `On their visit link, due ${send === 48 ? 'two days' : 'a day'} before the visit.`
    : 'Each service that asks for it decides, in Forms and documents.';
}

/** Marks every client with a finished visit as having been before (api/forms/first-visit). Quietly tried again on the
 *  next save if it doesn't finish. */
async function markBeenBefore(tenantId: string) {
  try {
    const { getAuth } = await import('firebase/auth');
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    await fetch('/api/forms/first-visit', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId }) });
  } catch { /* tried again on the next save */ }
}

/** One choice from a few, as a row of pills (arrow keys move between them). */
function Choices<T extends string | number | null>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const at = Math.max(0, options.findIndex(([v]) => v === value));
  const key = (e: React.KeyboardEvent) => {
    const d = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0; if (!d) return;
    e.preventDefault(); const n = (at + d + options.length) % options.length; onChange(options[n][0]);
    (ref.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[n])?.focus();
  };
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className="flex flex-wrap gap-2" onKeyDown={key}>
      {options.map(([v, l], i) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} tabIndex={i === at ? 0 : -1} disabled={disabled} onClick={() => onChange(v)}
          className="min-h-11 rounded-full px-4 text-[14.5px] font-semibold disabled:opacity-60" style={value === v ? { background: 'var(--ink)', color: 'var(--card)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{l}</button>))}
    </div>);
}

const Label = ({ children }: { children: React.ReactNode }) => <p className="px-4 pb-2 text-[13px] font-semibold cf-muted">{children}</p>;
const Foot = ({ children }: { children: React.ReactNode }) => <p className="px-4 pt-2 text-[13px] leading-snug cf-muted">{children}</p>;
const iconBtn = 'grid h-11 w-11 flex-none place-items-center rounded-xl text-[16px] disabled:opacity-30';
const field = 'w-full rounded-[10px] border px-3 text-[15px] outline-none focus:border-[var(--ink)]';
const fieldStyle: React.CSSProperties = { background: 'var(--card)', borderColor: 'var(--line)', color: 'var(--ink)' };

/** The editor and the preview, for one form (or a new one). */
export function FormEditor({ form, usedBy, services = [], tenant, tenantId, canEdit, onSave, onDelete }: {
  form: any | null; usedBy: any[]; services?: any[]; tenant: any; tenantId: string; canEdit: boolean;
  onSave: (patch: Record<string, any>, links?: Links) => Promise<{ ok: boolean; id?: string; changed?: boolean }>; onDelete: () => Promise<boolean>;
}) {
  // Every piece has its own id (an older field without one gets one by its place, so each edits on its own).
  const startFields: Piece[] = Array.isArray(form?.fields) ? form.fields.filter(Boolean).map((f: any, i: number) => ({ ...f, id: f.id || `field_${i}` })) : [];
  const [title, setTitle] = React.useState<string>(form?.title || '');
  const [ftype, setFtype] = React.useState<FormType>(form ? formTypeOf(form) : 'consent');
  const [priv, setPriv] = React.useState<boolean>(form ? isPrivateForm(form) : false);
  const [askCh, setAskCh] = React.useState<boolean>(form ? asksChanged(form) : false);
  // Its schedule: its own, or the business's rules until someone sets one here (then it's the form's own).
  const fRules = formRulesOf(tenant);
  const sched0 = scheduleOf(form || {}, fRules);
  const [askWhen, setAskWhen] = React.useState<FormAskWhen>(sched0.ask);
  const [months, setMonths] = React.useState<number>(sched0.months);
  const [send, setSend] = React.useState<FormSend | null>(sched0.send);
  const [ifLate, setIfLate] = React.useState<FormIfLate | null>(sched0.ifLate);
  const [schedOwn, setSchedOwn] = React.useState<boolean>(sched0.own);
  // What it does now: its own, or (until it has one) the business's rules, where forms on file may be asked in full at
  // every visit. Setting any part starts from that, so changing only when it's due never changes how often it's asked.
  const changedEvery = askCh && fRules.health === 'every';
  const shownAsk: FormAskWhen = schedOwn ? askWhen : changedEvery ? 'every' : sched0.ask;
  const sched = <T,>(f: (v: T) => void) => (v: T) => { if (!schedOwn) setAskWhen(shownAsk); f(v); setSchedOwn(true); setSaid(null); };
  // Services turned on or off here (saved with the form), on top of the ones that ask for it now.
  const [linkEdits, setLinkEdits] = React.useState<Record<string, boolean>>({});
  const linked = (id: string) => (id in linkEdits ? linkEdits[id] : usedBy.some((s) => s.id === id));
  const every = schedOwn ? askWhen === 'every' : sched0.ask === 'every';
  const [guardian, setGuardian] = React.useState<boolean>(!!form?.requiresGuardianSignature);
  // An older form that asks for a signature without one among its pieces: shown as a signature piece of its own.
  const [impliedSig, setImpliedSig] = React.useState<boolean>(!!form?.requiresSignature && !startFields.some((f) => f.type === 'signature'));
  const [content, setContent] = React.useState<string | null>(!startFields.length && form?.content ? String(form.content) : null);
  const [pieces, setPieces] = React.useState<Piece[]>(startFields.length || form ? startFields : [{ id: rid(), type: 'heading', label: '' }, { id: rid(), type: 'paragraph', label: '' }]);
  const [busy, setBusy] = React.useState(false);
  const [said, setSaid] = React.useState<{ text: string; ok?: boolean } | null>(null);
  // A new form starts with the usual choices for its kind; a saved form keeps the owner's own.
  const pickType = (t: FormType) => { setFtype(t); if (!form) { setPriv(PRIVATE_BY_DEFAULT.includes(t)); setAskCh(t === 'intake'); } setSaid(null); };
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [preview, setPreview] = React.useState(false);
  const [newOpt, setNewOpt] = React.useState<Record<string, string>>({});
  const [contentMoved, setContentMoved] = React.useState(false);   // an older plain-text form's wording turned into pieces
  const previewBtn = React.useRef<HTMLButtonElement>(null); const sheet = React.useRef<HTMLDivElement>(null);
  // On a phone the preview opens over the page: focus goes into it, and back to Preview when it closes.
  const opened = React.useRef(false);
  React.useEffect(() => { if (preview) { opened.current = true; sheet.current?.focus(); } else if (opened.current) { opened.current = false; previewBtn.current?.focus(); } }, [preview]);
  const draft: Draft = { title, type: ftype, privateAnswers: priv, askChanged: askCh, every, guardian, pieces, impliedSig, content, contentMoved, ...(schedOwn ? { schedule: { ask: askWhen, months, send, ifLate } } : {}) };
  const links: Links = { add: Object.keys(linkEdits).filter((id) => linkEdits[id] && !usedBy.some((s) => s.id === id)), remove: Object.keys(linkEdits).filter((id) => !linkEdits[id] && usedBy.some((s) => s.id === id)) };
  // What a service says about its forms, when the form leaves it to them (for "As each service says").
  const svcRules = services.filter((x) => linked(x.id)).map((x) => formsRuleOf(x));
  const patch = formPatch(draft, form);
  const set = (id: string, p: Partial<Piece>) => { setPieces(pieces.map((x) => (x.id === id ? { ...x, ...p } : x))); setSaid(null); };
  const move = (i: number, by: number) => { const j = i + by; if (j < 0 || j >= pieces.length) return; const n = [...pieces]; [n[i], n[j]] = [n[j], n[i]]; setPieces(n); setSaid(null); };
  // An older plain-text form becomes pieces the moment one is added: its wording first, so nothing it said is lost.
  const add = (type: string) => { const lead: Piece[] = content !== null ? [{ id: rid(), type: 'paragraph', label: content }] : []; if (content !== null) { setContent(null); setContentMoved(true); } setPieces([...lead, ...pieces, { id: type === 'signature' ? 'signature' : rid(), type, label: type === 'signature' ? 'Your signature' : '', ...(isQuestion(type) || type === 'image-upload' ? { required: type !== 'image-upload' } : {}), ...(type === 'multiple-choice' ? { options: ['Yes', 'No'] } : {}) }]); setSaid(null); };
  // "Needs an answer": an older question with no setting counts as needed; turning it back on restores that, so a
  // re-save never asks anyone to sign again for nothing.
  const setNeeded = (p: Piece, on: boolean) => { const orig = startFields.find((f) => f.id === p.id); set(p.id, { required: on ? (orig && orig.required === undefined ? undefined : true) : false }); };
  const hasSig = impliedSig || pieces.some((p) => p.type === 'signature');
  const save = async () => {
    if (busy) return;
    // A choice typed but not yet added goes in with the save.
    const isChoice = (p: Piece) => p.type === 'multiple-choice' || p.type === 'checkboxes';
    const pending = pieces.some((p) => isChoice(p) && (newOpt[p.id] || '').trim());
    const ps = pending ? pieces.map((p) => (isChoice(p) && (newOpt[p.id] || '').trim() ? { ...p, options: [...(p.options || []), newOpt[p.id].trim()] } : p)) : pieces;
    if (pending) { setPieces(ps); setNewOpt({}); }
    const cleared = clearedPiece(ps, form);
    if (cleared) { setSaid({ text: `A ${isQuestion(cleared.type) ? 'question' : (PIECE_NAME[cleared.type] || 'piece').toLowerCase()} has no wording now. Add it back, or remove that ${isQuestion(cleared.type) ? 'question' : 'piece'}.` }); return; }
    const out = pending ? formPatch({ ...draft, pieces: ps }, form) : patch; const why = formProblem(out);
    if (why) { setSaid({ text: why }); return; }
    setBusy(true); const r = await onSave(out, links); setBusy(false);
    if (r.ok) setLinkEdits({});
    // "First visit only": everyone who's been before is marked once (when a form first asks this way, or until a pass
    // has finished), so no screen asks a regular for it.
    if (r.ok && out.schedule?.ask === 'first_visit' && (form?.schedule?.ask !== 'first_visit' || !tenant?.beenBeforeMarkedAt)) void markBeenBefore(tenantId);
    setSaid(r.ok ? { ok: true, text: r.changed ? `Saved. Clients who signed “${out.title}” before sign the new wording at their next booking.` : form || links.add.length ? 'Saved.' : `Saved. Choose a service above to ask for “${out.title}”.` } : { text: 'That didn’t save. Check your connection and try again.' });
  };
  const previewForm = { id: form?.id || 'preview', ...patch };
  const look = studioPage(tenant || {});
  const mins = formMinutes(previewForm);

  return (
    <SettingsPage wide title={title.trim() || (form ? 'Untitled form' : 'New form')}
      help={usedBy.length ? `Used by ${usedBy.map((s) => s.name).slice(0, 3).join(', ')}${usedBy.length > 3 ? ` and ${usedBy.length - 3} more` : ''} · about ${mins} minute${mins === 1 ? '' : 's'} for a client` : `Not asked for by any service yet · about ${mins} minute${mins === 1 ? '' : 's'} for a client`}
      actions={<div className="flex gap-2">
        <button ref={previewBtn} type="button" onClick={() => setPreview(true)} className="h-12 rounded-full px-5 text-[15px] font-semibold lg:hidden" style={{ background: 'var(--soft)' }}>Preview</button>
        {canEdit && <button type="button" onClick={() => void save()} disabled={busy} className="h-12 rounded-full px-6 text-[15px] font-semibold disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--card)' }}>{busy ? 'Saving…' : 'Save'}</button>}
      </div>}>
      <Link href="/settings/forms" className="-mt-4 inline-flex min-h-11 items-center text-[15px] cf-muted">‹ Forms and documents</Link>
      {said && <p role={said.ok ? 'status' : 'alert'} className="text-[14px]" style={{ color: said.ok ? 'var(--ok)' : 'var(--warn)' }}>{said.text}</p>}
      <div className="flex flex-col gap-9 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-7 lg:max-w-[680px]">
          <section aria-label="About this form">
            <Label>About this form</Label>
            <div className="overflow-hidden rounded-2xl" style={{ background: 'var(--soft)' }}>
              <label className="flex min-h-14 items-center gap-3 px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
                <span className="flex-1 text-[17px]">Name</span>
                <input value={title} disabled={!canEdit} onChange={(e) => { setTitle(e.target.value); setSaid(null); }} maxLength={120} placeholder="Consent and release" className={`${field} h-11 max-w-[60%] sm:w-[280px]`} style={fieldStyle} />
              </label>
              <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--line)' }}>
                <p className="text-[17px]">What kind of form</p>
                <div role="radiogroup" aria-label="What kind of form" className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4"
                  onKeyDown={(e) => { const d = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0; if (!d || !canEdit) return; e.preventDefault();
                    const i = FORM_TYPES.findIndex((t) => t.type === ftype); const nx = FORM_TYPES[(i + d + FORM_TYPES.length) % FORM_TYPES.length].type; pickType(nx);
                    ((e.currentTarget.querySelector(`[data-type="${nx}"]`)) as HTMLElement | null)?.focus(); }}>
                  {FORM_TYPES.map((t) => (
                    <button key={t.type} type="button" role="radio" aria-checked={ftype === t.type} tabIndex={ftype === t.type ? 0 : -1} disabled={!canEdit} data-type={t.type} onClick={() => pickType(t.type)}
                      className="flex min-h-[56px] flex-col items-start justify-center rounded-xl px-3 py-2 text-left disabled:opacity-100"
                      style={{ background: 'var(--card)', border: ftype === t.type ? '1.5px solid var(--ink)' : '1px solid var(--line)' }}>
                      <span className="text-[14.5px] font-semibold leading-snug">{t.label}</span>
                      <span className="mt-0.5 text-[12.5px] leading-snug cf-muted">{t.help}</span>
                    </button>))}
                </div>
              </div>
              <div className="flex min-h-14 items-center gap-3 px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
                <div className="min-w-0 flex-1"><p className="text-[17px]">Private answers</p><p className="mt-0.5 text-[13px] cf-muted">Seen only by people allowed to see private notes, and every opening is recorded</p></div>
                <Toggle label="Private answers" disabled={!canEdit} checked={priv} onChange={(v) => { setPriv(v); setSaid(null); }} />
              </div>
              <div className="flex min-h-14 items-center gap-3 px-4 py-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
                <div className="min-w-0 flex-1"><p className="text-[17px]">On file, ask “anything changed?”</p><p className="mt-0.5 text-[13px] cf-muted">Instead of the whole form again, until it’s renewed</p></div>
                <Toggle label="On file, ask “anything changed?”" disabled={!canEdit} checked={askCh} onChange={(v) => { setAskCh(v); setSaid(null); }} />
              </div>
              <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1"><p className="text-[17px]">A parent or guardian always signs</p><p className="mt-0.5 text-[13px] cf-muted">{formRulesOf(tenant).guardian ? 'Off: they’re asked only when someone signs for a person under 18' : 'Off: no one is asked about a guardian'}</p></div>
                <Toggle label="A parent or guardian always signs" disabled={!canEdit} checked={guardian} onChange={setGuardian} />
              </div>
            </div>
            <Foot>{priv ? 'Its answers are seen only by people allowed to see private notes, and the phone assistant never asks them out loud. A signed copy stays on the client’s record.' : 'A signed copy stays on the client’s record, with when and where they signed.'}{askCh ? ' Once it’s on file, later bookings ask “anything changed?”.' : ''}</Foot>
          </section>

          <section aria-label="When it’s asked">
            <Label>When it’s asked</Label>
            <div role="radiogroup" aria-label="When to ask for it" className="overflow-hidden rounded-2xl" style={{ background: 'var(--soft)' }}
              onKeyDown={(e) => { const d = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0; if (!d || !canEdit) return; e.preventDefault();
                const i = ASK_CHOICES.findIndex((c) => c.value === shownAsk); const nx = ASK_CHOICES[(i + d + ASK_CHOICES.length) % ASK_CHOICES.length].value; sched(setAskWhen)(nx);
                ((e.currentTarget.querySelector(`[data-ask="${nx}"]`)) as HTMLElement | null)?.focus(); }}>
              {ASK_CHOICES.map((c, i) => (
                <button key={c.value} type="button" role="radio" aria-checked={shownAsk === c.value} tabIndex={shownAsk === c.value ? 0 : -1} disabled={!canEdit} data-ask={c.value} onClick={() => sched(setAskWhen)(c.value)}
                  className="flex min-h-14 w-full items-start gap-3 px-4 py-3 text-left disabled:opacity-100" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
                  <span aria-hidden className="mt-0.5 grid h-[22px] w-[22px] flex-none place-items-center rounded-full" style={{ boxShadow: `inset 0 0 0 2px ${shownAsk === c.value ? 'var(--ink)' : '#c9cacd'}` }}>{shownAsk === c.value && <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--ink)' }} />}</span>
                  <span className="min-w-0 flex-1"><span className="block text-[16px] font-semibold">{c.title}{c.value === 'once' && <span className="ml-2 align-middle text-[12.5px] font-semibold" style={{ color: 'var(--ok)' }}>Recommended</span>}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug cf-muted">{c.sub}</span></span>
                </button>))}
            </div>
            {shownAsk === 'months' && <div className="mt-3 px-1"><Choices label="Asked again after" value={months} disabled={!canEdit} options={FORM_MONTHS.map((m) => [m as number, `${m} months`] as [number, string])} onChange={sched(setMonths)} /></div>}
            {!schedOwn && <Foot>{changedEvery ? 'Until you choose here, it’s asked in full at every visit, as your business asks forms on file.' : 'Until you choose here, it follows your business’s rule for how long a signed form lasts.'}</Foot>}
          </section>

          <section aria-label="When it’s due">
            <Label>When it’s due</Label>
            <Choices label="When it’s due" value={send} disabled={!canEdit} options={SEND_CHOICES} onChange={sched(setSend)} />
            <Foot>{sendNote(send, shownAsk)}{send === null && svcRules.length ? ` Now: ${[...new Set(svcRules.map((r) => (r.due === 'booking' ? 'with the booking' : r.due === 48 ? '2 days before' : 'the day before')))].join(' or ')}.` : ''}</Foot>
            {send !== 'checkin' && <div className="mt-5">
              <Label>If it isn’t done in time</Label>
              <Choices label="If it isn’t done in time" value={ifLate} disabled={!canEdit} options={LATE_CHOICES} onChange={sched(setIfLate)} />
              <Foot>{ifLate === 'release' ? 'The time is let go with no charge, and they’re told why with a way to book again. Never within 2 hours of the visit.' : ifLate === 'ask' ? 'You, the managers and their provider are asked once what to do. Nothing changes until someone decides.' : ifLate === 'checkin' ? 'It’s asked when they arrive.' : 'Each service that asks for it decides.'} One reminder the evening before it’s due, only if it’s still not done, and never more than one.</Foot>
            </div>}
          </section>

          <section aria-label="Services that ask for it">
            <Label>Services that ask for it</Label>
            {services.length ? <ul className="overflow-hidden rounded-2xl" style={{ background: 'var(--soft)' }}>
              {services.map((x, i) => (
                <li key={x.id} className="flex min-h-14 items-center gap-3 px-4 py-2" style={i ? { borderTop: '1px solid var(--line)' } : undefined}>
                  <span className="min-w-0 flex-1 truncate text-[16px]">{x.name || 'A service'}</span>
                  <Toggle label={`${x.name || 'A service'} asks for this form`} disabled={!canEdit} checked={linked(x.id)} onChange={(v) => { setLinkEdits((p) => ({ ...p, [x.id]: v })); setSaid(null); }} />
                </li>))}
            </ul> : <p className="px-4 text-[14px] cf-muted">No services yet. Add one in Services, then choose it here.</p>}
            <Foot>The same as choosing forms on a service in Forms and documents. Saved with the form.</Foot>
          </section>

          <section aria-label="What it says and asks">
            <Label>What it says and asks</Label>
            <ol className="space-y-2.5">
              {content !== null && <li className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)' }}>
                <p className="text-[12.5px] font-semibold cf-muted">Wording</p>
                <textarea aria-label="Wording" value={content} disabled={!canEdit} onChange={(e) => setContent(e.target.value)} rows={5} className={`${field} mt-1.5 py-2.5 leading-relaxed`} style={fieldStyle} />
              </li>}
              {pieces.map((p, i) => {
                const q = isQuestion(p.type); const name = q ? 'Question' : PIECE_NAME[p.type] || 'Piece';
                const needed = p.required !== false;
                return (
                  <li key={p.id} className="rounded-2xl border p-3.5 pl-4" style={{ borderColor: 'var(--line)' }}>
                    <div className="flex items-center gap-2">
                      <p className="min-w-0 flex-1 text-[12.5px] font-semibold cf-muted">{name}{(q || p.type === 'image-upload') && !needed ? ' · optional' : ''}</p>
                      {canEdit && <>
                        <button type="button" aria-label={`Move ${name.toLowerCase()} ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} className={iconBtn} style={{ background: 'var(--soft)' }}>↑</button>
                        <button type="button" aria-label={`Move ${name.toLowerCase()} ${i + 1} down`} disabled={i === pieces.length - 1} onClick={() => move(i, 1)} className={iconBtn} style={{ background: 'var(--soft)' }}>↓</button>
                        <button type="button" aria-label={`Remove ${name.toLowerCase()} ${i + 1}`} onClick={() => { setPieces(pieces.filter((x) => x.id !== p.id)); setSaid(null); }} className={iconBtn} style={{ background: 'var(--soft)', color: 'var(--muted)' }}>✕</button>
                      </>}
                    </div>
                    {p.type === 'paragraph'
                      ? <textarea aria-label={`Wording ${i + 1}`} value={p.label} disabled={!canEdit} onChange={(e) => set(p.id, { label: e.target.value })} rows={4} placeholder="What clients read" className={`${field} mt-2 py-2.5 leading-relaxed`} style={fieldStyle} />
                      : <input aria-label={`${name} ${i + 1}`} value={p.label} disabled={!canEdit} onChange={(e) => set(p.id, { label: e.target.value })}
                          placeholder={p.type === 'heading' ? 'A short heading' : q ? 'The question' : p.type === 'image-upload' ? 'What the photo should show' : 'Your signature'}
                          className={`${field} mt-2 h-11 ${p.type === 'heading' ? 'text-[17px] font-semibold' : ''}`} style={fieldStyle} />}
                    {q && <div className="mt-3 flex flex-wrap items-center gap-2.5">
                      <select aria-label="Kind of answer" disabled={!canEdit} value={p.type} onChange={(e) => set(p.id, { type: e.target.value, ...((e.target.value === 'multiple-choice' || e.target.value === 'checkboxes') && !(p.options || []).length ? { options: ['Yes', 'No'] } : {}) })} className={`${field} h-11 w-auto`} style={fieldStyle}>
                        {QUESTION_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
                      {(p.type === 'multiple-choice' || p.type === 'checkboxes') && (p.options || []).map((o, k) => (
                        <span key={k} className="inline-flex h-11 items-center gap-1 rounded-full pl-3.5" style={{ background: 'var(--soft)' }}>
                          <input aria-label={`${p.label || 'Question'}: choice ${k + 1}`} value={o} disabled={!canEdit} onChange={(e) => set(p.id, { options: (p.options || []).map((x, n) => (n === k ? e.target.value : x)) })} className="w-[7.5rem] bg-transparent text-[14px] outline-none" />
                          {canEdit && <button type="button" aria-label={`Remove choice ${o || k + 1}`} onClick={() => set(p.id, { options: (p.options || []).filter((_, n) => n !== k) })} className="grid h-11 w-11 place-items-center text-[13px] cf-muted">✕</button>}
                        </span>))}
                      {(p.type === 'multiple-choice' || p.type === 'checkboxes') && canEdit && <span className="inline-flex items-center gap-1">
                        <input aria-label="A new choice" value={newOpt[p.id] || ''} onChange={(e) => setNewOpt({ ...newOpt, [p.id]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && (newOpt[p.id] || '').trim()) { e.preventDefault(); set(p.id, { options: [...(p.options || []), newOpt[p.id].trim()] }); setNewOpt({ ...newOpt, [p.id]: '' }); } }} placeholder="Another choice" className={`${field} h-11 w-36`} style={fieldStyle} />
                        <button type="button" disabled={!(newOpt[p.id] || '').trim()} onClick={() => { set(p.id, { options: [...(p.options || []), (newOpt[p.id] || '').trim()] }); setNewOpt({ ...newOpt, [p.id]: '' }); }} className="min-h-11 px-2 text-[14px] font-semibold disabled:opacity-40">Add</button></span>}
                    </div>}
                    {(q || p.type === 'image-upload') && <div className="mt-2 flex items-center justify-end gap-2"><span className="text-[14px] cf-muted">Needs an answer</span><Toggle label={`${p.label || name}: needs an answer`} disabled={!canEdit} checked={needed} onChange={(v) => setNeeded(p, v)} /></div>}
                    {p.type === 'signature' && <p className="mt-1.5 text-[13px] cf-muted">They sign with a finger or type their name, and their full name is kept with it.</p>}
                  </li>);
              })}
              {impliedSig && <li className="flex items-start gap-2 rounded-2xl border p-3.5 pl-4" style={{ borderColor: 'var(--line)' }}>
                <div className="min-w-0 flex-1"><p className="text-[12.5px] font-semibold cf-muted">Signature</p><p className="mt-1.5 text-[15px]">Your signature</p><p className="mt-1 text-[13px] cf-muted">They sign with a finger or type their name, and their full name is kept with it.</p></div>
                {canEdit && <button type="button" aria-label="Remove signature" onClick={() => setImpliedSig(false)} className={iconBtn} style={{ background: 'var(--soft)', color: 'var(--muted)' }}>✕</button>}
              </li>}
            </ol>
            {canEdit && <div className="mt-3.5 flex flex-wrap gap-2">
              {([['heading', '+ Heading'], ['paragraph', '+ Wording'], ['short-text', '+ Question'], ['image-upload', '+ Photo'], ['signature', '+ Signature']] as const).map(([t, l]) => (
                <button key={t} type="button" disabled={t === 'signature' && hasSig} onClick={() => add(t)} className="min-h-11 rounded-full border border-dashed px-4 text-[14.5px] font-semibold disabled:opacity-40" style={{ borderColor: '#c9cacd', background: 'var(--card)' }}>{l}</button>))}
            </div>}
            <Foot>Changing the wording or a question asks clients who signed before to sign the new version at their next booking. What they signed before stays on their record.</Foot>
          </section>

          {form && canEdit && <section aria-label="Delete this form" className="pt-2">
            {!confirmDelete ? <button type="button" onClick={() => setConfirmDelete(true)} className="min-h-11 px-1 text-[15px] font-semibold" style={{ color: '#b42318' }}>Delete this form</button>
              : <div className="space-y-3 rounded-2xl p-4" style={{ background: 'var(--soft)' }}>
                  <p className="text-[15px]">Delete “{form.title || 'this form'}”?{usedBy.length ? ` ${usedBy.length === 1 ? `${usedBy[0].name} asks` : `${usedBy.length} services ask`} for it and will stop.` : ''} Forms clients already signed stay on their records.</p>
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={async () => { setBusy(true); const ok = await onDelete(); setBusy(false); if (!ok) setSaid({ text: 'That didn’t delete. Check your connection and try again.' }); }} className="min-h-11 rounded-full px-5 text-[14.5px] font-semibold text-white disabled:opacity-50" style={{ background: '#b42318' }}>Delete it</button>
                    <button type="button" onClick={() => setConfirmDelete(false)} className="min-h-11 rounded-full px-5 text-[14.5px] font-semibold" style={{ background: 'var(--card)' }}>Keep it</button>
                  </div></div>}
          </section>}
        </div>

        <aside aria-label="What clients see" role={preview ? 'dialog' : undefined} aria-modal={preview ? true : undefined} onKeyDown={(e) => { if (e.key === 'Escape' && preview) { e.stopPropagation(); setPreview(false); } }} className={preview ? 'fixed inset-0 z-40 overflow-y-auto p-4 lg:static lg:z-auto lg:p-0' : 'hidden lg:block'} style={preview ? { background: 'var(--soft)' } : undefined}>
          <div ref={sheet} tabIndex={-1} className="mx-auto w-full max-w-[400px] outline-none lg:sticky lg:top-6 lg:w-[390px]">
            <div className="flex items-center"><Label>What clients see</Label><span className="flex-1" />{preview && <button type="button" onClick={() => setPreview(false)} className="min-h-11 rounded-full px-4 text-[14px] font-semibold lg:hidden" style={{ background: 'var(--card)' }}>Close</button>}</div>
            <ClientPreview form={previewForm} tenant={tenant} tenantId={tenantId} accent={look.paint} mood={look.mood} onExit={() => setPreview(false)} exitLabel={preview ? 'Close the preview' : 'Start the preview again'} />
            <Foot>In your color, one screen at a time on a phone, saved as they go. Try it here: nothing is saved or sent.</Foot>
          </div>
        </aside>
      </div>
    </SettingsPage>);
}

/** The form exactly as clients get it (the booking sheet's and the visit link's form screen), in a phone-sized frame. */
function ClientPreview({ form, tenant, tenantId, accent, mood, onExit, exitLabel }: { form: any; tenant: any; tenantId: string; accent: string; mood: any; onExit?: () => void; exitLabel?: string }) {
  const [answers, setAnswers] = React.useState<Record<string, Record<string, any>>>({});
  const [guardians, setGuardians] = React.useState<Record<string, Guardian>>({});
  const [i, setI] = React.useState(0);
  return (
    <div className="pub overflow-hidden rounded-[28px]" data-mood={mood || 'soft'} style={{ ...(moodStyle(accent, mood || 'soft') as any), boxShadow: '0 0 0 1px var(--line), 0 24px 60px -30px rgba(22,23,26,.35)' }}>
      <style>{PUBLIC_CSS}{FLOW_CSS}</style>
      <div className="relative h-[720px]" style={{ background: 'var(--paper)' }}>
        <FormRunner inline forms={[form]} index={i} setIndex={setI} answers={answers} setAnswer={(fid, k, v) => setAnswers((a) => ({ ...a, [fid]: { ...(a[fid] || {}), [k]: v } }))}
          guardians={guardians} setGuardian={(fid, g) => setGuardians((x) => ({ ...x, [fid]: g }))} guardianAsk={formRulesOf(tenant).guardian}
          tenantId={tenantId} businessName={String(tenant?.name || '')} onClose={() => { setAnswers({}); setGuardians({}); onExit?.(); }} onFinish={() => { setAnswers({}); setGuardians({}); onExit?.(); }} backLabel={exitLabel || 'Start the preview again'} />
      </div>
    </div>);
}

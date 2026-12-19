// src/lib/paper-handwriting.ts — WHAT THEY WROTE ON A FORM SIGNED ON PAPER (scanning, part 3; lib/paper-forms-server).
// The boxes they ticked are read with every scan; what they wrote by hand (answers on lines, their name by the
// signature, a parent or guardian's name) is typed in by the team, or read from the scanned pages for them to check
// first. Reading is off until the owner turns it on (Settings › Forms, formRules.readHandwriting), uses one AI credit a
// form (lib/ai-credits), and never runs in health privacy mode until the business's signed agreement is confirmed
// (lib/health-privacy). Nothing read is saved until the team saves it; then it's on the visit and the client's file,
// marked as typed in from paper and by whom. Typed in against the questions as printed; if the form's wording has
// changed since, what's typed in stays with that visit (never filed as signing words they never saw).
import { paperVisit } from '@/lib/paper-forms-server';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
type Out = { ok: true; [k: string]: any } | { ok: false; error: string; status: number; [k: string]: any };
const no = (error: string, status: number, more: Record<string, any> = {}): Out => ({ ok: false, error, status, ...more });
/** Fields that aren't written answers: wording, ticks, a photo, the signature itself. */
const NOT_WRITTEN = new Set(['heading', 'paragraph', 'multiple-choice', 'checkboxes', 'image-upload', 'signature']);
export const SIGNED_NAME = '__signedName', GUARDIAN_NAME = '__guardianName', GUARDIAN_REL = '__guardianRelationship';
export const PAPER_READ_CREDITS = 1;

export type Written = { id: string; label: string; long: boolean };
/** What was written by hand on a form signed on paper: its written questions, the name by the signature, and a parent or
 *  guardian's name and how they're related when the form needs one. */
export function writtenFields(def: any, entry: any, fieldsOf: (f: any) => any[]): Written[] {
  const out: Written[] = fieldsOf(def).filter((f: any) => f?.id && !NOT_WRITTEN.has(String(f.type)) && !String(f.id).startsWith('__'))
    .map((f: any) => ({ id: String(f.id), label: String(f.label || 'Question').slice(0, 160), long: f.type === 'long-text' }));
  out.push({ id: SIGNED_NAME, label: 'Their full name, by the signature', long: false });
  if (def?.requiresGuardianSignature || entry?.guardian?.onPaper) {
    out.push({ id: GUARDIAN_NAME, label: 'Parent or guardian’s name', long: false }, { id: GUARDIAN_REL, label: 'How they’re related', long: false });
  }
  return out.slice(0, 60);
}
/** What's already typed in for each. */
export function writtenNow(entry: any, fields: Written[]): Record<string, string> {
  const d = entry?.formData && typeof entry.formData === 'object' ? entry.formData : {}; const out: Record<string, string> = {};
  for (const f of fields) {
    const v = f.id === SIGNED_NAME ? entry?.signedName : f.id === GUARDIAN_NAME ? entry?.guardian?.name : f.id === GUARDIAN_REL ? entry?.guardian?.relationship : d[f.id];
    if (typeof v === 'string' && v.trim()) out[f.id] = v;
  }
  return out;
}
const clean = (v: unknown, long: boolean) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, long ? 2000 : 300) : '');

/** What the reader is asked: only what's written by hand, word for word, as JSON; nothing guessed. */
export function handwritingPrompt(fields: Written[]): string {
  return [
    'You read the handwriting on photos of one paper form a person filled in and signed. The printed words are the form; what was written by hand is the answer.',
    'Reply with one JSON object and nothing else: {"answers": {"<id>": "what is written" or null}} with exactly these ids:',
    ...fields.map((f) => `- ${JSON.stringify(f.id)}: ${f.label}`),
    'Copy what is written exactly as written: never correct spelling, complete a word, or add anything. Use null for a line left blank, or for anything you cannot read with confidence.',
    'Never put printed words, a signature’s scribble or a tick into an answer.',
  ].join('\n');
}
/** A reading made safe: only the ids asked for, text only, clipped. */
export function cleanReading(raw: any, fields: Written[]): Record<string, string> {
  const a = raw && typeof raw === 'object' && raw.answers && typeof raw.answers === 'object' ? raw.answers : {};
  const out: Record<string, string> = {};
  for (const f of fields) { const v = clean(a[f.id], f.long); if (v) out[f.id] = v; }
  return out;
}

/** The form signed on paper for this visit: the visit, its entry, what was written on it as printed (the questions they
 *  saw), and whether the form's wording has changed since it was printed (then what's typed in stays with the visit). */
async function paperEntry(db: any, tenantId: string, actor: RequestActor, apptId: string, formId: string) {
  if (!ID.test(formId)) return { err: no('Missing details.', 400) };
  const v = await paperVisit(db, tenantId, apptId, actor, 'file'); if (!v.ok) return { err: no(v.error, v.status) };
  const entry = (Array.isArray(v.a.signedForms) ? v.a.signedForms : []).find((f: any) => f && typeof f === 'object' && f.formId === formId && f.via === 'paper');
  if (!entry) return { err: no('That form wasn’t signed on paper for this visit.', 404) };
  if (entry.answersMoved) return { err: no('That form’s answers are kept beside the visit; open it there.', 409) };
  const { fieldsOf, formVersion } = await import('@/lib/forms');
  const def: any = (await db.doc(`${T(tenantId)}/consentForms/${formId}`).get().catch(() => null))?.data?.() || null;
  const printId = String(entry.paper?.printId || '');
  const printed: any = /^[A-Za-z0-9]{8,24}$/.test(printId) ? ((((await db.doc(`${T(tenantId)}/private/paper_${printId}`).get().catch(() => null))?.data?.()) || {}).forms || []).find((f: any) => f?.formId === formId) || null : null;
  const scans: any = v.a.paperScans && typeof v.a.paperScans === 'object' ? v.a.paperScans : {};
  const version = String(entry.paper?.version || printed?.version || (Object.entries(scans).find(([k, x]: [string, any]) => k.startsWith(`${printId}_`) && x?.formId === formId)?.[1] as any)?.version || '');
  const changed = !def || !version || formVersion({ id: formId, ...def }) !== version;
  let fields: Written[];
  if (Array.isArray(printed?.written)) {
    fields = printed.written.filter((f: any) => f && typeof f.id === 'string').map((f: any) => ({ id: f.id, label: String(f.label || 'Question').slice(0, 160), long: !!f.long }));
    if (entry.guardian?.onPaper && !fields.some((f) => f.id === GUARDIAN_NAME)) fields.push({ id: GUARDIAN_NAME, label: 'Parent or guardian’s name', long: false }, { id: GUARDIAN_REL, label: 'How they’re related', long: false });
  } else fields = writtenFields(def || {}, entry, fieldsOf);
  return { v: v.a, entry, def, fields, changed };
}

/** For a visit: the forms signed on paper with something written on them that isn't typed in yet. */
export function writtenToDo(visit: any): { formId: string; title: string }[] {
  return (Array.isArray(visit?.signedForms) ? visit.signedForms : [])
    .filter((f: any) => f && typeof f === 'object' && f.via === 'paper' && !f.paper?.written && !f.answersMoved && ID.test(String(f.formId || '')))
    .map((f: any) => ({ formId: String(f.formId), title: String(f.formTitle || 'Form').slice(0, 120) })).slice(0, 12);
}

/** Whether reading handwriting can run for this business: turned on, and allowed with its privacy settings. */
export async function readingOn(db: any, tenantId: string): Promise<{ on: boolean; why?: string }> {
  const t: any = ((await db.doc(T(tenantId)).get()).data()) || {};
  const { formRulesOf } = await import('@/lib/forms'); const { privacyOf } = await import('@/lib/health-privacy');
  if (!formRulesOf(t).readHandwriting) return { on: false, why: 'off' };
  if (!privacyOf(t).modelAllowed) return { on: false, why: 'privacy' };
  return { on: true };
}

/** The form's written questions, what's typed in so far, and its scanned pages, for the team to fill in. */
export async function writtenForm(db: any, tenantId: string, actor: RequestActor, apptId: string, formId: string): Promise<Out> {
  const r: any = await paperEntry(db, tenantId, actor, apptId, formId); if (r.err) return r.err;
  const reading = await readingOn(db, tenantId);
  return { ok: true, title: String(r.entry.formTitle || r.def?.title || 'Form'), fields: r.fields, now: writtenNow(r.entry, r.fields), pages: Array.isArray(r.entry.paper?.pages) ? r.entry.paper.pages.slice(0, 20) : [], reading: reading.on, readingWhy: reading.why || null, changed: r.changed };
}

/** Reads what's written on the form's scanned pages, for the team to check: nothing is saved. One AI credit, given back
 *  when nothing could be read. */
export async function readWritten(db: any, tenantId: string, actor: RequestActor, apptId: string, formId: string): Promise<Out> {
  const r: any = await paperEntry(db, tenantId, actor, apptId, formId); if (r.err) return r.err;
  const on = await readingOn(db, tenantId);
  if (!on.on) return no(on.why === 'privacy' ? 'Reading handwriting stays off in health privacy mode until your signed agreement is confirmed.' : 'Reading handwriting is off. The owner can turn it on in Settings › Forms.', 409);
  const refs: string[] = (Array.isArray(r.entry.paper?.pages) ? r.entry.paper.pages : []).filter((x: any) => typeof x === 'string').slice(0, 4);
  const paths = refs.map((x) => { try { return new URLSearchParams(x.split('?')[1] || '').get('p') || ''; } catch { return ''; } })
    .filter((p) => p.startsWith(`tenants/${tenantId}/completions/paper/${apptId}/`) && !p.includes('..'));
  if (!paths.length) return no('Its scanned pages aren’t here any more. Type in what they wrote instead.', 404);
  const { aiConfigured, askAI, parseJson } = await import('@/lib/ai');
  if (!aiConfigured()) return no('Reading handwriting isn’t available right now. Type in what they wrote instead.', 503);
  const { takeCredits, refundCredits } = await import('@/lib/ai-credits');
  const took = await takeCredits(tenantId, 'paper-read', PAPER_READ_CREDITS); if (!took.ok) return no(String(took.error || 'This month’s AI credits are used up.'), 402);
  try {
    const { privateBucket } = await import('@/lib/private-storage'); const bucket = await privateBucket();
    const images: { data: string; mediaType: 'image/jpeg' }[] = [];
    for (const p of paths) { const [buf] = await bucket.file(p).download(); if (buf?.length && buf.length <= 4_000_000) images.push({ data: Buffer.from(buf).toString('base64'), mediaType: 'image/jpeg' }); }
    if (!images.length) throw new Error('no pages');
    const res = await askAI({ tier: 'smart', maxTokens: 1500, purpose: 'paper_handwriting', tenantId, system: handwritingPrompt(r.fields), prompt: `These are the ${images.length === 1 ? 'page' : `${images.length} pages`} of “${String(r.entry.formTitle || 'the form').slice(0, 120)}”, in order. Read what is written by hand.`, images });
    const answers = res.ok ? cleanReading(parseJson(res.text), r.fields) : {};
    if (!Object.keys(answers).length) { await refundCredits(tenantId, 'paper-read', PAPER_READ_CREDITS).catch(() => {}); return { ok: true, answers: {}, nothing: true, left: (took.left ?? 0) + PAPER_READ_CREDITS }; }
    return { ok: true, answers, left: took.left ?? null };
  } catch (e) {
    console.error('[paper-handwriting] read', e);
    await refundCredits(tenantId, 'paper-read', PAPER_READ_CREDITS).catch(() => {});
    return no('Their handwriting couldn’t be read just now. Try again, or type in what they wrote.', 502);
  }
}

/** Saves what the team typed in (or checked after a reading): on the visit, and on the client's file unless they've
 *  signed the form again since. `fromReading`: some of it came from reading the pages. */
export async function saveWritten(db: any, tenantId: string, actor: RequestActor, apptId: string, formId: string, answers: any, o: { fromReading?: boolean; now?: number } = {}): Promise<Out> {
  const r: any = await paperEntry(db, tenantId, actor, apptId, formId); if (r.err) return r.err;
  const nowIso = new Date(o.now ?? Date.now()).toISOString(); const by = String(actor.name || '').trim().slice(0, 80) || null;
  const a = answers && typeof answers === 'object' ? answers : {};
  const fields: { id: string; long: boolean }[] = r.fields;
  const { toMs } = await import('@/lib/forms');
  const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`);
  const entry = await db.runTransaction(async (tx: any) => {
    const cur: any = ((await tx.get(aRef)).data()) || {};
    const list: any[] = Array.isArray(cur.signedForms) ? cur.signedForms : [];
    const at = list.findIndex((f: any) => f && typeof f === 'object' && f.formId === formId && f.via === 'paper');
    if (at < 0) return null;
    const e = list[at]; const data = { ...(e.formData && typeof e.formData === 'object' ? e.formData : {}) };
    for (const f of fields) { if (f.id.startsWith('__')) continue; const v = clean(a[f.id], f.long); if (v) data[f.id] = v; else delete data[f.id]; }
    const signed = clean(a[SIGNED_NAME], false); const gName = clean(a[GUARDIAN_NAME], false), gRel = clean(a[GUARDIAN_REL], false).slice(0, 80);
    const next = { ...e, formData: data, ...(signed ? { signedName: signed.slice(0, 120) } : {}),
      ...(e.guardian?.onPaper ? { guardian: { ...e.guardian, name: gName.slice(0, 120), relationship: gRel } } : {}),
      paper: { ...(e.paper || {}), written: { by, at: nowIso, read: o.fromReading === true } } };
    if (Buffer.byteLength(JSON.stringify(next), 'utf8') > 400_000) return 'big';
    tx.set(aRef, { signedForms: list.map((f: any, i: number) => (i === at ? next : f)) }, { merge: true });
    return next;
  });
  if (entry === 'big') return no('That’s too much to save at once. Shorten a long answer and try again.', 413);
  if (!entry) return no('That form wasn’t signed on paper for this visit.', 404);
  // On the client's file too, unless they've signed it again since, or the form's wording has changed since it was
  // printed (it would be filed as signing words they never saw): then it stays with this visit.
  if (r.v.clientId && !r.changed) {
    try {
      const cl: any = ((await db.doc(`${T(tenantId)}/clients/${r.v.clientId}`).get()).data()) || {};
      const onFile = cl.signedForms?.[formId];
      if (!(toMs(onFile?.signedAt) > toMs(entry.signedAt))) {
        const { recordSignedForms } = await import('@/lib/forms-server'); const batch = db.batch();
        await recordSignedForms(db, tenantId, { clientId: r.v.clientId, appointmentId: apptId, source: 'paper', at: entry.signedAt, batch, forms: [entry], extra: { via: 'paper', paper: entry.paper } }); await batch.commit();
      }
    } catch (e) { console.error('[paper-handwriting] file', e); }
  }
  const { logAuditAdmin } = await import('@/lib/audit');
  await logAuditAdmin(db, tenantId, { action: 'completion.paper_written', targetType: 'appointment', targetId: apptId,
    summary: `${by || 'The team'} typed in what ${r.v.clientName || 'a client'} wrote on ${entry.formTitle || 'a form'} on paper${o.fromReading ? ', after checking a reading of the pages' : ''}`,
    actor: { type: 'user', name: by || 'Team', role: String(actor.role || 'staff'), via: 'paper scan' } } as any).catch(() => {});
  return { ok: true, visitOnly: !!r.changed };
}

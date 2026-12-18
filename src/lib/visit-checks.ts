// src/lib/visit-checks.ts — THE CHECK BEFORE STARTING, AS EACH BUSINESS SETS IT UP (board VS-01). Pure.
// A business writes its own checks in Settings → Checks before starting: a name, the things to look at (each with a few
// quick answers to tap, or just a note), whether to ask if it's okay to go ahead, whether to take before photos, and
// which services use it. Nothing here is written for one kind of business: the starting points below are suggestions
// the owner copies and changes, never what a visit shows on its own. A business with no check sees none.
// The visit keeps what was found (appointment.visitCheck), so a client's checks build a record over time. Staff only:
// the client's own pages never read it.

export type CheckItem = { id: string; label: string; choices: string[] };
export type VisitCheck = { id: string; name: string; items: CheckItem[]; goAhead: boolean; photos: boolean; services: 'all' | string[] };
export type GoAhead = 'yes' | 'adjusted' | 'no';
export type CheckAnswer = { id: string; label: string; value: string };
export type CheckRecord = { checkId: string; name: string; answers: CheckAnswer[]; okay: GoAhead | null; note: string; photoUrls: string[]; by: string | null; byName: string | null; at: string };

const clip = (v: any, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); return Date.parse(String(v)); };
export const MAX_CHECKS = 12, MAX_ITEMS = 8, MAX_CHOICES = 8;
export const rid = () => Math.random().toString(36).slice(2, 9);

/** A check as it's kept: trimmed, with sensible limits. Null when it has no name or nothing to look at. */
export function cleanCheck(x: any): VisitCheck | null {
  if (!x || typeof x !== 'object') return null;
  const name = clip(x.name, 60);
  const items: CheckItem[] = (Array.isArray(x.items) ? x.items : []).map((i: any) => ({ id: clip(i?.id, 20) || rid(), label: clip(i?.label, 60),
    choices: Array.from(new Set((Array.isArray(i?.choices) ? i.choices : []).map((c: any) => clip(c, 40)).filter(Boolean))).slice(0, MAX_CHOICES) as string[] }))
    .filter((i: CheckItem) => i.label).slice(0, MAX_ITEMS);
  if (!name || !items.length) return null;
  const services = Array.isArray(x.services) ? Array.from(new Set(x.services.map((s: any) => clip(s, 80)).filter(Boolean))) as string[] : 'all';
  // ("Only these" with none chosen yet is kept as it is: used on no service until some are chosen.)
  return { id: clip(x.id, 20) || rid(), name, items, goAhead: x.goAhead !== false, photos: x.photos !== false, services };
}
/** The business's checks (tenant.visitChecks). */
export function checksOf(tenant: any): VisitCheck[] {
  return (Array.isArray(tenant?.visitChecks) ? tenant.visitChecks : []).map(cleanCheck).filter(Boolean).slice(0, MAX_CHECKS) as VisitCheck[];
}
/** The check a visit's service uses: one made for that service first, else one for every service; none when there's none. */
export function checkFor(tenant: any, serviceId: any): VisitCheck | null {
  const all = checksOf(tenant); const id = String(serviceId || '');
  return all.find((c) => Array.isArray(c.services) && id && c.services.includes(id)) || all.find((c) => c.services === 'all') || null;
}

/** Starting points to copy in Settings (a business changes the words to its own). */
export const STARTERS: { key: string; label: string; check: { name: string; items: { label: string; choices: string[] }[] } }[] = [
  { key: 'nails', label: 'Nails', check: { name: 'Nail health check', items: [{ label: 'Nails', choices: ['Healthy', 'Lifting', 'Breakage', 'Thin or weak', 'Ridges'] }, { label: 'Skin and cuticles', choices: ['Healthy', 'Dry', 'Cuts', 'Redness', 'Irritation'] }] } },
  { key: 'hair', label: 'Hair and scalp', check: { name: 'Hair and scalp check', items: [{ label: 'Hair', choices: ['Healthy', 'Dry ends', 'Breakage', 'Color buildup'] }, { label: 'Scalp', choices: ['Healthy', 'Dry', 'Sensitive', 'Irritation'] }] } },
  { key: 'lash', label: 'Lashes and brows', check: { name: 'Lash and eye check', items: [{ label: 'Natural lashes', choices: ['Healthy', 'Sparse', 'Damaged'] }, { label: 'Eyes and skin', choices: ['Healthy', 'Watery', 'Sensitive', 'Redness'] }] } },
  { key: 'skin', label: 'Skin', check: { name: 'Skin check', items: [{ label: 'Skin', choices: ['Normal', 'Dry', 'Oily', 'Sensitive', 'Breakouts'] }, { label: 'Today', choices: ['No changes', 'New products', 'Recent sun', 'Recent treatment'] }] } },
  { key: 'body', label: 'Massage and body work', check: { name: 'Before we start', items: [{ label: 'Areas to focus on', choices: [] }, { label: 'Areas to avoid', choices: [] }, { label: 'Pressure', choices: ['Light', 'Medium', 'Firm'] }] } },
  { key: 'tattoo', label: 'Tattoo and piercing', check: { name: 'Skin and placement check', items: [{ label: 'Skin at the spot', choices: ['Clear', 'Irritated', 'Sunburned', 'Scarred'] }, { label: 'Placement agreed', choices: ['Yes', 'Needs a change'] }] } },
  { key: 'pets', label: 'Pets', check: { name: 'Coat and skin check', items: [{ label: 'Coat', choices: ['Good', 'Matted', 'Shedding', 'Fleas or ticks'] }, { label: 'Skin, ears and nails', choices: ['Good', 'Red', 'Sore', 'Long nails'] }, { label: 'Mood today', choices: ['Calm', 'Nervous', 'Needs care'] }] } },
  { key: 'vehicle', label: 'Vehicles', check: { name: 'Walk-around', items: [{ label: 'Outside', choices: ['Good', 'Scratches', 'Dents', 'Chips'] }, { label: 'Inside', choices: ['Good', 'Stains', 'Pet hair', 'Odor'] }] } },
  { key: 'blank', label: 'Start blank', check: { name: 'Check before starting', items: [{ label: 'What you see', choices: [] }] } },
];
export function fromStarter(key: string): VisitCheck {
  const s = STARTERS.find((x) => x.key === key) || STARTERS[STARTERS.length - 1];
  return { id: rid(), name: s.check.name, items: s.check.items.map((i) => ({ id: rid(), label: i.label, choices: [...i.choices] })), goAhead: true, photos: true, services: 'all' };
}

export const GO_AHEAD: { value: GoAhead; label: string }[] = [{ value: 'yes', label: 'Yes' }, { value: 'adjusted', label: 'Yes, adjusted' }, { value: 'no', label: 'Not today' }];

/** What was found on a visit. */
export function checkRecordOf(a: any): CheckRecord | null {
  const h = a?.visitCheck; if (!h || typeof h !== 'object') return null;
  const answers: CheckAnswer[] = (Array.isArray(h.answers) ? h.answers : []).map((x: any) => ({ id: clip(x?.id, 20), label: clip(x?.label, 60), value: clip(x?.value, 160) })).filter((x: CheckAnswer) => x.label && x.value);
  const okay: GoAhead | null = h.okay === 'yes' || h.okay === 'adjusted' || h.okay === 'no' ? h.okay : null;
  const out: CheckRecord = { checkId: clip(h.checkId, 20), name: clip(h.name, 60), answers, okay, note: clip(h.note, 280),
    photoUrls: (Array.isArray(h.photoUrls) ? h.photoUrls : []).filter((u: any) => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 6),
    by: h.by ? String(h.by) : null, byName: h.byName ? String(h.byName) : null, at: String(h.at || '') };
  return out.answers.length || out.note || out.photoUrls.length || out.okay ? out : null;
}
/** The fields a check writes on the visit: only the check's own items, trimmed. */
export function checkPatch(check: VisitCheck, input: { values: Record<string, string>; okay?: GoAhead | null; note?: string; photoUrls?: string[] },
  who: { id: string | null; name: string | null }, nowIso: string): Record<string, any> {
  const answers = check.items.map((i) => ({ id: i.id, label: i.label, value: clip(input.values?.[i.id], 160) })).filter((x) => x.value);
  return { visitCheck: { checkId: check.id, name: check.name, answers, okay: check.goAhead ? (input.okay === 'adjusted' || input.okay === 'no' ? input.okay : 'yes') : null,
    note: clip(input.note, 280), photoUrls: check.photos ? (input.photoUrls || []).filter((u) => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 6) : [],
    by: who.id, byName: who.name, at: nowIso } };
}
/** One line for a check: "Nails lifting, skin and cuticles dry, okay with changes". */
export function checkLine(r: CheckRecord): string {
  const parts = r.answers.map((x, i) => `${i === 0 ? x.label : x.label.charAt(0).toLowerCase() + x.label.slice(1)} ${x.value.charAt(0).toLowerCase()}${x.value.slice(1)}`);
  const ok = r.okay === 'no' ? 'not okay to go ahead' : r.okay === 'adjusted' ? 'okay with changes' : r.okay === 'yes' ? 'okay to go ahead' : '';
  return [...parts, ok].filter(Boolean).join(', ');
}
/** Their last check before this visit, to compare with (the same check when it can be told). */
export function previousCheck(visits: any[], a: any, checkId?: string | null): { date: string; record: CheckRecord } | null {
  const t = ms(a?.startTime);
  const prev = (visits || []).filter((v) => v && v.id !== a?.id && v.clientId === a?.clientId && ms(v.startTime) < t && checkRecordOf(v))
    .sort((x, y) => ms(y.startTime) - ms(x.startTime));
  const same = checkId ? prev.find((v) => checkRecordOf(v)!.checkId === checkId) : null; const pick = same || prev[0];
  return pick ? { date: new Date(ms(pick.startTime)).toISOString(), record: checkRecordOf(pick)! } : null;
}

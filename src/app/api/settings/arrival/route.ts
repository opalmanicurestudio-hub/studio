// src/app/api/settings/arrival/route.ts — SAVING GETTING HERE (Settings › Locations; lib/arrival-profile). Only whoever runs
// the business's settings, or a manager: the owner, a role with "Business settings", or a manager role.
//   POST { tenantId, action: 'save', key, profile } → { ok, profile }   key: a location's id, or '_all' for every location
//   POST { tenantId, action: 'discard', paths }     → { ok }            files uploaded and then not kept (the editor closed)
// The profile is cleaned here (lib/arrival-profile cleanArrival: short words, only this business's own uploads) and kept
// on the business's record, where guests' visit pages read it. A file a save lets go of is deleted from the file store,
// unless another location's profile still uses it.
import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb, getAdminStorage } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { actorMay } from '@/lib/permissions';
import { logAuditAdmin } from '@/lib/audit';
import { ALL_LOCATIONS, arrivalEmpty, arrivalOf, arrivalPaths, cleanArrival } from '@/lib/arrival-profile';

export const dynamic = 'force-dynamic';

/** Removes files from the business's own arrival folder that no saved profile uses. Never throws. */
async function dropFiles(tenantId: string, paths: string[], keep: Set<string>) {
  const mine = paths.filter((p) => typeof p === 'string' && p.startsWith(`tenants/${tenantId}/arrival/`) && /^[A-Za-z0-9_\-./]+$/.test(p) && !p.includes('..') && !keep.has(p)).slice(0, 40);
  if (!mine.length) return;
  try { const bucket = getAdminStorage().bucket(); await Promise.all(mine.map((p) => bucket.file(p).delete({ ignoreNotFound: true }).catch(() => {}))); } catch { /* left for the bucket's own cleanup */ }
}

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  const actor = w.actor;
  if (!(actor.isOwner || actor.isManager || actorMay(actor, 'settings.manage'))) return NextResponse.json({ ok: false, error: 'Only a manager or the owner can change how guests find you.' }, { status: 403 });
  const T = `tenants/${tenantId}`;
  try {
    const tenant: any = (await db.doc(T).get()).data() || {};
    const used = (except?: string) => new Set<string>(Object.entries(tenant.arrivalProfiles || {}).filter(([k]) => k !== except).flatMap(([, p]) => arrivalPaths(p as any)));
    if (b.action === 'discard') {
      await dropFiles(tenantId, Array.isArray(b.paths) ? b.paths : [], used());
      return NextResponse.json({ ok: true });
    }
    if (b.action !== 'save') return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
    const key = String(b.key || '');
    if (key !== ALL_LOCATIONS) {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(key) || !(await db.doc(`${T}/locations/${key}`).get()).exists) return NextResponse.json({ ok: false, error: 'That location isn’t here anymore.' }, { status: 404 });
    }
    const before = arrivalOf(tenant, key);
    const clean = cleanArrival(b.profile, tenantId);
    const empty = arrivalEmpty(clean);
    // (Who changed it is in the activity log, not here: this is shown to guests.)
    const saved = empty ? null : { ...clean, updatedAt: new Date().toISOString() };
    await db.doc(T).update({ [`arrivalProfiles.${key}`]: saved ? saved : FieldValue.delete() });
    // (Files this location no longer shows, unless another location's Getting here still uses them.)
    const now = new Set(arrivalPaths(clean)); const others = used(key);
    await dropFiles(tenantId, arrivalPaths(before).filter((p) => !now.has(p)), others);
    const where = key === ALL_LOCATIONS ? 'every location' : String(((await db.doc(`${T}/locations/${key}`).get()).data() || {}).name || 'a location');
    await logAuditAdmin(db, tenantId, { action: 'arrival.update', targetType: 'location', targetId: key,
      summary: `${actor.name || 'Someone'} ${empty ? 'cleared' : 'updated'} Getting here for ${where}`, actor: { type: 'user', id: actor.staffId || null, name: actor.name || 'Team' } } as any).catch(() => {});
    return NextResponse.json({ ok: true, profile: saved });
  } catch (e: any) {
    console.error('[settings/arrival]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'That didn’t save just now. Please try again.' }, { status: 500 });
  }
}

// src/app/api/partners/route.ts — PARTNERS who send you clients (lib/partners-server; board RX-03, round F1).
//   list                          → the active partners, for the desk's "A partner" (anyone on the team but renters)
//   overview                      → Referrals › Partners: each partner, who they sent, what those clients spent (managers)
//   save { partner }              → add a partner or change one; their code must be free (managers)
//   active { id, on }             → pause a partner or turn them back on (managers)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { partnersForDesk, partnerOverview, savePartner, setPartnerActive } from '@/lib/partners-server';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 120); if (!tenantId) return j({ ok: false, error: 'Missing details.' }, 400);
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId); if (!w.ok) return j({ ok: false, error: w.error }, w.status);
  const a = w.actor; const action = String(b.action || 'overview');
  // Renters never see the business's partners (the same test as staff-auth); anyone else on the team, signed in either way, can.
  const me: any = a.isOwner ? null : ((await db.doc(`tenants/${tenantId}/staff/${a.staffId}`).get()).data() || {});
  if (me && (me.isRenter === true || me.employmentModel === 'renter' || a.role === 'renter')) return j({ ok: false, error: 'Partners are kept by the business.' }, 403);
  try {
    if (action === 'list') return j({ ok: true, partners: await partnersForDesk(db, tenantId) });
    if (!(a.isManager || a.isOwner)) return j({ ok: false, error: 'Only managers can do this.' }, 403);
    if (action === 'overview') return j(await partnerOverview(db, tenantId));
    if (action === 'save') return j(await savePartner(db, tenantId, b.partner || {}, { id: a.staffId, name: a.name }));
    if (action === 'active') return j(await setPartnerActive(db, tenantId, String(b.id || ''), b.on === true, { name: a.name }));
    return j({ ok: false, error: 'Unknown action.' }, 400);
  } catch (e: any) { console.error('[partners]', e); return j({ ok: false, error: 'That didn’t work. Please try again.' }, 500); }
}

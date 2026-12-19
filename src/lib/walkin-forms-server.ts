// src/lib/walkin-forms-server.ts — WHICH FORMS A WALK-IN STILL NEEDS for a service: one rule for the kiosk's join
// (api/walkins readRequirements) and for changing the visit from their link (lib/walkin-change-server, round W2i).
// "Still on file" is lib/forms: the wording they signed is the wording now, and it's within the business's time limit.
// The map on the client record first; the signedConsents copy for anything the map doesn't have (the kiosk used to
// write only there). A form asked only at a first visit isn't asked of a guest who's been before.
const str = (v: any, cap = 200): string => (typeof v === 'string' ? v.slice(0, cap) : '');
const toMs = (v: any): number => {
  if (!v) return 0;
  if (typeof v?.toDate === 'function') { const d = v.toDate(); return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : 0; }
  if (typeof v?.seconds === 'number') return v.seconds * 1000;
  const d = new Date(v); return isNaN(d.getTime()) ? 0 : d.getTime();
};

export async function outstandingForms(db: any, tenantId: string, service: any, clientId: string, clientData: any, nowMs = Date.now()) {
  const requiredIds: string[] = (Array.isArray(service?.requiredFormIds) ? service.requiredFormIds : []).map((v: any) => str(v, 120)).filter(Boolean);
  const { formStateOf, onFileEntry, formRulesOf, formOnFileEnough, scheduleOf } = await import('@/lib/forms');
  const tenantDoc: any = ((await db.doc(`tenants/${tenantId}`).get().catch(() => null))?.data?.()) || {};
  const rules = formRulesOf(tenantDoc);
  const defSnaps = await Promise.all(requiredIds.map((fid) => db.doc(`tenants/${tenantId}/consentForms/${fid}`).get().catch(() => null)));
  const defs = new Map<string, any>(requiredIds.map((fid, i) => [fid, defSnaps[i]?.exists ? { id: fid, ...((defSnaps[i].data() as any) || {}) } : null]));
  const satisfied = new Set<string>();
  let firstVisit: boolean | undefined = clientData?.beenBefore === true ? false : undefined;
  if (firstVisit === undefined && clientId && [...defs.values()].some((d) => d && scheduleOf(d, rules).ask === 'first_visit')) {
    try { const { isFirstVisit } = await import('@/lib/forms-server'); firstVisit = await isFirstVisit(db, tenantId, clientId, null); } catch { firstVisit = undefined; }
  }
  if (clientId) {
    for (const fid of requiredIds) {
      let entry = onFileEntry(clientData, fid);
      if (!entry) {
        try { const sc = await db.doc(`tenants/${tenantId}/clients/${clientId}/signedConsents/${fid}`).get(); const d: any = sc?.exists ? sc.data() : null;
          if (d?.signedAt && !d.revokedAt) entry = { signedAt: typeof d.signedAt === 'string' ? d.signedAt : new Date(toMs(d.signedAt)).toISOString(), version: d.version || null, guardian: !!(d.guardianName || d.guardianOnPaper) };
        } catch { /* unreadable history means we ask again: asking twice is a small annoyance, skipping a waiver is not */ }
      }
      if (formOnFileEnough(formStateOf(defs.get(fid) || null, entry, rules, new Date(nowMs), { firstVisit }))) satisfied.add(fid);
    }
  }
  return { requiredIds, outstandingIds: requiredIds.filter((f) => !satisfied.has(f)), defs };
}

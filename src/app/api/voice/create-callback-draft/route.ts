/**
 * POST /api/voice/create-callback-draft — v1
 *
 * The AI receptionist's landing zone: instead of writing confirmed
 * appointments directly (v2 territory), every call that gets as far as a
 * name lands here as a draft in tenants/{tenantId}/callBackDrafts — the same
 * collection QuickBookForm's "Pending call-backs" panel subscribes to. Staff
 * see it at step 1, tap Resume, and the whole booking is pre-filled.
 *
 * The document written here matches the CallBackDraft type in QuickBookForm
 * field-for-field (id, tenantId, createdAt, updatedAt, createdByStaffId,
 * callerName, callerPhone, clientId, clientName, note, step, snapshot,
 * status), and the snapshot matches buildSnapshot()'s shape exactly so
 * applySnapshot() on Resume restores service, provider, date, time, and
 * new-client details without staff re-entering anything. Two extra fields —
 * source: 'ai_receptionist' and callSummary — are additive; the panel
 * ignores unknown fields, and source gives you a filter for measuring the
 * agent later (and a badge in the panel whenever you want one).
 *
 * step is inferred from how far the call got: service + agreed slot → 3
 * (review), service only → 2, neither → 1.
 *
 * Because this uses the Admin SDK it bypasses Firestore security rules — no
 * rules change needed for this route (the rules note in QuickBookForm's
 * header applies to the client-side staff subscription, which you already
 * have in place).
 *
 * Request:
 * {
 *   "tenantId": "...",
 *   "callerPhone": "+13365551234",
 *   "callerName": "Dana",                    // as stated on the call
 *   "clientId": "abc123" | null,             // from lookup-client, if matched
 *   "requestedService": "gel full set",      // name or id; fuzzy-resolved
 *   "requestedSlot": {                       // slot verbally agreed to, if any
 *     "startISO": "2026-07-07T18:30:00.000Z",
 *     "providerId": "prov_jessica"           // optional
 *   },
 *   "notes": "Prefers Jessica, asked about nail art pricing",
 *                                            // + the service's booking questions as "question: answer" lines
 *   "answers": [{ "question": "...", "answer": "..." }],   // optional, the same answers as a list
 *   "callSummary": "..."                     // platform transcript summary
 * }
 *
 * The service's booking questions (RX-01 S2e): what the assistant heard is matched to the questions and their answers
 * (lib/prep-questions answersFromSpoken) and kept with the snapshot, so the desk's sheet resumes with them filled in,
 * recorded as told to the phone assistant. Anything that didn't match plainly is left for the desk to ask.
 *
 * Response: { "created": true, "draftId": "..." } — or
 *           { "created": false, "error": "...", "spokenSummary": "..." }
 */

import { NextRequest, NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { getAdminDb } from '@/lib/firebase-admin';
import {
  verifyVoiceSecret,
  parseVoiceToolRequest,
  stripUndefined,
  localDateStr,
  localTimeHHmm,
} from '@/lib/voice/voice-utils';
import {
  loadTenantContext,
  resolveService,
} from '@/lib/voice/server-availability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!verifyVoiceSecret(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let raw: any;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({
      created: false,
      error: 'invalid_json',
      spokenSummary: "I wasn't able to save that. Let me try once more.",
    });
  }

  const { args: body, retellCallId, callerNumber } = parseVoiceToolRequest(raw);

  const tenantId: string = body?.tenantId;
  const callerName: string = (body?.callerName || '').trim();
  const callerPhone: string = (body?.callerPhone || callerNumber || '').trim();
  if (!tenantId || (!callerName && !callerPhone)) {
    return NextResponse.json({
      created: false,
      error: 'missing_params',
      spokenSummary:
        'I need at least a name or a phone number to save this for the team.',
    });
  }

  try {
    const db = getAdminDb();
    const ctx = await loadTenantContext(db, tenantId);
    const tz = ctx.timezone;

    // Resolve the requested service to a real id where possible so Resume
    // pre-selects it; keep the raw text in the note if it didn't resolve.
    const requestedServiceRaw: string = (body.requestedService || '').trim();
    const service = requestedServiceRaw
      ? resolveService(ctx, {
          serviceId: requestedServiceRaw,
          serviceName: requestedServiceRaw,
        }) ||
        resolveService(ctx, { serviceName: requestedServiceRaw })
      : null;

    // Agreed slot → tenant-local aptDate/aptTime strings, because that's what
    // the snapshot (and the form's date/time state) stores.
    let aptDate: string | undefined;
    let aptTime: string | undefined;
    const startISO: string | undefined = body?.requestedSlot?.startISO;
    if (startISO) {
      const start = new Date(startISO);
      if (!Number.isNaN(start.getTime())) {
        aptDate = localDateStr(start, tz);
        aptTime = localTimeHHmm(start, tz);
      }
    }
    const requestedProviderId: string | undefined =
      body?.requestedSlot?.providerId || undefined;

    // Verify the clientId actually exists before pinning the draft to it —
    // Resume matches drafts to client docs by this id.
    let clientId: string | null = null;
    let clientName = '';
    if (body.clientId) {
      const clientSnap = await db
        .doc(`tenants/${tenantId}/clients/${body.clientId}`)
        .get();
      if (clientSnap.exists) {
        clientId = clientSnap.id;
        clientName = (clientSnap.data() as any)?.name || callerName;
      }
    }



    const step: 1 | 2 | 3 = service && aptDate && aptTime ? 3 : service ? 2 : 1;
    // What the assistant heard to the service's booking questions (from the list, else the notes' lines). A question kept
    // on the client's profile isn't asked by voice; any line for one that comes anyway stays out of the call-back, which
    // the whole team can open (the desk asks it).
    const { checkOf, stageCheck, answersFromSpoken, withoutKept } = await import('@/lib/prep-questions');
    const askCheck = service ? stageCheck(checkOf(service), 'booking') : null;
    const notesIn = withoutKept(askCheck, String(body.notes || '').slice(0, 4000));
    const heard = askCheck ? answersFromSpoken(askCheck, Array.isArray(body.answers) && body.answers.length ? body.answers : notesIn.text) : {};

    const noteParts: string[] = [];
    if (notesIn.text.trim()) noteParts.push(notesIn.text.trim());
    if (notesIn.removed) noteParts.push('An answer kept on their profile came up on the call: ask it at the desk.');
    if (requestedServiceRaw && !service) {
      noteParts.push(`Asked for: "${requestedServiceRaw}" (no service match — confirm)`);
    }
    noteParts.push('Taken by AI receptionist');

    const now = new Date().toISOString();
    const draftId = nanoid();

    // snapshot mirrors QuickBookForm.buildSnapshot() field-for-field so
    // applySnapshot() restores cleanly on Resume.
    const snapshot = {
      clientSearch: '',
      selectedService: service?.id || '',
      addOnIds: [] as string[],
      durationOffset: 0,
      selectedStaff: requestedProviderId || 'any',
      aptDate: aptDate || '',
      aptTime: aptTime || '',
      isGroup: false,
      groupGuests: [] as any[],
      isMultiProvider: false,
      providerLegs: [] as any[],
      sendLink: true,
      requestFiles: false,
      clientNotes: '',
      internalNotes: noteParts.join(' · '),
      redeemPackageId: null as string | null,
      chargeNow: true,
      promoCode: '',
      promoDiscount: null as any,
      reminderHours: '48',
      isNewClient: !clientId,
      newClientName: clientId ? '' : callerName,
      newClientPhone: clientId ? '' : callerPhone,
      newClientEmail: '',
      ...(service && Object.keys(heard).length ? { answers: heard, answersFor: service.id, answersFrom: 'assistant' } : {}),
    };

    await db.doc(`tenants/${tenantId}/callBackDrafts/${draftId}`).set(
      stripUndefined({
        id: draftId,
        tenantId,
        createdAt: now,
        updatedAt: now,
        createdByStaffId: null,
        callerName: callerName || clientName || 'Unknown caller',
        callerPhone,
        clientId,
        clientName: clientName || callerName || '',
        note: noteParts.join(' · '),
        step,
        snapshot,
        status: 'pending',
        // The callback queue: due in 2 hours, unassigned for the desk to claim, call them back.
        // No time promised to the caller — the reason's internal target only orders the queue.
        reason: startISO ? 'book' : 'other', reasonLabel: startISO ? 'Book an appointment' : 'Something else', timePromised: false,
        dueAt: new Date(Date.now() + (startISO ? 120 : 480) * 60000).toISOString(), ownerId: null, ownerName: null, contactBy: 'call',
        // Additive fields — panel ignores them, analytics thank you later:
        source: 'ai_receptionist',
        retellCallId: retellCallId || undefined, // links draft → recording
        callSummary: (body.callSummary || '').trim() || undefined,
        requestedSlotISO: startISO || undefined,
        requestedServiceRaw: requestedServiceRaw || undefined,
      }),
    );

    return NextResponse.json({
      created: true,
      draftId,
      resolvedServiceId: service?.id ?? null,
      step,
    });
  } catch (e) {
    console.error('[voice/create-callback-draft]', e);
    return NextResponse.json({
      created: false,
      error: 'internal',
      spokenSummary:
        "I couldn't save that just now. Could you give me your number again so the team can reach you?",
    });
  }
}

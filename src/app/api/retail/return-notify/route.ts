import { NextRequest, NextResponse } from 'next/server';

import { staffOrServer } from '@/lib/route-guard';
import { getAdminDb } from '@/lib/firebase-admin';
import { getEmailBrand, brandedEmail, emailButton } from '@/lib/email-shell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/retail/return-notify — "we received your items, here's what
 * happened", fired when a return resolves. One email, three arms:
 *
 *   refund       → the exact amount approved to go back to them (with the
 *                  return-shipping deduction disclosed when the policy took it);
 *                  the refund route's own email says when it has been sent
 *   store_credit → the credit issued AND their new balance — this route
 *                  claims the credit doc's grantEmailAt itself, so the
 *                  separate grant email can never double up
 *   replacement  → the no-charge replacement shipment now in the queue
 *
 * Idempotent by claim on the return doc (outcomeEmailAt), so retries and
 * double-fires send exactly once. A send the email service didn't take gives
 * the claim back and answers retry: true, so the queue that sent it
 * (lib/order-outbox) tries later.
 */

const str = (v: any, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (c: number) => `$${((Number(c) || 0) / 100).toFixed(2)}`;

export async function POST(req: NextRequest) {
  let release: (() => Promise<void>) | null = null;
  try {
    let body: any = {};
    try { body = await req.json(); } catch { body = {}; }
    const tenantId = str(body?.tenantId, 120);
    if (!(await staffOrServer(req, String(tenantId || '')))) return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });   // staff, or our own server — never the public
    const returnId = str(body?.returnId, 200);
    if (!tenantId || !returnId) {
      return NextResponse.json({ ok: false, error: 'Missing tenant or return.' }, { status: 400 });
    }

    const db = getAdminDb();

    // Policy gate — mandatory kind; present for custom wording, fails open.
    try {
      const { gateMessage } = await import('@/lib/message-policy');
      const g = await gateMessage(db, tenantId, 'return_update');
      if (!g.send) return NextResponse.json({ ok: true, sent: false, why: g.reason });
    } catch { /* fail open */ }
    const retRef = db.doc(`tenants/${tenantId}/retailReturns/${returnId}`);
    const retSnap = await retRef.get();
    if (!retSnap.exists) return NextResponse.json({ ok: false, error: 'Return not found.' }, { status: 404 });
    const ret = (retSnap.data() as any) || {};
    if (ret.status !== 'resolved') {
      return NextResponse.json({ ok: false, error: 'The return has not resolved yet.' }, { status: 409 });
    }

    let claimed = false;
    const stamp = new Date().toISOString();
    try {
      claimed = await db.runTransaction(async (tx: any) => {
        const s = await tx.get(retRef);
        if (!s.exists) return false;
        if ((s.data() as any).outcomeEmailAt) return false;
        tx.set(retRef, { outcomeEmailAt: stamp }, { merge: true });
        return true;
      });
    } catch {
      // Couldn't tell whether it was sent: nothing went, so try again later.
      return NextResponse.json({ ok: false, sent: false, retry: true, why: 'The return couldn’t be read just then.' }, { status: 503 });
    }
    if (!claimed) return NextResponse.json({ ok: true, alreadyNotified: true });
    // Gives the claim back (only our own), so a later try can send it.
    release = async () => { await db.runTransaction(async (tx: any) => { const s = await tx.get(retRef); if (s.exists && (s.data() as any)?.outcomeEmailAt === stamp) tx.update(retRef, { outcomeEmailAt: null }); }).catch(() => {}); };

    const orderSnap = await db.doc(`tenants/${tenantId}/retailOrders/${ret.orderId}`).get();
    const order = orderSnap.exists ? (orderSnap.data() as any) : {};
    // A gift return is told to the person who received the gift, never to the person who sent it: as the server recorded
    // them when the exchange was started (lib/return-credit), or as the return says for one started before that.
    let gr: any = ret.giftRecipient && typeof ret.giftRecipient === 'object' ? ret.giftRecipient : null;
    try {
      const g = await db.doc(`tenants/${tenantId}/private/giftReturns/returns/${returnId}`).get();
      const gd: any = g.exists ? g.data() || {} : null;
      if (gd?.email) gr = { name: gd.name || '', email: gd.email };
    } catch { /* the return's own */ }
    const to = str(gr ? gr.email : order.customerEmail, 200);
    const RESEND_API_KEY = process.env.RESEND_API_KEY;
    const RESEND_FROM = process.env.NOTIFY_FROM_EMAIL || process.env.RESEND_FROM;
    if (!to || !RESEND_API_KEY || !RESEND_FROM) {
      return NextResponse.json({ ok: true, sent: false, message: 'No recipient or email not configured.' });
    }

    const emailBrand = await getEmailBrand(db, tenantId);
    const first = str(gr ? gr.name : order.customerName, 120).split(' ')[0] || 'there';
    const num = `#${String(ret.orderNumber ?? order.orderNumber ?? '').padStart(4, '0')}`;
    const origin = String(process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
    const labelDeduct = Math.max(0, Number(ret.labelDeductCents) || 0);

    const itemsHtml = (Array.isArray(ret.lines) ? ret.lines : []).slice(0, 10).map((l: any) =>
      `<tr><td style="font-size:13px;color:#0f172a;padding:4px 0">${esc(str(l.name, 120) || 'Item')}${(Number(l.qty) || 1) > 1 ? ` \u00d7 ${Number(l.qty)}` : ''}</td></tr>`
    ).join('');
    // Only part of it came back (lib/retail-returns trimReturn): what didn't arrive, and what is still to come.
    const cut = (Array.isArray(ret.trimmed) ? ret.trimmed : []).flatMap((t: any) => (Array.isArray(t?.lines) ? t.lines : []).map((l: any) => ({ ...l, rest: t?.rest })));
    const namesOf = (xs: any[]) => xs.slice(0, 10).map((l: any) => `${esc(str(l.name, 120) || 'Item')}${(Number(l.qty) || 1) > 1 ? ` \u00d7 ${Number(l.qty)}` : ''}`).join(', ');
    const dropped = cut.filter((x: any) => x.rest === 'drop'); const coming = cut.filter((x: any) => x.rest === 'keep');
    const cutHtml = `${dropped.length ? `<p style="font-size:13px;color:#334155;line-height:1.6">${namesOf(dropped)} ${dropped.length > 1 ? 'were' : 'was'} not checked in, so ${dropped.length > 1 ? 'they are' : 'it is'} not part of this return. If you sent ${dropped.length > 1 ? 'them' : 'it'} back, please reply ${gr ? 'to this email' : 'from your order page'} and we will look into it.</p>` : ''}${coming.length ? `<p style="font-size:13px;color:#334155;line-height:1.6">${namesOf(coming)} ${coming.length > 1 ? 'have' : 'has'} not arrived yet. When ${coming.length > 1 ? 'they do' : 'it does'}, we will check ${coming.length > 1 ? 'them' : 'it'} in and let you know.</p>` : ''}`;

    let outcomeHtml = '';
    const resolution = String(ret.resolution || '');

    if (resolution === 'refund') {
      // The amount the return was settled at (lib/retail-returns), after return shipping and any restocking fee.
      const fee = Math.max(0, Number(ret.restockingFeeCents) || 0);
      const cents = ret.refundNetCents != null ? Math.max(0, Number(ret.refundNetCents) || 0) : Math.max(0, (Number(ret.refundCents) || 0) - labelDeduct - fee);
      outcomeHtml = `
        <div style="border:2px solid #e2e8f0;border-radius:16px;padding:18px;margin:14px 0;text-align:center">
          <p style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 4px">Your refund is approved</p>
          <p style="font-size:30px;font-weight:800;color:#0f172a;margin:0">${money(cents)}</p>
          ${labelDeduct ? `<p style="font-size:12px;color:#64748b;margin:8px 0 0">As outlined in our return policy, which was shown when your label was issued, return shipping of ${money(labelDeduct)} has been deducted.</p>` : ''}
          ${fee ? `<p style="font-size:12px;color:#64748b;margin:8px 0 0">As outlined in our return policy, a restocking fee of ${money(fee)} has been deducted for the condition the items came back in.</p>` : ''}
        </div>
        <p style="font-size:13px;color:#334155;line-height:1.6">We will email you as soon as it is sent. Card refunds typically appear within 5 to 10 business days after that, depending on your bank. Anything you paid by gift card or store credit goes back that way.</p>`;
    } else if (resolution === 'store_credit') {
      // The credit the server issued for it (lib/return-credit), or for a return settled before that, what it recorded.
      let cents = ret.creditNetCents != null ? Math.max(0, Number(ret.creditNetCents) || 0) : Math.max(0, (Number(ret.storeCreditCents) || 0) - labelDeduct);
      try {
        const issued = await db.doc(`tenants/${tenantId}/depositCredits/return_${returnId}`).get();
        if (issued.exists) cents = Math.max(0, Number((issued.data() as any)?.amountCents) || 0);
      } catch { /* as recorded on the return */ }
      // Claim the credit's own grant email so the two paths can never both send.
      let balanceCents = cents;
      try {
        const email = str(gr ? gr.email : order.customerEmail, 200).toLowerCase();
        const credSnap = await db.collection(`tenants/${tenantId}/depositCredits`)
          .where('clientEmail', '==', email).limit(50).get();
        // Store credit only (a booking's deposit isn't spendable in the shop), from what's left (lib/credit-pools).
        const { storeCreditBalance } = await import('@/lib/credit-pools');
        const { walletCentsForEmail } = await import('@/lib/shop-wallet');
        balanceCents = storeCreditBalance(credSnap.docs.map((d: any) => d.data() || {})) + await walletCentsForEmail(db, tenantId, email).catch(() => 0);
        const mine = credSnap.docs.find((d: any) => (d.data() as any).sourceRetailReturnId === returnId);
        if (mine && !(mine.data() as any).grantEmailAt) {
          await mine.ref.set({ grantEmailAt: new Date().toISOString() }, { merge: true });
        }
      } catch { /* balance display is best-effort; the credit itself is committed */ }
      outcomeHtml = `
        <div style="border:2px solid #e2e8f0;border-radius:16px;padding:18px;margin:14px 0;text-align:center">
          <p style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 4px">Store credit issued</p>
          <p style="font-size:30px;font-weight:800;color:#0f766e;margin:0">${money(cents)}</p>
          ${labelDeduct ? `<p style="font-size:12px;color:#64748b;margin:8px 0 0">As outlined in our return policy, which was shown when your label was issued, return shipping of ${money(labelDeduct)} has been deducted.</p>` : ''}
        </div>
        <table style="width:100%;border-collapse:collapse;margin:0 0 8px">
          <tr>
            <td style="font-size:13px;font-weight:700;color:#0f172a;padding:6px 0">Your balance</td>
            <td style="font-size:16px;font-weight:800;text-align:right;color:#0f172a;padding:6px 0">${money(balanceCents)}</td>
          </tr>
        </table>
        <p style="font-size:13px;color:#334155;line-height:1.6">To use your credit, sign in with this email address at checkout and your balance will be applied on the payment page. You may use as much or as little as you like.</p>`;
    } else if (resolution === 'replacement') {
      outcomeHtml = `
        <div style="border:2px solid #e2e8f0;border-radius:16px;padding:18px;margin:14px 0;text-align:center">
          <p style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0 0 4px">Your replacement is on its way</p>
          <p style="font-size:16px;font-weight:800;color:#0f172a;margin:0">Your replacement is being prepared at no charge.</p>
        </div>
        <p style="font-size:13px;color:#334155;line-height:1.6">It will be packed and shipped like any other order, and your order page will update as it progresses.</p>`;
    } else {
      outcomeHtml = `<p style="font-size:13px;color:#334155;line-height:1.6">Your return has now been completed. If anything does not look right, please reply from your order page and our team will be happy to help.</p>`;
    }

    const html = brandedEmail(emailBrand, `
      <p style="font-size:14px;color:#0f172a;margin:0 0 8px">Hi ${first},</p>
      <p style="font-size:13px;color:#334155;line-height:1.6">Thank you for sending your return. We have received and checked in the following items${gr ? '' : ` from order ${num}`}:</p>
      <table style="border-collapse:collapse;margin:8px 0;border-top:2px solid #e2e8f0;border-bottom:2px solid #e2e8f0;width:100%">${itemsHtml}</table>
      ${cutHtml}
      ${outcomeHtml}
      ${origin && !gr ? emailButton(`${origin}/shop/${tenantId}/order/${ret.orderId}`, 'View my order', emailBrand) : ''}
      <p style="font-size:13px;color:#334155;line-height:1.6;margin:16px 0 0">Kind regards,<br>${emailBrand.shopName}</p>`,
      { preheader: `We have received your return for order ${num}` });

    const { sendNotification } = await import('@/lib/notify');
    const r = await sendNotification(db, {
      tenantId, channel: 'email', to,
      subject: `${emailBrand.shopName}: we have received your return for order ${num}`,
      html, kind: 'return_received', recipientType: 'client',
      recipientId: ret.orderId || null, recipientName: (gr ? gr.name : order?.customerName) || null,
    });

    if (!r.ok && r.status === 'failed') { await release(); return NextResponse.json({ ok: false, sent: false, retry: true, why: String(r.error || 'not sent').slice(0, 160) }, { status: 503 }); }
    return NextResponse.json({ ok: true, sent: r.ok });
  } catch (e) {
    if (release) await release();
    return NextResponse.json({ ok: false, retry: true, error: e instanceof Error ? e.message : 'Notify failed.' }, { status: 500 });
  }
}

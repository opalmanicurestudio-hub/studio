// src/lib/return-scan.ts — A RETURN FOUND BY SCANNING (scanning, part 5; components/orders/ProblemsApp). A package coming
// back is checked in by scanning its return label (the tracking number on the label emailed to the customer,
// api/retail/return-label), or the order's own code on its slip or the customer's order page (clarityflow://order/…).
// Pure: the returns and orders are the ones the screen already holds.
import { looksLikeTracking } from './totes';

const chars = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
/** A tracking number as a label's barcode carries it: the number itself, or with the carrier's routing in front (a
 *  USPS label's barcode starts with 420 and the ZIP code). */
export const sameLabel = (scanned: unknown, tracking: unknown): boolean => {
  const s = chars(scanned), t = chars(tracking);
  return t.length >= 8 && (s === t || s.endsWith(t));
};
/** The return a scan is for, or why there isn't one. Only returns still to check in (open, or received at the door). */
export function returnFromScan(raw: unknown, returns: any[], orders: any[]): { kind: 'return'; ret: any } | { kind: 'none'; why: 'label' | 'order' | 'nothing' } {
  const live = (returns || []).filter((r) => r && (r.status === 'open' || r.status === 'received'));
  const v = String(raw ?? '').trim();
  const code = v.match(/^clarityflow:\/\/order\/([A-Za-z0-9._-]{1,160})$/i)?.[1];
  if (code) {
    const ids = new Set((orders || []).filter((o) => o && (o.qrToken === code || o.id === code)).map((o) => String(o.id)));
    const ret = live.find((r) => ids.has(String(r.orderId || '')));
    return ret ? { kind: 'return', ret } : { kind: 'none', why: 'order' };
  }
  const byLabel = live.find((r) => r.labelTrackingNumber && sameLabel(v, r.labelTrackingNumber));
  if (byLabel) return { kind: 'return', ret: byLabel };
  return { kind: 'none', why: looksLikeTracking(v) ? 'label' : 'nothing' };
}

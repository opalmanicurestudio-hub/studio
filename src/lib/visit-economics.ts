// src/lib/visit-economics.ts — WHAT A VISIT IS WORTH, AND WHERE EACH NUMBER CAME FROM (board PL-09, "Owner appointment
// profitability & average visit spend").
//
// For the owner's planner (an optional layer, never on a client's screen): the visit's projected revenue, its product
// costs, the provider's pay, the running cost of the time it takes and an estimate of card fees, the contribution
// (signed) and the margin, with one status: loss, break-even, below target, on target, cost review, or pending.
// Every number says where it came from. Anything not known is "pending", never a guessed profit: a provider whose pay
// isn't set, a running cost the business hasn't worked out, a visit with no price. A renter's booking is theirs: their
// numbers are never shown in the business's view, only whose it is.
//
// Average visit spend (AVS): what the day's visits are booked at on average, and what was actually taken at checkout
// on average, each with what it's out of. Everyone in a group is their own visit; someone coming along isn't a visit;
// money is counted once per payment.
import { computeServiceCost } from './service-cost';
import { planCost, stationMinutes } from './product-cost';
import { overrideRate, productChargeFor } from './commission';
import { expectedMinutes } from './visit-clock';
import { isDeadAppointment } from './booking-approval';

export type Status = 'loss' | 'break_even' | 'below_target' | 'on_target' | 'cost_review' | 'pending';
export const STATUS_WORD: Record<Status, string> = { loss: 'Loss', break_even: 'Break-even', below_target: 'Below target', on_target: 'On target', cost_review: 'Check the costs', pending: 'Pending' };
export type Line = { label: string; value: number | null; source: string };
export type Economics = {
  renter: boolean; revenue: Line; lines: Line[]; cost: number | null; contribution: number | null; marginPct: number | null;
  status: Status; pending: string[]; review: string[]; target: number;
};

const OFF = ['cancelled', 'canceled', 'declined', 'no_show', 'expired'];
/** A visit that isn't happening: canceled, declined, a no-show, expired, or let go automatically. */
export const offVisit = (a: any) => !a || OFF.includes(String(a.status || '')) || isDeadAppointment(a);
const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '')}`;
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
/** The margin the owner aims for (their profitability setting), else 25%. */
export const targetOf = (tenant: any) => { const t = Number(tenant?.profitabilityThresholds?.healthy); return t > 0 && t < 1 ? t : 0.25; };
/** A card payment's fee, as an estimate (the real fee is recorded when the payment is taken). */
export const CARD_FEE = { pct: 0.029, fixed: 0.3 };

/** A booking that belongs to a renter (their own business): its money is theirs, never in the business's numbers. */
export function isRenterVisit(a: any, staffMember?: any): boolean {
  return !!(a?.isRenterBooking || a?.renterProviderId || a?.renterId || staffMember?.isRenter === true || String(staffMember?.role || '') === 'renter');
}
/** A number only when one was really set ('' and null are "not set", unlike Number('') which is 0). */
const setNum = (v: any): number | null => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

type EconInput = { appointment: any; service: any; addOns?: any[]; staffMember?: any; inventory?: any[]; tenant?: any; ownerId?: string | null;
  /** Whether this person can see the team's pay (managers): otherwise pay rates aren't on the records they get. */ canSeePay?: boolean };
/** The visit's numbers. Never throws: a record it can't read gives "pending" with the reason, so a visit always opens. */
export function visitEconomics(o: EconInput): Economics {
  try { return workOut(o); } catch (e) {
    console.error('[visitEconomics] couldn’t work out visit', String(o?.appointment?.id || ''), e);
    let renter = false; try { renter = isRenterVisit(o?.appointment, o?.staffMember); } catch { renter = true; }   // (unsure: kept to itself)
    const revenue: Line = { label: 'Booked at', value: null, source: 'This visit’s record couldn’t be read' };
    return { renter, revenue, lines: [], cost: null, contribution: null, marginPct: null, status: 'pending', pending: ['This visit’s numbers couldn’t be worked out'], review: [], target: targetOf(o?.tenant) };
  }
}
function workOut(o: EconInput): Economics {
  const a = o.appointment || {}; const svc = o.service; const addOns = (Array.isArray(o.addOns) ? o.addOns : []).filter(Boolean); const st = o.staffMember || null;
  const target = targetOf(o.tenant);
  const pending: string[] = []; const review: string[] = [];
  const renter = isRenterVisit(a, st);

  // Revenue: the visit's own price for its service (which can carry their usual extra) and each add-on at its price.
  const own = num(a.price);
  const mainPrice = own !== null && own >= 0 ? own : (num(svc?.price) || 0);
  const addOnTotal = addOns.reduce((t, x) => t + (num(x?.price) || 0), 0);
  const revenue: Line = { label: 'Booked at', value: mainPrice + addOnTotal,
    source: `${own !== null && own >= 0 ? 'The price on this visit' : `${svc?.name || 'The service'} at its price`}${addOns.length ? `, with ${addOns.length} add-on${addOns.length === 1 ? '' : 's'}` : ''}` };
  if (!(Number(revenue.value) > 0)) pending.push('No price on this visit');

  // Products: the formula used, else the recipe and disposables of the service and each add-on, at their costs.
  let products: Line;
  if (Array.isArray(a?.checkoutState?.formula) && a.checkoutState.formula.length) {
    products = { label: 'Products', value: computeServiceCost(svc, a, null, o.inventory || [], 0).materials, source: 'The formula recorded on this visit' };
  } else {
    const parts = [svc, ...addOns].filter(Boolean).map((x) => planCost(x, o.inventory || []));
    const gaps = parts.flatMap((p) => p.gaps);
    products = { label: 'Products', value: parts.reduce((t, p) => t + p.total, 0), source: gaps.length ? `The products used; ${gaps.length} without a cost` : `The products and disposables used${addOns.length ? ', add-ons too' : ''}, at their costs` };
    if (gaps.length) review.push(`${gaps.length === 1 ? `${gaps[0].name} has` : `${gaps.length} products have`} no cost`);
  }

  // The provider's pay. An owner's own time isn't a cost (it's their profit); a salary isn't counted per visit.
  let labor: Line;
  const who = String(st?.name || 'they').split(' ')[0];
  const minutes = Math.max(1, Math.round(expectedMinutes({ ...a, addOnIds: addOns.map((x) => x?.id) }, svc, addOns)) || (num(svc?.duration) || 60));
  const ownerId = o.ownerId ?? o.tenant?.userId ?? o.tenant?.ownerId ?? null;
  const ps = String(st?.payStructure || '');
  // A commission on each part: the main service at its price, each add-on at its own (its own rate where it has one).
  const commission = (): { value: number; rate: number; charge: boolean } | null => {
    const usual = setNum(st?.commissionRate);
    let total = 0; const rates = new Set<number>(); let charge = false;
    for (const [item, price] of [[svc, mainPrice], ...addOns.map((x) => [x, num(x?.price) || 0])] as [any, number][]) {
      const r = overrideRate(st, item) ?? usual; if (r === null) return null;
      const pc = productChargeFor(item, o.tenant, price); if (pc > 0) charge = true;
      total += Math.max(0, price - pc) * r / 100; rates.add(r);
    }
    return { value: total, rate: rates.size === 1 ? Array.from(rates)[0] : -1, charge };
  };
  if (st && ownerId && st.id === ownerId) labor = { label: 'Provider’s pay', value: 0, source: 'You: your pay is what’s left' };
  else if (!st) { labor = { label: 'Provider’s pay', value: null, source: 'No provider yet' }; pending.push('No provider yet'); }
  else if (o.canSeePay === false && ['commission', 'hourly', 'hourly_plus_commission', 'per_service'].includes(ps)) {
    labor = { label: 'Provider’s pay', value: null, source: `${who}’s pay isn’t shown to you` }; pending.push('Provider’s pay not visible to you');
  } else if (ps === 'salary') labor = { label: 'Provider’s pay', value: 0, source: `${who} is on a salary, so it isn’t counted per visit` };
  else if (ps === 'commission' || ps === 'hourly_plus_commission') {
    const c = commission(); const hr = setNum(st?.hourlyRate);
    const cWords = c ? `${c.rate >= 0 ? `${c.rate}%` : 'each service’s'} commission${c.charge ? ', after the product charge' : ''}` : '';
    if (!c) { labor = { label: 'Provider’s pay', value: null, source: `${who}’s commission isn’t set` }; pending.push('Provider’s commission not set'); }
    else if (ps === 'hourly_plus_commission' && hr === null) { labor = { label: 'Provider’s pay', value: null, source: `${who}’s hourly rate isn’t set` }; pending.push('Provider’s pay not set'); }
    else labor = { label: 'Provider’s pay', value: c.value + (ps === 'hourly_plus_commission' ? minutes / 60 * (hr || 0) : 0),
      source: ps === 'hourly_plus_commission' ? `${money(hr || 0)} an hour and ${cWords}` : cWords.charAt(0).toUpperCase() + cWords.slice(1) };
  } else if (ps === 'per_service') {
    labor = { label: 'Provider’s pay', value: [svc, ...addOns].filter(Boolean).reduce((t, x) => t + computeServiceCost(x, a, st, [], 0).labor, 0), source: 'Their pay for each service' };
  } else if (ps === 'hourly' && setNum(st?.hourlyRate) !== null) {
    labor = { label: 'Provider’s pay', value: minutes / 60 * Number(setNum(st.hourlyRate)), source: `${money(Number(setNum(st.hourlyRate)))} an hour, ${minutes} minutes` };
  } else { labor = { label: 'Provider’s pay', value: null, source: `How ${who} is paid isn’t set` }; pending.push('Provider’s pay not set'); }

  // The running cost of the time it takes (add-ons too), at the rate worked out from the business's bills.
  const rate = setNum(o.tenant?.tmhr);
  const overhead: Line = rate !== null && rate >= 0
    ? { label: 'Running cost', value: stationMinutes(svc, { actualMin: minutes }) / 60 * rate, source: `${money(rate)} an hour, from your bills` }
    : { label: 'Running cost', value: null, source: 'Your hourly running cost isn’t worked out yet' };
  if (overhead.value === null) pending.push('Running cost not worked out');

  // Card fees: an estimate until it's paid.
  const fees: Line = { label: 'Card fees', value: Number(revenue.value) > 0 ? Number(revenue.value) * CARD_FEE.pct + CARD_FEE.fixed : 0, source: 'An estimate if it’s paid by card' };

  const lines = [products, labor, overhead, fees];
  const known = lines.every((l) => l.value !== null) && Number(revenue.value) > 0;
  const cost = known ? lines.reduce((t, l) => t + Number(l.value), 0) : null;
  const contribution = known && cost !== null ? Number(revenue.value) - cost : null;
  const marginPct = contribution !== null && Number(revenue.value) > 0 ? contribution / Number(revenue.value) : null;
  let status: Status;
  if (!known) status = 'pending';
  else if (review.length) status = 'cost_review';
  else if (Math.abs(contribution!) < 1 || Math.abs(marginPct!) < 0.02) status = 'break_even';
  else if (contribution! < 0) status = 'loss';
  else status = marginPct! >= target ? 'on_target' : 'below_target';
  return { renter, revenue, lines, cost, contribution, marginPct, status, pending, review, target };
}

/** "+$42" or "−$8" (a real minus sign), or null when it isn't known. */
export const signed = (n: number | null) => (n === null ? null : `${n < 0 ? '−' : '+'}$${Math.round(Math.abs(n))}`);
/** "38%" or "−12%" (a real minus sign). */
export const pctText = (p: number | null) => (p === null ? '' : `${p < 0 ? '−' : ''}${Math.round(Math.abs(p) * 100)}%`);
/** Money with a real minus sign: "$41.46" or "−$41.46". */
export const moneyText = (n: number) => `${n < 0 ? '−' : ''}$${(Math.round(Math.abs(n) * 100) / 100).toFixed(2)}`;

/** What a visit is booked at: its own price for its service (else the service's price), and each add-on at its price. */
export function bookedPriceOf(a: any, services: any[]): number {
  const find = (id: any) => (services || []).find((x: any) => x?.id === id);
  const own = num(a?.price);
  return (own !== null && own >= 0 ? own : (num(find(a?.serviceId)?.price) || 0)) + ((a?.addOnIds || []) as any[]).reduce((t: number, id: any) => t + (num(find(id)?.price) || 0), 0);
}

// ── Average visit spend ─────────────────────────────────────────────────────────────────────────────────────────
export type DayAvs = {
  booked: { avg: number | null; total: number; visits: number };
  takenAtCheckout: { avg: number | null; total: number; visits: number };
  stillToCheckOut: number;
};
/** The day's visits (each person once; companions aren't visits; a renter's aren't the business's), what they're booked
 *  at, and what was taken at checkout: what each visit's own checkout sold for it (each line once; a voided line isn't
 *  counted; tax and tips aren't spend), less refunds of those lines, less a share of that checkout's discounts by what it
 *  sold (retail included). */
export function dayAvs(visits: any[], priceOf: (a: any) => number, payments: any[], exclude: (a: any) => boolean = (a) => isRenterVisit(a)): DayAvs {
  const live = (visits || []).filter((a) => a && !offVisit(a) && !exclude(a));
  const ids = new Set(live.map((a) => String(a.id)));
  // Each visit's own checkout: only the lines that checkout wrote are what was taken for it (a deposit paid online has a
  // session of its own, and is already inside the visit's full price at checkout).
  const ownSession = new Map(live.filter((a) => a.checkoutSessionId).map((a) => [String(a.id), String(a.checkoutSessionId)]));
  const total = live.reduce((t, a) => t + (Number(priceOf(a)) || 0), 0);
  const seen = new Set<string>(); const lines: any[] = [];
  for (const p of payments || []) { const key = String(p?.id || `${p?.appointmentId}|${p?.amount}|${p?.date || p?.createdAt}|${p?.description}`); if (seen.has(key)) continue; seen.add(key); lines.push(p); }
  const byVisit = new Map<string, number>(); const counted = new Map<string, string>();   // line id → the visit it was counted for
  const bySession = new Map<string, Map<string, number>>(); const discounts = new Map<string, number>();
  const isTax = (p: any) => String(p?.taxBucket || '') === 'tax' || /\btax\b/i.test(String(p?.category || ''));
  for (const p of lines) {
    const type = String(p?.type || ''); const cat = String(p?.category || ''); const amt = Math.abs(Number(p?.amount) || 0); const ses = String(p?.checkoutSessionId || '');
    // A checkout's discounts aren't on any one line: they're shared over what it sold.
    if (type === 'expense' && ses && /discount/i.test(cat)) { discounts.set(ses, (discounts.get(ses) || 0) + amt); continue; }
    if (type !== 'income' || !ses || /tip|gratuity/i.test(cat) || isTax(p) || p?.voided === true || p?.voidOf) continue;
    // What it sold, for sharing a discount: services, add-ons and retail (not fees).
    if (!/fee/i.test(cat)) { const m = bySession.get(ses) || new Map<string, number>(); const k = String(p?.appointmentId || '') || '__other'; m.set(k, (m.get(k) || 0) + amt); bySession.set(ses, m); }
    const vid = String(p?.appointmentId || '');
    if (vid && ids.has(vid) && ownSession.get(vid) === ses) { byVisit.set(vid, (byVisit.get(vid) || 0) + amt); if (p?.id) counted.set(String(p.id), vid); }
  }
  // Refunds come off only when they undo a line that was counted.
  for (const p of lines) {
    const type = String(p?.type || ''); const of = String(p?.reversalOf || p?.refundOf || '');
    if (!['refund', 'reversal', 'expense'].includes(type) || !of || !counted.has(of) || (type === 'expense' && !/refund/i.test(String(p?.category || '')))) continue;
    const vid = counted.get(of)!; byVisit.set(vid, (byVisit.get(vid) || 0) - Math.abs(Number(p?.amount) || 0));
  }
  for (const [ses, off] of Array.from(discounts.entries())) {
    const m = bySession.get(ses); if (!m) continue; const sum = Array.from(m.values()).reduce((t, v) => t + v, 0); if (!(sum > 0)) continue;
    for (const [vid, v] of Array.from(m.entries())) if (ids.has(vid) && ownSession.get(vid) === ses) byVisit.set(vid, (byVisit.get(vid) || 0) - off * (v / sum));
  }
  const done = live.filter((a) => ['completed', 'checked_out', 'paid'].includes(String(a.status || '')));
  const takenVisits = done.filter((a) => byVisit.has(String(a.id)));
  const taken = takenVisits.reduce((t, a) => t + (byVisit.get(String(a.id)) || 0), 0);
  return {
    booked: { avg: live.length ? total / live.length : null, total, visits: live.length },
    takenAtCheckout: { avg: takenVisits.length ? taken / takenVisits.length : null, total: taken, visits: takenVisits.length },
    stillToCheckOut: live.filter((a) => !['completed', 'checked_out', 'paid'].includes(String(a.status || ''))).length + (done.length - takenVisits.length),
  };
}

/** What a client usually spends a visit, and over how many: the average of what their own checked-out visits came to
 *  (after discounts; checkout writes it on each visit). Imported totals and visits from before don't skew it. */
export function guestAvs(visits: any[], now = Date.now()): { avg: number; visits: number } | null {
  const ms = (v: any) => { const n = v?.toDate ? v.toDate().getTime() : Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
  const spent = (visits || []).filter((a) => a && String(a.status) === 'completed' && ms(a.startTime) <= now)
    .map((a) => Number(a.revenuePaid ?? a.revenue)).filter((v) => Number.isFinite(v) && v > 0);
  return spent.length >= 2 ? { avg: spent.reduce((t, v) => t + v, 0) / spent.length, visits: spent.length } : null;
}

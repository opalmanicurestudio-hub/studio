// src/lib/cancel-basis.ts — WHAT CANCELLING ONE SERVICE ON A VISIT COSTS THE BUSINESS, the per-service inputs the one
// cancellation rule takes (lib/opal/cancellation-policy). Moved here from the cancel dialog, unchanged, so the cancel
// dialog and a service downgrade (lib/downgrade, a partial cancellation) work it out the same way:
//   house floor       the station's time (booked time plus set-up and clean-up) at the business's hourly running cost,
//                     plus the materials the service plans to use;
//   labour protection the provider's pay for it (commission on its price, or hourly for its length), with the
//                     employer's tax burden;
//   price             the provider's pricing tier, else the service's own price.
// Pure: no reads or writes.
import { planCost, hourlyRate, stationMinutes } from '@/lib/product-cost';
import { rateFor } from '@/lib/commission';

export type CancelBasis = {
  id: string; name: string; price: number; minutes: number;
  houseFloor: number; productGaps: { id: string; name: string; gap: string }[]; laborProtection: number;
  overrideFee: number; window: number; feeMode: 'inherit' | 'matrix' | 'percentage' | 'flat'; feeValue: number;
};

/** One service's cancellation inputs, for the provider who does it on this visit. */
export function cancelBasis(s: any, o: { tenant: any; inventory: any[]; staff: any[]; appointment: any }): CancelBasis {
  const tmhr = hourlyRate(o.tenant);
  const taxBurden = o.tenant?.employerTaxBurdenPct || 10;
  const duration = s.duration || 60;
  const houseOverhead = (stationMinutes(s) / 60) * tmhr;   // booked time plus set-up and clean-up (lib/product-cost)
  const rc = planCost(s, o.inventory || []);
  const proId = o.appointment?.checkoutState?.serviceStaffOverrides?.[s.id] || o.appointment?.staffId;
  const pro = (o.staff || []).find((sm: any) => sm.id === proId);
  const price = s.serviceTiers?.find((t: any) => t.tierId === pro?.pricingTierId)?.price || s.price;
  let labor = 0;
  if (pro?.payStructure === 'commission') labor = (Number(price) || 0) * (rateFor(pro, s, 40) / 100);   // rates are managers-only; the usual 40% stands in for anyone else
  else if (pro?.payStructure === 'hourly' && pro.hourlyRate) labor = (duration / 60) * pro.hourlyRate;
  return {
    id: s.id, name: s.name, price, minutes: Number(s.duration) || 0,
    houseFloor: houseOverhead + rc.total, productGaps: rc.gaps, laborProtection: labor * (1 + taxBurden / 100),
    overrideFee: s.customCancellationFee || 0,
    window: s.cancellationWindowHours || o.tenant?.cancellationWindowHours || 24,
    feeMode: s.cancellationFeeMode || 'inherit',
    feeValue: s.cancellationFeeValue ?? s.customCancellationFee ?? 0,
  };
}

/** The same, as the services a downgrade compares (lib/downgrade): what was on the visit, and what it's changing to. */
export function downgradeServices(list: any[], o: { tenant: any; inventory: any[]; staff: any[]; appointment: any }) {
  return (list || []).filter(Boolean).map((s: any) => {
    const b = cancelBasis(s, o);
    return { id: b.id, name: b.name, price: Number(b.price) || 0, minutes: b.minutes, protect: s.protectReservedTime !== false,
      mode: b.feeMode, value: Number(b.feeValue) || 0, matrixBasis: b.houseFloor + b.laborProtection };
  });
}

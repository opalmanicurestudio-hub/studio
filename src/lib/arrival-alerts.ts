// src/lib/arrival-alerts.ts — A QUIET HEADS-UP WHEN A GUEST IS CLOSE (the visit link brief, part 9). When a guest sharing
// their trip is this many minutes away (or tells us, or marks a spot, this close), the front desk and their provider get
// one note in the app, never a sound or a buzz: whoever is with a client isn't interrupted, which matters most where one
// person runs everything. It says what's still to do before they sit down (forms to finish). It never checks anyone in:
// that's still the guest's "I'm here", the kiosk or the desk. The business sets how close (Settings, Policies); on
// unless they turn it off. Pure: the server (lib/arrival-alerts-server) and Settings both read it.

export const APPROACH = { default: 5, min: 2, max: 30 };
/** Who it's for, in Settings: with a front desk, the desk and the provider; where one person sees everyone, just them. */
export const approachWho = (solo: boolean) => (solo ? 'Tell me' : 'Tell the desk and their provider');

/** On, and how many minutes away counts as close. */
export function approachOf(tenant: any): { on: boolean; minutes: number } {
  const bp = tenant?.bookingPolicies || {};
  const n = Math.round(Number(bp.approachAlertMinutes));
  return { on: bp.approachAlert !== false, minutes: Number.isFinite(n) && n > 0 ? Math.max(APPROACH.min, Math.min(APPROACH.max, n)) : APPROACH.default };
}

/** The note, for the desk ("Ana is about 5 minutes away for the 11:15 with Mia.") or their provider ("…for your 11:15."). */
export function approachWords(x: { client: string; minutes: number | null; start: string; provider: string | null; forProvider: boolean; forms: string[] }): string {
  const who = x.client.trim().split(/\s+/)[0] || 'Your guest';
  // (No travel time, but their phone is inside the approaching circle: close by, said without a number.)
  const when = x.minutes === null ? 'is close by' : x.minutes < 1 ? 'is arriving now' : `is about ${x.minutes} ${x.minutes === 1 ? 'minute' : 'minutes'} away`;
  const visit = x.forProvider ? `your ${x.start}` : `the ${x.start}${x.provider ? ` with ${x.provider}` : ''}`;
  const forms = x.forms.length ? ` Still to finish: ${x.forms.join(', ')}.` : '';
  return `${who} ${when} for ${visit}.${forms}`;
}

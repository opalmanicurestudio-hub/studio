// src/lib/came-in.ts — HOW EACH VISIT CAME IN (board RX-01, round S5; the turns feed TM-06). One answer per visit, from
// what the booking already keeps: a walk-in, sent by a partner or someone on the team (RX-03), a friend's referral, the
// waitlist, booked again from a let-go time, the phone assistant, the team (by phone, in person, or just "the team"),
// the client's portal, or online, with the shared link it came through (website, Instagram, Google, a QR code…). The
// turns feed says it on each line, and Reports counts each kind, so where clients come from is measured the same way
// everywhere. Pure.

export type CameInKey = 'walk-in' | 'partner' | 'team' | 'friend' | 'waitlist' | 'again' | 'assistant' | 'phone' | 'in-person' | 'staff' | 'portal' | 'campaign' | 'online';
export type CameIn = { key: CameInKey; label: string; group: CameInGroup; via?: string };
export type CameInGroup = 'online' | 'referrals' | 'phone' | 'desk' | 'walk-in' | 'waitlist';

/** The groups Reports shows, in this order. */
export const CAME_IN_GROUPS: [CameInGroup, string][] = [['online', 'Online'], ['referrals', 'Sent by someone'], ['phone', 'By phone'], ['desk', 'Booked by the team'], ['walk-in', 'Walk-ins'], ['waitlist', 'From the waitlist']];

/** A shared link's name (lib/share-links channelFrom values). */
export const LINK_NAMES: Record<string, string> = { website: 'your website', instagram: 'Instagram', google: 'Google', qr: 'a QR code', email: 'an email', sms: 'a text', campaign: 'a campaign', link: 'a shared link' };

const ASSISTANT = ['ai_receptionist', 'retell', 'voice_verified_auto', 'voice_inbox_one_click'];
const STAFF = ['manual', 'front-desk', 'front_desk', 'terminal', 'lounge', 'foundation', 'recovery', 'goodwill', 'starter', 'event', 'planner', 'pos_add_appointment',
  'staff', 'rebook', 'missed_call', 'appointment_details', 'renter_portal'];

export function cameInOf(a: any): CameIn {
  const src = String(a?.source || '').toLowerCase(); const ch = String(a?.channel || '').toLowerCase();
  if (a?.isWalkIn || src === 'walk-in' || src === 'walkin-kiosk') return { key: 'walk-in', label: 'a walk-in', group: 'walk-in' };
  const sent = a?.sentBy;
  if (sent?.kind === 'partner' && sent.name) return { key: 'partner', label: `sent by ${String(sent.name).slice(0, 60)}`, group: 'referrals', via: String(sent.name).slice(0, 60) };
  if (sent?.kind === 'team' && sent.name) return { key: 'team', label: `sent by ${String(sent.name).slice(0, 40)}, on your team`, group: 'referrals', via: String(sent.name).slice(0, 40) };
  if (a?.referralId) return { key: 'friend', label: 'a friend’s referral', group: 'referrals' };
  if (src === 'waitlist') return { key: 'waitlist', label: 'from the waitlist', group: 'waitlist' };
  if (a?.bookedAgainFrom) return { key: 'again', label: 'booked again after their time was let go', group: STAFF.includes(src) ? 'desk' : 'online' };
  if (ASSISTANT.includes(src)) return { key: 'assistant', label: 'booked by the phone assistant', group: 'phone' };
  if (a?.rebookVia === 'visit_link' || a?.rebookVia === 'client_screen') return { key: 'portal', label: 'booked again from their visit link', group: 'online' };
  if (STAFF.includes(src)) {
    if (ch === 'phone' || src === 'missed_call') return { key: 'phone', label: 'booked by phone', group: 'phone' };
    if (ch === 'in_person') return { key: 'in-person', label: 'booked in person', group: 'desk' };
    return { key: 'staff', label: 'booked by the team', group: 'desk' };
  }
  if (src === 'client-portal' || src === 'portal' || src === 'visit_link') return { key: 'portal', label: 'booked from their client page', group: 'online' };
  if (src === 'campaign' || ch === 'campaign' || a?.campaignId) return { key: 'campaign', label: 'booked online from a campaign', group: 'online', via: 'campaign' };
  if (LINK_NAMES[ch]) return { key: 'online', label: `booked online from ${LINK_NAMES[ch]}`, group: 'online', via: ch };
  return { key: 'online', label: 'booked online', group: 'online' };
}

/** A short tag for how it came in: the feed's line and the turn sheet's cell ("Instagram", "Phone call", "Referral"). */
export function cameTagOf(a: any): string {
  const c = cameInOf(a);
  const T: Record<string, string> = { partner: 'Partner', team: 'Your team', friend: 'Referral', waitlist: 'Waitlist', again: 'Booked again', assistant: 'Phone assistant', phone: 'Phone call',
    'in-person': 'In person', staff: 'The team', portal: 'Client page', campaign: 'Campaign', 'walk-in': 'Walk-in' };
  if (c.key === 'online') return c.via === 'instagram' ? 'Instagram' : c.via === 'google' ? 'Google' : c.via === 'website' ? 'Your website' : c.via === 'qr' ? 'QR code' : c.via === 'email' ? 'Email' : c.via === 'sms' ? 'Text' : 'Online';
  return T[c.key] || 'Online';
}

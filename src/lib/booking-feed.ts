// src/lib/booking-feed.ts — EVERY BOOKING AS IT COMES IN, on the turns feed (board TM-06 "As it happens", RX-01 S5). Beside
// the turns given and taken (lib/turns activityOf), the day's bookings the moment they're made (whatever day they're
// for), cancellations, and people joining the line, each in one sentence: who, what, when, how it came in (lib/came-in),
// who it went to and why, who on the team took it, and how they heard about the business. "Rosa Lee booked a gel
// manicure for 1:00 PM by phone. Anyone: Vy, next by turns. Taken by Jo. Heard about us online." Clients and friends by
// first name and an initial; what it's worth rides along for those who see money on the Turns page (the server leaves it
// off for everyone else, and the desk's rail never shows it). Never a client's answers, never a fee. Pure.
import { cameInOf, cameTagOf } from '@/lib/came-in';
import type { ActivityLine, TurnRules } from '@/lib/turns';

const first = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';
/** A client or a friend, as the feed names them: first name and an initial ("Ana R."), since the desk's screen shows it too. */
const short = (n: any) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ''; };
const clockIn = (iso: string, zone: string) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }); } catch { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); } };
const dayIn = (iso: string, zone: string) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleDateString('en-CA', { timeZone: zone }); } catch { return d.toISOString().slice(0, 10); } };
const dateWords = (iso: string, zone: string) => { const d = new Date(iso);
  try { return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone }); } catch { return d.toDateString(); } };
const lower = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
/** "a gel manicure", "an acrylic set". */
const aService = (name: any) => { const s = lower(String(name || '').trim()); if (!s) return 'a visit'; return /^[aeiou]/i.test(s) ? `an ${s}` : `a ${s}`; };
const FROM: Record<string, string> = { website: 'your website', instagram: 'your Instagram link', google: 'Google', qr: 'a QR code', email: 'an email', sms: 'a text', link: 'a shared link' };
const HEARD: Record<string, string> = { 'social-media': 'on social media', 'online-search': 'online', 'walk-in': 'walking by' };

/** How it came in, as the end of "X booked … for 2:30 PM": " online, from your Instagram link", " by phone". */
export function cameWords(a: any): string {
  const c = cameInOf(a);
  switch (c.key) {
    case 'partner': return `, sent by ${c.via}`;
    case 'team': return `, sent by ${c.via} on your team`;
    case 'friend': return a?.referrerName ? `, through ${short(a.referrerName)}’s referral` : ', through a friend’s referral';
    case 'waitlist': return ' from the waitlist';
    case 'again': return ' again, after their time was let go';
    case 'assistant': return ' with the phone assistant';
    case 'phone': return ' by phone';
    case 'in-person': return ' in person';
    case 'staff': return ' with the team';
    case 'portal': return a?.rebookVia ? ' again from their visit link' : ' from their client page';
    case 'campaign': return ' online, from a campaign';
    case 'online': return c.via && FROM[c.via] ? ` online, from ${FROM[c.via]}` : ' online';
    default: return '';
  }
}
const GONE = ['cancelled', 'canceled'];
type X = { made: any[]; cancelled: any[]; joined: any[]; names: Record<string, string>; zone: string; today: string; rules: TurnRules };

/** The day's bookings, cancellations and people joining the line, as feed lines (newest first is the feed's job). */
export function bookingLinesOf(x: X): ActivityLine[] {
  const out: ActivityLine[] = [];
  const nm = (id?: string | null) => first((id && x.names[id]) || '') || 'someone';
  const whenOf = (iso: string) => (dayIn(iso, x.zone) === x.today ? clockIn(iso, x.zone) : `${dateWords(iso, x.zone)} at ${clockIn(iso, x.zone)}`);
  const cents = (a: any) => Math.round((Number(a.totalPrice ?? a.price) || 0) * 100) || undefined;
  for (const a of x.made) {
    if (!a?.createdAt || !a.startTime || a.isRenterBooking || a.isWalkIn) continue;   // (a walk-in joins the line instead; a renter's clients are theirs)
    const client = short(a.clientName) || 'A client'; const prov = a.staffId ? nm(String(a.staffId)) : '';
    const who = a.askedForStaffId ? ` Asked for ${prov}${x.rules.asked === 0 && x.rules.on ? ', so no turn' : ''}.` : a.forAnyone && prov ? ` Anyone: ${prov}${x.rules.on ? ', next by turns' : ''}.` : prov ? ` With ${prov}.` : '';
    const took = a.bookedBy?.name ? ` Taken by ${first(a.bookedBy.name)}.` : '';
    const heard = HEARD[String(a.heardFrom || '')] ? ` Heard about us ${HEARD[String(a.heardFrom)]}.` : '';
    const firstVisit = a.isNewClient === true ? ' First visit.' : '';
    // (A visit moved to another time online is a new booking that says so: replacesAppointmentId names the old one.)
    const moved = !!(a.replacesAppointmentId || a.rescheduledFromId);
    const verb = moved ? 'moved' : 'booked'; const what = moved ? `their ${lower(String(a.serviceName || 'visit'))} to` : `${aService(a.serviceName)} for`;
    const text = `${client} ${verb} ${what} ${whenOf(String(a.startTime))}${moved ? '' : cameWords(a)}.${who}${moved ? '' : firstVisit}${took}${moved ? '' : heard}`;
    out.push({ id: `b${a.id}`, at: String(a.createdAt), kind: 'booking', text, staffId: a.staffId ? String(a.staffId) : undefined, who: client,
      head: `${client} ${verb} ${moved ? `their ${lower(String(a.serviceName || 'visit'))}` : aService(a.serviceName)}`, sub: text.slice(`${client} ${verb} ${moved ? `their ${lower(String(a.serviceName || 'visit'))}` : aService(a.serviceName)} `.length),
      chips: [moved ? 'Moved' : cameTagOf(a)], cents: cents(a),
      ...(dayIn(String(a.startTime), x.zone) === x.today ? { cellId: String(a.id) } : {}) });
  }
  for (const a of x.cancelled) {
    if (!a?.cancelledAt || !GONE.includes(String(a.status || '')) || a.isRenterBooking || a.cancellationReason === 'rescheduled') continue;
    const client = short(a.clientName) || 'A client'; const prov = a.staffId ? nm(String(a.staffId)) : '';
    const by = a.cancellationAudit?.actorType === 'client' ? ' online' : '';
    const svc = lower(String(a.serviceName || 'visit')); const sameDay = dayIn(String(a.startTime), x.zone) === x.today;
    const text = `${client} canceled their ${sameDay ? `${clockIn(String(a.startTime), x.zone)} ${svc}` : `${svc} on ${whenOf(String(a.startTime))}`}${prov ? ` with ${prov}` : ''}${by}.`;
    out.push({ id: `x${a.id}`, at: String(a.cancelledAt), kind: 'cancel', text, staffId: a.staffId ? String(a.staffId) : undefined, who: client, head: `${client} canceled`, sub: text.slice(`${client} canceled `.length), chips: ['Canceled'] });
  }
  for (const w of x.joined) {
    const at = String(w?.checkInTime || ''); if (!at) continue;
    const name = short(w.customerName || w.clientName) || 'Someone'; const svc = String(w.serviceName || w.service || '').slice(0, 60);
    const where = /kiosk/i.test(String(w.source || w.channel || '')) ? ' at the kiosk' : '';
    const text = `${name} joined the line${where}${svc ? ` for ${aService(svc)}` : ''}.`;
    out.push({ id: `w${w.id}`, at, kind: 'walkin', text, who: name, head: `${name} joined the line${where}`, sub: svc ? `For ${aService(svc)}` : undefined, chips: [where ? 'Kiosk' : 'Walk-in'] });
  }
  return out;
}

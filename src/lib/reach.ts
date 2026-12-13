// src/lib/reach.ts — TEXT, EMAIL OR BOTH, CHOSEN WHEN A MESSAGE OPENS FIRST (board MS-01). When someone on the team
// sends a client a message by hand, it opens with Text and Email to choose from: whichever this client can get (an email
// on file; a phone, with texting set up and no "no texts" from them), set to how they like to hear from the business.
// The send keeps to what was chosen, never more than the client can get. Pure; the server works out `can`.

export type Via = 'email' | 'text';
export type Can = { email: boolean; text: boolean };

/** How this client likes to hear from the business (their profile), unless the business sends to everyone the same way. */
export function preferOf(tenant: any, client: any, can: Can, mode: 'both' | 'one' = 'both'): Via[] {
  const pref = tenant?.notificationDefaults?.allowClientOverride === false ? 'both' : String(client?.notificationPreferences?.reminderChannel || 'both');
  const out: Via[] = pref === 'sms' ? (can.text ? ['text'] : can.email ? ['email'] : [])
    : pref === 'email' ? (can.email ? ['email'] : can.text ? ['text'] : [])
    : mode === 'one' ? (can.text ? ['text'] : can.email ? ['email'] : [])
    : [...(can.text ? ['text' as Via] : []), ...(can.email ? ['email' as Via] : [])];
  return out;
}

/** What the send keeps to: the choice made when it opened (only what this client can get), or, with no choice made,
 *  null (the route's usual way). An empty or impossible choice is refused. */
export function chosenVia(raw: any, can: Can): { use: Can | null; error?: string } {
  if (raw === undefined || raw === null) return { use: null };
  const list: string[] = Array.isArray(raw) ? raw.map(String) : [];
  const use = { email: list.includes('email') && can.email, text: list.includes('text') && can.text };
  if (!use.email && !use.text) return { use: null, error: 'Choose text, email or both.' };
  return { use };
}

/** "by text and email", for the screens and the record. */
export const viaWords = (v: Partial<Can> | Via[]) => { const x = Array.isArray(v) ? { email: v.includes('email'), text: v.includes('text') } : v;
  return x.text && x.email ? 'by text and email' : x.text ? 'by text' : x.email ? 'by email' : ''; };

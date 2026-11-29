// src/lib/today-team.ts — FROM YOUR TEAM, ON TODAY (design board O: "Team messages on Today"). Pure. Only what's meant for
// the person looking: a direct message or a group they're in with something new from someone else, and an
// announcement that mentions them by name (@Alex). Everything else new in the announcements stays in Team chat and is
// said in one line. Read from the team chat's own conversations (tenants/{t}/staffThreads): the ones this person is
// in, and the announcements; a conversation between other people is never read here, owners included.

export type TeamRow = {
  id: string; from: string; initials: string; kind: string; at: string; text: string;
  /** A conversation they can answer from here (a direct message or a group). An announcement opens in Team chat. */
  canReply: boolean; href: string;
};

const ms = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';
const initialsOf = (n: any) => String(n || '').trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('') || '?';

/** New from someone else, not read by this person yet. */
export const unreadFor = (t: any, me: string) => !!t?.lastMessageBy && t.lastMessageBy !== me && !(Array.isArray(t.readBy) && t.readBy.includes(me));

/** Whether a message names this person (@Alex, any case, a whole name). */
export function mentions(text: string, first: string): boolean {
  const f = String(first || '').trim(); if (!f) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}_])@${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(String(text || ''));
}

export const channelName = (t: any) => String(t?.groupName || (t?.type === 'team' ? (t?.id === 'building_broadcast' ? 'Building announcements' : 'Team announcements') : 'a conversation'));

/** The rows for this person, newest first (at most `max`), and the line for what stays in Team chat. */
export function teamRows(threads: any[], me: { id: string; name: string }, names: Record<string, string>, o: { max?: number } = {}): { rows: TeamRow[]; quiet: string | null } {
  const first = firstOf(me.name); const rows: TeamRow[] = []; const stays: string[] = [];
  const seen = new Set<string>();
  for (const t of threads || []) {
    if (!t?.id || seen.has(t.id)) continue; seen.add(t.id);
    if (!unreadFor(t, me.id)) continue;
    const from = String(names[String(t.lastMessageBy)] || 'Someone on the team'); const text = String(t.lastMessagePreview || '').trim();
    const team = t.type === 'team';
    if (team && !mentions(text, first)) { stays.push(channelName(t)); continue; }
    const mine = Array.isArray(t.participantIds) && t.participantIds.includes(me.id);
    if (!team && !mine) continue;   // (someone else's conversation: never shown here)
    rows.push({ id: String(t.id), from: firstOf(from) || from, initials: initialsOf(from), at: String(t.lastMessageAt || ''), text,
      kind: team ? `Mentioned you in ${channelName(t)}` : t.type === 'group' ? `In ${channelName(t)}` : 'Direct message',
      canReply: !team, href: `/messages/team/${encodeURIComponent(String(t.id))}` });
  }
  rows.sort((a, b) => ms(b.at) - ms(a.at));
  const quiet = stays.length ? `New in ${stays.join(' and ')}, none for you. ${stays.length === 1 ? 'It stays' : 'They stay'} in Team chat.` : null;
  return { rows: rows.slice(0, o.max ?? 6), quiet };
}

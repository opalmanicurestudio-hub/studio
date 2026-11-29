// src/lib/today-sent.ts — WHAT WENT OUT, EXACTLY (design board N, part three: "Handled for you, on Today"). Pure. The
// messages that went out on their own today, to clients and renters (lib/message-policy MESSAGE_KINDS: a reminder, a
// confirmation, a running-late text the delay check sent), from the message log (lib/notify, lib/sms): one row a
// message, its text and its email together, each with the words exactly as they went and how it went (delivered,
// opened, or didn't arrive). Messages a person sent, messages to the team, ones that didn't go, and a renter's own
// messages to their clients aren't here: they are in the message log (and the renter's portal).
import { MESSAGE_KIND_BY_ID } from '@/lib/message-policy';

export type SentPart = { channel: 'sms' | 'email'; subject: string | null; text: string; pill: string; tone: 'good' | 'warn' | 'muted' };
export type SentRow = {
  id: string; kind: string; title: string; sub: string; at: string; parts: SentPart[];
  /** The business's own wording needed a detail this message didn't have, so ours went out. */
  note: string | null;
};

const ms = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
const AUDIENCE = new Set(['client', 'renter']);

/** Who sees which: the Money messages need money (money.view), the Renters ones a manager, as Today keeps them. */
export function sentFor(rows: SentRow[], may: { money: boolean; renters: boolean }): SentRow[] {
  return rows.filter((r) => { const g = MESSAGE_KIND_BY_ID[r.kind]?.group; return (g !== 'Money' || may.money) && (g !== 'Renters' || may.renters); });
}

const TOGETHER = 10 * 60000;   // a text and its email (or the email sent when the text couldn't go) within ten minutes

/** The log entries of today that went out on their own, as rows, newest first (at most `max`). */
export function sentRows(logs: any[], o: { timeZone: string; max?: number }): SentRow[] {
  const t = (v: any) => new Date(ms(v)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: o.timeZone });
  const groups: { base: string; list: any[] }[] = [];
  for (const l of [...(logs || [])].sort((a, b) => ms(a?.sentAt) - ms(b?.sentAt))) {
    const def = MESSAGE_KIND_BY_ID[String(l?.kind || '')]; if (!def) continue;
    if (l.sentBy) continue;                                                     // a person sent it
    if (!AUDIENCE.has(String(l.recipientType || 'client'))) continue;          // the team, the owner
    if (l.renterId && l.recipientType !== 'renter') continue;                  // a renter's own, to their clients
    if (!['sent', 'failed'].includes(String(l.status || ''))) continue;        // switched off, held, never left
    const text = String(l.sentText || l.body || '').trim(); if (!text) continue; // kept private to its reader
    const who = String(l.recipientId || l.clientId || l.recipientName || l.clientName || l.to || '');
    // (With the message it goes with: the same notice, or the same kind, visit and person within ten minutes of it.)
    const base = String(l.noticeKey || `${l.kind}|${l.appointmentId || ''}|${who}`);
    const g = groups.find((x) => x.base === base && (l.noticeKey || ms(l.sentAt) - ms(x.list[0].sentAt) <= TOGETHER));
    if (g) g.list.push(l); else groups.push({ base, list: [l] });
  }
  const rows: SentRow[] = [];
  for (const { base, list } of groups) {
    const key = `${base}|${ms(list[0].sentAt)}`;
    const first = list[0]; const def = MESSAGE_KIND_BY_ID[String(first.kind)];
    const name = String(first.recipientName || first.clientName || '').trim() || (first.recipientType === 'renter' ? 'a renter' : 'a client');
    const parts: SentPart[] = list.map((l) => {
      const sms = l.channel === 'sms'; const failed = l.status === 'failed' || !!l.bouncedAt;
      const pill = failed ? (sms ? 'Text didn’t arrive' : 'Email didn’t arrive')
        : sms ? (l.deliveredAt ? `Text delivered ${t(l.deliveredAt)}` : `Text sent ${t(l.sentAt)}`)
        : l.openedAt ? `Email opened ${t(l.openedAt)}` : `Email sent ${t(l.sentAt)}`;
      return { channel: sms ? 'sms' : 'email', subject: sms ? null : (String(l.subject || '').trim() || null), text: String(l.sentText || l.body || '').trim(), pill, tone: failed ? 'warn' : (l.deliveredAt || l.openedAt) ? 'good' : 'muted' };
    });
    const how = [...new Set(parts.map((p) => p.channel))].map((c) => (c === 'sms' ? 'text' : 'email')).join(' and ');
    const skipped = list.find((l) => Array.isArray(l.ownWordingSkipped) && l.ownWordingSkipped.length);
    rows.push({ id: key, kind: def.id, title: `${def.label}, to ${name}`, sub: `${t(first.sentAt)}, by ${how}.`, at: String(first.sentAt || ''), parts,
      note: skipped ? 'Your wording needed a detail this message didn’t have, so ours went out.' : null });
  }
  return rows.sort((a, b) => ms(b.at) - ms(a.at)).slice(0, o.max ?? 30);
}

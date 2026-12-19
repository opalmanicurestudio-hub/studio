// src/lib/attention.ts — PROTECTED ATTENTION, ROUND 1: WHILE YOU'RE WITH A CLIENT (her Protected Attention principle: the
// client in the chair never competes with the business being run). Pure.
// While someone's visit is in service (lib/attention-server inServiceNow), each kind of alert follows the level they
// chose for it (Settings in their Alerts, kept in notificationPrefs.withClient, which they may change themselves):
//   now      — buzzes right away, as it always has
//   safe     — waits for a pause in the service (processing time, when the service's steps say they're free: lib/blueprint,
//              lib/phase-timeline), then comes as one buzz; with no pause, between clients (round 3)
//   between  — waits, and comes as one buzz once this client's visit is over ("While you were with your client: …")
//   quiet    — never buzzes while they're with a client; it's still in the app's list
// Someone's safety (and a test they ran) always buzzes. Nothing is ever lost: every alert stays in the app's list.
import { GROUPS, groupOf, type NotifyGroup } from '@/lib/notify-prefs';
import { visitSteps, liveTiming } from '@/lib/phase-timeline';

export type AttentionLevel = 'now' | 'safe' | 'between' | 'quiet';
export const LEVELS: { id: AttentionLevel; label: string; short: string; says: string }[] = [
  { id: 'now', label: 'Right away', short: 'Now', says: 'Buzzes as it always has.' },
  { id: 'safe', label: 'At a safe moment', short: 'Pause', says: 'During a pause in the service, like processing time, or between clients.' },
  { id: 'between', label: 'Between clients', short: 'Between', says: 'One buzz once their visit is over.' },
  { id: 'quiet', label: 'Not while I’m with a client', short: 'Quiet', says: 'Stays in the app, no buzz.' },
];

/** What waits while someone is with a client, unless they choose otherwise: clients and visits come at a safe moment (a
 *  pause in the service, or between clients), the rest waits for the gap between clients, except the floor (a station
 *  or table that needs help now) and family plans (time to leave). */
export const DEFAULT_LEVELS: Record<NotifyGroup, AttentionLevel> = {
  clients: 'safe', visits: 'safe', schedule: 'between', team: 'between', pay: 'between',
  floor: 'now', orders: 'between', rent: 'between', business: 'between', family: 'now',
};

/** Always buzzes, with a client or not: someone's safety (a safety case, food kept at an unsafe temperature) and a test
 *  they ran. */
const ALWAYS = new Set(['test', 'pin_reset', 'case_safety', 'food_safety']);

/** Their choices while with a client: on unless they turned it off, each kind at its level. */
export function withClientOf(staff: any): { on: boolean; levels: Record<NotifyGroup, AttentionLevel> } {
  const w = staff?.notificationPrefs?.withClient || {};
  const levels = { ...DEFAULT_LEVELS };
  for (const g of GROUPS) { const v = w?.[g.id]; if (v === 'now' || v === 'safe' || v === 'between' || v === 'quiet') levels[g.id] = v; }
  return { on: w?.on !== false, levels };
}

/** While they're with a client, what this alert does: buzz now, wait until between clients, or stay quiet. */
export function levelFor(type: string | undefined, staff: any): AttentionLevel {
  const t = String(type || '');
  if (ALWAYS.has(t)) return 'now';
  const w = withClientOf(staff);
  if (!w.on) return 'now';
  return w.levels[groupOf(t)] || 'between';
}

/** The visit that has them with a client now, from their visits (in service, started, and not long past its end: a
 *  visit left open by mistake doesn't keep their phone quiet all day). A table at a restaurant is service of another
 *  kind (its server is on the floor, and needs the floor's alerts), so it never counts. */
export const IN_SERVICE = ['servicing', 'in_service'];
export function serviceVisit(visits: any[], now = Date.now()): any | null {
  const ms = (v: any) => { const n = Date.parse(String(v?.toDate ? v.toDate().toISOString() : v || '')); return Number.isFinite(n) ? n : NaN; };
  for (const a of visits || []) {
    if (!a || a.isTable === true || !IN_SERVICE.includes(String(a.status || ''))) continue;
    const start = ms(a.actualStartTime) || ms(a.startTime); const end = ms(a.endTime);
    const until = Number.isFinite(end) ? Math.max(end, (Number.isFinite(start) ? start : end) + 15 * 60000) : (Number.isFinite(start) ? start + 3 * 3600000 : NaN);
    if (Number.isFinite(until) && now <= until + 60 * 60000) return a;
  }
  return null;
}

/** A pause in this visit right now: a step of the service when they aren't needed (processing: while something sets or
 *  develops), by the service's steps and what's been tapped on the visit (lib/phase-timeline liveTiming). Only for the
 *  step's own time (and any More time added to it): once it has run over, they're back with the client. */
export function pauseNow(visit: any, service: any, now = Date.now()): boolean {
  if (!visit || !service) return false;
  try {
    const steps = visitSteps(service, Number(visit.clientExtraMinutes) || 0);
    const lt = liveTiming(steps, visit, now);
    if (!lt || lt.state !== 'during' || lt.index < 0) return false;
    const s = lt.steps[lt.index];
    if (s.over) return false;
    return s.kind === 'processing' || (s.providerNeeded === false && s.kind !== 'setup' && s.kind !== 'turnover');
  } catch { return false; }
}

/** "3 came in while you were with Rae: 2 from clients, 1 about your schedule." For the one buzz between clients. */
const WORDS: Record<NotifyGroup, [string, string]> = {
  clients: ['from a client', 'from clients'], visits: ['about a visit', 'about visits'], schedule: ['about your schedule', 'about your schedule'],
  team: ['team message', 'team messages'], pay: ['about the time clock', 'about the time clock'], floor: ['from the floor', 'from the floor'],
  orders: ['about online orders', 'about online orders'], rent: ['about rent', 'about rent'], business: ['about the business', 'about the business'],
  family: ['family plan', 'family plans'],
};
export function heldWords(held: { type?: string }[], client?: string | null, pause = false): { title: string; body: string } {
  const by = new Map<NotifyGroup, number>();
  for (const h of held || []) { const g = groupOf(h?.type); by.set(g, (by.get(g) || 0) + 1); }
  const n = (held || []).length;
  const parts = Array.from(by.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g, k]) => `${k} ${WORDS[g][k === 1 ? 0 : 1]}`);
  const who = String(client || '').trim().split(/\s+/)[0];
  return {
    title: pause ? `A pause with ${who || 'your client'}` : `While you were with ${who || 'your client'}`,
    body: `${n} ${n === 1 ? 'thing came' : 'things came'} in${parts.length ? `: ${parts.join(', ')}` : ''}. Tap to see ${n === 1 ? 'it' : 'them'}.`,
  };
}

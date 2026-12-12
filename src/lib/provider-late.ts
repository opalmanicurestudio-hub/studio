// src/lib/provider-late.ts — A PROVIDER RUNNING LATE, IN THE BUSINESS'S WORDS (board MS-01). What each client after them
// who moves is told: the business's own "Provider running late" wording (Settings, Messages) or ours, filled in for that
// client. The same words are shown when the message opens first and sent when it goes (api/appointments/provider-late).
// Pure: the server and the screens both read it.
import { resolveMessage } from '@/lib/message-policy';

export type ProviderLateFacts = { first: string; provider: string; delayMin: number; newStart: Date | number; timeZone?: string; credit?: number; studio: string };

/** The new start, as the client reads it ("2:20 PM"). */
export const lateClock = (v: Date | number, timeZone?: string) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timeZone || undefined });

export function providerLateTokens(f: ProviderLateFacts): Record<string, string> {
  const late = Math.max(1, Math.round(f.delayMin)); const credit = Number(f.credit) || 0;
  return { client_first: f.first || 'there', staff: f.provider || 'Your provider', late: `${late} minute${late === 1 ? '' : 's'}`, new_time: lateClock(f.newStart, f.timeZone), studio: f.studio,
    wait_credit: credit > 0 ? `If you're able to wait, we'll add a $${credit.toFixed(2)} credit to your account as a thank-you.` : '' };
}

/** The whole message, on one line (a text ends with their visit link; an email has it as a button). */
export function providerLateWords(tenant: any, f: ProviderLateFacts): string {
  return resolveMessage(tenant || {}, 'provider_late', providerLateTokens(f), 'sms').body.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** Its email subject, in the business's words when it wrote one. */
export function providerLateSubject(tenant: any, f: ProviderLateFacts): string {
  return resolveMessage(tenant || {}, 'provider_late', providerLateTokens(f), 'email').subject || `${f.studio}: an update on your appointment today`;
}

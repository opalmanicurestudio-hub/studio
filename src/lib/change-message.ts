// src/lib/change-message.ts — WHAT A CLIENT IS TOLD WHEN THEIR VISIT CHANGES: moved (by them, at their request, or by
// us) and canceled. One shape for every one of them (docs/message-voice.md, "Changes"):
//   1. Hi {first},
//   2. one genuine line: thanks when they asked, an apology when we caused it
//   3. the facts: the service, the new day and time (and the old one), and with whom
//   4. money, in plain words: any fee, and what happens to a deposit
//   5. what happens next: whether they need to do anything, and exactly how to make another change
//   6. how to reach us (reply to this email, only when a reply reaches the business), and "Kind regards," and the name
// A text says the same in short: the change, then the next step and the link. Pure, so it can be tested and shown.
// The business's own wording (Settings, Messages) still replaces ours when it has some; the senders pass the facts.

export type MovedBy = 'client_link' | 'client_request' | 'studio';

export type ChangeCopy = { subject: string; title: string; lines: string[]; sms: string; cta: { label: string; url: string } | null };

const sentence = (s: string) => { const t = s.trim(); return !t ? '' : /[.!?]$/.test(t) ? t : `${t}.`; };

/** A visit moved to a new time. */
export function movedCopy(x: {
  first: string; studio: string; service: string; withWho?: string | null;
  whenNew: string; whenNewShort?: string; whenOld?: string | null; whenOldShort?: string | null;
  by: MovedBy; reason?: string | null; feeLine?: string | null; depositKept?: boolean; link?: string | null;
  /** Policy reminders worth repeating (the business's own lines), shown before what happens next. */
  notes?: string[];
  /** False when a reply wouldn't reach the business (no inbox and no business email): then we never say "reply". */
  canReply?: boolean;
  /** The business's phone, offered as the way to reach them when a reply wouldn't. */
  contact?: string | null;
}): ChangeCopy {
  const reply = x.canReply !== false; const reach = x.contact ? `get in touch at ${x.contact}` : 'get in touch';
  const svc = x.service || 'appointment';
  const withWho = x.withWho ? ` with ${x.withWho}` : '';
  const opening = x.by === 'client_link' ? 'Thank you for letting us know.'
    : x.by === 'client_request' ? 'As you asked, we’ve moved your appointment.'
    : `We’re sorry to let you know that we’ve needed to move your appointment${x.reason ? ` ${x.reason.trim().replace(/[.!]+$/, '')}` : ''}.`;
  const facts = `Your ${svc}${withWho} is now on ${x.whenNew}.${x.whenOld ? ` Your previous time was ${x.whenOld}.` : ''}`;
  const money = [
    x.by === 'studio' ? 'There’s no charge for this change, and it doesn’t count toward your changes.' : x.feeLine ? sentence(x.feeLine) : '',
    x.depositKept ? 'Your deposit stays with your appointment.' : '',
  ].filter(Boolean).join(' ');
  const next = x.by === 'studio'
    ? `What happens next: if the new time works for you, there’s nothing you need to do. If it doesn’t, ${x.link && reply ? 'you can choose another time using the button below, or reply to this email and we’ll find a time that suits you.' : x.link ? 'you can choose another time using the button below.' : reply ? 'reply to this email and we’ll find a time that suits you.' : `please ${reach} and we’ll find a time that suits you.`}`
    : `What happens next: there’s nothing else you need to do, and we look forward to seeing you then.${x.link ? ' If you need to make another change, you can do it using the button below.' : ''}`;
  const lines = [`Hi ${x.first},`, `${opening} ${facts}`, ...(money ? [money] : []), ...(x.notes || []).map(sentence).filter(Boolean), next, reply ? 'If you have any questions, just reply to this email and we’ll be happy to help.' : `If you have any questions, please ${reach}. We’re happy to help.`, 'Kind regards,', x.studio];
  const shortNew = x.whenNewShort || x.whenNew; const shortOld = x.whenOldShort || x.whenOld;
  const smsLead = x.by === 'client_link' ? `thank you for letting us know. Your ${svc} is now on ${shortNew}`
    : x.by === 'client_request' ? `as you asked, we’ve moved your ${svc} to ${shortNew}`
    : `we’re sorry, but we’ve needed to move your ${svc} to ${shortNew}`;
  const smsOld = shortOld ? ` (it was ${shortOld})` : '';
  const smsMoney = x.by !== 'studio' && x.feeLine ? ` ${sentence(x.feeLine)}` : '';
  const smsNext = x.by === 'studio'
    ? ` If that time doesn’t work, please choose another${x.link ? `: ${x.link}` : ', or get in touch and we’ll help'}`
    : ` There’s nothing else you need to do.${x.link ? ` To make another change: ${x.link}` : ''}`;
  return {
    subject: x.by === 'studio' ? `A change to your ${svc}: now ${x.whenNew}` : `Your ${svc} is now ${x.whenNew}`,
    title: x.by === 'studio' ? 'A change to your appointment time' : 'Your new appointment time',
    lines,
    sms: `Hi ${x.first}, ${smsLead}${smsOld}.${smsMoney}${smsNext}`.replace(/\.\./g, '.'),
    cta: x.link ? { label: x.by === 'studio' ? 'Choose another time' : 'View or change my appointment', url: x.link } : null,
  };
}

/** A visit canceled: by the client, by us, or a missed appointment. `outcome` is the policy wording (lib/policy-copy). */
export function cancelledCopy(x: {
  first: string; studio: string; service?: string | null; when: string; whenShort?: string;
  who: 'client' | 'studio' | 'no_show'; outcome: string[]; bookLink: string;
  /** False when a reply wouldn't reach the business: then we never say "reply". */
  canReply?: boolean;
  /** The business's phone, offered as the way to reach them when a reply wouldn't. */
  contact?: string | null;
}): ChangeCopy {
  const reply = x.canReply !== false; const reach = x.contact ? `get in touch at ${x.contact}` : 'get in touch';
  const svc = x.service ? `${x.service} ` : '';
  // (The policy wording opens a studio cancel with its own apology; the opening below already says sorry, once.)
  const outcome = x.outcome.map((l) => (x.who === 'studio' ? l.replace(/^We[’']re truly sorry to have to cancel your appointment\.\s*/, '') : l)).map((l) => l.replace(/(\w)'(\w)/g, '$1’$2')).filter((l) => l.trim());
  const opening = x.who === 'no_show' ? `We missed you at your ${svc}appointment on ${x.when}, and we hope everything is all right.`
    : x.who === 'studio' ? `We’re sorry to let you know that we’ve had to cancel your ${svc}appointment on ${x.when}.`
    : `Your ${svc}appointment on ${x.when} has been canceled. Thank you for letting us know.`;
  const next = x.who === 'studio'
    ? `What happens next: there’s nothing you need to do. We’d be glad to see you another time, and you can choose a new time using the button below${reply ? ', or reply to this email and we’ll help you find one' : ''}.`
    : x.who === 'no_show'
      ? 'What happens next: there’s nothing you need to do right now. Whenever you’re ready, you can book a new time using the button below.'
      : 'What happens next: there’s nothing else you need to do. Whenever you’re ready, you can book a new time using the button below.';
  const lines = [`Hi ${x.first},`, opening, ...outcome.map(sentence).filter(Boolean), next, reply ? 'If you have any questions, just reply to this email and we’ll be happy to help.' : `If you have any questions, please ${reach}. We’re happy to help.`, 'Kind regards,', x.studio];
  const w = x.whenShort || x.when;
  const smsLead = x.who === 'no_show' ? `we missed you at your appointment on ${w}, and we hope everything is all right.`
    : x.who === 'studio' ? `we’re sorry, but we’ve had to cancel your appointment on ${w}.`
    : `your appointment on ${w} has been canceled. Thank you for letting us know.`;
  return {
    subject: x.who === 'no_show' ? `We missed you at ${x.studio}` : x.who === 'studio' ? `We’ve had to cancel your appointment on ${x.when}` : `Your appointment at ${x.studio} has been canceled`,
    title: x.who === 'no_show' ? 'We missed you' : 'Appointment canceled',
    lines,
    sms: `Hi ${x.first}, ${smsLead} ${outcome.map(sentence).filter(Boolean).join(' ')} ${x.who === 'studio' ? 'We’d be glad to see you another time. You can choose a new time here' : 'Whenever you’re ready, you can book a new time here'}: ${x.bookLink}`.replace(/\s{2,}/g, ' '),
    cta: { label: x.who === 'studio' ? 'Choose a new time' : 'Book again', url: x.bookLink },
  };
}

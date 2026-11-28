// src/lib/today-academy.ts — THE ACADEMY ON TODAY (design board F: Today with every stream). Pure. The Academy home's own
// "What needs you today" (components/academy/AcademyHome; for Today, api/academy/school 'today', the same counts with a
// signature of what each holds, so a new one is a new card), as Today's cards, each
// opening its section of the Academy (/academy?section=…). For a licensed school: services to sign off, attendance to
// fix, students who need you and unread messages for owners, managers and instructors; the board forms, admissions
// and tuition for owners and managers (the server says which: isLead).

import type { TodayItem } from '@/lib/today-items';

type Def = { key: string; one: string; many: (n: number) => string; sub: string; to: string; soon?: boolean; lead?: boolean };
const DEFS: Def[] = [
  { key: 'checkoffsToday', one: 'A student service to sign off', many: (n) => `${n} student services to sign off`, sub: 'From today’s student services. Checkout waits for an instructor’s sign-off.', to: 'salon', soon: true },
  { key: 'attendanceToFix', one: 'An attendance record to fix', many: (n) => `${n} attendance records to fix`, sub: 'A missing clock-out, a photo check or an approval.', to: 'attendance', soon: true },
  { key: 'atRisk', one: 'A student needs you', many: (n) => `${n} students need you`, sub: 'At high risk. The reasons are listed for each.', to: 'students', soon: true },
  { key: 'unread', one: 'An unread message from a student', many: (n) => `${n} unread messages from students`, sub: 'Answer from their file.', to: 'students' },
  { key: 'formsDue', one: 'A board form is due', many: (n) => `${n} board forms are due`, sub: 'Due within 5 days, or overdue. Open the student’s file.', to: 'students', soon: true, lead: true },
  { key: 'docsToCheck', one: 'A document to check', many: (n) => `${n} documents to check`, sub: 'Uploaded by applicants. Verify them, or send them back.', to: 'admissions', lead: true },
  { key: 'toCountersign', one: 'An agreement to countersign', many: (n) => `${n} agreements to countersign`, sub: 'Signed by new students.', to: 'admissions', lead: true },
  { key: 'reviewsWaiting', one: 'An application to review', many: (n) => `${n} applications to review`, sub: 'The documents are in. Make a decision.', to: 'admissions', lead: true },
  { key: 'interviewChanges', one: 'An interview change was requested', many: (n) => `${n} interview changes were requested`, sub: 'Applicants asked for another time. Pick one.', to: 'admissions', soon: true, lead: true },
  { key: 'offersExpiring', one: 'An offer expires soon', many: (n) => `${n} offers expire soon`, sub: 'Within 2 days. Nudge or extend.', to: 'admissions', soon: true, lead: true },
  { key: 'newInquiries', one: 'A new inquiry', many: (n) => `${n} new inquiries`, sub: 'People asking about your programs.', to: 'admissions', lead: true },
  { key: 'stalledInquiries', one: 'An inquiry has waited 3 days or more', many: (n) => `${n} inquiries have waited 3 days or more`, sub: 'A quick call or text keeps them interested.', to: 'admissions', lead: true },
  { key: 'tuitionLate', one: 'A tuition payment is late', many: (n) => `${n} tuition payments are late`, sub: 'Autopay failed. It tries again every 3 days.', to: 'admissions', soon: true, lead: true },
];

/** `school`: the school's counts (null outside a licensed school); `sig`: what each holds, by key. */
export function academyItems(school: Record<string, any> | null | undefined, sig: Record<string, string> = {}): TodayItem[] {
  if (!school) return [];
  const out: TodayItem[] = [];
  for (const d of DEFS) {
    if (d.lead && !school.isLead) continue;
    const n = Math.max(0, Math.floor(Number(school[d.key]) || 0)); if (!n) continue;
    out.push({ id: `academy_${d.key}_${String(sig[d.key] || n).replace(/[^A-Za-z0-9]/g, '').slice(0, 40)}`, stream: 'academy', share: true, soon: !!d.soon, title: n === 1 ? d.one : d.many(n), sub: d.sub,
      action: { kind: 'link', label: n === 1 ? 'Open it' : 'Open them', href: `/academy?section=${d.to}` } });
  }
  return out;
}

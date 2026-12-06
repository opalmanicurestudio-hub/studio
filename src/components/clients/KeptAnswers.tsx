'use client';
// src/components/clients/KeptAnswers.tsx — ANSWERS ON FILE (lib/prep-questions, RX-01 S2b). The answers a client gave to
// questions the business keeps on their profile (an allergy, a sensitivity), by service: what they said, when they first
// said it, how and to whom, and when it was last checked. The answers themselves are shown to the people who can see care
// notes; anyone else sees that there are answers on file. "Ask again next time" lets one go, so the question is asked
// fresh at their next booking.
import * as React from 'react';
import { doc, updateDoc, deleteField, FieldPath } from 'firebase/firestore';
import { ClipboardList } from 'lucide-react';
import { useFirebase } from '@/firebase';
import { keptDate } from '@/lib/prep-questions';
import { tenantTimeZone } from '@/lib/tenant-time';
import { logHealthOpen } from '@/lib/health-view-client';

const WHERE: Record<string, string> = { phone: 'by phone', in_person: 'in person', desk: 'at the desk', portal: 'in their portal', online: 'online', renter: 'to their provider', system: 'by the team' };

export function KeptAnswers({ tenantId, tenant, client, services, canSee }: { tenantId: string; tenant: any; client: any; services: any[]; canSee: boolean }) {
  const { firestore } = useFirebase();
  const [shown, setShown] = React.useState(false); const [busy, setBusy] = React.useState<string | null>(null); const [err, setErr] = React.useState('');
  const kept = client?.keptAnswers && typeof client.keptAnswers === 'object' ? client.keptAnswers : {};
  const rows = Object.entries(kept).filter(([, k]: any) => k && typeof k === 'object' && k.label).map(([key, k]: [string, any]) => ({ key, ...k }))
    .sort((a: any, b: any) => String(a.serviceId).localeCompare(String(b.serviceId)) || String(a.label).localeCompare(String(b.label)));
  if (!rows.length) return null;
  const tz = tenantTimeZone(tenant);
  const svcName = (id: string) => String((services || []).find((s: any) => s?.id === id)?.name || 'A service no longer offered');
  const groups = [...new Set(rows.map((r: any) => String(r.serviceId)))];
  const reveal = () => { setShown(true); logHealthOpen(tenant, { clientId: String(client.id), what: 'Answers on file' }); };
  const forget = async (key: string) => {
    setErr(''); setBusy(key);
    try { await updateDoc(doc(firestore, `tenants/${tenantId}/clients/${client.id}`), new FieldPath('keptAnswers', key), deleteField()); }
    catch { setErr('That didn’t save. Check your connection and try again.'); }
    setBusy(null);
  };
  return (
    <div className="space-y-3 text-left">
      <h3 className="flex items-center gap-2 px-1 text-[17px] font-semibold"><ClipboardList className="h-[18px] w-[18px]" aria-hidden />Answers on file</h3>
      <p className="px-1 text-[13.5px] text-muted-foreground">Asked once when booking; the next time, they’re asked whether anything’s changed.</p>
      {!canSee ? <p className="rounded-[18px] px-4 py-4 text-[14px] text-muted-foreground" style={{ boxShadow: '0 0 0 1px var(--line, #ececee)' }}>{rows.length} {rows.length === 1 ? 'answer' : 'answers'} on file. They’re shown to the people who can see care notes.</p>
        : !shown ? <button type="button" onClick={reveal} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft, #f5f5f7)' }}>Show {rows.length} {rows.length === 1 ? 'answer' : 'answers'}</button>
        : <div className="overflow-hidden rounded-[18px] bg-card" style={{ boxShadow: '0 0 0 1px var(--line, #ececee)' }}>
          {groups.map((sid, gi) => (
            <div key={sid} className={gi ? 'border-t' : ''} style={{ borderColor: 'var(--line, #ececee)' }}>
              <p className="px-4 pt-3 text-[13px] font-semibold text-muted-foreground">{svcName(sid)}</p>
              {rows.filter((r: any) => String(r.serviceId) === sid).map((r: any) => {
                const first = String(r.by || '').split(' ')[0];
                const told = r.channel === 'system' ? 'Added by the team' : r.channel === 'renter' ? 'Told to their provider' : r.how === 'spoken' ? `Told to ${first || 'the team'} ${WHERE[r.channel] || ''}`.trim() : `Typed by the client ${WHERE[r.channel] || 'online'}`;
                const since = keptDate(r.at, tz); const checked = r.checkedAt && r.checkedAt !== r.at ? keptDate(r.checkedAt, tz) : '';
                return (
                  <div key={r.key} className="flex items-start gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] text-muted-foreground">{String(r.label)}</p>
                      <p className="text-[15px] font-medium">{String(r.line || '')}</p>
                      <p className="text-[12.5px] text-muted-foreground">{told}{since ? `, ${since}` : ''}{checked && checked !== since ? `. Checked again ${checked}.` : ''}</p>
                    </div>
                    <button type="button" disabled={busy === r.key} onClick={() => forget(r.key)} className="min-h-[44px] shrink-0 rounded-full px-3 text-[13.5px] font-semibold disabled:opacity-50" style={{ background: 'var(--soft, #f5f5f7)' }}>Ask again next time</button>
                  </div>);
              })}
            </div>))}
        </div>}
      {err && <p role="alert" className="px-1 text-[13.5px]" style={{ color: 'var(--warn-ink, #b45309)' }}>{err}</p>}
    </div>);
}

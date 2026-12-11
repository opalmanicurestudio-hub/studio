'use client';
// src/components/staff-portal/BringClients.tsx — STAFF APP → Me → Bring in a new client (board RX-03, round F2). Each
// person on the team has their own link to the welcome page and booking. Anyone new who books with it is counted as
// someone they brought in, whoever they book with: counted only, never paid. The new client gets the same welcome offer
// a friend's link gives, when the business's referral program is on. /api/partners (my_link → lib/partners-server).
import * as React from 'react';
import QRCode from 'qrcode';
import { payPost } from '@/components/pay/pay-client';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', SOFT = '#f5f5f7', WARN = '#b45309';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;

export function BringClients({ tenantId, onBack }: { tenantId: string; onBack: () => void }) {
  const [d, setD] = React.useState<any>(null); const [copied, setCopied] = React.useState(false); const [qr, setQr] = React.useState(''); const [showQr, setShowQr] = React.useState(false);
  React.useEffect(() => { void payPost('/api/partners', { tenantId, action: 'my_link' }).then((r) => setD(r?.ok ? r : { ok: false, error: r?.error || 'Your link couldn’t load. Try again in a moment.' })); }, [tenantId]);
  React.useEffect(() => { if (!showQr || !d?.link || qr) return; QRCode.toDataURL(d.link, { width: 480, margin: 1 }).then(setQr).catch(() => setQr('')); }, [showQr, d?.link, qr]);
  const back = <button type="button" onClick={onBack} className="min-h-[44px] text-[14px]" style={{ color: MUTED }}>‹ Me</button>;
  if (!d) return <div className="space-y-3">{back}<p className="text-[14px]" style={{ color: MUTED }}>Getting your link…</p></div>;
  if (!d.ok) return <div className="space-y-3">{back}<p role="alert" className="text-[14px]" style={{ color: WARN }}>{d.error}</p></div>;
  const copy = async () => { try { await navigator.clipboard.writeText(d.link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); } };
  const share = async () => { const text = `Come see us at ${d.business}. Book here: ${d.link}`;
    try { if (typeof navigator !== 'undefined' && (navigator as any).share) { await (navigator as any).share({ title: d.business, text, url: d.link }); return; } } catch { return; }
    await copy(); };
  return (
    <div className="space-y-3.5" style={{ color: INK }}>
      {back}
      <div className="space-y-1"><h2 className="text-[24px] font-bold">Bring in a new client</h2>
        <p className="text-[14px] leading-relaxed" style={{ color: MUTED }}>Your own link to {d.business}. Anyone new who books with it is counted as someone you brought in, whoever they book with.{d.offerCents > 0 ? ` They get ${money(d.offerCents)} off their first visit, the same as a friend’s link.` : ''}</p></div>
      <div className="flex items-center gap-2 rounded-[16px] border p-2 pl-3" style={{ borderColor: LINE }}>
        <span className="min-w-0 flex-1 truncate text-[13.5px]" style={{ color: MUTED }}>{d.link}</span>
        <button type="button" onClick={copy} className="min-h-[44px] rounded-full border px-4 text-[14px] font-semibold" style={{ borderColor: LINE }}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={share} className="min-h-[48px] rounded-full text-[15px] font-semibold text-white" style={{ background: INK }}>Share</button>
        <button type="button" onClick={() => setShowQr(!showQr)} aria-expanded={showQr} className="min-h-[48px] rounded-full border text-[15px] font-semibold" style={{ borderColor: LINE }}>{showQr ? 'Hide the QR code' : 'Show a QR code'}</button>
      </div>
      {showQr && <div className="flex flex-col items-center gap-2 rounded-[18px] border p-4" style={{ borderColor: LINE }}>
        {qr ? <img src={qr} alt={`QR code for your link to ${d.business}`} className="h-[220px] w-[220px]" /> : <p className="text-[13px]" style={{ color: MUTED }}>Making the code…</p>}
        <p className="text-center text-[13px]" style={{ color: MUTED }}>They point their phone’s camera at it to open your link.</p></div>}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[18px] p-3.5" style={{ background: SOFT }}><p className="text-[24px] font-bold tabular-nums">{d.thisMonth}</p><p className="text-[12.5px]" style={{ color: MUTED }}>New clients you brought in this month</p></div>
        <div className="rounded-[18px] p-3.5" style={{ background: SOFT }}><p className="text-[24px] font-bold tabular-nums">{d.total}</p><p className="text-[12.5px]" style={{ color: MUTED }}>Since you started sharing</p></div>
      </div>
      {(d.recent || []).length > 0 && <div className="overflow-hidden rounded-[18px] border" style={{ borderColor: LINE }}>
        {d.recent.map((r: any, i: number) => <div key={i} className="flex items-center justify-between gap-3 px-3.5 py-3 text-[14px]" style={i ? { borderTop: `1px solid ${LINE}` } : undefined}>
          <span className="truncate font-medium">{r.name}</span><span className="shrink-0 text-[13px]" style={{ color: MUTED }}>{r.at ? new Date(r.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''}</span></div>)}
      </div>}
      <p className="text-[12.5px]" style={{ color: MUTED }}>Only new clients count. It’s a count your manager sees too; nothing is paid for it by the app.</p>
    </div>
  );
}

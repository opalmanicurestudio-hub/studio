'use client';
// src/components/referrals/PartnersBoard.tsx — the PARTNERS tab on the Referrals page (board RX-03, round F1). Businesses
// the owner knows in her community (a gym, a barber, a bridal shop), each with their own link and code: who they
// sent, what those clients spent (finished visits only) and who came back. Nothing is given to a partner by the app;
// the thank-you is hers. Add, change or pause a partner here. /api/partners (lib/partners-server).
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';
import { PARTNER_KINDS, kindLabel, codeFromName, partnerCode, partnerLine } from '@/lib/partners';

const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', WARN = 'var(--warn-ink)';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
const VIA: Record<string, string> = { link: 'their link', code: 'their code', desk: 'told the desk' };
const inp = 'min-h-[44px] w-full rounded-[12px] border px-3 text-[14px]';
const pill = (dark: boolean) => `min-h-[44px] rounded-full px-4 text-[13.5px] font-semibold ${dark ? '' : 'border'}`;
const DARK = { background: INK, color: 'var(--surface)' };

type Row = { id: string; name: string; kind: string; contactName: string | null; reach: string | null; code: string; codes: string[]; note: string | null; active: boolean; link: string;
  clients: number; spentCents: number; cameBack: number; sent: { name: string; at: string | null; via: string | null; visits: number; spentCents: number }[] };

function Editor({ tenantId, p, onDone, onCancel }: { tenantId: string; p: Row | null; onDone: (msg: string) => void; onCancel: () => void }) {
  const [f, setF] = React.useState({ name: p?.name || '', kind: p?.kind || 'gym', contactName: p?.contactName || '', reach: p?.reach || '', code: p?.code || '', note: p?.note || '' });
  const [codeTouched, setCodeTouched] = React.useState(!!p); const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState('');
  const code = codeTouched ? f.code : codeFromName(f.name);
  const save = async () => { setBusy(true); setErr('');
    const r = await payPost('/api/partners', { tenantId, action: 'save', partner: { ...(p ? { id: p.id } : {}), ...f, code } });
    setBusy(false); if (r?.ok) onDone(p ? `${r.partner?.name || f.name} is saved.` : `${r.partner?.name || f.name} is added. Their code is ${r.partner?.code || code}.`); else setErr(r?.error || 'That didn’t save. Try again.'); };
  const name = f.name.trim();
  return <div className="space-y-3 rounded-[18px] p-4" style={{ background: SOFT }}>
    <p className="text-[16px] font-semibold">{p ? `Change ${p.name}` : 'Add a partner'}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-[12.5px] font-semibold">Business name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Iron & Oak Gym" className={`${inp} mt-1`} style={{ borderColor: LINE, background: 'var(--surface)' }} /></label>
      <label className="text-[12.5px] font-semibold">Their code<input value={code} onChange={(e) => { setCodeTouched(true); setF({ ...f, code: partnerCode(e.target.value) }); }} placeholder="IRONOAK" className={`${inp} mt-1 tracking-[0.08em]`} style={{ borderColor: LINE, background: 'var(--surface)' }} /></label>
    </div>
    <div role="radiogroup" aria-label="What kind of business" className="flex flex-wrap gap-1.5">
      {PARTNER_KINDS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => setF({ ...f, kind: k })} className="min-h-[44px] rounded-full px-4 text-[13.5px] font-medium"
        style={f.kind === k ? { background: INK, color: 'var(--surface)' } : { background: 'var(--surface)', color: INK, border: `1px solid ${LINE}` }}>{l}</button>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-[12.5px] font-semibold">Who you know there<input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} placeholder="Their first name" className={`${inp} mt-1`} style={{ borderColor: LINE, background: 'var(--surface)' }} /></label>
      <label className="text-[12.5px] font-semibold">Email or phone<input value={f.reach} onChange={(e) => setF({ ...f, reach: e.target.value })} className={`${inp} mt-1`} style={{ borderColor: LINE, background: 'var(--surface)' }} /></label>
    </div>
    <label className="block text-[12.5px] font-semibold">A note for you<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="How you thank them, when you last caught up" className={`${inp} mt-1`} style={{ borderColor: LINE, background: 'var(--surface)' }} /></label>
    <p className="text-[12.5px]" style={{ color: MUTED }}>Their clients type the code when they book, or use the link made from it. Codes are letters and numbers, one word.{p && p.code && code !== p.code ? ` Their old code, ${p.code}, keeps working.` : ''}</p>
    {err && <p role="alert" className="text-[13px] font-semibold" style={{ color: WARN }}>{err}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy || name.length < 2} onClick={save} className={pill(true)} style={{ ...DARK, opacity: busy || name.length < 2 ? 0.5 : 1 }}>{busy ? 'Saving…' : p ? 'Save changes' : name.length >= 2 ? `Add ${name}` : 'Add them'}</button>
      <button type="button" onClick={onCancel} className={pill(false)} style={{ borderColor: LINE }}>Cancel</button>
    </div>
  </div>;
}

export function PartnersBoard({ tenantId }: { tenantId: string }) {
  const [d, setD] = React.useState<any>(null); const [editing, setEditing] = React.useState<Row | 'new' | null>(null);
  const [open, setOpen] = React.useState(''); const [msg, setMsg] = React.useState(''); const [copied, setCopied] = React.useState('');
  const load = React.useCallback(() => { void payPost('/api/partners', { tenantId, action: 'overview' }).then((r) => setD(r?.ok ? r : { ok: false, error: r?.error || 'Partners couldn’t load.' })); }, [tenantId]);
  React.useEffect(() => { load(); }, [load]);
  const copy = async (p: Row) => { try { await navigator.clipboard.writeText(p.link); setCopied(p.id); setTimeout(() => setCopied(''), 2000); } catch { setMsg(`Their link: ${p.link}`); } };
  const pause = async (p: Row) => { const r = await payPost('/api/partners', { tenantId, action: 'active', id: p.id, on: !p.active });
    setMsg(r?.ok ? (p.active ? `${p.name} is paused. Their link still opens your booking page, but new clients aren’t counted.` : `${p.name} is back on.`) : r?.error || 'That didn’t work.'); load(); };
  if (!d) return <p className="py-10 text-center text-[14px]" style={{ color: MUTED }}>One moment…</p>;
  if (!d.ok) return <p role="alert" className="py-10 text-center text-[14px]" style={{ color: WARN }}>{d.error}</p>;
  const rows: Row[] = d.partners || []; const tot = d.totals || { clients: 0, spentCents: 0, cameBack: 0 };
  return <div className="space-y-4" style={{ color: INK }}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="max-w-[640px] space-y-1">
        <h2 className="text-[20px] font-semibold tracking-[-0.01em]">Partners who send you clients</h2>
        <p className="text-[13.5px] leading-relaxed" style={{ color: MUTED }}>Businesses you know in your community. Each has its own link and code, so you see who they send and what those clients spend. How you thank them is up to you.</p>
      </div>
      {editing === null && <button type="button" onClick={() => { setEditing('new'); setMsg(''); }} className={pill(true)} style={DARK}>Add a partner</button>}
    </div>
    {msg && <p role="status" className="rounded-[14px] px-4 py-3 text-[13.5px]" style={{ background: SOFT }}>{msg}</p>}
    {editing && <Editor tenantId={tenantId} p={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onDone={(m) => { setEditing(null); setMsg(m); load(); }} />}
    {rows.length > 0 && <div className="grid gap-3 sm:grid-cols-3">
      {[[String(tot.clients), `New clients from partners in ${d.year}`], [money(tot.spentCents), 'What they’ve spent, paid visits only'], [tot.clients ? `${Math.round((tot.cameBack / tot.clients) * 100)}%` : '0%', 'Came back for another visit']].map(([v, l]) =>
        <div key={l} className="rounded-[18px] px-4 py-3" style={{ background: SOFT }}><p className="text-[24px] font-semibold tabular-nums">{v}</p><p className="text-[12.5px]" style={{ color: MUTED }}>{l}</p></div>)}
    </div>}
    {rows.length === 0 && editing === null ? <div className="rounded-[20px] border px-5 py-8 text-center" style={{ borderColor: LINE }}>
        <p className="text-[16px] font-semibold">No partners yet</p>
        <p className="mx-auto mt-1 max-w-[460px] text-[13.5px]" style={{ color: MUTED }}>Add a gym, a barber or a bridal shop you know. They get their own link and code, and you see every new client they send.</p>
      </div>
      : <div className="overflow-hidden rounded-[20px] border" style={{ borderColor: LINE, background: 'var(--surface)' }}>
        {rows.map((p, i) => <div key={p.id} style={i ? { borderTop: `1px solid ${LINE}` } : undefined}>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[15px] font-semibold" style={{ background: SOFT }} aria-hidden="true">{p.name[0]}</span>
            <button type="button" onClick={() => setOpen(open === p.id ? '' : p.id)} aria-expanded={open === p.id} className="min-h-[44px] min-w-0 flex-1 text-left">
              <span className="block truncate text-[15px] font-semibold">{p.name}<span className="font-normal" style={{ color: MUTED }}>, {kindLabel(p.kind)}</span>{!p.active && <span className="font-normal" style={{ color: MUTED }}>, paused</span>}</span>
              <span className="block text-[12.5px]" style={{ color: MUTED }}>{partnerLine(p)}</span>
            </button>
            <span className="rounded-[10px] border px-2.5 py-1.5 text-[13px] font-semibold tracking-[0.06em]" style={{ borderColor: LINE }}>{p.code}</span>
            <button type="button" onClick={() => copy(p)} className={pill(false)} style={{ borderColor: LINE }}>{copied === p.id ? 'Copied' : 'Copy link'}</button>
          </div>
          {open === p.id && <div className="space-y-3 px-4 pb-4">
            <div className="grid gap-2 text-[13.5px] sm:grid-cols-2">
              <p><span style={{ color: MUTED }}>Who you know there: </span>{p.contactName || 'Not added'}</p>
              <p><span style={{ color: MUTED }}>Email or phone: </span>{p.reach || 'Not added'}</p>
              {p.note && <p className="sm:col-span-2"><span style={{ color: MUTED }}>Your note: </span>{p.note}</p>}
              <p className="break-all sm:col-span-2"><span style={{ color: MUTED }}>Their link: </span>{p.link}</p>
              {p.codes.length > 1 && <p className="sm:col-span-2" style={{ color: MUTED }}>Earlier codes that still work: {p.codes.filter((c) => c !== p.code).join(', ')}</p>}
            </div>
            {p.sent.length > 0 ? <div className="rounded-[16px] border" style={{ borderColor: LINE }}>
                {p.sent.map((s, j) => <div key={j} className="flex items-center gap-3 px-3 py-2.5 text-[13.5px]" style={j ? { borderTop: `1px solid ${LINE}` } : undefined}>
                  <span className="min-w-0 flex-1 truncate font-medium">{s.name}</span>
                  <span style={{ color: MUTED }}>{[day(s.at), s.via ? VIA[s.via] : ''].filter(Boolean).join(', ')}</span>
                  <span className="w-[120px] text-right tabular-nums">{s.visits ? `${s.visits} ${s.visits === 1 ? 'visit' : 'visits'}, ${money(s.spentCents)}` : 'Booked'}</span></div>)}
              </div>
              : <p className="text-[13px]" style={{ color: MUTED }}>No new clients from {p.name} yet. Share their link, or give them their code to pass on.</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setEditing(p); setMsg(''); }} className={pill(false)} style={{ borderColor: LINE }}>Change details</button>
              <button type="button" onClick={() => pause(p)} className={pill(false)} style={{ borderColor: LINE }}>{p.active ? 'Pause' : 'Turn back on'}</button>
            </div>
          </div>}
        </div>)}
      </div>}
    <p className="text-[12.5px] leading-relaxed" style={{ color: MUTED }}>Only new clients count, from their link, their code, or when the desk picks them. {d.offerCents > 0 ? `They get the same ${money(d.offerCents)} welcome offer a friend’s link gives. ` : 'When your referral program is on, they get a friend’s welcome offer. '}Nothing is given to a partner by the app.</p>
  </div>;
}

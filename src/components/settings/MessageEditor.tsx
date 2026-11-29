'use client';
// src/components/settings/MessageEditor.tsx — CHANGE A MESSAGE'S WORDING, AND SEE EXACTLY WHAT A CLIENT GETS (design
// board N; lib/message-preview). The wording in plain words, each detail the app fills in shown as a word in square
// brackets, with a button to add any of them where the cursor is; what's wrong said right under it as you type; and,
// beside it, what an example client gets by text and by email, filled in. Save my wording; Back to our wording, with
// Undo. A message with details it can't do without (the time, the link) won't save without them.
import * as React from 'react';
import { MESSAGE_KIND_BY_ID } from '@/lib/message-policy';
import { toFriendly, fromFriendly, checkFriendly, previewOf, wordFor, EXAMPLES, type Example } from '@/lib/message-preview';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', amber = '#b45309', green = '#1f7a4d';
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14.5px] font-semibold disabled:opacity-40';

type Props = {
  kindId: string; saved: { body?: string; subject?: string }; studio: string; canEdit: boolean;
  /** Saves the wording (with its details as the app reads them); empty is our wording. Throws to say it didn't. */
  onSave: (body: string, subject: string) => Promise<void>; onClose: () => void;
  /** Sends this wording, with the example details, to the person trying it; resolves with where it went. */
  onTest?: (body: string, subject: string) => Promise<string>;
};

export function MessageEditor({ kindId, saved, studio, canEdit, onSave, onClose, onTest }: Props) {
  const def = MESSAGE_KIND_BY_ID[kindId];
  const ours = { body: toFriendly(def?.defaultBody || '', def), subject: toFriendly(def?.defaultSubject || '', def) };
  const mine = String(saved.body || '').trim() ? { body: toFriendly(String(saved.body), def), subject: toFriendly(String(saved.subject || def?.defaultSubject || ''), def) } : null;
  const [body, setBody] = React.useState((mine || ours).body);
  const [subject, setSubject] = React.useState((mine || ours).subject);
  const [who, setWho] = React.useState<Example>('regular');
  const [tab, setTab] = React.useState<'text' | 'email'>(def?.channels.includes('sms') ? 'text' : 'email');
  const [busy, setBusy] = React.useState(false); const [said, setSaid] = React.useState(''); const [err, setErr] = React.useState('');
  const [undo, setUndo] = React.useState<{ body: string; subject: string } | null>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => { if (!undo) return; const t = setTimeout(() => setUndo(null), 8000); return () => clearTimeout(t); }, [undo]);
  if (!def) return null;

  const problem = checkFriendly(kindId, body);
  const changed = body !== (mine || ours).body || subject !== (mine || ours).subject;
  const p = previewOf(kindId, { body, subject }, studio, who);
  const email = def.channels.includes('email'), text = def.channels.includes('sms');
  const ex = EXAMPLES.find((e) => e.id === who)!;

  const add = (token: string) => {
    const w = wordFor(token); const el = area.current;
    const at = el ? el.selectionStart : body.length; const end = el ? el.selectionEnd : body.length;
    const before = body.slice(0, at), after = body.slice(end);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    setBody(`${before}${pad}${w}${after}`);
    setTimeout(() => { if (el) { el.focus(); const c = before.length + pad.length + w.length; el.setSelectionRange(c, c); } }, 0);
  };
  const save = async (nextBody: string, nextSubject: string, words: string, after?: () => void) => {
    setBusy(true); setErr(''); setSaid('');
    try { await onSave(fromFriendly(nextBody, def).trim(), fromFriendly(nextSubject, def).trim()); setSaid(words); after?.(); }
    catch (e: any) { setErr(String(e?.message || 'That didn’t save. Try again.')); }
    setBusy(false);
  };
  const saveMine = () => { if (problem) { setErr(problem); return; } void save(body, subject, 'Your wording is saved. Messages from now on use it.'); };
  // (Undo brings back the wording that was saved, not edits that never were.)
  const backToOurs = () => { const was = mine; void save('', '', 'Back to our wording.', () => { setBody(ours.body); setSubject(ours.subject); setUndo(was); }); };
  const testIt = async () => {
    if (!onTest) return; if (problem) { setErr(problem); return; }
    setBusy(true); setErr(''); setSaid('');
    try { setSaid(await onTest(fromFriendly(body, def).trim(), fromFriendly(subject, def).trim())); }
    catch (e: any) { setErr(String(e?.message || 'The test couldn’t be sent. Try again.')); }
    setBusy(false);
  };
  const undoIt = () => { if (!undo) return; const u = undo; const bad = checkFriendly(kindId, u.body); if (bad) { setErr(bad); return; } setUndo(null); void save(u.body, u.subject, 'Your wording is back.', () => { setBody(u.body); setSubject(u.subject); }); };

  return (
    <div className="grid gap-4">
      <div className="min-w-0 space-y-3">
        {email && (
          <label className="block"><span className="text-[13.5px] font-semibold">Email subject</span>
            <input value={subject} disabled={!canEdit} onChange={(e) => setSubject(e.target.value)} className="mt-1 min-h-[44px] w-full rounded-xl border px-3 text-[15px] outline-none focus:border-[#16171a]" style={{ borderColor: line, background: '#fff' }} /></label>)}
        <label className="block"><span className="text-[13.5px] font-semibold">Your wording</span>
          <textarea ref={area} value={body} disabled={!canEdit} rows={7} onChange={(e) => { setBody(e.target.value); setErr(''); }} aria-invalid={!!problem} aria-describedby={`msg-${kindId}-check`}
            className="mt-1 w-full rounded-xl border px-3 py-2.5 text-[15px] leading-relaxed outline-none focus:border-[#16171a]" style={{ borderColor: problem ? amber : line, background: '#fff' }} /></label>
        <p id={`msg-${kindId}-check`} role={err ? 'alert' : undefined} className="m-0 text-[13.5px]" style={{ color: problem || err ? amber : muted }}>
          {err || problem || (text && p ? `As a text: ${p.textParts === 1 ? 'one text' : `${p.textParts} texts`}, ${p.textChars} characters with your name at the start.${p.textParts > 1 ? ' Shorter wording goes as one.' : ''}` : 'Square brackets are filled in for each client.')}</p>
        {canEdit && (
          <div>
            <p className="m-0 mb-1.5 text-[13px]" style={{ color: muted }}>Add a detail where your cursor is</p>
            <div className="flex flex-wrap gap-1.5">{def.tokens.map((t) => (
              <button key={t} type="button" onClick={() => add(t)} className="inline-flex min-h-[44px] items-center rounded-full border px-3 text-[13.5px] font-medium" style={{ borderColor: line, background: '#fff', color: ink }}>{wordFor(t)}</button>))}</div>
          </div>)}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {canEdit && <button type="button" disabled={busy || !changed || !!problem} onClick={saveMine} className={`${btn} text-white`} style={{ background: ink }}>{busy ? 'Saving…' : 'Save my wording'}</button>}
          {canEdit && onTest && <button type="button" disabled={busy || !!problem} onClick={testIt} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Send a test to me</button>}
          {canEdit && mine && !undo && <button type="button" disabled={busy} onClick={backToOurs} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Back to our wording</button>}
          <button type="button" onClick={onClose} className={btn} style={{ color: ink }}>Close</button>
        </div>
        {(said || undo) && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-[14px] py-1 pl-3 pr-1" style={{ background: '#eaf6ef' }}>
            <p className="m-0 flex-1 text-[14px] font-semibold" style={{ color: green }}>{said}</p>
            {undo && <button type="button" onClick={undoIt} disabled={busy} className={`${btn} border`} style={{ borderColor: line, color: ink, background: '#fff' }}>Undo</button>}
          </div>)}
      </div>

      {p && (
        <section aria-label={`What ${ex.name} gets`} className="min-w-0 rounded-[22px] p-4" style={{ background: soft }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="m-0 text-[15px] font-semibold">What {ex.name} gets</h4>
            {text && email && <div role="group" aria-label="Text or email" className="inline-flex rounded-full p-0.5" style={{ background: '#fff' }}>
              {(['text', 'email'] as const).map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} className="min-h-[44px] rounded-full px-3 text-[13.5px] font-semibold" style={tab === t ? { background: ink, color: '#fff' } : { color: ink }}>{t === 'text' ? 'Text' : 'Email'}</button>)}
            </div>}
          </div>
          <div role="group" aria-label="Example client" className="mt-2 flex flex-wrap gap-1.5">
            {EXAMPLES.map((e) => <button key={e.id} type="button" aria-pressed={who === e.id} onClick={() => setWho(e.id)} className="min-h-[44px] rounded-full border px-3 text-[13px] font-medium" style={who === e.id ? { borderColor: ink, color: ink, background: '#fff' } : { borderColor: line, color: muted, background: 'transparent' }}>{e.label}</button>)}
          </div>
          {tab === 'text' && text ? (
            <div className="mt-3 flex items-start gap-2">
              <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[13px] font-semibold text-white" style={{ background: ink }}>{(studio || 'Y').trim().charAt(0).toUpperCase()}</span>
              <p className="m-0 min-w-0 whitespace-pre-wrap break-words rounded-[18px] rounded-tl-[6px] px-3.5 py-2.5 text-[14.5px] leading-snug" style={{ background: '#fff', color: ink }}>{p.text}</p>
            </div>
          ) : (
            <div className="mt-3 rounded-[16px] p-3.5" style={{ background: '#fff' }}>
              <p className="m-0 text-[12.5px]" style={{ color: muted }}>From <span style={{ color: ink }}>{p.email.from}</span></p>
              <p className="m-0 mt-0.5 text-[12.5px]" style={{ color: muted }}>Subject <span className="font-semibold" style={{ color: ink }}>{p.email.subject}</span></p>
              <div className="mt-3 space-y-2.5 border-t pt-3" style={{ borderColor: line }}>
                {p.email.lines.map((l, i) => <p key={i} className="m-0 break-words text-[14px] leading-relaxed" style={{ color: ink }}>{l}</p>)}
              </div>
              <p className="m-0 mt-3 text-[12px]" style={{ color: muted }}>The email wears your business’s look, with a button for the link.</p>
            </div>
          )}
          <p className="m-0 mt-3 text-[12.5px]" style={{ color: muted }}>Example details, filled in as they’d be for {ex.name}. Some messages add a little of their own around these words, like a button or a line asking them to confirm. If one goes out without a detail your wording uses, it goes in our wording instead, so it never has a gap. Changes apply to messages from now on.</p>
        </section>)}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, X, Volume2, VolumeX, RotateCcw, HelpCircle, Send, Info, Trash2, MoreVertical, Copy, SlidersHorizontal, AlertTriangle, Check, Sparkles, PackageSearch } from 'lucide-react';
import { useVoiceAssistant } from '../hooks/useVoiceAssistant.js';
import { Button, Card, Modal, Input, Select } from '../components/ui.jsx';
import ConfirmCard from '../components/ConfirmCard.jsx';
import Orb from '../components/Orb.jsx';
import { inr } from '../utils/format.js';

const EXAMPLES = [
  ['Udhaar', ['Ramesh ko 500 rupaye udhaar diya', 'Suresh ne 200 rupaye wapas kar diye', 'Ramesh ka total udhaar kitna hai?', 'Sabse zyada udhaar kis customer ka hai?']],
  ['Sale / Kharcha', ['Aaj 2000 rupaye ki sale hui', 'Aaj 300 rupaye ka kharcha hua', 'Bijli ka bill 1500 rupaye pay kiya', 'Is mahine ka total kharcha batao']],
  ['Stock', ['Cheeni ke 20 packet aaye hain', 'Chawal ke 2 packet bik gaye', 'Cheeni kitni bachi hai?', 'Tel ka stock 10 litre kar do', 'Kaun se products ka stock kam hai?']],
  ['Hisaab', ['Aaj ka hisaab batao', 'Is hafte kitni sale hui?', 'Aaj ka estimated profit kitna hai?', 'Ramesh ka reminder bhejo']],
  ['Control', ['Haan', 'Nahi', 'Nahi, 600 rupaye', 'Undo', 'Dobara bolo', 'Madad']],
];

const orbState = (status) => (status === 'listening' ? 'listening' : status === 'processing' || status === 'executing' ? 'processing' : status === 'error' ? 'error' : 'idle');

export default function Voice() {
  const { t } = useTranslation();
  const v = useVoiceAssistant();
  const { state } = v;
  const [text, setText] = useState(() => sessionStorage.getItem('sarathi.voiceInput') || '');
  const [help, setHelp] = useState(false);
  const [panel, setPanel] = useState(false);
  const endRef = useRef(null);
  useEffect(() => { sessionStorage.setItem('sarathi.voiceInput', text); }, [text]); // typed text survives session-expiry redirects
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [v.history.length, state.awaiting]);

  const listening = state.status === 'listening';
  const busy = ['processing', 'executing'].includes(state.status);
  const send = () => { if (!text.trim()) return; v.submit(text); setText(''); };
  const toggleMic = () => (listening ? v.stopListening() : v.startListening());
  const headline = listening ? t('voice.listening') : busy ? (state.status === 'executing' ? t('voice.executing') : t('voice.processing')) : t('voice.tapToSpeak');
  const statusText = t(`voice.states.${state.status}`) + (state.awaiting?.kind === 'info' ? ' — ' + state.message : '');

  return (
    <div className="max-w-xl mx-auto">
      {/* top bar: back-style pill with mini orb, like the reference */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <Button variant="secondary" className="!w-12 !px-0" aria-label={t('voice.help')} onClick={() => setHelp(true)}><HelpCircle size={20} aria-hidden="true" /></Button>
        <div className="glass-strong rounded-full pl-2 pr-5 py-1.5 flex items-center gap-2"><Orb size={32} /><span className="font-bold text-ink-900">SARATHI Voice</span></div>
        <Button variant="secondary" className="!w-12 !px-0" aria-label="Voice settings" onClick={() => setPanel(true)}><MoreVertical size={20} aria-hidden="true" /></Button>
      </div>

      {!v.supported.recognition && (
        <div role="alert" className="rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 p-3 text-sm mb-3 flex gap-2"><AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />{t('voice.unsupported')}</div>
      )}

      {/* orb stage: goes dark + glowing aqua while listening */}
      <section className={`orb-stage glass-strong text-center px-4 py-6 ${listening ? 'dark' : ''}`} aria-label={t('voice.title')}>
        <h1 className={`text-2xl font-bold ${listening ? 'text-white' : 'text-ink-900'}`}>{headline}</h1>
        <div className="flex justify-center my-5">
          <Orb state={orbState(state.status)} size={210} onClick={toggleMic} disabled={busy || !v.supported.recognition} label={listening ? 'Stop listening' : t('voice.tapToSpeak')} />
        </div>

        <div role="status" aria-live="polite" className="min-h-8">
          <span className={`inline-flex items-center gap-2 rounded-full px-4 py-1 text-sm font-semibold ${listening ? 'bg-white/10 text-cyan-100' : 'bg-white/80 text-ink-800'}`}>
            <span className={`w-2 h-2 rounded-full ${state.status === 'error' ? 'bg-red-500' : state.status === 'completed' ? 'bg-emerald-500' : listening ? 'bg-cyan-300 animate-pulse' : 'bg-brand-500'}`} aria-hidden="true" />
            {t(`voice.states.${state.status}`)}
          </span>
        </div>
        <p className="sr-only">{statusText}</p>

        {/* live + final transcript (editable) */}
        {(listening || state.transcript) && (
          <div className={`mt-4 text-left rounded-2xl p-3 ${listening ? 'bg-white/10' : 'bg-white/80'}`}>
            <p className={`text-xs font-semibold mb-1 ${listening ? 'text-cyan-200' : 'text-slate-500'}`}>{t('voice.transcript')}</p>
            {listening ? <p className="text-lg min-h-7">{state.interim || '…'}</p> : (
              <div className="flex gap-2">
                <Input aria-label={t('voice.editTranscript')} defaultValue={state.transcript} key={state.transcript} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.value.trim() && v.submit(e.currentTarget.value)} />
                <Button variant="secondary" aria-label={t('voice.editTranscript')} onClick={(e) => { const val = e.currentTarget.parentElement.querySelector('input').value; v.submit(val); }}><Send size={18} aria-hidden="true" /></Button>
              </div>
            )}
          </div>
        )}

        {/* control row: mute · mic · cancel */}
        <div className="flex items-center justify-center gap-5 mt-5">
          <button onClick={() => v.setMuted(!v.muted)} aria-pressed={v.muted} aria-label={v.muted ? t('voice.unmute') : t('voice.mute')} className={`w-14 h-14 rounded-full flex items-center justify-center ${listening ? 'bg-white/10 text-white' : 'glass text-ink-800'}`}>{v.muted ? <VolumeX size={22} /> : <Volume2 size={22} />}</button>
          <button data-testid="mic-button" onClick={toggleMic} disabled={busy || !v.supported.recognition} aria-label={listening ? 'Stop listening' : t('voice.tapToSpeak')} className="w-[72px] h-[72px] rounded-full btn-brand text-white flex items-center justify-center disabled:opacity-50"><Mic size={30} aria-hidden="true" /></button>
          <button onClick={() => { v.stopListening(); v.reset(); }} aria-label={t('common.cancel')} className={`w-14 h-14 rounded-full flex items-center justify-center ${listening ? 'bg-white/10 text-white' : 'glass text-ink-800'}`}><X size={22} /></button>
        </div>
      </section>

      {/* quick command cards (like "Voice Clarity Boost" in the reference) */}
      <div className="grid grid-cols-2 gap-3 mt-3">
        {[[Sparkles, 'Aaj ka hisaab', 'Sale, kharcha, profit', 'Aaj ka hisaab batao'], [PackageSearch, 'Kam stock?', 'Kaun sa maal khatam', 'Kaun se products ka stock kam hai']].map(([I, title, sub, cmd]) => (
          <button key={title} disabled={busy} onClick={() => v.submit(cmd)} className="glass rounded-[1.5rem] p-4 text-left min-h-28 flex flex-col justify-between hover:bg-white/90 disabled:opacity-60">
            <span className="w-10 h-10 rounded-full bg-white/90 flex items-center justify-center"><I size={20} className="text-brand-600" aria-hidden="true" /></span>
            <span><span className="block font-bold text-ink-900 leading-snug">{title}</span><span className="block text-xs text-slate-500">{sub}</span></span>
          </button>))}
      </div>

      {/* question to the user (slot filling / choose customer) */}
      {state.awaiting?.kind === 'info' && <Card className="mt-3 !border-amber-300"><p className="text-lg font-semibold text-ink-900">{state.message}</p><p className="text-xs text-slate-500 mt-1">Bol kar ya neeche likh kar jawab dein.</p></Card>}
      {state.awaiting?.kind === 'choice' && (
        <Card className="mt-3 !border-amber-300">
          <p className="font-semibold text-ink-900 mb-2">{state.message}</p>
          <div className="flex flex-wrap gap-2">
            {(state.awaiting.choices || []).map((c) => <Button key={c.id} variant="secondary" onClick={() => v.choose(c)}>{c.name}{c.outstanding != null && Number(c.outstanding) > 0 && <span className="text-xs text-slate-500">({inr(c.outstanding)})</span>}</Button>)}
            {state.awaiting.allowNew && <Button onClick={() => v.choose({ createNew: true })}>{t('voice.createNew')}</Button>}
          </div>
        </Card>
      )}

      {/* confirmation card: nothing is saved until this is confirmed */}
      {state.awaiting?.kind === 'confirm' && state.awaiting.pending && (
        <div className="mt-3">
          {state.error && <div role="alert" className="rounded-2xl bg-red-50 border border-red-300 text-red-800 text-sm p-3 mb-2">{state.error.text}</div>}
          <ConfirmCard pending={state.awaiting.pending} status={state.status} needsTap={state.awaiting.needsTap} errorCode={state.error?.code} onConfirm={v.confirm} onCancel={v.cancel} onEdit={v.edit} />
        </div>
      )}

      {state.status === 'error' && state.error && state.awaiting === null && !v.history.length && <div role="alert" className="mt-3 rounded-2xl bg-red-50 border border-red-300 text-red-800 p-3">{state.error.text}</div>}
      {state.offerText && <p className="mt-3 text-sm font-semibold text-amber-800" role="status">{t('voice.failedTwice')}</p>}

      {/* conversation: pink bubbles for you, glass bubbles for SARATHI */}
      {v.history.length > 0 && (
        <section className="mt-4" aria-label={t('voice.history')}>
          <ul className="space-y-3" aria-live="off">
            {v.history.map((h) => h.role === 'user' ? (
              <li key={h.id} className="flex justify-end"><p className="bubble-user text-white rounded-3xl rounded-br-lg px-4 py-3 max-w-[85%]">{h.text}</p></li>
            ) : (
              <li key={h.id} className="flex items-start gap-2">
                <Orb size={36} className="shrink-0 mt-1" />
                <div className="max-w-[88%]">
                  <p className="glass-strong rounded-3xl rounded-tl-lg px-4 py-3 text-ink-900">{h.text}</p>
                  <div className="flex gap-1 mt-1">
                    <button aria-label={t('common.copy')} className="w-9 h-9 rounded-full glass flex items-center justify-center" onClick={() => navigator.clipboard?.writeText(h.text)}><Copy size={15} /></button>
                    <button aria-label={t('voice.repeat')} className="w-9 h-9 rounded-full glass flex items-center justify-center" onClick={() => v.say(h.text)}><Volume2 size={15} /></button>
                  </div>
                </div>
              </li>))}
          </ul>
          {state.data?.reminder && <ReminderBox r={state.data.reminder} />}
          {Array.isArray(state.data) && state.data.length > 0 && <Card className="mt-2"><ul className="text-sm text-slate-700 list-disc pl-5">{state.data.slice(0, 6).map((r) => <li key={r.id}>{r.name} {r.outstanding != null && `— ${inr(r.outstanding)}`}{r.quantity != null && `— ${r.quantity} ${r.unit}`}</li>)}</ul></Card>}
          <div ref={endRef} />
        </section>
      )}

      {/* offline drafts: never auto-sent */}
      {v.drafts.length > 0 && (
        <Card className="mt-3 !border-amber-300">
          <h2 className="font-semibold text-ink-900 mb-2">{t('voice.drafts')}</h2>
          <ul className="space-y-2">{v.drafts.map((d) => (
            <li key={d.id} className="flex items-center gap-2"><span className="flex-1 text-sm">{d.text}</span>
              <Button size="sm" onClick={() => v.sendDraft(d)}>{t('voice.sendDraft')}</Button>
              <Button size="sm" variant="ghost" aria-label={t('voice.discard')} onClick={() => v.discardDraft(d)}><Trash2 size={16} /></Button></li>
          ))}</ul>
        </Card>
      )}

      {/* text fallback: always available - pill input bar like the reference */}
      <div className="sticky bottom-24 md:bottom-4 mt-4 z-10">
        <div className="glass-strong rounded-full p-1.5 pl-5 flex items-center gap-2">
          <input aria-label={t('voice.typeInstead')} placeholder={t('voice.typePlaceholder')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} maxLength={500} className="flex-1 min-w-0 bg-transparent min-h-11 text-base outline-none placeholder:text-slate-500" />
          <button onClick={toggleMic} disabled={busy || !v.supported.recognition} aria-label={listening ? 'Stop listening' : t('voice.tapToSpeak')} className="w-11 h-11 rounded-full flex items-center justify-center text-ink-800 hover:bg-white disabled:opacity-40"><Mic size={20} /></button>
          <button onClick={send} disabled={!text.trim() || busy} aria-label={t('voice.send')} className="w-12 h-12 rounded-full btn-brand text-white flex items-center justify-center disabled:opacity-50"><Send size={20} /></button>
        </div>
        <p className="text-[11px] text-slate-500 mt-2 px-3 flex gap-1.5"><Info size={12} className="shrink-0 mt-0.5" aria-hidden="true" />{t('voice.notice')}</p>
      </div>

      {/* voice settings sheet */}
      <Modal open={panel} onClose={() => setPanel(false)} title="Voice settings">
        <label className="block mb-3"><span className="text-sm font-semibold text-slate-700">{t('voice.language')}</span>
          <Select value={v.lang} onChange={(e) => v.setLang(e.target.value)}><option value="hi">हिन्दी</option><option value="hinglish">Hinglish</option><option value="en">English</option></Select></label>
        <label className="block mb-3"><span className="text-sm font-semibold text-slate-700">{t('voice.speed')}: {v.rate.toFixed(1)}x</span>
          <input type="range" min="0.5" max="1.5" step="0.1" value={v.rate} onChange={(e) => v.setRate(Number(e.target.value))} className="w-full h-12 accent-brand-600" /></label>
        <label className="flex items-center gap-3 min-h-12 font-semibold"><input type="checkbox" className="w-5 h-5 accent-brand-600" checked={v.handsFree} onChange={(e) => v.setHandsFree(e.target.checked)} />{t('voice.handsFree')}</label>
        {v.handsFree && <p className="text-xs text-slate-500">{t('voice.handsFreeHint')}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          <Button variant="secondary" size="sm" onClick={() => v.setMuted(!v.muted)} aria-pressed={v.muted}>{v.muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}{v.muted ? t('voice.unmute') : t('voice.mute')}</Button>
          <Button variant="secondary" size="sm" onClick={v.repeat}><RotateCcw size={16} aria-hidden="true" />{t('voice.repeat')}</Button>
        </div>
        <p className="text-xs text-slate-500 mt-4 flex gap-2"><SlidersHorizontal size={14} className="shrink-0 mt-0.5" aria-hidden="true" />{t('voice.notice')}</p>
      </Modal>

      <Modal open={help} onClose={() => setHelp(false)} title={t('voice.help')}>
        {EXAMPLES.map(([title, items]) => (
          <div key={title} className="mb-3">
            <h3 className="font-semibold text-brand-700 mb-1">{title}</h3>
            <ul className="space-y-1">{items.map((e) => <li key={e}><button className="text-left text-sm text-ink-900 hover:underline min-h-8" onClick={() => { setText(e); setHelp(false); }}>“{e}”</button></li>)}</ul>
          </div>
        ))}
      </Modal>
    </div>
  );
}

function ReminderBox({ r }) {
  const [copied, setCopied] = useState(false);
  return (
    <Card className="mt-3 text-sm">
      <p className="whitespace-pre-wrap">{r.text}</p>
      <div className="flex gap-2 mt-2">
        <Button size="sm" variant="secondary" onClick={() => { navigator.clipboard?.writeText(r.text); setCopied(true); }}>{copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy'}</Button>
        {r.whatsappLink ? <a className="inline-flex items-center min-h-10 px-4 rounded-full bg-emerald-600 text-white text-sm font-semibold" href={r.whatsappLink} target="_blank" rel="noreferrer">WhatsApp kholein</a> : <span className="text-xs text-slate-500 self-center">Phone number nahi hai</span>}
      </div>
      <p className="text-xs text-slate-500 mt-2">Message apne aap nahi bheja jata.</p>
    </Card>
  );
}

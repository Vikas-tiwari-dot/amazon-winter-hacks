import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, ShieldCheck, Volume2 } from 'lucide-react';
import { Button, Card, Field, Input, Select, Badge } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import Orb from '../components/Orb.jsx';
import { bizApi, voiceApi } from '../services/api.js';
import { speak, speechSupport } from '../utils/speech.js';
import { useToast } from '../context/ToastContext.jsx';

const STEPS = 7;
const SHOP_TYPES = ['Kirana / Grocery', 'Sabzi / Fruit', 'Wholesale', 'Tailor / Service', 'Chemist', 'Other'];

export default function Onboarding() {
  const { business, saveSettings, refreshBusiness } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [f, setF] = useState({ name: business?.name || '', language: 'hinglish', ownerName: business?.ownerName || '', phone: business?.phone || '', shopType: SHOP_TYPES[0], address: '', gstin: '' });
  const [mic, setMic] = useState('unknown');
  const [tryText, setTryText] = useState('');
  const [tryReply, setTryReply] = useState('');
  const [demo, setDemo] = useState('empty');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const welcome = 'Namaste! Main SARATHI hoon. Aap apni dukaan ka hisaab mujhse bolkar manage kar sakte hain.';
  const askMic = async () => {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); setMic('granted'); } catch { setMic('denied'); }
  };
  const tryIt = async () => {
    if (!tryText.trim()) return;
    try {
      const r = await voiceApi.understand({ text: tryText, sessionId: `onboarding-${crypto.randomUUID()}`, language: f.language });
      setTryReply(r.pending ? `Maine samjha: ${r.message}  (Ye sirf try-out hai — kuch save nahi hua.)` : r.message);
      if (r.pending) await voiceApi.cancel(r.pending.id).catch(() => {});
    } catch (e) { setTryReply(e.message); }
  };
  const finish = async () => {
    setBusy(true);
    try {
      await bizApi.update({ name: f.name, ownerName: f.ownerName || null, phone: f.phone || null, shopType: f.shopType, address: f.address || null, gstin: f.gstin || null, language: f.language, onboardingDone: true });
      await saveSettings({ language: f.language, uiLanguage: f.language });
      if (demo === 'demo') await bizApi.loadDemo();
      await refreshBusiness();
      navigate('/', { replace: true });
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <main className="min-h-screen p-4 flex flex-col items-center justify-center">
      <div className="w-full max-w-lg">
        <div className="flex items-center justify-between text-slate-600 text-sm mb-2"><span>Step {step} / {STEPS}</span><button className="underline" onClick={() => navigate('/')}>Baad mein (Skip)</button></div>
        <div className="h-2 rounded-full bg-white/80 mb-4"><div className="h-2 rounded-full bg-brand-500 transition-all" style={{ width: `${(step / STEPS) * 100}%` }} /></div>
        <Card>
          {step === 1 && (<>
            <div className="flex justify-center mb-3"><Orb size={120} /></div>
            <h1 className="text-2xl font-bold text-center text-ink-900">Namaste! Main SARATHI hoon.</h1>
            <p className="text-center text-slate-600 mt-2">Aap apni dukaan ka hisaab mujhse bolkar manage kar sakte hain.</p>
            {speechSupport.synthesis && <div className="text-center mt-3"><Button variant="secondary" onClick={() => speak(welcome, { lang: 'hinglish' })}><Volume2 size={18} aria-hidden="true" />Sunein</Button></div>}
          </>)}
          {step === 2 && <><h1 className="text-xl font-bold text-ink-900 mb-3">Dukaan ka naam</h1><Field label="Shop / business name">{(id) => <Input id={id} value={f.name} onChange={set('name')} autoFocus />}</Field></>}
          {step === 3 && (<><h1 className="text-xl font-bold text-ink-900 mb-3">Aap kis bhasha me baat karna chahenge?</h1>
            <div className="grid gap-2">{[['hi', 'हिन्दी'], ['hinglish', 'Hinglish (Hindi in English letters)'], ['en', 'English']].map(([v, l]) => (
              <button key={v} onClick={() => setF((x) => ({ ...x, language: v }))} aria-pressed={f.language === v} className={`min-h-14 rounded-xl border-2 text-lg font-semibold ${f.language === v ? 'border-brand-600 bg-brand-500/10' : 'border-slate-200'}`}>{l}</button>))}</div></>)}
          {step === 4 && (<><h1 className="text-xl font-bold text-ink-900 mb-3">Business details</h1>
            <Field label="Aapka naam">{(id) => <Input id={id} value={f.ownerName} onChange={set('ownerName')} />}</Field>
            <Field label="Phone">{(id) => <Input id={id} inputMode="tel" value={f.phone} onChange={set('phone')} />}</Field>
            <Field label="Dukaan ka type">{(id) => <Select id={id} value={f.shopType} onChange={set('shopType')}>{SHOP_TYPES.map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
            <Field label="Address (zaroori nahi)">{(id) => <Input id={id} value={f.address} onChange={set('address')} />}</Field>
            <Field label="GSTIN (zaroori nahi)">{(id) => <Input id={id} value={f.gstin} onChange={set('gstin')} />}</Field>
            <p className="text-xs text-slate-500">Currency: ₹ (INR)</p></>)}
          {step === 5 && (<><h1 className="text-xl font-bold text-ink-900 mb-2">Microphone aur 3 example commands</h1>
            <p className="text-sm text-slate-600 flex gap-2 mb-3"><ShieldCheck size={18} className="shrink-0 text-brand-600" aria-hidden="true" />Mic sirf tab chalta hai jab aap button dabate hain. Aapki awaaz save nahi hoti; sirf text samajhne ke liye server ko bheja jata hai.</p>
            <Button variant={mic === 'granted' ? 'secondary' : 'primary'} onClick={askMic}>{mic === 'granted' ? '✓ Mic allowed' : 'Microphone allow karein'}</Button>
            {mic === 'denied' && <p className="text-sm text-red-600 mt-2" role="alert">Permission nahi mili. Aap likh kar bhi command de sakte hain.</p>}
            <ul className="mt-4 space-y-2 text-ink-900 font-semibold">{['“Ramesh ko 500 rupaye udhaar diya”', '“Aaj 2000 rupaye ki sale hui”', '“Aaj ka hisaab batao”'].map((e) => <li key={e} className="rounded-xl bg-slate-100 px-3 py-2">{e}</li>)}</ul></>)}
          {step === 6 && (<><h1 className="text-xl font-bold text-ink-900 mb-2">Pehla command try karein</h1>
            <p className="text-sm text-slate-600 mb-2">Likhein (ya baad me Voice page par bolein): <em>Aaj ki sale kitni hui</em></p>
            <div className="flex gap-2"><Input aria-label="Try a command" value={tryText} onChange={(e) => setTryText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && tryIt()} /><Button onClick={tryIt}>Try</Button></div>
            {tryReply && <p className="mt-3 rounded-xl bg-brand-500/10 border border-brand-500/30 p-3 text-ink-900" role="status">{tryReply}</p>}</>)}
          {step === 7 && (<><h1 className="text-xl font-bold text-ink-900 mb-3">Kaise shuru karna chahenge?</h1>
            <div className="grid gap-2">
              <button onClick={() => setDemo('demo')} aria-pressed={demo === 'demo'} className={`text-left p-4 rounded-xl border-2 ${demo === 'demo' ? 'border-brand-600 bg-brand-500/10' : 'border-slate-200'}`}><span className="font-semibold">Demo data ke saath</span> <Badge tone="amber">Demo data</Badge><br /><span className="text-sm text-slate-600">Ek hafte ka sample hisaab. Settings me ek tap me clear ho jata hai.</span></button>
              <button onClick={() => setDemo('empty')} aria-pressed={demo === 'empty'} className={`text-left p-4 rounded-xl border-2 ${demo === 'empty' ? 'border-brand-600 bg-brand-500/10' : 'border-slate-200'}`}><span className="font-semibold">Khali shuru karein</span><br /><span className="text-sm text-slate-600">Apna asli data daalna shuru karein.</span></button>
            </div></>)}

          <div className="flex justify-between mt-5 gap-2">
            <Button variant="secondary" disabled={step === 1} onClick={() => setStep(step - 1)}>Peeche</Button>
            {step < STEPS ? <Button size="lg" onClick={() => setStep(step + 1)} disabled={step === 2 && !f.name.trim()}>Aage</Button> : <Button size="lg" loading={busy} onClick={finish}>Shuru karein</Button>}
          </div>
        </Card>
      </div>
    </main>
  );
}

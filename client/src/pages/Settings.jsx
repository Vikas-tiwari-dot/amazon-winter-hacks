import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download, Trash2, LogOut, ShieldCheck, RefreshCw, Sparkles } from 'lucide-react';
import { bizApi, authApi, downloadBlob } from '../services/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, ConfirmDialog, ErrorBox, Field, Input, Modal, PageHeader, Select, Textarea } from '../components/ui.jsx';
import { listVoices, speak, speechSupport } from '../utils/speech.js';
import { fmtDateTime } from '../utils/format.js';

const Section = ({ title, children }) => <Card className="mb-4"><h2 className="font-bold text-ink-900 mb-3">{title}</h2>{children}</Card>;

export default function Settings() {
  const { t } = useTranslation();
  const { business, settings, saveSettings, refreshBusiness, logout } = useAuth();
  const toast = useToast();
  const [biz, setBiz] = useState({ name: '', ownerName: '', phone: '', shopType: '', address: '', gstin: '' });
  const [s, setS] = useState(settings);
  const [voices, setVoices] = useState([]);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [newCat, setNewCat] = useState('');
  const [del, setDel] = useState({ open: false, password: '', text: '' });
  const [demoDlg, setDemoDlg] = useState(false);
  const [busy, setBusy] = useState('');
  const { data: cats, reload: reloadCats } = useAsync(() => bizApi.categories(), []);
  const { data: audit, error: auditErr } = useAsync(() => bizApi.audit({ pageSize: 8 }), []);

  useEffect(() => { if (business) setBiz({ name: business.name || '', ownerName: business.ownerName || '', phone: business.phone || '', shopType: business.shopType || '', address: business.address || '', gstin: business.gstin || '' }); }, [business]);
  useEffect(() => setS(settings), [settings]);
  useEffect(() => { const load = () => setVoices(listVoices().filter((v) => /^(hi|en)/i.test(v.lang))); load(); if (speechSupport.synthesis) window.speechSynthesis.onvoiceschanged = load; }, []);

  const run = async (key, fn, ok) => { setBusy(key); try { const r = await fn(); if (ok) toast.success(ok); return r; } catch (e) { toast.error(e.message); return null; } finally { setBusy(''); } };
  const saveBiz = () => run('biz', async () => { await bizApi.update({ name: biz.name, ownerName: biz.ownerName || null, phone: biz.phone || null, shopType: biz.shopType || null, address: biz.address || null, gstin: biz.gstin || null }); await refreshBusiness(); }, 'Profile save ho gaya.');
  const saveSet = () => run('set', () => saveSettings({ ...s, confirmThreshold: Number(s.confirmThreshold), lowStockDefault: Number(s.lowStockDefault), speechRate: Number(s.speechRate) }), 'Settings save ho gayi.');
  const setK = (k) => (e) => setS((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const exportJson = () => run('exp', async () => { const d = await bizApi.exportAll(); downloadBlob(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }), `sarathi-backup-${new Date().toISOString().slice(0, 10)}.json`); }, 'Backup download ho gaya.');

  return (
    <div className="max-w-3xl">
      <PageHeader title={t('settings.title')} />

      {business && !business.onboardingDone && <Card className="mb-4 border-brand-500 flex items-center gap-3"><Sparkles className="text-brand-600" aria-hidden="true" /><p className="flex-1 text-sm">Setup adhoora hai. Yahin se dobara shuru kar sakte hain.</p><Link to="/onboarding"><Button size="sm">Setup poora karein</Button></Link></Card>}

      <Section title="Business profile">
        <Field label="Dukaan ka naam">{(id) => <Input id={id} value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} />}</Field>
        <div className="grid sm:grid-cols-2 gap-x-3">
          <Field label="Malik ka naam">{(id) => <Input id={id} value={biz.ownerName} onChange={(e) => setBiz({ ...biz, ownerName: e.target.value })} />}</Field>
          <Field label="Phone">{(id) => <Input id={id} inputMode="tel" value={biz.phone} onChange={(e) => setBiz({ ...biz, phone: e.target.value })} />}</Field>
          <Field label="Dukaan ka type">{(id) => <Input id={id} value={biz.shopType} onChange={(e) => setBiz({ ...biz, shopType: e.target.value })} />}</Field>
          <Field label="GSTIN">{(id) => <Input id={id} value={biz.gstin} onChange={(e) => setBiz({ ...biz, gstin: e.target.value })} />}</Field>
        </div>
        <Field label="Address">{(id) => <Input id={id} value={biz.address} onChange={(e) => setBiz({ ...biz, address: e.target.value })} />}</Field>
        <Button loading={busy === 'biz'} onClick={saveBiz}>Save profile</Button>
      </Section>

      <Section title="Bhasha aur voice">
        <div className="grid sm:grid-cols-2 gap-x-3">
          <Field label="App ki bhasha (UI)">{(id) => <Select id={id} value={s.uiLanguage} onChange={setK('uiLanguage')}><option value="hinglish">Hinglish</option><option value="hi">हिन्दी</option><option value="en">English</option></Select>}</Field>
          <Field label="Voice reply ki bhasha">{(id) => <Select id={id} value={s.language} onChange={setK('language')}><option value="hinglish">Hinglish</option><option value="hi">हिन्दी</option><option value="en">English</option></Select>}</Field>
          <Field label={`Bolne ki speed: ${Number(s.speechRate).toFixed(1)}x`}>{(id) => <input id={id} type="range" min="0.5" max="1.5" step="0.1" value={s.speechRate} onChange={setK('speechRate')} className="w-full h-12" />}</Field>
          <Field label="Awaaz (voice)">{(id) => <Select id={id} value={s.voiceName || ''} onChange={(e) => setS({ ...s, voiceName: e.target.value || null })}><option value="">Automatic</option>{voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}</Select>}</Field>
        </div>
        <label className="flex items-center gap-3 min-h-12 font-semibold"><input type="checkbox" className="w-5 h-5" checked={s.spokenReplies} onChange={setK('spokenReplies')} />Jawab bol kar sunayein (spoken replies)</label>
        <label className="flex items-center gap-3 min-h-12 font-semibold"><input type="checkbox" className="w-5 h-5" checked={s.handsFree} onChange={setK('handsFree')} />Hands-free mode ki permission (Voice page par alag se chalu karna padta hai)</label>
        {speechSupport.synthesis && <Button variant="ghost" size="sm" onClick={() => speak('Namaste! Main SARATHI hoon.', { lang: s.language, rate: Number(s.speechRate), voiceName: s.voiceName })}>Awaaz suniye</Button>}
        {!speechSupport.recognition && <p className="text-sm text-amber-700 mt-2">Is browser me speech recognition nahi hai; text input use hoga.</p>}
      </Section>

      <Section title="Safety aur stock">
        <div className="grid sm:grid-cols-2 gap-x-3">
          <Field label="Extra confirmation limit (₹)" hint="Isse badi rakam par amount dobara likhna padega">{(id) => <Input id={id} inputMode="decimal" value={s.confirmThreshold} onChange={setK('confirmThreshold')} />}</Field>
          <Field label="Kam stock ki default limit" hint="Naye products ke liye">{(id) => <Input id={id} inputMode="decimal" value={s.lowStockDefault} onChange={setK('lowStockDefault')} />}</Field>
        </div>
        <Field label="WhatsApp reminder template" hint="Placeholders: {name} {amount} {shop}. Khali chhodne par default message use hoga.">{(id) => <Textarea id={id} value={s.reminderTemplate} onChange={setK('reminderTemplate')} />}</Field>
        <Button loading={busy === 'set'} onClick={saveSet}>Save settings</Button>
      </Section>

      <Section title="Expense categories">
        <div className="flex flex-wrap gap-2 mb-3">{cats?.defaults.map((c) => <Badge key={c} tone="slate">{c}</Badge>)}{cats?.custom.map((c) => <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-brand-500/15 text-brand-700 pl-3 pr-1 text-sm font-semibold">{c.name}<button aria-label={`Remove ${c.name}`} className="w-8 h-8 rounded-full hover:bg-brand-500/20" onClick={async () => { await bizApi.delCategory(c.id); reloadCats(); }}>×</button></span>)}</div>
        <div className="flex gap-2"><Input aria-label="Nayi category" placeholder="Nayi category" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><Button variant="secondary" onClick={async () => { if (!newCat.trim()) return; await run('cat', () => bizApi.addCategory(newCat.trim())); setNewCat(''); reloadCats(); }}>Add</Button></div>
      </Section>

      <Section title="Data aur demo">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === 'exp'} onClick={exportJson}><Download size={16} aria-hidden="true" />Backup (JSON)</Button>
          <Button variant="secondary" loading={busy === 'demo-load'} onClick={async () => { await run('demo-load', bizApi.loadDemo, 'Demo data load ho gaya.'); }}><RefreshCw size={16} aria-hidden="true" />Demo data load karein</Button>
          <Button variant="secondary" onClick={() => setDemoDlg(true)}>Demo data clear karein</Button>
        </div>
        <p className="text-xs text-slate-500 mt-2">Demo data par “Demo data” badge lagta hai. Clear karne par sirf demo records hatate hain.</p>
      </Section>

      <Section title="Password">
        <div className="grid sm:grid-cols-2 gap-x-3">
          <Field label="Purana password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />}</Field>
          <Field label="Naya password">{(id) => <Input id={id} type="password" autoComplete="new-password" minLength={8} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />}</Field>
        </div>
        <Button variant="secondary" loading={busy === 'pw'} disabled={pw.newPassword.length < 8 || !pw.currentPassword} onClick={async () => { const r = await run('pw', () => authApi.change(pw), 'Password badal gaya. Dobara login karein.'); if (r) { setDel({ open: false, password: '', text: '' }); toast.success('Account delete ke liye mark ho gaya. Safety page par cancel kar sakte hain.'); await refreshBusiness(); } }}>Password badlein</Button>
      </Section>

      <Section title="Activity log (audit)">
        <ErrorBox error={auditErr} />
        {audit?.items.length ? <ul className="divide-y divide-white/70 text-sm">{audit.items.map((a) => <li key={a.id} className="py-2 flex justify-between gap-2"><span><b>{a.action}</b> {a.entity} <Badge tone={a.source === 'VOICE' ? 'teal' : 'slate'}>{a.source}</Badge></span><span className="text-slate-500">{fmtDateTime(a.createdAt)}</span></li>)}</ul> : <p className="text-sm text-slate-500">Abhi koi activity nahi.</p>}
      </Section>

      <Section title="Privacy, About aur Help">
        <div className="text-sm text-slate-700 space-y-2">
          <p className="flex gap-2"><ShieldCheck size={18} className="text-brand-600 shrink-0" aria-hidden="true" /><span><b>Groq ko kya bheja jata hai:</b> sirf aapke bole/likhe command ka text (jaise “Ramesh ko 500 rupaye udhaar diya”) aur usse nikle numbers/dates ke hints. Aapki awaaz record ya save nahi hoti. Customer list, balance ya poora database Groq ko nahi bheja jata. Aapka Groq API key sirf server par rehta hai.</span></p>
          <p>Browser ka speech recognition aapke browser ki company (jaise Google/Apple) ki service use kar sakta hai; uski privacy policy alag hai.</p>
          <p><b>SARATHI Voice</b> v1.0 · Bolo, aur hisaab ho jaye. Profit hamesha <i>estimated</i> hota hai (recorded sale − recorded kharcha).</p>
          <p>Madad: Voice page par “Example commands” dekhein, ya bolein “Madad”.</p>
        </div>
      </Section>

      <Card className="border-red-300">
        <h2 className="font-bold text-red-700 mb-2">Khatre wala zone</h2>
        <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={logout}><LogOut size={16} aria-hidden="true" />Logout</Button><Button variant="danger" onClick={() => setDel({ open: true, password: '', text: '' })}><Trash2 size={16} aria-hidden="true" />Account delete karein</Button></div>
      </Card>

      <ConfirmDialog open={demoDlg} danger title="Demo data clear karein?" body="Sirf demo records hatenge. Aapka asli data safe rahega." confirmLabel="Clear" onConfirm={async () => { await run('demo', bizApi.clearDemo, 'Demo data clear ho gaya.'); setDemoDlg(false); }} onClose={() => setDemoDlg(false)} />
      <Modal open={del.open} onClose={() => setDel({ ...del, open: false })} title="Account delete ke liye mark karein" footer={<><Button variant="secondary" onClick={() => setDel({ ...del, open: false })}>Cancel</Button><Button variant="danger" disabled={del.text !== 'DELETE' || !del.password} loading={busy === 'del'} onClick={async () => { const r = await run('del', () => bizApi.deleteAccount({ password: del.password, confirmText: 'DELETE' })); if (r) logout(); }}>Hamesha ke liye delete</Button></>}>
        <p className="text-sm text-red-700 mb-3">Turant saari entries band ho jayengi. Aapka koi data abhi delete nahi hota: grace period (Safety page par dikhega) mein aap password se ise cancel kar sakte hain. Pehle Backup (JSON) download kar lein.</p>
        <Field label='Confirm karne ke liye "DELETE" likhein'>{(id) => <Input id={id} value={del.text} onChange={(e) => setDel({ ...del, text: e.target.value })} />}</Field>
        <Field label="Password">{(id) => <Input id={id} type="password" value={del.password} onChange={(e) => setDel({ ...del, password: e.target.value })} />}</Field>
      </Modal>
    </div>
  );
}

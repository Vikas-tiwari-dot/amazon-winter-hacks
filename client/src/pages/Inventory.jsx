import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search, Boxes, PackagePlus, PackageMinus, History, Pencil, Archive, Trash2, AlertTriangle } from 'lucide-react';
import { invApi } from '../services/api.js';
import { useAsync, useDebounced } from '../hooks/useAsync.js';
import { useToast } from '../context/ToastContext.jsx';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, Field, Input, Modal, PageHeader, Select, SkeletonList, DemoBadge } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { inr, qty, fmtDateTime, istYmd, ymdToIso } from '../utils/format.js';

function ProductForm({ open, product, onClose, onSaved }) {
  const toast = useToast();
  const { settings } = useAuth();
  const blank = { name: '', aliases: '', unit: 'kg', quantity: '0', purchasePrice: '', sellingPrice: '', lowStockThreshold: String(settings.lowStockDefault), category: '', barcode: '' };
  const [f, setF] = useState(blank);
  const [prev, setPrev] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (open && prev !== (product?.id ?? 'new')) {
    setPrev(product?.id ?? 'new');
    setF(product ? { name: product.name, aliases: product.aliases.join(', '), unit: product.unit, quantity: '0', purchasePrice: product.purchasePrice ?? '', sellingPrice: product.sellingPrice ?? '', lowStockThreshold: String(Number(product.lowStockThreshold)), category: product.category || '', barcode: product.barcode || '' } : blank);
    setErr('');
  }
  if (!open && prev !== null) setPrev(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const num = (v) => (v === '' ? null : Number(v));
  const submit = async () => {
    setBusy(true); setErr('');
    const body = { name: f.name, aliases: f.aliases.split(',').map((s) => s.trim()).filter(Boolean), unit: f.unit, purchasePrice: num(f.purchasePrice), sellingPrice: num(f.sellingPrice), lowStockThreshold: Number(f.lowStockThreshold || 0), category: f.category || null, barcode: f.barcode || null };
    try { if (product) await invApi.update(product.id, body); else await invApi.create({ ...body, quantity: Number(f.quantity || 0) }); toast.success('Product save ho gaya.'); onSaved(); onClose(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={product ? 'Product badlein' : 'Naya product'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.name.trim()} onClick={submit}>Save</Button></>}>
      <Field label="Naam">{(id) => <Input id={id} value={f.name} onChange={set('name')} autoFocus />}</Field>
      <Field label="Dusre naam (Hindi / English)" hint="Comma se alag karein: sugar, चीनी — voice me kaam aate hain">{(id) => <Input id={id} value={f.aliases} onChange={set('aliases')} />}</Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Unit">{(id) => <Select id={id} value={f.unit} onChange={set('unit')}>{['kg', 'g', 'litre', 'packet', 'piece', 'dozen', 'bori', 'peti', 'bottle'].map((u) => <option key={u}>{u}</option>)}</Select>}</Field>
        {!product && <Field label="Shuruaati quantity">{(id) => <Input id={id} inputMode="decimal" value={f.quantity} onChange={set('quantity')} />}</Field>}
        <Field label="Kharid bhaav ₹">{(id) => <Input id={id} inputMode="decimal" value={f.purchasePrice} onChange={set('purchasePrice')} />}</Field>
        <Field label="Bechne ka bhaav ₹">{(id) => <Input id={id} inputMode="decimal" value={f.sellingPrice} onChange={set('sellingPrice')} />}</Field>
        <Field label="Kam stock limit">{(id) => <Input id={id} inputMode="decimal" value={f.lowStockThreshold} onChange={set('lowStockThreshold')} />}</Field>
        <Field label="Category">{(id) => <Input id={id} value={f.category} onChange={set('category')} />}</Field>
      </div>
      <Field label="Barcode (zaroori nahi)">{(id) => <Input id={id} value={f.barcode} onChange={set('barcode')} />}</Field>
      {product && <p className="text-xs text-slate-500">Quantity badalne ke liye “Stock in / out” use karein (history bani rehti hai).</p>}
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

function MoveModal({ open, product, mode, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ quantity: '', reason: '', note: '', allowNegative: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const type = mode === 'in' ? 'IN' : mode === 'out' ? 'OUT' : 'ADJUST';
  const reasons = { in: ['purchase', 'return'], out: ['sale', 'damage', 'return'], adjust: ['correction'] }[mode] || [];
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      await invApi.move({ productId: product.id, type, quantity: type === 'ADJUST' ? undefined : Number(f.quantity), newQuantity: type === 'ADJUST' ? Number(f.quantity) : undefined, reason: f.reason || reasons[0], note: f.note || undefined, allowNegative: f.allowNegative || undefined });
      toast.success('Stock update ho gaya.'); onSaved(); onClose(); setF({ quantity: '', reason: '', note: '', allowNegative: false });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={`${product?.name}: ${mode === 'in' ? 'Stock in' : mode === 'out' ? 'Stock out' : 'Stock set (adjustment)'}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={f.quantity === ''} onClick={submit}>Confirm</Button></>}>
      <p className="text-sm text-slate-600 mb-2">Abhi stock: <b>{qty(product?.quantity)} {product?.unit}</b></p>
      <Field label={mode === 'adjust' ? `Naya stock (${product?.unit})` : `Quantity (${product?.unit})`}>{(id) => <Input id={id} inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} autoFocus />}</Field>
      <Field label="Wajah">{(id) => <Select id={id} value={f.reason || reasons[0]} onChange={(e) => setF({ ...f, reason: e.target.value })}>{reasons.map((r) => <option key={r}>{r}</option>)}</Select>}</Field>
      <Field label="Note">{(id) => <Input id={id} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />}</Field>
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}

function HistoryModal({ product, onClose }) {
  const { data, loading } = useAsync(() => (product ? invApi.movements(product.id, { pageSize: 50 }) : Promise.resolve(null)), [product?.id]);
  return (
    <Modal open={!!product} onClose={onClose} title={`${product?.name}: stock history`}>
      {loading && <SkeletonList n={3} />}
      {data && (data.items.length === 0 ? <p className="text-slate-500">Koi movement nahi.</p> : <ul className="divide-y divide-white/70">{data.items.map((m) => (
        <li key={m.id} className="py-2 flex justify-between gap-2 text-sm"><span><b className={Number(m.quantity) >= 0 ? 'text-emerald-600' : 'text-red-600'}>{Number(m.quantity) >= 0 ? '+' : ''}{qty(m.quantity)}</b> {m.reason}{m.status !== 'EXECUTED' && <Badge tone="amber">{m.status}</Badge>}<br /><span className="text-xs text-slate-500">{fmtDateTime(m.date)} · {m.source}</span></span><span className="text-slate-600">→ {qty(m.balanceAfter)}</span></li>))}</ul>)}
    </Modal>
  );
}

export default function Inventory() {
  const { t } = useTranslation();
  const toast = useToast();
  const [q, setQ] = useState({ search: '', filter: '', sort: 'name' });
  const search = useDebounced(q.search);
  const { data, error, loading, reload } = useAsync(() => invApi.list({ search, filter: q.filter, sort: q.sort }), [search, q.filter, q.sort]);
  const [form, setForm] = useState({ open: false, product: null });
  const [move, setMove] = useState({ product: null, mode: 'in' });
  const [hist, setHist] = useState(null);
  const [del, setDel] = useState(null);
  const lowCount = data?.filter((p) => p.low).length ?? 0;
  const archive = async (p) => { try { await invApi.update(p.id, { archived: true }); toast.success('Archive ho gaya.'); reload(); } catch (e) { toast.error(e.message); } };
  const remove = async () => { try { await invApi.remove(del.id); toast.success('Delete ho gaya.'); reload(); } catch (e) { toast.error(e.message); } setDel(null); };
  return (
    <div>
      <PageHeader title={t('nav.inventory')} actions={<Button size="lg" onClick={() => setForm({ open: true, product: null })}><Plus size={20} aria-hidden="true" />Naya product</Button>} />
      {lowCount > 0 && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 text-red-800 p-3 mb-3 flex items-center gap-2 text-sm font-semibold"><AlertTriangle size={18} aria-hidden="true" />{lowCount} products ka stock kam hai: {data.filter((p) => p.low).map((p) => p.name).join(', ')}</div>}
      <Card className="mb-3"><div className="grid sm:grid-cols-4 gap-2">
        <div className="relative sm:col-span-2"><Search size={16} className="absolute left-3 top-4 text-slate-400" aria-hidden="true" /><Input aria-label="Search" placeholder="Naam / Hindi-English naam" className="pl-9" value={q.search} onChange={(e) => setQ({ ...q, search: e.target.value })} /></div>
        <Select aria-label="Filter" value={q.filter} onChange={(e) => setQ({ ...q, filter: e.target.value })}><option value="">Sab</option><option value="low">Kam stock</option></Select>
        <Select aria-label="Sort" value={q.sort} onChange={(e) => setQ({ ...q, sort: e.target.value })}><option value="name">Naam</option><option value="quantity">Kam se zyada</option><option value="recent">Haal ka</option></Select>
      </div></Card>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <SkeletonList /> : data && (data.length === 0 ? <Card><EmptyState icon={Boxes} title="Koi product nahi" body="“Cheeni ke 20 packet aaye hain” bolein." action={<Button onClick={() => setForm({ open: true, product: null })}>Product jodein</Button>} /></Card> : (
        <div className="grid md:grid-cols-2 gap-3">{data.map((p) => (
          <Card key={p.id} className={p.low ? 'border-red-300' : ''}>
            <div className="flex items-start justify-between gap-2">
              <div><p className="font-bold text-ink-900">{p.name} {p.isDemo && <DemoBadge />}</p><p className="text-xs text-slate-500">{p.aliases.join(' · ')}</p></div>
              <div className="text-right"><p className={`text-xl font-bold ${p.low ? 'text-red-600' : 'text-ink-900'}`}>{qty(p.quantity)} <span className="text-sm font-semibold">{p.unit}</span></p>{p.low && <Badge tone="red">Kam stock</Badge>}</div>
            </div>
            <p className="text-xs text-slate-500 mt-1">Limit {qty(p.lowStockThreshold)} · {p.sellingPrice ? `Bhaav ${inr(p.sellingPrice)}` : 'Bhaav set nahi'}{p.purchasePrice ? ` · Kharid ${inr(p.purchasePrice)}` : ''}</p>
            <div className="flex flex-wrap gap-1 mt-3">
              <Button size="sm" onClick={() => setMove({ product: p, mode: 'in' })}><PackagePlus size={16} aria-hidden="true" />In</Button>
              <Button size="sm" variant="secondary" onClick={() => setMove({ product: p, mode: 'out' })}><PackageMinus size={16} aria-hidden="true" />Out</Button>
              <Button size="sm" variant="secondary" onClick={() => setMove({ product: p, mode: 'adjust' })}>Set</Button>
              <Button size="sm" variant="ghost" aria-label="History" onClick={() => setHist(p)}><History size={16} /></Button>
              <Button size="sm" variant="ghost" aria-label="Edit" onClick={() => setForm({ open: true, product: p })}><Pencil size={16} /></Button>
              <Button size="sm" variant="ghost" aria-label="Archive" onClick={() => archive(p)}><Archive size={16} /></Button>
              <Button size="sm" variant="ghost" aria-label="Delete" onClick={() => setDel(p)}><Trash2 size={16} className="text-red-600" /></Button>
            </div>
          </Card>))}</div>
      ))}
      <ProductForm open={form.open} product={form.product} onClose={() => setForm({ open: false, product: null })} onSaved={reload} />
      <MoveModal open={!!move.product} product={move.product} mode={move.mode} onClose={() => setMove({ product: null, mode: 'in' })} onSaved={reload} />
      <HistoryModal product={hist} onClose={() => setHist(null)} />
      <ConfirmDialog open={!!del} danger title="Product delete karein?" body={del && `${del.name} delete karein? Agar stock/sale history hai to delete nahi hoga — tab Archive karein.`} confirmLabel="Delete" onConfirm={remove} onClose={() => setDel(null)} />
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Orb from '../components/Orb.jsx';
import { Button, Card, Field, Input } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { authApi } from '../services/api.js';

function Shell({ title, children, footer }) {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-4">
      <Orb size={132} />
      <h1 className="text-3xl font-bold text-ink-900 mt-4">SARATHI <span className="text-brand-500">Voice</span></h1>
      <p className="text-slate-600 mb-5">Bolo, aur hisaab ho jaye.</p>
      <Card className="w-full max-w-md !bg-white/75">
        <h2 className="text-xl font-bold text-ink-900 mb-3">{title}</h2>
        {children}
      </Card>
      <div className="mt-4 text-sm text-slate-600">{footer}</div>
    </main>
  );
}
const useForm = (init) => { const [f, setF] = useState(init); return [f, (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value })), setF]; };
const afterLogin = (navigate) => { const to = sessionStorage.getItem('sarathi.returnTo') || '/'; sessionStorage.removeItem('sarathi.returnTo'); navigate(to === '/login' ? '/' : to, { replace: true }); };

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [f, on] = useForm({ email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await login(f); afterLogin(navigate); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return (
    <Shell title="Login" footer={<><Link className="underline" to="/register">Naya account banayein</Link> · <Link className="underline" to="/forgot-password">Password bhool gaye?</Link></>}>
      {params.get('expired') && <p role="alert" className="rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm p-3 mb-3">Session expire ho gaya. Dobara login karein — aapka likha hua draft safe hai.</p>}
      <form onSubmit={submit}>
        <Field label="Email">{(id) => <Input id={id} type="email" autoComplete="email" required value={f.email} onChange={on('email')} />}</Field>
        <Field label="Password">{(id) => <Input id={id} type="password" autoComplete="current-password" required value={f.password} onChange={on('password')} />}</Field>
        {err && <p className="text-sm text-red-600 mb-2" role="alert">{err}</p>}
        <Button size="lg" className="w-full" type="submit" loading={busy}>Login</Button>
      </form>
    </Shell>
  );
}

export function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [f, on] = useForm({ shopName: '', name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => { e.preventDefault(); setBusy(true); setErr(''); try { await register(f); navigate('/onboarding', { replace: true }); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  return (
    <Shell title="Naya account" footer={<>Pehle se account hai? <Link className="underline" to="/login">Login</Link></>}>
      <form onSubmit={submit}>
        <Field label="Dukaan ka naam">{(id) => <Input id={id} required value={f.shopName} onChange={on('shopName')} />}</Field>
        <Field label="Aapka naam">{(id) => <Input id={id} required autoComplete="name" value={f.name} onChange={on('name')} />}</Field>
        <Field label="Email">{(id) => <Input id={id} type="email" autoComplete="email" required value={f.email} onChange={on('email')} />}</Field>
        <Field label="Password" hint="Kam se kam 8 characters">{(id) => <Input id={id} type="password" autoComplete="new-password" minLength={8} required value={f.password} onChange={on('password')} />}</Field>
        {err && <p className="text-sm text-red-600 mb-2" role="alert">{err}</p>}
        <Button size="lg" className="w-full" type="submit" loading={busy}>Account banayein</Button>
      </form>
    </Shell>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState(1);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const navigate = useNavigate();
  const ask = async (e) => { e.preventDefault(); setErr(''); try { const r = await authApi.forgot(email); setMsg(r.message); if (r.devToken) setToken(r.devToken); setStep(2); } catch (x) { setErr(x.message); } };
  const reset = async (e) => { e.preventDefault(); setErr(''); try { await authApi.reset({ token, password }); navigate('/login'); } catch (x) { setErr(x.message); } };
  return (
    <Shell title="Password reset" footer={<Link className="underline" to="/login">Login par wapas</Link>}>
      {step === 1 ? (
        <form onSubmit={ask}>
          <Field label="Email">{(id) => <Input id={id} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          {err && <p className="text-sm text-red-600 mb-2" role="alert">{err}</p>}
          <Button size="lg" className="w-full" type="submit">Reset link bhejein</Button>
        </form>
      ) : (
        <form onSubmit={reset}>
          <p className="text-sm text-slate-600 mb-3">{msg} (Email provider abhi jura nahi hai: development me token apne aap bhara gaya hai.)</p>
          <Field label="Reset token">{(id) => <Input id={id} required value={token} onChange={(e) => setToken(e.target.value)} />}</Field>
          <Field label="Naya password">{(id) => <Input id={id} type="password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          {err && <p className="text-sm text-red-600 mb-2" role="alert">{err}</p>}
          <Button size="lg" className="w-full" type="submit">Password badlein</Button>
        </form>
      )}
    </Shell>
  );
}

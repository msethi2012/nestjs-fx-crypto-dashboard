import { useEffect, useState, type FormEvent } from 'react';
import { api, errorText, getToken, setToken } from './api';
import { views } from './modules/registry';
import type { ModuleInfo, Session, User } from './types';

function AuthScreen({ onLogin, message }: { onLogin: (s: Session) => void; message: string }) {
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [demo, setDemo] = useState<{ enabled: boolean; email?: string; password?: string }>({ enabled: false });
  const [error, setError] = useState(message);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api<{ enabled: boolean; email?: string; password?: string }>('/api/auth/demo')
      .then((d) => { if (active) setDemo(d); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<Session>(register ? '/api/auth/register' : '/api/auth/login', 'POST',
        register ? { name, email, password } : { email, password });
      onLogin(result);
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  return <div className="auth-layout">
    <div className="auth-intro">
      <div className="brand"><span className="brand-icon">⇄</span> Meridian</div>
      <div>
        <span className="eyebrow">CURRENCIES & DIGITAL ASSETS</span>
        <h1>A clearer view<br />of moving markets.</h1>
        <p>Compare currencies, follow cryptocurrency trends and ask questions grounded in market data.</p>
        <div className="auth-features"><span>01 &nbsp; Currency exchange</span><span>02 &nbsp; Crypto markets</span><span>03 &nbsp; AI analysis</span></div>
      </div>
      <p className="small">Market data from Frankfurter and Coinbase Exchange.</p>
    </div>
    <div className="auth-main">
      <div className="auth-card">
        <h2>{register ? 'Create your account' : 'Welcome back'}</h2>
        <p className="muted">{register ? 'Save your own watchlists and market insights.' : 'Sign in to your market dashboard.'}</p>
        {error && <div className="error" role="alert">{error}</div>}
        <form className="form" onSubmit={submit}>
          {register && <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" /></label>}
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={register ? 8 : 1} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} /></label>
          <button className="primary" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
        </form>
        {!register && demo.enabled && <button className="secondary full" onClick={() => { setEmail(demo.email ?? ''); setPassword(demo.password ?? ''); }}>Use demo account</button>}
        <p className="auth-switch">{register ? 'Already have an account?' : 'New to Meridian?'}{' '}
          <button className="link" onClick={() => { setRegister(!register); setError(''); }}>{register ? 'Sign in instead' : 'Create an account'}</button>
        </p>
      </div>
    </div>
  </div>;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(Boolean(getToken()));
  const [modules, setModules] = useState<ModuleInfo[]>([]);
  const [active, setActive] = useState(() => window.location.hash.slice(1));
  const [error, setError] = useState('');
  const [sessionMessage, setSessionMessage] = useState('');

  useEffect(() => {
    const expired = () => {
      setToken(null);
      setUser(null);
      setModules([]);
      setSessionMessage('Your session has expired. Please sign in again.');
    };
    const hash = () => setActive(window.location.hash.slice(1));
    window.addEventListener('session-expired', expired);
    window.addEventListener('hashchange', hash);
    if (getToken()) {
      api<{ user: User }>('/api/auth/me')
        .then((d) => setUser(d.user))
        .catch(() => setToken(null))
        .finally(() => setChecking(false));
    }
    return () => {
      window.removeEventListener('session-expired', expired);
      window.removeEventListener('hashchange', hash);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let live = true;
    api<{ modules: ModuleInfo[] }>('/api/modules')
      .then((d) => { if (live) setModules(d.modules); })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [user]);

  if (checking) return <div className="loading">Restoring your session…</div>;
  if (!user) return <AuthScreen message={sessionMessage} onLogin={(s) => { setToken(s.token); setUser(s.user); setSessionMessage(''); }} />;

  const current = modules.find((m) => m.id === active) ?? modules[0];
  const View = current ? views.find((v) => v.id === current.id)?.component : undefined;

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-icon">⇄</span> Meridian</div>
      <div className="nav-label">WORKSPACE</div>
      <nav aria-label="Dashboard modules">
        {modules.map((m) => <a key={m.id} href={'#' + m.id} className={current?.id === m.id ? 'nav active' : 'nav'} aria-current={current?.id === m.id ? 'page' : undefined} onClick={() => setActive(m.id)}>
          <span aria-hidden="true">{m.id === 'fx' ? '⇄' : '◈'}</span>{m.title}
        </a>)}
      </nav>
      <div className="sidebar-note">Insights are informational and are not financial advice.</div>
      <div className="account">
        <div className="account-details"><strong>{user.name}</strong><span>{user.email}</span></div>
        <button className="signout" onClick={() => { setToken(null); setUser(null); setModules([]); setError(''); }}>Sign out</button>
      </div>
    </aside>
    <main className="content">
      {error && <div className="error" role="alert">{error}</div>}
      {View && current ? <View key={current.id} info={current} /> : modules.length > 0
        ? <p>No dashboard view is registered for this module.</p>
        : !error && <p className="muted">Loading your workspace…</p>}
      <footer>Meridian · Currency and digital asset analytics</footer>
    </main>
  </div>;
}

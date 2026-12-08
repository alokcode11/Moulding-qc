import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from './AuthProvider.jsx';
export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try { await login(email, password); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main className="login-layout">
    <section className="brand-panel"><span className="brand">PG / QUALITY SYSTEMS</span><div><p className="eyebrow">Moulding operations</p><h1>Quality at every<br/>production stage.</h1><p>Inspection records · Standards · Approvals</p></div><small>Internal quality control workspace</small></section>
    <section className="login-panel"><form onSubmit={submit} className="login-form"><p className="eyebrow">Secure workspace</p><h2>Welcome back</h2><p className="muted">Sign in with your company account.</p>
    <label>Work email<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="name@pg.example"/></label>
    <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button disabled={busy}>{busy?'Signing in…':'Sign in'}</button>
    <div className="links"><Link to="/signup">Request access</Link><Link to="/forgot-password">Forgot password?</Link></div></form></section>
  </main>;
}

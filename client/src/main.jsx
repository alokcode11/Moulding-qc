import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link, useLocation } from 'react-router-dom';
import { AuthProvider, ProtectedRoute, useAuth } from './AuthProvider.jsx';
import Login from './Login.jsx';
import { api } from './api.js';
import { workspaces } from './roles.js';
import './style.css';

function AccountForm({ mode }) {
  const { restore } = useAuth();
  const { hash } = useLocation();
  const code = new URLSearchParams(hash.slice(1)).get(mode === 'activate' ? 'activate' : 'reset') || '';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';
  const password = mode === 'activate' || mode === 'reset-password';
  const [passwordMinimum, setPasswordMinimum] = useState(6);
  useEffect(() => { if (password) api('/auth/options').then(options => setPasswordMinimum(options.passwordMinimum ?? 15)).catch(() => {}); }, [password]);
  const title = { signup: 'Request access', activate: 'Activate account', 'forgot-password': 'Recover password', 'reset-password': 'Reset password' }[mode];
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError(''); setMessage('');
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api('/auth/' + mode, { method: 'POST', body });
      setMessage(password ? 'Password saved. Return to sign in.' : 'Request received. Check your email or local backend terminal for the link.');
      if (password) await restore();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <main className="status"><form className="login-form" onSubmit={submit}><h2>{title}</h2>
    {signup && <><label>Full name<input name="name" required/></label><label>Plant code<input name="plantId" required placeholder="PGTL"/></label><label>Role<select name="role" required>{Object.entries(workspaces).filter(([r])=>!['superadmin','technical-owner'].includes(r)).map(([r,w])=><option value={r} key={r}>{w.title}</option>)}</select></label></>}
    {password ? <><label>Verification code<input name="code" defaultValue={code} required/></label><label>New password<input name="password" type="password" minLength={passwordMinimum} maxLength={128} autoComplete="new-password" required/></label></> : <label>Work email<input name="email" type="email" required/></label>}
    {error && <p role="alert" className="error">{error}</p>}{message && <p role="status">{message}</p>}
    <button disabled={busy}>{busy?'Please wait…':title}</button><Link to="/login">Back to sign in</Link></form></main>;
}
function AdminPanel() {
  const [requests,setRequests] = useState([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function load() { setError(''); try { setRequests(await api('/access/requests')); } catch(err) { setError(err.message); } }
  useEffect(()=>{void load()},[]);
  async function decide(row, decision) {
    setBusy(true); setError('');
    try { await api('/access/requests/'+encodeURIComponent(row._id), { method:'PATCH',body:{decision,version:row.version} }); await load(); }
    catch(err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className="panel"><h2>Pending access requests</h2>{error && <p role="alert" className="error">{error}</p>}
    <button onClick={load} disabled={busy}>Refresh</button>{requests.length===0 && !error && <p>No pending requests.</p>}
    {requests.map(r=><article key={r._id}><strong>{r.name || r.email}</strong><p>{r.email} · {r.role} · {r.plants.join(', ')}</p><div className="links"><button disabled={busy} onClick={()=>decide(r,'approve')}>Approve</button><button disabled={busy} onClick={()=>decide(r,'reject')}>Reject</button></div></article>)}</section>;
}
function Workspace({ role }) {
  const { member, logout } = useAuth();
  const [error,setError] = useState('');
  return <main className="workspace"><header><b>PG / MOULDING QC</b><button onClick={()=>logout().catch(e=>setError(e.message))}>Sign out</button></header><section><p className="eyebrow">{member.role}</p><h1>{workspaces[role].title}</h1><p>Welcome, {member.name} · Plants: {member.plants.join(', ')}</p>{error && <p role="alert">{error}</p>}{role==='superadmin' ? <AdminPanel/> : <div className="panel">Your role is authenticated. Additional workspace features will be connected in a later update.</div>}</section></main>;
}
function AccessStatus() {
  const { member, logout, restore } = useAuth();
  if (!member || (member.status==='active' && Object.hasOwn(workspaces,member.role))) return null;
  return <main className="status"><h2>Access unavailable</h2><p>Account status: {member.status}. Contact your administrator if access is required.</p><button onClick={restore}>Refresh status</button><button onClick={()=>logout().catch(e=>alert(e.message))}>Sign out</button></main>;
}
function App() {
  return <BrowserRouter><AuthProvider><Routes>
    <Route path="/login" element={<Login/>}/>
    {['signup','activate','forgot-password','reset-password'].map(mode=><Route key={mode} path={'/'+mode} element={<AccountForm key={mode} mode={mode}/>}/>)}
    <Route path="/access-status" element={<AccessStatus/>}/>
    {Object.entries(workspaces).map(([role,w])=><Route key={role} path={w.path} element={<ProtectedRoute role={role}><Workspace role={role}/></ProtectedRoute>}/>)}
    <Route path="*" element={null}/>
  </Routes></AuthProvider></BrowserRouter>;
}
createRoot(document.getElementById('root')).render(<App/>);

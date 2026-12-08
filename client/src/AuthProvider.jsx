import React, { createContext, useContext, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from './api.js';
import { destination } from './roles.js';

const AuthContext = createContext(null);
const publicPaths = new Set(['/login', '/signup', '/activate', '/forgot-password', '/reset-password']);

export function AuthProvider({ children }) {
  const [member, setMember] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const { pathname, hash } = useLocation();
  async function restore() {
    setReady(false);
    setError('');
    try { setMember((await api('/auth/session')).member); }
    catch (err) { setError(err.message); }
    finally { setReady(true); }
  }
  useEffect(() => { void restore(); }, []);
  useEffect(() => {
    if (!ready || error) return;
    // Existing backend emails use fragment tokens; keep them out of HTTP URLs.
    if (pathname === '/' && /^#(?:activate|reset)=/.test(hash)) {
      navigate({ pathname: hash.startsWith('#activate=') ? '/activate' : '/reset-password', hash }, { replace: true });
      return;
    }
    const target = destination(member);
    // Activation and reset links remain accessible to signed-in users.
    if (pathname === '/activate' || pathname === '/reset-password') return;
    if (!member && publicPaths.has(pathname)) return;
    if (pathname !== target) navigate(target, { replace: true });
  }, [member, ready, error, pathname, hash, navigate]);

  async function login(email, password) {
    const result = await api('/auth/login', { method: 'POST', body: { email, password } });
    setMember(result.member);
    navigate(destination(result.member), { replace: true });
  }
  async function logout() {
    await api('/auth/logout', { method: 'POST', body: {} });
    setMember(null);
    navigate('/login', { replace: true });
  }
  if (!ready) return <main className="status">Checking your session…</main>;
  if (error) return <main className="status"><p role="alert">{error}</p><button onClick={restore}>Retry</button></main>;
  return <AuthContext.Provider value={{ member, login, logout, restore }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider is required.');
  return value;
}
export function ProtectedRoute({ role, children }) {
  const { member } = useAuth();
  return member?.status === 'active' && member.role === role ? children : null;
}

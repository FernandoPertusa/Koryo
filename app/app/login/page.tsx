'use client';
import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';

type View = 'login' | 'forgot' | 'forgot-sent';

function LoginContent() {
  const { login, user, loading } = useAuth();
  const containerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleMouseMove = (e: MouseEvent) => {
      // Skip if cursor is over the white card
      const card = cardRef.current;
      if (card) {
        const rect = card.getBoundingClientRect();
        if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) return;
      }
      const mouseX = (e.clientX / window.innerWidth) * 100;
      const mouseY = (e.clientY / window.innerHeight) * 100;
      const particle = document.createElement('div');
      const size = Math.random() * 4 + 2;
      Object.assign(particle.style, {
        position: 'absolute', borderRadius: '50%', pointerEvents: 'none',
        width: `${size}px`, height: `${size}px`,
        left: `${mouseX}%`, top: `${mouseY}%`,
        opacity: '0.6', background: 'rgba(255,255,255,0.8)',
      });
      container.appendChild(particle);
      setTimeout(() => {
        Object.assign(particle.style, {
          transition: 'all 2s ease-out',
          left: `${mouseX + (Math.random() * 10 - 5)}%`,
          top: `${mouseY + (Math.random() * 10 - 5)}%`,
          opacity: '0',
        });
        setTimeout(() => particle.remove(), 2000);
      }, 10);
    };
    window.addEventListener('mousemove', handleMouseMove);
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, []);
  const router = useRouter();
  const searchParams = useSearchParams();
  const installedTeam = searchParams.get('installed') === '1' ? (searchParams.get('team') || 'Your workspace') : null;
  const oauthError = searchParams.get('error');
  const workspaceParam = searchParams.get('workspace');
  const [workspaceName, setWorkspaceName] = useState<string | null>(null);
  const [workspaceNotFound, setWorkspaceNotFound] = useState(false);
  const [view, setView] = useState<View>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [redirectTo, setRedirectTo] = useState('/');

  // Resolve workspace name from ?workspace= param
  useEffect(() => {
    if (!workspaceParam) return;
    api.get(`/api/workspace/info?id=${encodeURIComponent(workspaceParam)}`)
      .then(r => setWorkspaceName(r.data.team_name))
      .catch(() => setWorkspaceNotFound(true));
  }, [workspaceParam]);

  useEffect(() => {
    if (!loading && user) router.replace(redirectTo);
  }, [user, loading, router, redirectTo]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim()) { setError('Please enter your email address.'); setShaking(true); setTimeout(() => setShaking(false), 800); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Please enter a valid email address.'); setShaking(true); setTimeout(() => setShaking(false), 800); return; }
    if (!password) { setError('Please enter your password.'); setShaking(true); setTimeout(() => setShaking(false), 800); return; }
    setSubmitting(true);
    try {
      await login(email.trim(), password, workspaceParam || undefined);
      router.replace(redirectTo);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Login failed');
      setShaking(true);
      setTimeout(() => setShaking(false), 800);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.post('/api/auth/forgot-password', { email: forgotEmail.trim() });
      setView('forgot-sent');
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return null;

  const Logo = () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '32px', justifyContent: 'center' }}>
      <div style={{ width: '40px', height: '40px', backgroundColor: '#111827', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg width="26" height="26" viewBox="0 0 36 36" fill="none">
          <polyline points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18" stroke="#818CF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
          <circle cx="34" cy="18" r="2" fill="#4F46E5"/>
        </svg>
      </div>
      <div>
        <div style={{ fontSize: '1.2rem', fontWeight: 700, color: '#818CF8', letterSpacing: '-0.3px' }}>koryo</div>
        <div style={{ fontSize: '0.65rem', color: '#9CA3AF', letterSpacing: '0.1em', textTransform: 'uppercase' }}>Employee Experience</div>
      </div>
    </div>
  );

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '10px 14px', borderRadius: '10px',
    border: '1.5px solid #E5E7EB', fontSize: '0.875rem',
    outline: 'none', boxSizing: 'border-box', color: '#111827',
    transition: 'border-color 0.2s', fontFamily: 'var(--font-sora), Arial, sans-serif',
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
      {/* Animated background */}
      <div className="login-background">
        {Array.from({ length: 11 }).map((_, i) => <span key={i} />)}
      </div>
      {/* Particles container */}
      <div ref={containerRef} style={{ position: 'fixed', top: 0, left: 0, width: '100%', height: '100%', zIndex: 9999, pointerEvents: 'none' }} />
      <div ref={cardRef} className={shaking ? 'card-shake' : ''} style={{
        background: '#d0d0d9', borderRadius: '20px', padding: '48px 40px',
        width: '100%', maxWidth: '400px', boxShadow: '0 8px 60px rgba(0,0,0,0.4)',
        position: 'relative', zIndex: 1,
      }}>
        <Logo />

        {/* Workspace context badge */}
        {workspaceParam && !workspaceNotFound && (
          <div style={{
            background: 'rgba(79,70,229,0.10)', border: '1px solid rgba(79,70,229,0.25)',
            borderRadius: '10px', padding: '10px 14px', marginBottom: '20px',
            display: 'flex', alignItems: 'center', gap: '8px',
          }}>
            <div style={{ width: '28px', height: '28px', background: '#111827', borderRadius: '7px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg width="16" height="16" viewBox="0 0 36 36" fill="none">
                <polyline points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18" stroke="#818CF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                <circle cx="34" cy="18" r="2" fill="#4F46E5"/>
              </svg>
            </div>
            <div>
              <p style={{ fontSize: '0.72rem', color: '#6366F1', fontWeight: 700, margin: 0, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Signing into</p>
              <p style={{ fontSize: '0.88rem', color: '#3730A3', fontWeight: 700, margin: 0 }}>
                {workspaceName || '...'}
              </p>
            </div>
          </div>
        )}

        {/* Workspace not found error */}
        {workspaceNotFound && (
          <div style={{ background: 'rgba(220,38,38,0.08)', border: '1px solid rgba(220,38,38,0.25)', borderRadius: '10px', padding: '11px 14px', marginBottom: '20px', textAlign: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: '#991B1B', fontWeight: 500 }}>
              Workspace not found. Check your link or contact your administrator.
            </span>
          </div>
        )}

        {/* OAuth success banner */}
        {installedTeam && (
          <div style={{ background: 'rgba(79,70,229,0.12)', border: '1px solid rgba(79,70,229,0.3)', borderRadius: '10px', padding: '11px 14px', marginBottom: '20px', textAlign: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: '#3730A3', fontWeight: 600 }}>
              Koryo installed for {installedTeam}! Sign in to get started.
            </span>
          </div>
        )}

        {/* OAuth error banner */}
        {oauthError && (
          <div style={{ background: 'rgba(220,38,38,0.08)', border: '1px solid rgba(220,38,38,0.25)', borderRadius: '10px', padding: '11px 14px', marginBottom: '20px', textAlign: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: '#991B1B', fontWeight: 500 }}>
              Slack installation failed. Please try again.
            </span>
          </div>
        )}

        {/* LOGIN */}
        {view === 'login' && (
          <>
            <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#111827', marginBottom: '6px', textAlign: 'center' }}>Sign in</h1>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', textAlign: 'center', marginBottom: '28px' }}>
              {workspaceName ? `Use your ${workspaceName} credentials` : 'Use your work email and password'}
            </p>
            <form onSubmit={handleLogin} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '5px' }}>Email</label>
                <input type="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="you@company.com"
                  style={inputStyle}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')} />
              </div>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                  <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151' }}>Password</label>
                  <button type="button" onClick={() => { setError(''); setForgotEmail(email); setView('forgot'); }}
                    style={{ fontSize: '0.72rem', color: '#818CF8', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                    Forgot password?
                  </button>
                </div>
                <div style={{ position: 'relative' }}>
                  <input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} required placeholder="••••••••"
                    style={{ ...inputStyle, paddingRight: '42px' }}
                    onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                    onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')} />
                  <button type="button" onClick={() => setShowPassword(v => !v)}
                    style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#9CA3AF', padding: '2px', display: 'flex', alignItems: 'center' }}>
                    {showPassword ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                        <line x1="1" y1="1" x2="23" y2="23"/>
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                        <circle cx="12" cy="12" r="3"/>
                      </svg>
                    )}
                  </button>
                </div>
              </div>
              {error && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(109,40,217,0.10)', border: '1px solid rgba(109,40,217,0.25)', borderRadius: '10px', padding: '11px 14px' }}>
                  <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: '#6D28D9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  </div>
                  <span style={{ fontSize: '0.8rem', color: '#3B0764', fontWeight: 500, fontFamily: 'var(--font-sora), Arial, sans-serif' }}>{error}</span>
                </div>
              )}
              <button type="submit" disabled={submitting}
                style={{ marginTop: '6px', padding: '12px', borderRadius: '10px', border: 'none', background: submitting ? '#C7D2FE' : '#4F46E5', color: 'white', fontSize: '0.875rem', fontWeight: 600, cursor: submitting ? 'not-allowed' : 'pointer', transition: 'background 0.2s', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                {submitting ? 'Signing in...' : 'Sign in'}
              </button>
            </form>
          </>
        )}

        {/* FORGOT PASSWORD */}
        {view === 'forgot' && (
          <>
            <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#111827', marginBottom: '6px', textAlign: 'center' }}>Reset password</h1>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', textAlign: 'center', marginBottom: '28px' }}>
              Enter your email and we'll send you a reset link.
            </p>
            <form onSubmit={handleForgot} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '5px' }}>Email</label>
                <input type="email" value={forgotEmail} onChange={e => setForgotEmail(e.target.value)} required placeholder="you@company.com"
                  style={inputStyle}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')} />
              </div>
              {error && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(109,40,217,0.10)', border: '1px solid rgba(109,40,217,0.25)', borderRadius: '10px', padding: '11px 14px' }}>
                  <div style={{ width: '20px', height: '20px', borderRadius: '50%', background: '#6D28D9', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  </div>
                  <span style={{ fontSize: '0.8rem', color: '#3B0764', fontWeight: 500, fontFamily: 'var(--font-sora), Arial, sans-serif' }}>{error}</span>
                </div>
              )}
              <button type="submit" disabled={submitting}
                style={{ marginTop: '6px', padding: '12px', borderRadius: '10px', border: 'none', background: submitting ? '#C7D2FE' : '#4F46E5', color: 'white', fontSize: '0.875rem', fontWeight: 600, cursor: submitting ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                {submitting ? 'Sending...' : 'Send reset link'}
              </button>
              <button type="button" onClick={() => { setError(''); setView('login'); }}
                style={{ padding: '10px', borderRadius: '10px', border: '1.5px solid #E5E7EB', background: 'white', fontSize: '0.85rem', cursor: 'pointer', color: '#6B7280', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                Back to sign in
              </button>
            </form>
          </>
        )}

        {/* FORGOT SENT */}
        {view === 'forgot-sent' && (
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '16px' }}>📬</div>
            <h1 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>Check your inbox</h1>
            <p style={{ fontSize: '0.82rem', color: '#6B7280', lineHeight: 1.6, marginBottom: '28px' }}>
              If <strong>{forgotEmail}</strong> exists in Koryo, you'll receive a reset link shortly. The link expires in 30 minutes.
            </p>
            <button onClick={() => { setError(''); setView('login'); }}
              style={{ width: '100%', padding: '12px', borderRadius: '10px', border: 'none', background: '#4F46E5', color: 'white', fontSize: '0.875rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
              Back to sign in
            </button>
          </div>
        )}
        {/* Temp super admin link — only shown without workspace context */}
        {!workspaceParam && (
          <div style={{ marginTop: '20px', textAlign: 'center' }}>
            <button
              type="button"
              onClick={() => setRedirectTo('/super-admin')}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '5px',
                fontSize: '0.7rem', background: 'none', border: 'none', cursor: 'pointer',
                color: redirectTo === '/super-admin' ? '#7C3AED' : '#6B7280',
                fontFamily: 'var(--font-sora), Arial, sans-serif',
                opacity: redirectTo === '/super-admin' ? 1 : 0.6,
                transition: 'all 0.15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.opacity = '1')}
              onMouseLeave={e => { if (redirectTo !== '/super-admin') e.currentTarget.style.opacity = '0.6'; }}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              </svg>
              {redirectTo === '/super-admin' ? 'Sign in → Super admin' : 'Super admin'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginContent />
    </Suspense>
  );
}

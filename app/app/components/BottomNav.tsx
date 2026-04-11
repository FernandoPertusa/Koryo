'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';

const PATTERNS = [
  { id: 'none',         label: 'None' },
  { id: 'radial-lines', label: 'Radial' },
  { id: 'dots',         label: 'Dots' },
  { id: 'diagonal',     label: 'Lines' },
  { id: 'grid',         label: 'Grid' },
];

export default function BottomNav() {
  const path = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  const [sheetOpen, setSheetOpen]   = useState(false);
  const [dark, setDark]             = useState(false);
  const [patternId, setPatternId]   = useState('none');
  const [showPwModal, setShowPwModal] = useState(false);
  const [showPwFields, setShowPwFields] = useState(false);
  const [pwForm, setPwForm]         = useState({ current: '', next: '', confirm: '' });
  const [pwError, setPwError]       = useState('');
  const [pwSuccess, setPwSuccess]   = useState(false);
  const [pwLoading, setPwLoading]   = useState(false);

  // Sync with localStorage (same keys as Sidebar so desktop/mobile share settings)
  useEffect(() => {
    setPatternId(localStorage.getItem('koryo-pattern') || 'radial-lines');
    setDark(localStorage.getItem('koryo-dark') === 'true');
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-pattern', patternId);
    localStorage.setItem('koryo-pattern', patternId);
    const main = document.getElementById('main-content') as HTMLElement;
    if (main) {
      main.style.background = '';
      main.style.backgroundColor = '';
      main.style.backgroundImage = '';
      main.style.backgroundSize = '';
    }
  }, [patternId]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    localStorage.setItem('koryo-dark', String(dark));
    const main = document.getElementById('main-content') as HTMLElement;
    if (main) {
      main.style.background = '';
      main.style.backgroundColor = '';
      main.style.backgroundImage = '';
      main.style.backgroundSize = '';
    }
  }, [dark]);

  const allLinks = [
    {
      href: '/users', label: 'Users', roles: ['hr_admin'],
      icon: (active: boolean) => (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
          stroke={active ? '#818CF8' : '#6B7280'} strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
          <circle cx="9" cy="7" r="4"/>
          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
          <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
      ),
    },
    {
      href: '/surveys', label: 'Surveys', roles: ['hr_admin', 'polls_creator'],
      icon: (active: boolean) => (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
          stroke={active ? '#818CF8' : '#6B7280'} strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
        </svg>
      ),
    },
    {
      href: '/results', label: 'Results', roles: ['hr_admin', 'polls_creator'],
      icon: (active: boolean) => (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
          stroke={active ? '#818CF8' : '#6B7280'} strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="20" x2="18" y2="10"/>
          <line x1="12" y1="20" x2="12" y2="4"/>
          <line x1="6" y1="20" x2="6" y2="14"/>
        </svg>
      ),
    },
  ];

  const links = allLinks.filter(l => !user || l.roles.includes(user.app_role));

  const handleChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    if (pwForm.next !== pwForm.confirm) { setPwError('Passwords do not match'); return; }
    if (pwForm.next.length < 6) { setPwError('At least 6 characters required'); return; }
    setPwLoading(true);
    try {
      await api.put('/api/auth/password', { current_password: pwForm.current, new_password: pwForm.next });
      setPwSuccess(true);
      setPwForm({ current: '', next: '', confirm: '' });
      setTimeout(() => { setPwSuccess(false); setShowPwModal(false); }, 1800);
    } catch (err: any) {
      setPwError(err?.response?.data?.error || 'Something went wrong');
    } finally {
      setPwLoading(false);
    }
  };

  const bgColor = dark ? '#0F172A' : '#111827';
  const borderColor = dark ? '#1E293B' : '#1F2937';
  const textMuted = '#9CA3AF';

  return (
    <>
      {/* ── Bottom bar ── */}
      <nav
        className="bottom-nav-mobile"
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 40,
          background: bgColor,
          borderTop: `1px solid ${borderColor}`,
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          alignItems: 'stretch',
          justifyContent: 'space-around',
        }}
      >
        {links.map(l => {
          const active = path.startsWith(l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '10px 0',
                textDecoration: 'none',
                color: active ? '#818CF8' : textMuted,
                fontSize: '10px',
                fontWeight: active ? 600 : 400,
                transition: 'color 0.15s',
                position: 'relative',
              }}
            >
              {/* Active indicator pill at top */}
              {active && (
                <span style={{
                  position: 'absolute',
                  top: 0,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: '32px',
                  height: '3px',
                  background: '#818CF8',
                  borderRadius: '0 0 3px 3px',
                }} />
              )}
              {l.icon(active)}
              {l.label}
            </Link>
          );
        })}

        {/* Settings tab */}
        <button
          onClick={() => setSheetOpen(true)}
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '3px',
            padding: '10px 0',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: sheetOpen ? '#818CF8' : textMuted,
            fontSize: '10px',
            fontWeight: sheetOpen ? 600 : 400,
            fontFamily: 'var(--font-sora), Arial, sans-serif',
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
            stroke={sheetOpen ? '#818CF8' : '#6B7280'} strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07M8.46 8.46a5 5 0 0 0 0 7.07"/>
          </svg>
          Settings
        </button>
      </nav>

      {/* ── Settings sheet ── */}
      {sheetOpen && (
        <>
          <div className="bottom-sheet-backdrop" onClick={() => setSheetOpen(false)} />
          <div
            className="bottom-sheet"
            style={{ background: bgColor, maxHeight: '82vh', overflowY: 'auto' }}
          >
            {/* Handle bar */}
            <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0 4px' }}>
              <div style={{ width: '36px', height: '4px', borderRadius: '2px', background: '#374151' }} />
            </div>

            <div style={{ padding: '16px 20px 32px' }}>

              {/* User info */}
              {user && (
                <div style={{
                  background: dark ? '#1E293B' : '#1F2937',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  marginBottom: '20px',
                }}>
                  <p style={{ fontSize: '0.875rem', fontWeight: 600, color: '#E5E7EB', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {user.name}
                  </p>
                  <p style={{ fontSize: '0.75rem', color: textMuted, margin: '2px 0 12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {user.email}
                  </p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={() => { setSheetOpen(false); setShowPwModal(true); }}
                      style={{
                        flex: 1,
                        padding: '8px',
                        borderRadius: '8px',
                        border: '1px solid #374151',
                        background: 'transparent',
                        color: '#A5B4FC',
                        fontSize: '0.78rem',
                        cursor: 'pointer',
                        fontFamily: 'var(--font-sora), Arial, sans-serif',
                      }}
                    >
                      Change password
                    </button>
                    <button
                      onClick={() => { logout(); router.push('/login'); }}
                      style={{
                        flex: 1,
                        padding: '8px',
                        borderRadius: '8px',
                        border: '1px solid #374151',
                        background: 'transparent',
                        color: '#F87171',
                        fontSize: '0.78rem',
                        cursor: 'pointer',
                        fontFamily: 'var(--font-sora), Arial, sans-serif',
                      }}
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              )}

              {/* Dark mode */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '20px',
                padding: '14px 16px',
                background: dark ? '#1E293B' : '#1F2937',
                borderRadius: '12px',
              }}>
                <span style={{ fontSize: '0.875rem', color: '#E5E7EB', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {dark ? '🌙' : '☀️'}
                  <span>{dark ? 'Dark mode' : 'Light mode'}</span>
                </span>
                <label style={{ position: 'relative', display: 'inline-block', width: '44px', height: '24px', flexShrink: 0 }}>
                  <input type="checkbox" checked={dark} onChange={() => setDark(d => !d)} style={{ opacity: 0, width: 0, height: 0, position: 'absolute' }} />
                  <span style={{ position: 'absolute', cursor: 'pointer', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: dark ? '#4F46E5' : '#374151', borderRadius: '24px', transition: '0.3s' }}>
                    <span style={{ position: 'absolute', height: '18px', width: '18px', left: dark ? '23px' : '3px', bottom: '3px', backgroundColor: 'white', borderRadius: '50%', transition: '0.3s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                  </span>
                </label>
              </div>

              {/* Background patterns */}
              <p style={{ fontSize: '0.7rem', color: textMuted, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '10px' }}>
                Background
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px', marginBottom: '8px' }}>
                {PATTERNS.map(p => (
                  <button
                    key={p.id}
                    onClick={() => setPatternId(p.id)}
                    style={{
                      height: '44px',
                      borderRadius: '8px',
                      border: patternId === p.id ? '2px solid #818CF8' : '1px solid #374151',
                      background: dark ? '#1E293B' : '#1F2937',
                      color: patternId === p.id ? '#818CF8' : textMuted,
                      fontSize: '0.65rem',
                      fontWeight: patternId === p.id ? 700 : 400,
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                      fontFamily: 'var(--font-sora), Arial, sans-serif',
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Change password modal ── */}
      {showPwModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' }}>
          <div style={{ background: 'white', borderRadius: '16px', padding: '28px 24px', width: '100%', maxWidth: '380px', boxShadow: '0 8px 40px rgba(0,0,0,0.2)' }}>
            <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#111827', marginBottom: '4px' }}>Change password</h2>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: '16px' }}>Enter your current password and choose a new one.</p>

            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
              <button type="button" onClick={() => setShowPwFields(v => !v)}
                style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', color: showPwFields ? '#4F46E5' : '#9CA3AF', fontSize: '0.75rem', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  {showPwFields
                    ? <><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></>
                    : <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></>
                  }
                </svg>
                {showPwFields ? 'Hide' : 'Show passwords'}
              </button>
            </div>

            <form onSubmit={handleChangePw} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {(['current', 'next', 'confirm'] as const).map(field => (
                <div key={field}>
                  <label style={{ fontSize: '0.72rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '4px' }}>
                    {field === 'current' ? 'Current password' : field === 'next' ? 'New password' : 'Confirm new password'}
                  </label>
                  <input
                    type={showPwFields ? 'text' : 'password'}
                    value={pwForm[field]}
                    onChange={e => setPwForm(f => ({ ...f, [field]: e.target.value }))}
                    required
                    placeholder="••••••••"
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: '1.5px solid #E5E7EB', fontSize: '0.85rem', outline: 'none', boxSizing: 'border-box', color: '#111827', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
                    onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                    onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')}
                  />
                </div>
              ))}

              {pwError && <p style={{ fontSize: '0.78rem', color: '#DC2626', background: '#FEF2F2', padding: '8px 12px', borderRadius: '8px', border: '1px solid #FECACA' }}>{pwError}</p>}
              {pwSuccess && <p style={{ fontSize: '0.78rem', color: '#16A34A', background: '#F0FDF4', padding: '8px 12px', borderRadius: '8px', border: '1px solid #BBF7D0' }}>Password updated!</p>}

              <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                <button type="button" onClick={() => setShowPwModal(false)}
                  style={{ flex: 1, padding: '10px', borderRadius: '8px', border: '1.5px solid #E5E7EB', background: 'white', fontSize: '0.85rem', cursor: 'pointer', color: '#374151', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                  Cancel
                </button>
                <button type="submit" disabled={pwLoading}
                  style={{ flex: 1, padding: '10px', borderRadius: '8px', border: 'none', background: pwLoading ? '#C7D2FE' : '#4F46E5', color: 'white', fontSize: '0.85rem', fontWeight: 600, cursor: pwLoading ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                  {pwLoading ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

  'use client';
  import Link from 'next/link';
  import { usePathname, useRouter } from 'next/navigation';
  import { useState, useEffect } from 'react';
  import { useAuth } from '../context/AuthContext';
  import api from '../lib/api';

  const PATTERNS = [
    { id: 'none', label: 'None', light: { background: 'transparent' }, dark: { background: 'transparent' } },
    {
      id: 'radial-lines', label: 'Radial',
      light: { backgroundColor: '#eeecfb', backgroundImage: 'repeating-radial-gradient(circle at 0 0, transparent 0, #eeecfb 10px), repeating-linear-gradient(#4F46E522, #4F46E5)' },
      dark: { backgroundColor: '#0F172A', backgroundImage: 'repeating-radial-gradient(circle at 0 0, transparent 0, #0F172A 10px), repeating-linear-gradient(#4F46E560, #4F46E580)' },
    },
    {
      id: 'dots', label: 'Dots',
      light: { backgroundColor: '#eeecfb', backgroundImage: 'radial-gradient(#4F46E5 0.5px, #eeecfb 0.5px)', backgroundSize: '10px 10px' },
      dark: { backgroundColor: '#0F172A', backgroundImage: 'radial-gradient(#4F46E599 0.5px, #0F172A 0.5px)', backgroundSize: '10px 10px' },
    },
    {
      id: 'diagonal', label: 'Lines',
      light: { backgroundColor: '#eeecfb', backgroundSize: '10px 10px', backgroundImage: 'repeating-linear-gradient(45deg, #4F46E5 0, #4F46E5 1px, #eeecfb 0, #eeecfb 50%)' },
      dark: { backgroundColor: '#0F172A', backgroundSize: '10px 10px', backgroundImage: 'repeating-linear-gradient(45deg, #4F46E580 0, #4F46E580 1px, #0F172A 0, #0F172A 50%)' },
    },
    {
      id: 'grid', label: 'Grid',
      light: { backgroundColor: '#eeecfb', background: 'radial-gradient(circle, transparent 20%, #eeecfb 20%, #eeecfb 80%, transparent 80%, transparent), radial-gradient(circle, transparent 20%, #eeecfb 20%, #eeecfb 80%, transparent 80%, transparent) 25px 25px, linear-gradient(#4F46E5 2px, transparent 2px) 0 -1px, linear-gradient(90deg, #4F46E5 2px, #eeecfb 2px) -1px 0', backgroundSize: '50px 50px, 50px 50px, 25px 25px, 25px 25px' },
      dark: { backgroundColor: '#0F172A', background: 'radial-gradient(circle, transparent 20%, #0F172A 20%, #0F172A 80%, transparent 80%, transparent), radial-gradient(circle, transparent 20%, #0F172A 20%, #0F172A 80%, transparent 80%, transparent) 25px 25px, linear-gradient(#4F46E580 2px, transparent 2px) 0 -1px, linear-gradient(90deg, #4F46E580 2px, #0F172A 2px) -1px 0', backgroundSize: '50px 50px, 50px 50px, 25px 25px, 25px 25px' },
    },
  ];

  const WAVE_B64 = 'PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz4KPHN2ZyB2ZXJzaW9uPSIxLjEiIGlkPSJMYXllcl8xIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB4PSIwcHgiIHk9IjBweCIgd2lkdGg9IjM5MHB4IiBoZWlnaHQ9IjUwcHgiIHZpZXdCb3g9IjAgMCAzOTAgNTAiIGVuYWJsZS1iYWNrZ3JvdW5kPSJuZXcgMCAwIDM5MCA1MCIgeG1sOnNwYWNlPSJwcmVzZXJ2ZSI+CjxwYXRoIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRGNDZFNSIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1taXRlcmxpbWl0PSIxMCIgZD0iTTAsNDcuNTg1YzAsMCw5Ny41LDAsMTMwLDAKCWMxMy43NSwwLDI4Ljc0LTM4Ljc3OCw0Ni4xNjgtMTkuNDE2QzE5Mi42NjksNDYuNSwyNDMuNjAzLDQ3LjU4NSwyNjAsNDcuNTg1YzMxLjgyMSwwLDEzMCwwLDEzMCwwIi8+Cjwvc3ZnPgo=';
  export default function Sidebar() {
    const path = usePathname();
    const router = useRouter();
    const { user, logout } = useAuth();
    const [dark, setDark] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [patternId, setPatternId] = useState('none');
    const [showChangePw, setShowChangePw] = useState(false);
    const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });
    const [pwError, setPwError] = useState('');
    const [pwSuccess, setPwSuccess] = useState(false);
    const [pwLoading, setPwLoading] = useState(false);
    const [showPwFields, setShowPwFields] = useState(false);

    useEffect(() => {
      const savedPattern = localStorage.getItem('koryo-pattern') || 'radial-lines';
      const savedDark = localStorage.getItem('koryo-dark') === 'true';
      setPatternId(savedPattern);
      setDark(savedDark);
    }, []);

    useEffect(() => {
      document.documentElement.setAttribute('data-pattern', patternId);
      localStorage.setItem('koryo-pattern', patternId);
      const main = document.getElementById('main-content') as HTMLElement;
      if (main) { main.style.background = ''; main.style.backgroundColor = ''; main.style.backgroundImage = ''; main.style.backgroundSize = ''; }
    }, [patternId]);

    useEffect(() => {
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      localStorage.setItem('koryo-dark', String(dark));
      const main = document.getElementById('main-content') as HTMLElement;
      if (main) { main.style.background = ''; main.style.backgroundColor = ''; main.style.backgroundImage = ''; main.style.backgroundSize = ''; }
    }, [dark]);

    const allLinks = [
      {
        href: '/users', label: 'Users', roles: ['hr_admin'],
        icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
      },
      {
        href: '/surveys', label: 'Surveys', roles: ['hr_admin', 'polls_creator'],
        icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
      },
      {
        href: '/results', label: 'Results', roles: ['hr_admin', 'polls_creator'],
        icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
      },
    ];
    const links = allLinks.filter(l => !user || l.roles.includes(user.app_role));

    const settingsIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M8.46 8.46a5 5 0 0 0 0 7.07"/></svg>;

    const handleChangePw = async (e: React.FormEvent) => {
      e.preventDefault();
      setPwError('');
      if (pwForm.next !== pwForm.confirm) { setPwError('Passwords do not match'); return; }
      if (pwForm.next.length < 6) { setPwError('Password must be at least 6 characters'); return; }
      setPwLoading(true);
      try {
        await api.put('/api/auth/password', { current_password: pwForm.current, new_password: pwForm.next });
        setPwSuccess(true);
        setPwForm({ current: '', next: '', confirm: '' });
        setTimeout(() => { setPwSuccess(false); setShowChangePw(false); }, 1800);
      } catch (err: any) {
        setPwError(err?.response?.data?.error || 'Something went wrong');
      } finally {
        setPwLoading(false);
      }
    };

    const socialButtons = [
      {
        href: 'https://www.linkedin.com/in/fernando-pertusa-cort%C3%A9s/', color: '#0077b5',
        icon: <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg>
      },
      {
        href: 'mailto:fernandopertusa@gmail.com', color: '#EA4335',
        icon: <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z"/></svg>
      },
      {
        href: 'https://slack-apps-marketplace.vercel.app/', color: '#4A154B',
        icon: <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312zM18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312zM15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"/></svg>
      },
    ];

    return (
      <aside className="sidebar-desktop" style={{ width: '220px', minHeight: '100vh', backgroundColor: dark ? '#0F172A' : '#111827', color: 'white', flexDirection: 'column', padding: '2rem 1rem', flexShrink: 0, position: 'relative' }}>
        <div style={{ marginBottom: '2.5rem' }}>
          <div id="tour-logo" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <svg width="32" height="32" viewBox="0 0 36 36" fill="none">
              <polyline points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18" stroke="#818CF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              <circle cx="34" cy="18" r="2" fill="#4F46E5"/>
            </svg>
            <span style={{ fontSize: '1.25rem', fontWeight: 700, color: '#818CF8', letterSpacing: '-0.3px' }}>koryo</span>
          </div>
          <p style={{ fontSize: '0.75rem', color: '#9CA3AF', marginTop: '6px', marginLeft: '42px' }}>Employee Experience</p>
        </div>

        <nav style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
          <style>{`
            .nav-link { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 8px; font-size: 0.875rem; text-decoration: none; color: #9CA3AF; width: 100%; height: 40px; background-repeat: repeat-x; background-position: 0 100%; background-size: 390px 50px; transition: background-position-x 0.9s linear, color 0.45s; }
            .nav-link:hover { color: #4F46E5; background-image: url("data:image/svg+xml;base64,${WAVE_B64}"); animation: navline 1s; }
            .nav-link.active { color: #818CF8; font-weight: 600; }
            button.nav-link { font-family: var(--font-sora), Arial, sans-serif; background-repeat: repeat-x; background-position: 0 100%; background-size: 390px 50px; }
            button.nav-link:hover { color: #4F46E5; background-image: url("data:image/svg+xml;base64,${WAVE_B64}"); animation: navline 1s; }
            @keyframes navline { 0% { background-position-x: 390px; } }
          `}</style>

          {links.map(l => (
            <Link key={l.href} href={l.href} data-tour={l.href.slice(1)} className={`nav-link${path.startsWith(l.href) ? ' active' : ''}`}>
              {l.icon}
              {l.label}
            </Link>
          ))}

          <button onClick={() => setShowSettings(!showSettings)} data-tour="settings" className="nav-link" style={{ border: 'none', cursor: 'pointer', textAlign: 'left' }}>
            {settingsIcon}
            Settings
          </button>

          {showSettings && (
            <div style={{ background: '#1F2937', borderRadius: '10px', padding: '12px', marginTop: '4px', border: '1px solid #374151' }}>
              <p style={{ fontSize: '0.7rem', color: '#9CA3AF', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Background</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                {PATTERNS.map(p => (
                  <button key={p.id} onClick={() => { setPatternId(p.id); setShowSettings(false); }}
                    style={{ height: '36px', borderRadius: '6px', border: patternId === p.id ? '2px solid #4F46E5' : '1px solid #374151', cursor: 'pointer', fontSize: '0.7rem', color: patternId === p.id ? '#818CF8' : '#9CA3AF', background: p.id === 'none' ? '#111827' : (() => { const s = p.light as any; return s.background || s.backgroundColor || '#111827'; })(), fontWeight: patternId === p.id ? 600 : 400, transition: 'all 0.2s' }}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </nav>

        <div style={{ marginTop: 'auto', paddingTop: '1.5rem' }}>
          {/* Logged-in user */}
          {user && (
            <div style={{ marginBottom: '12px', padding: '10px 12px', background: '#1F2937', borderRadius: '10px' }}>
              <p style={{ fontSize: '0.75rem', fontWeight: 600, color: '#E5E7EB', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.name}</p>
              <p style={{ fontSize: '0.65rem', color: '#9CA3AF', margin: '2px 0 8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.email}</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <button
                  onClick={() => { setPwError(''); setPwSuccess(false); setShowPwFields(false); setShowChangePw(true); }}
                  style={{ fontSize: '0.7rem', color: '#A5B4FC', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
                >
                  Change password
                </button>
                <button
                  onClick={() => { logout(); router.push('/login'); }}
                  style={{ fontSize: '0.7rem', color: '#F87171', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
                >
                  Sign out
                </button>
              </div>
            </div>
          )}

          {/* Change password modal */}
          {showChangePw && (
            <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
              <div style={{ background: 'white', borderRadius: '16px', padding: '32px 28px', width: '100%', maxWidth: '380px', boxShadow: '0 8px 40px rgba(0,0,0,0.15)' }}>
                <h2 style={{ fontSize: '1rem', fontWeight: 700, color: '#111827', marginBottom: '4px' }}>Change password</h2>
                <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: '12px' }}>Enter your current password and choose a new one.</p>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
                  <button type="button" onClick={() => setShowPwFields(v => !v)}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', color: showPwFields ? '#4F46E5' : '#9CA3AF', fontSize: '0.75rem', fontFamily: 'var(--font-sora), Arial, sans-serif', transition: 'color 0.2s' }}>
                    {showPwFields ? (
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
                    {showPwFields ? 'Hide passwords' : 'Show passwords'}
                  </button>
                </div>
                <form onSubmit={handleChangePw} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {(['current', 'next', 'confirm'] as const).map((field, i) => (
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
                  {pwSuccess && <p style={{ fontSize: '0.78rem', color: '#16A34A', background: '#F0FDF4', padding: '8px 12px', borderRadius: '8px', border: '1px solid #BBF7D0' }}>Password updated successfully!</p>}
                  <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                    <button type="button" onClick={() => setShowChangePw(false)}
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

          <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', marginBottom: '1rem' }}>
            {socialButtons.map((btn, i) => (
              <a key={i} href={btn.href} target="_blank" rel="noopener noreferrer"
                style={{ width: '36px', height: '36px', backgroundColor: 'white', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#262626', textDecoration: 'none', border: '2px solid white', transition: 'all 0.3s', flexShrink: 0 }}
                onMouseEnter={e => { (e.currentTarget as HTMLAnchorElement).style.backgroundColor = btn.color; (e.currentTarget as HTMLAnchorElement).style.color = 'white'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLAnchorElement).style.backgroundColor = 'white'; (e.currentTarget as HTMLAnchorElement).style.color = '#262626'; }}>
                {btn.icon}
              </a>
            ))}
          </div>

          <div style={{ borderTop: '1px solid #1F2937', paddingTop: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '0.75rem', color: '#9CA3AF' }}>{dark ? '🌙 Dark' : '☀️ Light'}</span>
              <label style={{ position: 'relative', display: 'inline-block', width: '44px', height: '24px', flexShrink: 0 }}>
                <input type="checkbox" checked={dark} onChange={() => setDark(!dark)} style={{ opacity: 0, width: 0, height: 0, position: 'absolute' }} />
                <span style={{ position: 'absolute', cursor: 'pointer', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: dark ? '#4F46E5' : '#374151', borderRadius: '24px', transition: '0.3s' }}>
                  <span style={{ position: 'absolute', height: '18px', width: '18px', left: dark ? '23px' : '3px', bottom: '3px', backgroundColor: 'white', borderRadius: '50%', transition: '0.3s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                </span>
              </label>
            </div>
          </div>
        </div>
      </aside>
    );
  }
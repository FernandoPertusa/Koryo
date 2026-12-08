'use client';
import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';

function ResetPasswordForm() {
  const router = useRouter();
  const { setSession } = useAuth();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');

  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!token) router.replace('/login');
  }, [token, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirm) { setError('Passwords do not match'); return; }
    if (newPassword.length < 6) { setError('Password must be at least 6 characters'); return; }
    setSubmitting(true);
    try {
      const r = await api.post('/api/auth/reset-password', { token, new_password: newPassword });
      // Auto-login to the correct workspace
      if (r.data.token) {
        setSession(r.data.token, r.data.user);
      }
      setDone(true);
      setTimeout(() => router.replace('/'), 2500);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Invalid or expired link');
    } finally {
      setSubmitting(false);
    }
  };

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '10px 14px', borderRadius: '10px',
    border: '1.5px solid #E5E7EB', fontSize: '0.875rem',
    outline: 'none', boxSizing: 'border-box', color: '#111827',
    transition: 'border-color 0.2s', fontFamily: 'var(--font-sora), Arial, sans-serif',
  };

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'linear-gradient(135deg, #f0effd 0%, #e8e6fa 100%)',
    }}>
      <div style={{
        background: 'white', borderRadius: '20px', padding: '48px 40px',
        width: '100%', maxWidth: '400px', boxShadow: '0 8px 40px rgba(79,70,229,0.12)',
      }}>
        {/* Logo */}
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

        {!done ? (
          <>
            <h1 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#111827', marginBottom: '6px', textAlign: 'center' }}>Set new password</h1>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', textAlign: 'center', marginBottom: '28px' }}>Choose a password you haven't used before.</p>
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '5px' }}>New password</label>
                <input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required placeholder="••••••••"
                  style={inputStyle}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')} />
              </div>
              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '5px' }}>Confirm password</label>
                <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required placeholder="••••••••"
                  style={inputStyle}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')} />
              </div>
              {error && <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '10px 14px', fontSize: '0.8rem', color: '#DC2626' }}>{error}</div>}
              <button type="submit" disabled={submitting}
                style={{ marginTop: '6px', padding: '12px', borderRadius: '10px', border: 'none', background: submitting ? '#C7D2FE' : '#4F46E5', color: 'white', fontSize: '0.875rem', fontWeight: 600, cursor: submitting ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}>
                {submitting ? 'Saving...' : 'Set new password'}
              </button>
            </form>
          </>
        ) : (
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '2.5rem', marginBottom: '16px' }}>✅</div>
            <h1 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>Password updated</h1>
            <p style={{ fontSize: '0.82rem', color: '#6B7280', lineHeight: 1.6 }}>Redirecting you to your workspace...</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}

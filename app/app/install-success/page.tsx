'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CONTACT_EMAIL } from '../lib/contact';

function SuccessContent() {
  const searchParams = useSearchParams();
  const team = searchParams.get('team') || 'your workspace';
  const isReinstall = searchParams.get('reinstall') === '1';

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: '#eeecfb', fontFamily: "'Segoe UI', Arial, sans-serif",
    }}>
      <div style={{
        background: 'white', borderRadius: '20px', overflow: 'hidden',
        maxWidth: '480px', width: '100%', margin: '0 16px',
        boxShadow: '0 8px 40px rgba(79,70,229,0.15)',
      }}>
        <div style={{ height: '5px', background: 'linear-gradient(90deg,#818CF8,#4F46E5)' }} />
        <div style={{ padding: '48px 40px', textAlign: 'center' }}>
          {/* Logo */}
          <div style={{ display: 'inline-block', background: '#111827', borderRadius: '12px', padding: '10px 18px', marginBottom: '32px' }}>
            <span style={{ color: '#818CF8', fontSize: '1.15rem', fontWeight: 700, letterSpacing: '-0.5px' }}>koryo</span>
          </div>

          {/* Icon */}
          <div style={{ fontSize: '3rem', marginBottom: '16px' }}>{isReinstall ? '👋' : '🎉'}</div>

          <h1 style={{ color: '#111827', fontSize: '1.4rem', fontWeight: 700, margin: '0 0 12px' }}>
            {isReinstall ? 'Welcome back!' : 'Koryo is installed!'}
          </h1>
          <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.7, margin: '0 0 8px' }}>
            {isReinstall ? (
              <>Koryo is already set up for <strong>{team}</strong>.</>
            ) : (
              <><strong>{team}</strong> is now connected to Koryo.</>
            )}
          </p>
          <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.7, margin: '0 0 32px' }}>
            {isReinstall
              ? "If you don't have an account yet, check your inbox for a password setup email. Otherwise, log in below."
              : "We've sent you an email to set your password and access the dashboard."}
          </p>

          <div style={{
            background: '#F5F3FF', borderRadius: '12px', padding: '16px 20px',
            border: '1px solid #DDD6FE', marginBottom: '24px',
          }}>
            <p style={{ color: '#5B21B6', fontSize: '0.85rem', margin: 0, fontWeight: 500 }}>
              {isReinstall
                ? '🔐 Your existing data, surveys and users are untouched.'
                : '📬 Check your inbox - the setup link expires in 72 hours.'}
            </p>
          </div>

          {isReinstall && CONTACT_EMAIL && (
            <div style={{
              background: '#FFFBEB', borderRadius: '12px', padding: '14px 18px',
              border: '1px solid #FDE68A', marginBottom: '32px',
              textAlign: 'left',
            }}>
              <p style={{ color: '#92400E', fontSize: '0.8rem', margin: 0, lineHeight: 1.6 }}>
                Need to set up Koryo for a different Slack workspace under the same company?
                Email us at <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: '#92400E', fontWeight: 600 }}>{CONTACT_EMAIL}</a> and we&apos;ll get you sorted.
              </p>
            </div>
          )}

          <a href="/login" style={{
            display: 'block', background: 'linear-gradient(135deg,#6366F1,#4F46E5)',
            color: 'white', padding: '13px 24px', borderRadius: '10px',
            textDecoration: 'none', fontWeight: 700, fontSize: '0.9rem',
          }}>
            Go to login
          </a>
        </div>
      </div>
    </div>
  );
}

export default function InstallSuccessPage() {
  return (
    <Suspense fallback={null}>
      <SuccessContent />
    </Suspense>
  );
}

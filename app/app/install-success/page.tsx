'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

function SuccessContent() {
  const searchParams = useSearchParams();
  const team = searchParams.get('team') || 'your workspace';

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
          <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🎉</div>

          <h1 style={{ color: '#111827', fontSize: '1.4rem', fontWeight: 700, margin: '0 0 12px' }}>
            Koryo is installed!
          </h1>
          <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.7, margin: '0 0 8px' }}>
            <strong>{team}</strong> is now connected to Koryo.
          </p>
          <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.7, margin: '0 0 32px' }}>
            We've sent you an email to set your password and access the dashboard.
          </p>

          <div style={{
            background: '#F5F3FF', borderRadius: '12px', padding: '16px 20px',
            border: '1px solid #DDD6FE', marginBottom: '32px',
          }}>
            <p style={{ color: '#5B21B6', fontSize: '0.85rem', margin: 0, fontWeight: 500 }}>
              📬 Check your inbox — the setup link expires in 72 hours.
            </p>
          </div>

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

'use client';
import { useEffect, useState } from 'react';
import api from '../lib/api';

type TrialStatus = {
  plan: string;
  daysLeft: number | null;
  expired: boolean;
};

function UpgradeButton({ style }: { style?: React.CSSProperties }) {
  const [loading, setLoading] = useState(false);

  const handleUpgrade = async () => {
    setLoading(true);
    try {
      const res = await api.post('/api/stripe/checkout');
      window.location.href = res.data.url;
    } catch {
      setLoading(false);
    }
  };

  return (
    <button onClick={handleUpgrade} disabled={loading} style={{
      background: '#4F46E5', color: 'white',
      padding: '6px 16px', borderRadius: 8, border: 'none',
      fontWeight: 600, fontSize: '0.8rem', cursor: loading ? 'not-allowed' : 'pointer',
      whiteSpace: 'nowrap', fontFamily: 'inherit', opacity: loading ? 0.7 : 1,
      ...style,
    }}>
      {loading ? 'Redirecting...' : 'Upgrade now'}
    </button>
  );
}

export default function TrialBanner() {
  const [status, setStatus] = useState<TrialStatus | null>(null);

  useEffect(() => {
    api.get('/api/workspace/trial')
      .then(r => setStatus(r.data))
      .catch(() => {});
  }, []);

  if (!status || status.plan === 'active') return null;

  // Expired or cancelled — full block overlay
  if (status.expired || status.plan === 'cancelled' || status.plan === 'past_due') {
    const message = status.plan === 'past_due'
      ? 'Your last payment failed. Please update your billing details to continue.'
      : status.plan === 'cancelled'
      ? 'Your subscription has been cancelled. Upgrade to regain access.'
      : 'Your 14-day free trial has expired. Upgrade to continue using Koryo.';

    return (
      <div style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        zIndex: 1000, padding: 24,
      }}>
        <div style={{
          background: 'white', borderRadius: 16, padding: '40px 36px',
          maxWidth: 460, width: '100%', textAlign: 'center',
          boxShadow: '0 16px 60px rgba(0,0,0,0.2)',
        }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>
            {status.plan === 'past_due' ? '💳' : '⏰'}
          </div>
          <h2 style={{ color: '#111827', fontSize: '1.2rem', fontWeight: 700, marginBottom: 8 }}>
            {status.plan === 'past_due' ? 'Payment failed' : status.plan === 'cancelled' ? 'Subscription cancelled' : 'Trial expired'}
          </h2>
          <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.6, marginBottom: 28 }}>
            {message}
          </p>
          <UpgradeButton style={{ display: 'block', width: '100%', padding: '13px 24px', fontSize: '0.95rem', borderRadius: 10 }} />
        </div>
      </div>
    );
  }

  // Warning: 3 days or fewer left
  if (status.daysLeft !== null && status.daysLeft <= 3) {
    return (
      <div style={{
        background: 'linear-gradient(90deg, #FFF7ED, #FEF3C7)',
        borderBottom: '1px solid #FCD34D',
        padding: '10px 24px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, flexWrap: 'wrap', flexShrink: 0,
      }}>
        <p style={{ color: '#92400E', fontSize: '0.82rem', fontWeight: 500, margin: 0 }}>
          ⚠️ Your free trial expires in <strong>{status.daysLeft} day{status.daysLeft !== 1 ? 's' : ''}</strong>. Upgrade to keep access.
        </p>
        <UpgradeButton />
      </div>
    );
  }

  // Info: more than 3 days left
  return (
    <div style={{
      background: '#F5F3FF', borderBottom: '1px solid #DDD6FE',
      padding: '8px 24px', flexShrink: 0,
      display: 'flex', alignItems: 'center', gap: 8,
    }}>
      <p style={{ color: '#6D28D9', fontSize: '0.78rem', margin: 0 }}>
        Free trial — <strong>{status.daysLeft} days</strong> remaining.
        <button onClick={async () => {
          const res = await api.post('/api/stripe/checkout');
          window.location.href = res.data.url;
        }} style={{
          color: '#4F46E5', marginLeft: 8, fontWeight: 600,
          background: 'none', border: 'none', cursor: 'pointer',
          fontSize: '0.78rem', fontFamily: 'inherit', padding: 0,
        }}>
          View plans →
        </button>
      </p>
    </div>
  );
}

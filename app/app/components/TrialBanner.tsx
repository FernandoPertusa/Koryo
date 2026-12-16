'use client';
import { useEffect, useState } from 'react';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';

type TrialStatus = {
  plan: string;
  planTier: string | null;
  daysLeft: number | null;
  expired: boolean;
};

const PLANS = [
  {
    tier: 'standard',
    name: 'Standard',
    price: '$2',
    color: '#374151',
    accentBg: '#F9FAFB',
    border: '#E5E7EB',
    features: ['Unlimited pulse surveys', 'Answers shown without names', 'Basic results dashboard', 'Weekly & monthly cadences', 'Email & Slack delivery'],
  },
  {
    tier: 'ai',
    name: 'Standard + AI',
    price: '$3',
    color: '#4F46E5',
    accentBg: '#EEF2FF',
    border: '#818CF8',
    badge: 'Recommended',
    features: ['Everything in Standard', 'AI question suggestions', 'AI manager summaries', 'Sentiment analysis & scoring', 'Trend predictions & alerts'],
  },
];

function PlanPickerModal({ onClose }: { onClose: () => void }) {
  const [loading, setLoading] = useState<string | null>(null);

  const handleSelect = async (tier: string) => {
    setLoading(tier);
    try {
      const res = await api.post('/api/stripe/checkout', { tier });
      window.location.href = res.data.url;
    } catch {
      setLoading(null);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 24 }}>
      <div style={{ background: 'white', borderRadius: 20, padding: '36px 32px', maxWidth: 580, width: '100%', boxShadow: '0 24px 80px rgba(0,0,0,0.2)' }}>
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#111827', margin: '0 0 6px' }}>Choose your plan</h2>
          <p style={{ fontSize: '0.82rem', color: '#9CA3AF', margin: 0 }}>Per user · Billed monthly · Cancel anytime</p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 20 }}>
          {PLANS.map(plan => (
            <div key={plan.tier} style={{ border: `2px solid ${plan.border}`, borderRadius: 14, padding: '22px 18px', background: plan.accentBg, position: 'relative', display: 'flex', flexDirection: 'column' }}>
              {plan.badge && (
                <div style={{ position: 'absolute', top: -10, left: '50%', transform: 'translateX(-50%)', background: '#4F46E5', color: 'white', fontSize: '0.68rem', fontWeight: 700, padding: '2px 10px', borderRadius: 99, whiteSpace: 'nowrap' }}>
                  {plan.badge}
                </div>
              )}
              <div style={{ marginBottom: 12 }}>
                <p style={{ fontWeight: 700, fontSize: '0.95rem', color: plan.color, margin: '0 0 4px' }}>{plan.name}</p>
                <p style={{ fontSize: '1.6rem', fontWeight: 800, color: plan.color, margin: 0, lineHeight: 1 }}>
                  {plan.price}<span style={{ fontSize: '0.75rem', fontWeight: 400, color: '#9CA3AF' }}>/user/mo</span>
                </p>
              </div>
              <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 16px', flex: 1 }}>
                {plan.features.map(f => (
                  <li key={f} style={{ fontSize: '0.75rem', color: '#6B7280', marginBottom: 5, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                    <span style={{ color: plan.tier === 'ai' ? '#4F46E5' : '#10B981', fontWeight: 700, flexShrink: 0 }}>✓</span> {f}
                  </li>
                ))}
              </ul>
              <button
                onClick={() => handleSelect(plan.tier)}
                disabled={!!loading}
                style={{
                  width: '100%', padding: '10px', borderRadius: 9, border: 'none', fontWeight: 700, fontSize: '0.82rem',
                  cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.7 : 1,
                  background: plan.tier === 'ai' ? '#4F46E5' : '#111827',
                  color: 'white', fontFamily: 'inherit',
                  transition: 'opacity 0.15s',
                }}
              >
                {loading === plan.tier ? 'Redirecting...' : `Get ${plan.name}`}
              </button>
            </div>
          ))}
        </div>

        <button onClick={onClose} style={{ display: 'block', width: '100%', padding: '9px', background: 'none', border: '1px solid #E5E7EB', borderRadius: 9, color: '#9CA3AF', fontSize: '0.8rem', cursor: 'pointer', fontFamily: 'inherit' }}>
          Maybe later
        </button>
      </div>
    </div>
  );
}

export default function TrialBanner() {
  const { refreshPlanTier } = useAuth();
  const [status, setStatus] = useState<TrialStatus | null>(null);
  const [showModal, setShowModal] = useState(false);

  useEffect(() => {
    api.get('/api/workspace/trial')
      .then(r => setStatus(r.data))
      .catch(() => {});
  }, []);

  const handleClose = () => {
    setShowModal(false);
    refreshPlanTier();
  };

  if (!status || status.plan === 'active') return null;

  // Expired or cancelled — full block overlay
  if (status.expired || status.plan === 'cancelled' || status.plan === 'past_due') {
    const message = status.plan === 'past_due'
      ? 'Your last payment failed. Please update your billing details to continue.'
      : status.plan === 'cancelled'
      ? 'Your subscription has been cancelled. Upgrade to regain access.'
      : 'Your 14-day free trial has expired. Upgrade to continue using Koryo.';

    return (
      <>
        {showModal && <PlanPickerModal onClose={handleClose} />}
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 }}>
          <div style={{ background: 'white', borderRadius: 16, padding: '40px 36px', maxWidth: 460, width: '100%', textAlign: 'center', boxShadow: '0 16px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: 40, marginBottom: 16 }}>{status.plan === 'past_due' ? '💳' : '⏰'}</div>
            <h2 style={{ color: '#111827', fontSize: '1.2rem', fontWeight: 700, marginBottom: 8 }}>
              {status.plan === 'past_due' ? 'Payment failed' : status.plan === 'cancelled' ? 'Subscription cancelled' : 'Trial expired'}
            </h2>
            <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.6, marginBottom: 28 }}>{message}</p>
            <button onClick={() => setShowModal(true)} style={{ display: 'block', width: '100%', padding: '13px 24px', background: '#4F46E5', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: '0.95rem', cursor: 'pointer', fontFamily: 'inherit' }}>
              View plans
            </button>
          </div>
        </div>
      </>
    );
  }

  // Warning: 3 days or fewer left
  if (status.daysLeft !== null && status.daysLeft <= 3) {
    return (
      <>
        {showModal && <PlanPickerModal onClose={handleClose} />}
        <div style={{ background: 'linear-gradient(90deg, #FFF7ED, #FEF3C7)', borderBottom: '1px solid #FCD34D', padding: '10px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', flexShrink: 0 }}>
          <p style={{ color: '#92400E', fontSize: '0.82rem', fontWeight: 500, margin: 0 }}>
            ⚠️ Your free trial expires in <strong>{status.daysLeft} day{status.daysLeft !== 1 ? 's' : ''}</strong>. Upgrade to keep access.
          </p>
          <button onClick={() => setShowModal(true)} style={{ background: '#4F46E5', color: 'white', padding: '6px 16px', borderRadius: 8, border: 'none', fontWeight: 600, fontSize: '0.8rem', cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}>
            Upgrade now
          </button>
        </div>
      </>
    );
  }

  // Info: more than 3 days left
  return (
    <>
      {showModal && <PlanPickerModal onClose={handleClose} />}
      <div style={{ background: '#F5F3FF', borderBottom: '1px solid #DDD6FE', padding: '8px 24px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <p style={{ color: '#6D28D9', fontSize: '0.78rem', margin: 0 }}>
          Free trial — <strong>{status.daysLeft} days</strong> remaining.
        </p>
        <button onClick={() => setShowModal(true)} style={{ background: '#4F46E5', color: 'white', padding: '4px 12px', borderRadius: 8, border: 'none', fontWeight: 600, fontSize: '0.75rem', cursor: 'pointer', fontFamily: 'inherit' }}>
          Upgrade now
        </button>
      </div>
    </>
  );
}

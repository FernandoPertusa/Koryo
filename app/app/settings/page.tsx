'use client';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';
import { TOUR_RESTART_EVENT } from '../components/Tour';

type TrialStatus = {
  plan: string;
  planTier: string | null;
  daysLeft: number | null;
  expired: boolean;
};

const PATTERNS = [
  { id: 'none', label: 'None' },
  { id: 'radial-lines', label: 'Radial' },
  { id: 'dots', label: 'Dots' },
  { id: 'diagonal', label: 'Lines' },
  { id: 'grid', label: 'Grid' },
];

function PlanBadge({ plan }: { plan: string }) {
  const map: Record<string, { label: string; color: string; bg: string }> = {
    trial:     { label: 'Free trial',  color: '#6D28D9', bg: '#F5F3FF' },
    active:    { label: 'Active',      color: '#15803D', bg: '#F0FDF4' },
    cancelled: { label: 'Cancelled',   color: '#DC2626', bg: '#FEF2F2' },
    past_due:  { label: 'Past due',    color: '#B45309', bg: '#FFFBEB' },
  };
  const s = map[plan] ?? { label: plan, color: '#6B7280', bg: '#F9FAFB' };
  return (
    <span style={{
      display: 'inline-block', padding: '2px 10px', borderRadius: 99,
      fontSize: '0.75rem', fontWeight: 600, color: s.color, background: s.bg,
    }}>
      {s.label}
    </span>
  );
}

export default function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.app_role === 'hr_admin';
  const searchParams = useSearchParams();

  const [trial, setTrial] = useState<TrialStatus | null>(null);
  const [selectedTier, setSelectedTier] = useState<'standard' | 'ai'>('standard');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [billingError, setBillingError] = useState('');
  const [checkoutSuccess, setCheckoutSuccess] = useState(false);
  const [patternId, setPatternId] = useState('none');
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setPatternId(localStorage.getItem('koryo-pattern') || 'radial-lines');
    setDark(localStorage.getItem('koryo-dark') === 'true');
  }, []);

  useEffect(() => {
    if (!isAdmin) return;

    const loadTrial = () =>
      api.get('/api/workspace/trial').then(r => setTrial(r.data)).catch(() => {});

    const sessionId = searchParams.get('session_id');
    if (searchParams.get('checkout') === 'success' && sessionId) {
      // Verify the Stripe checkout session and activate plan
      api.get(`/api/stripe/verify?session_id=${sessionId}`)
        .then(() => {
          setCheckoutSuccess(true);
          return loadTrial(); // reload plan after activation
        })
        .catch(() => {
          setCheckoutSuccess(true); // still show success — webhook may handle it
          return loadTrial();
        });
    } else {
      loadTrial();
    }
  }, [isAdmin]);

  const applyPattern = (id: string) => {
    setPatternId(id);
    document.documentElement.setAttribute('data-pattern', id);
    localStorage.setItem('koryo-pattern', id);
  };

  const applyDark = (val: boolean) => {
    setDark(val);
    document.documentElement.setAttribute('data-theme', val ? 'dark' : 'light');
    localStorage.setItem('koryo-dark', String(val));
  };

  const handleCheckout = async (tier: 'standard' | 'ai') => {
    setBillingError('');
    setCheckoutLoading(true);
    try {
      const res = await api.post('/api/stripe/checkout', { tier });
      window.location.href = res.data.url;
    } catch (err: any) {
      setBillingError(err?.response?.data?.error || 'Could not start checkout. Please try again.');
      setCheckoutLoading(false);
    }
  };

  const handlePortal = async () => {
    setBillingError('');
    setPortalLoading(true);
    try {
      const res = await api.post('/api/stripe/portal');
      window.location.href = res.data.url;
    } catch (err: any) {
      setBillingError(err?.response?.data?.error || 'Could not open billing portal. Please try again.');
      setPortalLoading(false);
    }
  };

  return (
    <div className="page-container p-6" style={{ minHeight: '100%' }}>
      <div style={{ width: '100%' }}>

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div style={{ width: '42px', height: '42px', borderRadius: '10px', backgroundColor: 'rgba(129,140,248,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#818CF8', flexShrink: 0 }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        </div>

        {/* Billing (hr_admin only) — hidden by default; set NEXT_PUBLIC_SHOW_BILLING=true to re-enable */}
        {isAdmin && process.env.NEXT_PUBLIC_SHOW_BILLING === 'true' && (
          <div className="bg-white rounded-xl shadow p-6 mb-6">
            <h2 className="font-semibold text-gray-700 text-lg mb-4">Billing</h2>

            {checkoutSuccess && (
              <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: 8, padding: '10px 14px', fontSize: '0.85rem', color: '#15803D', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                Payment successful! Your plan has been activated.
              </div>
            )}

            {!trial ? (
              <p className="text-sm text-gray-400">Loading...</p>
            ) : (
              <div>
                {/* Current plan row */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
                  <div>
                    <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: 6 }}>Current plan</p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <PlanBadge plan={trial.plan} />
                      {trial.plan === 'active' && trial.planTier && (
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          padding: '2px 10px', borderRadius: 99, fontSize: '0.75rem', fontWeight: 700,
                          background: trial.planTier === 'ai' ? '#EEF2FF' : '#F3F4F6',
                          color: trial.planTier === 'ai' ? '#4F46E5' : '#374151',
                          border: trial.planTier === 'ai' ? '1px solid #C7D2FE' : '1px solid #E5E7EB',
                        }}>
                          {trial.planTier === 'ai' ? '✦ Standard + AI' : 'Standard'}
                        </span>
                      )}
                      {trial.plan === 'trial' && trial.daysLeft !== null && (
                        <span style={{ fontSize: '0.8rem', color: '#6B7280' }}>
                          {trial.daysLeft} day{trial.daysLeft !== 1 ? 's' : ''} remaining
                        </span>
                      )}
                    </div>
                  </div>

                  {trial.plan === 'active' && (
                    <button
                      onClick={handlePortal}
                      disabled={portalLoading}
                      style={{
                        padding: '8px 18px', borderRadius: 8, border: '1.5px solid #E5E7EB',
                        background: 'white', color: '#374151', fontSize: '0.85rem', fontWeight: 600,
                        cursor: portalLoading ? 'not-allowed' : 'pointer', opacity: portalLoading ? 0.7 : 1,
                        fontFamily: 'inherit',
                      }}
                    >
                      {portalLoading ? 'Redirecting...' : 'Manage billing'}
                    </button>
                  )}
                </div>

                {/* Tier selector + upgrade button (shown when not active, or active on standard) */}
                {(trial.plan !== 'active' || trial.planTier === 'standard') && (
                  <div style={{ marginBottom: 16 }}>
                    <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: 10 }}>
                      {trial.plan === 'active' ? 'Upgrade your plan' : 'Choose a plan'}
                    </p>
                    <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
                      {[
                        { id: 'standard', label: 'Standard', desc: 'Surveys, results & analytics' },
                        { id: 'ai', label: 'Standard + AI', desc: 'Everything + AI insights' },
                      ].map(t => (
                        <button
                          key={t.id}
                          onClick={() => setSelectedTier(t.id as 'standard' | 'ai')}
                          style={{
                            flex: 1, minWidth: 150, textAlign: 'left', padding: '12px 16px', borderRadius: 10,
                            border: selectedTier === t.id ? '2px solid #4F46E5' : '1.5px solid #E5E7EB',
                            background: selectedTier === t.id ? '#EEF2FF' : 'white',
                            cursor: 'pointer', fontFamily: 'inherit',
                          }}
                        >
                          <div style={{ fontWeight: 700, fontSize: '0.85rem', color: selectedTier === t.id ? '#4F46E5' : '#374151', marginBottom: 2 }}>
                            {t.id === 'ai' ? '✦ ' : ''}{t.label}
                          </div>
                          <div style={{ fontSize: '0.75rem', color: '#6B7280' }}>{t.desc}</div>
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => handleCheckout(selectedTier)}
                      disabled={checkoutLoading}
                      style={{
                        padding: '9px 22px', borderRadius: 8, border: 'none',
                        background: '#4F46E5', color: 'white', fontSize: '0.85rem', fontWeight: 600,
                        cursor: checkoutLoading ? 'not-allowed' : 'pointer', opacity: checkoutLoading ? 0.7 : 1,
                        fontFamily: 'inherit',
                      }}
                    >
                      {checkoutLoading ? 'Redirecting to Stripe...' : 'Upgrade now'}
                    </button>
                  </div>
                )}

                {trial.plan === 'past_due' && (
                  <div style={{ background: '#FEF3C7', border: '1px solid #FCD34D', borderRadius: 8, padding: '10px 14px', fontSize: '0.8rem', color: '#92400E' }}>
                    Your last payment failed. Update your billing details to keep access.
                    <button onClick={handlePortal} disabled={portalLoading} style={{ marginLeft: 8, fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', color: '#92400E', fontFamily: 'inherit', fontSize: '0.8rem', textDecoration: 'underline' }}>
                      {portalLoading ? 'Redirecting...' : 'Fix now'}
                    </button>
                  </div>
                )}

                {trial.plan === 'cancelled' && (
                  <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '10px 14px', fontSize: '0.8rem', color: '#DC2626' }}>
                    Your subscription has been cancelled. Select a plan above to regain full access.
                  </div>
                )}

                {trial.plan === 'trial' && (
                  <div style={{ background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 8, padding: '10px 14px', fontSize: '0.8rem', color: '#6D28D9' }}>
                    You're on a 14-day free trial. Upgrade anytime to keep access after it ends.
                  </div>
                )}

                {billingError && (
                  <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '10px 14px', fontSize: '0.8rem', color: '#DC2626', marginTop: 8 }}>
                    {billingError}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Appearance */}
        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="font-semibold text-gray-700 text-lg mb-4">Appearance</h2>

          <div style={{ marginBottom: 20 }}>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: 10 }}>Theme</p>
            <div style={{ display: 'flex', gap: 8 }}>
              {[false, true].map(isDark => (
                <button
                  key={String(isDark)}
                  onClick={() => applyDark(isDark)}
                  style={{
                    padding: '8px 16px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 500,
                    border: dark === isDark ? '2px solid #4F46E5' : '1.5px solid #E5E7EB',
                    background: dark === isDark ? '#EEF2FF' : 'white',
                    color: dark === isDark ? '#4F46E5' : '#6B7280',
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {isDark ? '🌙 Dark' : '☀️ Light'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: 10 }}>Background pattern</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8 }}>
              {PATTERNS.map(p => (
                <button
                  key={p.id}
                  onClick={() => applyPattern(p.id)}
                  style={{
                    padding: '10px 0', borderRadius: 8, fontSize: '0.75rem', fontWeight: 500,
                    border: patternId === p.id ? '2px solid #4F46E5' : '1.5px solid #E5E7EB',
                    background: patternId === p.id ? '#EEF2FF' : 'white',
                    color: patternId === p.id ? '#4F46E5' : '#6B7280',
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Product tour */}
        <div className="bg-white rounded-xl shadow p-6 mt-6">
          <h2 className="font-semibold text-gray-700 text-lg mb-1">Product tour</h2>
          <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: 14 }}>
            Replay the guided tour of Koryo, including the walkthrough of Users, Surveys and Results.
          </p>
          <button
            onClick={() => window.dispatchEvent(new Event(TOUR_RESTART_EVENT))}
            style={{
              padding: '8px 16px', borderRadius: 8, fontSize: '0.8rem', fontWeight: 600,
              border: '1.5px solid #4F46E5', background: 'white', color: '#4F46E5',
              cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            Take the tour again
          </button>
        </div>

      </div>
    </div>
  );
}

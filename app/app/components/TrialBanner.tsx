'use client';
import { useEffect, useState } from 'react';
import api from '../lib/api';

type TrialStatus = {
  plan: string;
  daysLeft: number | null;
  expired: boolean;
};

export default function TrialBanner() {
  const [status, setStatus] = useState<TrialStatus | null>(null);

  useEffect(() => {
    api.get('/api/workspace/trial')
      .then(r => setStatus(r.data))
      .catch(() => {});
  }, []);

  if (!status || status.plan !== 'trial') return null;

  // Expired — full block
  if (status.expired) {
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
          <div style={{ fontSize: 40, marginBottom: 16 }}>⏰</div>
          <h2 style={{ color: '#111827', fontSize: '1.2rem', fontWeight: 700, marginBottom: 8 }}>
            Your trial has ended
          </h2>
          <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.6, marginBottom: 28 }}>
            Your 14-day free trial of Koryo has expired. Upgrade to continue sending surveys and accessing your results.
          </p>
          <a
            href="https://slack-apps-marketplace.vercel.app/pricing"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'block', background: 'linear-gradient(135deg,#6366F1,#4F46E5)',
              color: 'white', padding: '13px 24px', borderRadius: 10,
              textDecoration: 'none', fontWeight: 700, fontSize: '0.95rem',
            }}
          >
            View pricing & upgrade
          </a>
        </div>
      </div>
    );
  }

  // Warning: 3 days or fewer left
  if (status.daysLeft !== null && status.daysLeft <= 3) {
    return (
      <div style={{
        background: 'linear-gradient(90deg, #EEF2FF, #E0E7FF)',
        borderBottom: '1px solid #C7D2FE',
        padding: '10px 24px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, flexWrap: 'wrap',
      }}>
        <p style={{ color: '#3730A3', fontSize: '0.82rem', fontWeight: 500, margin: 0 }}>
          ⚠️ Your free trial expires in <strong>{status.daysLeft} day{status.daysLeft !== 1 ? 's' : ''}</strong>.
        </p>
        <a
          href="https://slack-apps-marketplace.vercel.app/pricing"
          target="_blank"
          rel="noopener noreferrer"
          style={{
            background: '#4F46E5', color: 'white',
            padding: '6px 16px', borderRadius: 8,
            textDecoration: 'none', fontWeight: 600, fontSize: '0.8rem',
            whiteSpace: 'nowrap',
          }}
        >
          Upgrade now
        </a>
      </div>
    );
  }

  // Info: more than 3 days, subtle banner
  return (
    <div style={{
      background: '#F5F3FF', borderBottom: '1px solid #DDD6FE',
      padding: '8px 24px',
      display: 'flex', alignItems: 'center', gap: 8,
    }}>
      <p style={{ color: '#6D28D9', fontSize: '0.78rem', margin: 0 }}>
        Free trial — <strong>{status.daysLeft} days</strong> remaining.
        <a href="https://slack-apps-marketplace.vercel.app/pricing" target="_blank" rel="noopener noreferrer"
          style={{ color: '#4F46E5', marginLeft: 8, fontWeight: 600, textDecoration: 'none' }}>
          View plans →
        </a>
      </p>
    </div>
  );
}

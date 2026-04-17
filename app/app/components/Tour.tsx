'use client';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';

type Step = {
  id: string;
  selector: string;
  title: string;
  body: string;
  roles: string[];
};

// Steps in order: home → users → surveys → results → settings
const ALL_STEPS: Step[] = [
  {
    id: 'home',
    selector: '#tour-logo',
    title: 'Welcome to Koryo',
    body: 'Your employee experience platform. Navigate between sections using the sidebar on the left.',
    roles: ['hr_admin', 'polls_creator', 'end_user'],
  },
  {
    id: 'users',
    selector: '[data-tour="users"]',
    title: 'Users',
    body: 'Sync your team from Slack, manage access levels and organise members into groups for targeted surveys.',
    roles: ['hr_admin'],
  },
  {
    id: 'surveys',
    selector: '[data-tour="surveys"]',
    title: 'Surveys',
    body: 'Create pulse surveys from a validated question bank and send them to your team via Slack or email.',
    roles: ['hr_admin', 'polls_creator'],
  },
  {
    id: 'results',
    selector: '[data-tour="results"]',
    title: 'Results',
    body: 'Explore analytics, track engagement trends and get AI-powered insights from your survey data.',
    roles: ['hr_admin', 'polls_creator'],
  },
  {
    id: 'settings',
    selector: '[data-tour="settings"]',
    title: 'Settings',
    body: 'Manage your subscription plan and personalise the look and feel of Koryo.',
    roles: ['hr_admin', 'polls_creator', 'end_user'],
  },
];

type Phase = 'hidden' | 'welcome' | 'tour';

export default function Tour() {
  const { user } = useAuth();
  const [phase, setPhase] = useState<Phase>('hidden');
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  const steps = ALL_STEPS.filter(s => user && s.roles.includes(user.app_role));

  // Save completion and hide — used when explicitly finishing or skipping inside the tour
  const completeTour = useCallback(() => {
    setPhase('hidden');
    api.put('/api/preferences/tour_completed', { value: true }).catch(() => {});
  }, []);

  // Check preference on mount, show welcome modal after short delay
  useEffect(() => {
    if (!user) return;
    const t = setTimeout(() => {
      api.get('/api/preferences/tour_completed')
        .then(res => {
          if (!res.data.value) setPhase('welcome');
        })
        .catch(() => {});
    }, 700);
    return () => clearTimeout(t);
  }, [user]);

  // Measure the target element whenever the step changes
  useEffect(() => {
    if (phase !== 'tour') { setTargetRect(null); return; }
    const step = steps[stepIdx];
    if (!step) return;

    const measure = () => {
      const el = document.querySelector<Element>(step.selector);
      if (el) setTargetRect(el.getBoundingClientRect());
    };

    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [phase, stepIdx, steps]);

  const startTour = () => { setStepIdx(0); setPhase('tour'); };
  // "Not now" → don't persist, will reappear next session
  const dismissWelcome = () => setPhase('hidden');

  const next = () => {
    if (stepIdx < steps.length - 1) setStepIdx(i => i + 1);
    else completeTour();
  };
  const back = () => { if (stepIdx > 0) setStepIdx(i => i - 1); };

  if (phase === 'hidden') return null;

  /* ─── Welcome modal ─────────────────────────────────────────────────── */
  if (phase === 'welcome') {
    return (
      <div
        style={{
          position: 'fixed', inset: 0, zIndex: 300,
          background: 'rgba(0,0,0,0.55)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '16px',
        }}
      >
        <div
          style={{
            background: 'white', borderRadius: '20px',
            padding: '40px 36px 32px', maxWidth: '420px', width: '100%',
            boxShadow: '0 24px 64px rgba(0,0,0,0.22)',
            textAlign: 'center', position: 'relative',
          }}
        >
          {/* Dismiss × */}
          <button
            onClick={dismissWelcome}
            style={{
              position: 'absolute', top: '14px', right: '14px',
              background: 'none', border: 'none', cursor: 'pointer',
              color: '#9CA3AF', fontSize: '22px', lineHeight: 1, padding: '4px 6px',
              fontFamily: 'var(--font-sora), Arial, sans-serif',
            }}
          >×</button>

          {/* Koryo logo mark */}
          <div
            style={{
              width: '68px', height: '68px', borderRadius: '18px',
              background: 'rgba(129,140,248,0.1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 22px',
            }}
          >
            <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
              <polyline
                points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18"
                stroke="#818CF8" strokeWidth="2.5"
                strokeLinecap="round" strokeLinejoin="round"
              />
              <circle cx="34" cy="18" r="2" fill="#4F46E5" />
            </svg>
          </div>

          <h2 style={{ fontSize: '1.2rem', fontWeight: 700, color: '#111827', marginBottom: '10px', lineHeight: 1.3 }}>
            Looks like it&apos;s your first time here!
          </h2>
          <p style={{ fontSize: '0.875rem', color: '#6B7280', lineHeight: 1.65, marginBottom: '28px' }}>
            Take a 30-second tour to discover what Koryo can do for your team.
            You can skip at any time.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              onClick={startTour}
              style={{
                padding: '12px 24px', borderRadius: '10px', border: 'none',
                background: '#4F46E5', color: 'white',
                fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer',
                fontFamily: 'var(--font-sora), Arial, sans-serif',
                transition: 'opacity 0.15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.opacity = '0.9')}
              onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
            >
              Show me around →
            </button>
            <button
              onClick={dismissWelcome}
              style={{
                padding: '10px', borderRadius: '10px', border: 'none',
                background: 'none', color: '#9CA3AF',
                fontSize: '0.85rem', cursor: 'pointer',
                fontFamily: 'var(--font-sora), Arial, sans-serif',
              }}
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ─── Tour steps ─────────────────────────────────────────────────────── */
  const step = steps[stepIdx];
  if (!step || !targetRect) return null;

  const SIDEBAR_W = 220;
  const TOOLTIP_W = 304;
  const GAP = 18;

  // Clamp vertically so the tooltip never clips off-screen
  const tooltipTop = Math.min(
    window.innerHeight - 200,
    Math.max(16, targetRect.top + targetRect.height / 2 - 90),
  );
  const tooltipLeft = SIDEBAR_W + GAP;

  // Padding around the highlighted element
  const PAD = 6;
  const ht = { top: targetRect.top - PAD, left: targetRect.left - PAD, width: targetRect.width + PAD * 2, height: targetRect.height + PAD * 2 };

  return (
    <>
      {/* ── 4-rect overlay (dark mask with cutout around target) ────────── */}
      {/* Top */}
      <div style={{ position: 'fixed', top: 0, left: 0, right: 0, height: ht.top, background: 'rgba(0,0,0,0.6)', zIndex: 200 }} />
      {/* Bottom */}
      <div style={{ position: 'fixed', top: ht.top + ht.height, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', zIndex: 200 }} />
      {/* Left */}
      <div style={{ position: 'fixed', top: ht.top, left: 0, width: Math.max(0, ht.left), height: ht.height, background: 'rgba(0,0,0,0.6)', zIndex: 200 }} />
      {/* Right */}
      <div style={{ position: 'fixed', top: ht.top, left: ht.left + ht.width, right: 0, height: ht.height, background: 'rgba(0,0,0,0.6)', zIndex: 200 }} />

      {/* ── Highlight ring around the target ────────────────────────────── */}
      <div
        style={{
          position: 'fixed',
          top: ht.top, left: ht.left,
          width: ht.width, height: ht.height,
          border: '2px solid #818CF8',
          borderRadius: '11px',
          boxShadow: '0 0 0 4px rgba(129,140,248,0.22), 0 0 28px rgba(129,140,248,0.45)',
          zIndex: 201,
          pointerEvents: 'none',
        }}
      />

      {/* ── Tooltip card ─────────────────────────────────────────────────── */}
      <div
        style={{
          position: 'fixed',
          top: tooltipTop,
          left: tooltipLeft,
          width: TOOLTIP_W,
          background: 'white',
          borderRadius: '14px',
          padding: '20px 20px 16px',
          boxShadow: '0 8px 40px rgba(0,0,0,0.18)',
          zIndex: 202,
        }}
      >
        {/* Arrow pointing left toward the sidebar */}
        <div
          style={{
            position: 'absolute',
            top: '50%', left: '-9px',
            transform: 'translateY(-50%)',
            width: 0, height: 0,
            borderTop: '9px solid transparent',
            borderBottom: '9px solid transparent',
            borderRight: '9px solid white',
            filter: 'drop-shadow(-2px 0 2px rgba(0,0,0,0.06))',
          }}
        />

        {/* Progress + close */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#818CF8', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
            {stepIdx + 1} / {steps.length}
          </span>
          <button
            onClick={completeTour}
            title="Skip tour"
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              color: '#9CA3AF', fontSize: '20px', lineHeight: 1, padding: '0 0 0 10px',
              fontFamily: 'var(--font-sora), Arial, sans-serif',
            }}
          >×</button>
        </div>

        {/* Progress bar */}
        <div style={{ height: '3px', background: '#F3F4F6', borderRadius: '99px', marginBottom: '14px', overflow: 'hidden' }}>
          <div
            style={{
              height: '100%',
              width: `${((stepIdx + 1) / steps.length) * 100}%`,
              background: 'linear-gradient(90deg, #818CF8, #4F46E5)',
              borderRadius: '99px',
              transition: 'width 0.35s ease',
            }}
          />
        </div>

        <h3 style={{ fontSize: '0.975rem', fontWeight: 700, color: '#111827', margin: '0 0 6px' }}>
          {step.title}
        </h3>
        <p style={{ fontSize: '0.825rem', color: '#6B7280', lineHeight: 1.6, margin: '0 0 18px' }}>
          {step.body}
        </p>

        {/* Navigation buttons */}
        <div style={{ display: 'flex', gap: '8px' }}>
          {stepIdx > 0 && (
            <button
              onClick={back}
              style={{
                flex: '0 0 auto', padding: '8px 14px', borderRadius: '8px',
                border: '1.5px solid #E5E7EB', background: 'white',
                fontSize: '0.82rem', color: '#374151', cursor: 'pointer',
                fontFamily: 'var(--font-sora), Arial, sans-serif',
              }}
            >← Back</button>
          )}
          <button
            onClick={next}
            style={{
              flex: 1, padding: '8px 14px', borderRadius: '8px',
              border: 'none', background: '#4F46E5', color: 'white',
              fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
              fontFamily: 'var(--font-sora), Arial, sans-serif',
              transition: 'opacity 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.opacity = '0.9')}
            onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
          >
            {stepIdx === steps.length - 1 ? 'Finish tour ✓' : 'Next →'}
          </button>
        </div>
      </div>
    </>
  );
}

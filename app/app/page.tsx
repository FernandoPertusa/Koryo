'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

const cards = [
  {
    href: '/users',
    title: 'Users',
    description: 'Sync your Slack workspace members, organize them into teams and assign roles for segmented analysis.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
        <circle cx="9" cy="7" r="4"/>
        <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
        <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
      </svg>
    ),
    accent: '#818CF8',
    accentBg: 'rgba(129, 140, 248, 0.08)',
  },
  {
    href: '/surveys',
    title: 'Surveys',
    description: 'Create pulse surveys from a validated question bank, schedule them and send directly to your team via Slack DM.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
      </svg>
    ),
    accent: '#A78BFA',
    accentBg: 'rgba(167, 139, 250, 0.08)',
  },
  {
    href: '/results',
    title: 'Results',
    description: 'Visualize engagement scores by category and subcategory, track trends over time and export data to CSV.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <line x1="18" y1="20" x2="18" y2="10"/>
        <line x1="12" y1="20" x2="12" y2="4"/>
        <line x1="6" y1="20" x2="6" y2="14"/>
        <line x1="2" y1="20" x2="22" y2="20"/>
      </svg>
    ),
    accent: '#60A5FA',
    accentBg: 'rgba(96, 165, 250, 0.08)',
  },
  {
    href: '/settings',
    title: 'Settings',
    description: 'Manage your billing, customize your workspace theme, background pattern and toggle between light and dark mode.',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3"/>
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l-.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
      </svg>
    ),
    accent: '#9CA3AF',
    accentBg: 'rgba(156, 163, 175, 0.08)',
  },
];

function UpgradeBanner() {
  const params = useSearchParams();
  const upgraded = params.get('upgraded');
  if (upgraded !== '1') return null;

  return (
    <div style={{
      background: 'linear-gradient(90deg, #ECFDF5, #D1FAE5)',
      border: '1px solid #6EE7B7',
      borderRadius: 12,
      padding: '14px 20px',
      marginBottom: 28,
      display: 'flex',
      alignItems: 'center',
      gap: 10,
      maxWidth: 580,
      width: '100%',
    }}>
      <span style={{ fontSize: 20 }}>🎉</span>
      <div>
        <p style={{ fontWeight: 700, color: '#065F46', fontSize: '0.9rem', margin: 0 }}>Subscription activated!</p>
        <p style={{ color: '#047857', fontSize: '0.78rem', margin: 0 }}>Welcome to Koryo. Your workspace now has full access.</p>
      </div>
    </div>
  );
}

export default function Home() {
  const slackInstallUrl = `${process.env.NEXT_PUBLIC_API_URL}/slack/install`;

  return (
    <div className="bg-gray-50 min-h-screen flex flex-col items-center justify-center px-6 py-12">

      {/* Upgrade success banner */}
      <Suspense fallback={null}>
        <UpgradeBanner />
      </Suspense>

      {/* Header */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', marginBottom: '52px' }}>
        <div style={{ width: '72px', height: '72px', backgroundColor: '#111827', borderRadius: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="44" height="44" viewBox="0 0 36 36" fill="none">
            <polyline points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18" stroke="#818CF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
            <circle cx="34" cy="18" r="2" fill="#4F46E5"/>
          </svg>
        </div>
        <div style={{ textAlign: 'center' }}>
          <h1 className="text-gray-900" style={{ fontSize: '2rem', fontWeight: 700, letterSpacing: '-0.5px', margin: 0, lineHeight: 1.1 }}>
            Koryo
          </h1>
          <p className="text-gray-500" style={{ fontSize: '0.8rem', letterSpacing: '0.12em', textTransform: 'uppercase', marginTop: '6px', fontWeight: 400 }}>
            Employee Experience
          </p>
        </div>
      </div>

      {/* Cards grid */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, 1fr)',
        gap: '14px',
        width: '100%',
        maxWidth: '580px',
        marginBottom: '32px',
      }}>
        {cards.map((card) => (
          <Link
            key={card.title}
            href={card.href}
            className="bg-white"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              padding: '20px',
              borderRadius: '14px',
              border: '1px solid rgba(0,0,0,0.07)',
              textDecoration: 'none',
              cursor: 'pointer',
              transition: 'transform 0.15s, box-shadow 0.15s',
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.transform = 'translateY(-2px)';
              (e.currentTarget as HTMLElement).style.boxShadow = '0 8px 24px rgba(0,0,0,0.08)';
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.transform = '';
              (e.currentTarget as HTMLElement).style.boxShadow = '';
            }}
          >
            <div style={{
              width: '42px',
              height: '42px',
              borderRadius: '10px',
              backgroundColor: card.accentBg,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: card.accent,
            }}>
              {card.icon}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <p className="text-gray-900" style={{ fontSize: '0.95rem', fontWeight: 600, margin: 0 }}>
                {card.title}
              </p>
              <p className="text-gray-500" style={{ fontSize: '0.78rem', margin: 0, lineHeight: 1.55 }}>
                {card.description}
              </p>
            </div>

            <div style={{ marginTop: 'auto', color: card.accent, fontSize: '1rem', opacity: 0.6 }}>
              →
            </div>
          </Link>
        ))}
      </div>

      {/* Add to Slack button */}
      <a
        href={slackInstallUrl}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          backgroundColor: '#4A154B',
          color: 'white',
          padding: '13px 28px',
          borderRadius: '12px',
          fontSize: '0.875rem',
          fontWeight: 500,
          textDecoration: 'none',
          transition: 'background-color 0.2s',
        }}
        onMouseEnter={e => (e.currentTarget.style.backgroundColor = '#3b1139')}
        onMouseLeave={e => (e.currentTarget.style.backgroundColor = '#4A154B')}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="white">
          <path d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zm1.271 0a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zm0 1.271a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312zm10.122 2.521a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zm-1.268 0a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312zm-2.523 10.122a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zm0-1.268a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"/>
        </svg>
        Add to Slack
      </a>

      {/* Footer */}
      <p className="text-gray-500" style={{ fontSize: '0.7rem', marginTop: '36px', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
        Koryo · Employee Experience
      </p>
    </div>
  );
}

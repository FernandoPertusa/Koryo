'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useEffect } from 'react';

export default function Sidebar() {
  const path = usePathname();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }, [dark]);

  const links = [
    { href: '/users', label: '👥 Users' },
    { href: '/surveys', label: '📋 Surveys' },
    { href: '/results', label: '📊 Results' },
  ];

  return (
    <aside style={{
      width: '220px', minHeight: '100vh',
      backgroundColor: dark ? '#0F172A' : '#111827',
      color: 'white', display: 'flex', flexDirection: 'column',
      padding: '2rem 1rem', flexShrink: 0
    }}>
      <div style={{ marginBottom: '2.5rem' }}>
        <p style={{ fontSize: '1.25rem', fontWeight: 'bold', color: '#818CF8', margin: 0 }}>🟣 Koryo</p>
        <p style={{ fontSize: '0.75rem', color: '#9CA3AF', marginTop: '4px' }}>Employee Experience</p>
      </div>

      <nav style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1 }}>
        {links.map(l => (
          <Link
            key={l.href}
            href={l.href}
            style={{
              padding: '8px 12px', borderRadius: '8px', fontSize: '0.875rem',
              textDecoration: 'none',
              backgroundColor: path.startsWith(l.href) ? '#4F46E5' : 'transparent',
              color: path.startsWith(l.href) ? 'white' : '#D1D5DB',
            }}
          >
            {l.label}
          </Link>
        ))}
      </nav>

      {/* DARK MODE TOGGLE */}
      <div style={{ marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid #1F2937' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '0.75rem', color: '#9CA3AF' }}>{dark ? '🌙 Dark' : '☀️ Light'}</span>
          <label style={{ position: 'relative', display: 'inline-block', width: '44px', height: '24px', flexShrink: 0 }}>
            <input
              type="checkbox"
              checked={dark}
              onChange={() => setDark(!dark)}
              style={{ opacity: 0, width: 0, height: 0, position: 'absolute' }}
            />
            <span style={{
              position: 'absolute', cursor: 'pointer', top: 0, left: 0, right: 0, bottom: 0,
              backgroundColor: dark ? '#4F46E5' : '#374151',
              borderRadius: '24px', transition: '0.3s'
            }}>
              <span style={{
                position: 'absolute', height: '18px', width: '18px',
                left: dark ? '23px' : '3px', bottom: '3px',
                backgroundColor: 'white', borderRadius: '50%', transition: '0.3s',
                boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
              }} />
            </span>
          </label>
        </div>
      </div>
    </aside>
  );
}
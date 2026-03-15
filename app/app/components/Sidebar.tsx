'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function Sidebar() {
  const path = usePathname();
  const links = [
    { href: '/users', label: '👥 Usuarios' },
    { href: '/surveys', label: '📋 Encuestas' },
    { href: '/results', label: '📊 Resultados' },
  ];
  return (
    <aside style={{ width: '220px', minHeight: '100vh', backgroundColor: '#111827', color: 'white', display: 'flex', flexDirection: 'column', padding: '2rem 1rem', flexShrink: 0 }}>
      <div style={{ marginBottom: '2.5rem' }}>
        <p style={{ fontSize: '1.25rem', fontWeight: 'bold', color: '#818CF8', margin: 0 }}>🟣 Koryo</p>
        <p style={{ fontSize: '0.75rem', color: '#9CA3AF', marginTop: '4px' }}>Employee Experience</p>
      </div>
      <nav style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {links.map(l => (
          <Link
            key={l.href}
            href={l.href}
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              fontSize: '0.875rem',
              textDecoration: 'none',
              backgroundColor: path.startsWith(l.href) ? '#4F46E5' : 'transparent',
              color: path.startsWith(l.href) ? 'white' : '#D1D5DB',
            }}
          >
            {l.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import Sidebar from './Sidebar';

export default function AuthShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const isPublicPage = pathname === '/login' || pathname === '/reset-password' || pathname.startsWith('/survey/');

  useEffect(() => {
    if (loading) return;
    if (!user && !isPublicPage) {
      router.replace('/login');
    }
  }, [user, loading, isPublicPage, router]);

  // Public pages: full screen, no sidebar
  if (isPublicPage) {
    return <>{children}</>;
  }

  // Loading: blank screen (avoids flash)
  if (loading || !user) return null;

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <Sidebar />
      <main id="main-content" style={{ flex: 1, overflowY: 'auto', height: '100%' }}>
        {children}
      </main>
    </div>
  );
}

'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import Sidebar from './Sidebar';
import BottomNav from './BottomNav';
import TrialBanner from './TrialBanner';
import Tour from './Tour';

export default function AuthShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const isPublicPage = pathname === '/login' || pathname === '/reset-password' || pathname.startsWith('/survey/') || pathname === '/install-success' || pathname === '/privacy';
  const isFullScreenPage = pathname === '/super-admin' || pathname === '/slack-connected';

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

  // Signed-in pages that take the full screen: no sidebar, no tour
  if (isFullScreenPage) {
    return <>{children}</>;
  }

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      {/* Sidebar: hidden on mobile via CSS class */}
      <Sidebar />

      {/* Main content: extra bottom padding on mobile so bottom nav doesn't overlap */}
      <main
        id="main-content"
        className="main-content-shell"
        style={{ flex: 1, overflowY: 'auto', height: '100%', display: 'flex', flexDirection: 'column' }}
      >
        {process.env.NEXT_PUBLIC_SHOW_BILLING === 'true' && <TrialBanner />}
        {children}
      </main>

      {/* Bottom nav: only visible on mobile via CSS class */}
      <BottomNav />

      {/* First-time user onboarding tour */}
      <Tour />
    </div>
  );
}

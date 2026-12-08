import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const { searchParams, origin: requestOrigin } = new URL(req.url);
  const origin = process.env.NEXT_PUBLIC_APP_URL || requestOrigin;
  const code = searchParams.get('code');
  const error = searchParams.get('error');

  if (error || !code) {
    return NextResponse.redirect(`${origin}/login?error=slack_oauth_failed`);
  }

  try {
    // Server-to-server call (runs inside the app container) — use the internal Docker
    // network address when available, since the public tailnet URL isn't reachable
    // from inside the container. NEXT_PUBLIC_API_URL remains the browser-facing fallback.
    const backendUrl = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || '';
    const res = await fetch(`${backendUrl}/api/slack/oauth?code=${encodeURIComponent(code)}`);
    const data = await res.json();

    if (!res.ok || !data.success) {
      console.error('OAuth provision failed:', data.error);
      return NextResponse.redirect(`${origin}/login?error=slack_provision_failed`);
    }

    const reinstallParam = data.isReinstall ? '&reinstall=1' : '';
    return NextResponse.redirect(`${origin}/install-success?team=${encodeURIComponent(data.team?.name || '')}${reinstallParam}`);
  } catch (err) {
    console.error('OAuth callback error:', err);
    return NextResponse.redirect(`${origin}/login?error=slack_oauth_failed`);
  }
}

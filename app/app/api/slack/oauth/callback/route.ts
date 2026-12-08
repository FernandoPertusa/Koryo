import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const { searchParams, origin: requestOrigin } = new URL(req.url);
  const origin = process.env.NEXT_PUBLIC_APP_URL || requestOrigin;
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const state = searchParams.get('state');
  // A state param means this came from "Connect Slack" on an existing company (see
  // /api/slack/attach-url) rather than a fresh install — failures there send the admin
  // back to the Users page they started from, not to /login.
  const isAttach = !!state;

  if (error || !code) {
    const dest = isAttach ? `${origin}/users?slack_error=oauth_failed` : `${origin}/login?error=slack_oauth_failed`;
    return NextResponse.redirect(dest);
  }

  try {
    // Server-to-server call (runs inside the app container) — use the internal Docker
    // network address when available, since the public tailnet URL isn't reachable
    // from inside the container. NEXT_PUBLIC_API_URL remains the browser-facing fallback.
    const backendUrl = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || '';
    const qs = new URLSearchParams({ code });
    if (state) qs.set('state', state);
    const res = await fetch(`${backendUrl}/api/slack/oauth?${qs.toString()}`);
    const data = await res.json();

    if (!res.ok || !data.success) {
      console.error('OAuth provision failed:', data.error);
      const dest = isAttach
        ? `${origin}/users?slack_error=${encodeURIComponent(data.error || 'provision_failed')}`
        : `${origin}/login?error=slack_provision_failed`;
      return NextResponse.redirect(dest);
    }

    if (data.mode === 'attach') {
      const params = new URLSearchParams({
        token: data.token,
        team: data.team?.name || '',
        previous: data.previousCompanyName || '',
      });
      return NextResponse.redirect(`${origin}/slack-connected?${params.toString()}`);
    }

    const reinstallParam = data.isReinstall ? '&reinstall=1' : '';
    return NextResponse.redirect(`${origin}/install-success?team=${encodeURIComponent(data.team?.name || '')}${reinstallParam}`);
  } catch (err) {
    console.error('OAuth callback error:', err);
    const dest = isAttach ? `${origin}/users?slack_error=oauth_failed` : `${origin}/login?error=slack_oauth_failed`;
    return NextResponse.redirect(dest);
  }
}

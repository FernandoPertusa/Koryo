import { NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';

  if (error || !code) {
    return NextResponse.redirect(`${appUrl}/login?error=slack_oauth_failed`);
  }

  try {
    const backendUrl = process.env.NEXT_PUBLIC_API_URL || '';
    const res = await fetch(`${backendUrl}/api/slack/oauth?code=${encodeURIComponent(code)}`);
    const data = await res.json();

    if (!res.ok || !data.success) {
      console.error('OAuth provision failed:', data.error);
      return NextResponse.redirect(`${appUrl}/login?error=slack_provision_failed`);
    }

    // Workspace provisioned — redirect to login so the admin can sign in
    return NextResponse.redirect(`${appUrl}/login?installed=1&team=${encodeURIComponent(data.team?.name || '')}`);
  } catch (err) {
    console.error('OAuth callback error:', err);
    return NextResponse.redirect(`${appUrl}/login?error=slack_oauth_failed`);
  }
}

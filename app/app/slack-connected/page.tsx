'use client';
import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Suspense } from 'react';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';

function ConnectedContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { setSession } = useAuth();

  const code = searchParams.get('code');
  const state = searchParams.get('state');

  const started = useRef(false);
  const [team, setTeam] = useState('');
  const [previous, setPrevious] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [renaming, setRenaming] = useState(false);
  const [done, setDone] = useState(false);

  // Slack sends the browser here with a one-time code. The server accepts it only with the session
  // of the admin who started the connection, so a link from someone else does nothing.
  useEffect(() => {
    if (started.current) return; // the code works once
    started.current = true;
    if (!code) { router.replace('/users'); return; } // reloaded after connecting, or opened directly
    api.post('/api/slack/attach', { code, state })
      .then(res => {
        setSession(res.data.token, res.data.user);
        setTeam(res.data.team?.name || '');
        setPrevious(res.data.previousCompanyName || '');
        setStatus('ready');
        window.history.replaceState(null, '', '/slack-connected'); // the code is spent: a reload must not resend it
      })
      .catch(error => {
        setErrorMsg(error?.response?.data?.error || '');
        setStatus('error');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = () => router.push('/users');

  const rename = async () => {
    setRenaming(true);
    try {
      await api.patch('/api/workspace/rename', { team_name: team });
    } catch {
      // Non-critical — the Slack connection itself already succeeded
    } finally {
      setRenaming(false);
      setDone(true);
    }
  };

  const offerRename = status === 'ready' && team && previous && team !== previous;

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: '#eeecfb', fontFamily: "'Segoe UI', Arial, sans-serif",
    }}>
      <div style={{
        background: 'white', borderRadius: '20px', overflow: 'hidden',
        maxWidth: '480px', width: '100%', margin: '0 16px',
        boxShadow: '0 8px 40px rgba(79,70,229,0.15)',
      }}>
        <div style={{ height: '5px', background: 'linear-gradient(90deg,#818CF8,#4F46E5)' }} />
        <div style={{ padding: '48px 40px', textAlign: 'center' }}>
          <div style={{ display: 'inline-block', background: '#111827', borderRadius: '12px', padding: '10px 18px', marginBottom: '32px' }}>
            <span style={{ color: '#818CF8', fontSize: '1.15rem', fontWeight: 700, letterSpacing: '-0.5px' }}>koryo</span>
          </div>

          {status === 'loading' && (
            <p style={{ color: '#6B7280', fontSize: '0.9rem' }}>Connecting to Slack…</p>
          )}

          {status === 'error' && (
            <>
              <div style={{ fontSize: '3rem', marginBottom: '16px' }}>⚠️</div>
              <h1 style={{ color: '#111827', fontSize: '1.4rem', fontWeight: 700, margin: '0 0 12px' }}>Something went wrong</h1>
              <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.7, margin: '0 0 32px' }}>
                {errorMsg || 'We couldn’t finish connecting Slack. Please try again from the Users page.'}
              </p>
              <a href="/users" style={{
                display: 'block', background: 'linear-gradient(135deg,#6366F1,#4F46E5)',
                color: 'white', padding: '13px 24px', borderRadius: '10px',
                textDecoration: 'none', fontWeight: 700, fontSize: '0.9rem',
              }}>
                Go to Users
              </a>
            </>
          )}

          {status === 'ready' && !done && (
            <>
              <div style={{ fontSize: '3rem', marginBottom: '16px' }}>🎉</div>
              <h1 style={{ color: '#111827', fontSize: '1.4rem', fontWeight: 700, margin: '0 0 12px' }}>
                Connected to {team || 'Slack'}!
              </h1>
              <p style={{ color: '#6B7280', fontSize: '0.9rem', lineHeight: 1.7, margin: '0 0 24px' }}>
                You can now sync your employees from Slack on the Users page.
              </p>

              {offerRename ? (
                <>
                  <div style={{
                    background: '#F5F3FF', borderRadius: '12px', padding: '16px 20px',
                    border: '1px solid #DDD6FE', marginBottom: '24px', textAlign: 'left',
                  }}>
                    <p style={{ color: '#5B21B6', fontSize: '0.85rem', margin: 0 }}>
                      Rename your company from <strong>{previous}</strong> to <strong>{team}</strong> to match your Slack workspace?
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button onClick={() => setDone(true)} style={{
                      flex: 1, padding: '13px 16px', borderRadius: '10px', border: '1.5px solid #E5E7EB',
                      background: 'white', color: '#374151', fontWeight: 600, fontSize: '0.875rem',
                      cursor: 'pointer', fontFamily: 'inherit',
                    }}>
                      Keep &quot;{previous}&quot;
                    </button>
                    <button onClick={rename} disabled={renaming} style={{
                      flex: 1, padding: '13px 16px', borderRadius: '10px', border: 'none',
                      background: 'linear-gradient(135deg,#6366F1,#4F46E5)', color: 'white',
                      fontWeight: 700, fontSize: '0.875rem', cursor: renaming ? 'default' : 'pointer', fontFamily: 'inherit',
                    }}>
                      {renaming ? 'Renaming…' : `Rename to "${team}"`}
                    </button>
                  </div>
                </>
              ) : (
                <button onClick={finish} style={{
                  display: 'block', width: '100%', background: 'linear-gradient(135deg,#6366F1,#4F46E5)',
                  color: 'white', padding: '13px 24px', borderRadius: '10px', border: 'none',
                  fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', fontFamily: 'inherit',
                }}>
                  Go to Users
                </button>
              )}
            </>
          )}

          {status === 'ready' && done && (
            <>
              <div style={{ fontSize: '3rem', marginBottom: '16px' }}>✅</div>
              <h1 style={{ color: '#111827', fontSize: '1.4rem', fontWeight: 700, margin: '0 0 24px' }}>All set</h1>
              <button onClick={finish} style={{
                display: 'block', width: '100%', background: 'linear-gradient(135deg,#6366F1,#4F46E5)',
                color: 'white', padding: '13px 24px', borderRadius: '10px', border: 'none',
                fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer', fontFamily: 'inherit',
              }}>
                Go to Users
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function SlackConnectedPage() {
  return (
    <Suspense fallback={null}>
      <ConnectedContent />
    </Suspense>
  );
}

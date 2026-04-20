'use client';
import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';

const SUPER_ADMIN_EMAIL = 'fernandopertusa@gmail.com';

interface Workspace {
  id: number;
  slack_team_id: string;
  team_name: string;
  plan: string;
  trial_ends_at: string | null;
  plan_tier: string | null;
  stripe_customer_id: string | null;
  created_at: string;
  user_count: number;
  active_users: number;
  can_switch: boolean;
}

function PlanBadge({ plan, tier }: { plan: string; tier: string | null }) {
  const label = tier === 'ai' ? 'AI' : tier === 'standard' ? 'Standard' : plan === 'active' ? 'Active' : 'Trial';
  const colors: Record<string, { bg: string; color: string; border: string }> = {
    AI:       { bg: 'rgba(167,139,250,0.12)', color: '#7C3AED', border: '1px solid rgba(167,139,250,0.4)' },
    Standard: { bg: 'rgba(96,165,250,0.12)',  color: '#1D4ED8', border: '1px solid rgba(96,165,250,0.4)' },
    Active:   { bg: 'rgba(52,211,153,0.12)',  color: '#065F46', border: '1px solid rgba(52,211,153,0.4)' },
    Trial:    { bg: 'rgba(251,191,36,0.12)',  color: '#92400E', border: '1px solid rgba(251,191,36,0.4)' },
  };
  const s = colors[label] || colors.Trial;
  return (
    <span style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', padding: '3px 8px', borderRadius: '20px', ...s }}>
      {label}
    </span>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function daysLeft(iso: string | null) {
  if (!iso) return null;
  const diff = new Date(iso).getTime() - Date.now();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export default function SuperAdminPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [fetching, setFetching] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
  const [creatingAccess, setCreatingAccess] = useState<string | null>(null);
  const [changingPlan, setChangingPlan] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({
    team_name: '', slack_team_id: '', plan_tier: 'standard', invite_email: '', invite_name: '',
  });
  const [createError, setCreateError] = useState('');
  const [createLoading, setCreateLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [createSuccess, setCreateSuccess] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<Workspace | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadWorkspaces = useCallback(async () => {
    try {
      setFetching(true);
      const r = await api.get('/api/super-admin/workspaces');
      setWorkspaces(r.data.workspaces);
    } catch {
      // handled by auth redirect
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!user) { router.replace('/login'); return; }
    if (user.email !== SUPER_ADMIN_EMAIL) { router.replace('/'); return; }
    loadWorkspaces();
  }, [user, loading, router, loadWorkspaces]);

  const handleSwitch = async (slack_team_id: string) => {
    setActionError('');
    setSwitching(slack_team_id);
    try {
      const r = await api.post('/api/super-admin/switch', { slack_team_id });
      localStorage.setItem('koryo-token', r.data.token);
      localStorage.setItem('koryo-user', JSON.stringify(r.data.user));
      window.location.href = '/';
    } catch (e: any) {
      setActionError(e?.response?.data?.error || 'Switch failed');
      setSwitching(null);
    }
  };

  const handleCreateAccess = async (slack_team_id: string) => {
    setActionError('');
    setCreatingAccess(slack_team_id);
    try {
      const r = await api.post('/api/super-admin/create-access', { slack_team_id });
      localStorage.setItem('koryo-token', r.data.token);
      localStorage.setItem('koryo-user', JSON.stringify(r.data.user));
      window.location.href = '/';
    } catch (e: any) {
      setActionError(e?.response?.data?.error || 'Failed to create access');
      setCreatingAccess(null);
    }
  };

  const handleCopyLink = (slack_team_id: string) => {
    const url = `${window.location.origin}/login?workspace=${slack_team_id}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(slack_team_id);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const handlePlanChange = async (slack_team_id: string, plan_option: string) => {
    setChangingPlan(slack_team_id);
    try {
      await api.put(`/api/super-admin/workspaces/${slack_team_id}/plan`, { plan_option });
      const planMap: Record<string, { plan: string; plan_tier: string }> = {
        trial_standard:  { plan: 'trial',  plan_tier: 'standard' },
        active_standard: { plan: 'active', plan_tier: 'standard' },
        active_ai:       { plan: 'active', plan_tier: 'ai' },
      };
      const mapped = planMap[plan_option];
      setWorkspaces(prev => prev.map(w =>
        w.slack_team_id === slack_team_id ? { ...w, plan: mapped.plan, plan_tier: mapped.plan_tier } : w
      ));
    } catch (e: any) {
      setActionError(e?.response?.data?.error || 'Plan change failed');
    } finally {
      setChangingPlan(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setDeleting(true);
    try {
      await api.delete(`/api/super-admin/workspaces/${deleteConfirm.slack_team_id}`);
      setWorkspaces(prev => prev.filter(w => w.slack_team_id !== deleteConfirm.slack_team_id));
      setDeleteConfirm(null);
    } catch (e: any) {
      setActionError(e?.response?.data?.error || 'Delete failed');
      setDeleteConfirm(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    setCreateSuccess('');
    setCreateLoading(true);
    try {
      const r = await api.post('/api/super-admin/workspaces', createForm);
      setWorkspaces(prev => [r.data.workspace, ...prev]);
      const msg = createForm.invite_email
        ? `Workspace created and invite sent to ${createForm.invite_email}`
        : 'Workspace created successfully';
      setCreateSuccess(msg);
      setCreateForm({ team_name: '', slack_team_id: '', plan_tier: 'standard', invite_email: '', invite_name: '' });
      setTimeout(() => { setShowCreate(false); setCreateSuccess(''); }, 2000);
    } catch (e: any) {
      setCreateError(e?.response?.data?.error || 'Creation failed');
    } finally {
      setCreateLoading(false);
    }
  };

  if (loading || !user) return null;

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '9px 12px', borderRadius: '8px',
    border: '1.5px solid #E5E7EB', fontSize: '0.85rem',
    outline: 'none', boxSizing: 'border-box', color: '#111827',
    fontFamily: 'var(--font-sora), Arial, sans-serif',
  };

  return (
    <div style={{ minHeight: '100vh', background: '#F9FAFB', display: 'flex', flexDirection: 'column' }}>

      {/* Top bar */}
      <header style={{ background: '#111827', padding: '0 32px', height: '64px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <svg width="28" height="28" viewBox="0 0 36 36" fill="none">
              <polyline points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18" stroke="#818CF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              <circle cx="34" cy="18" r="2" fill="#4F46E5"/>
            </svg>
            <span style={{ fontSize: '1.1rem', fontWeight: 700, color: '#818CF8', letterSpacing: '-0.3px' }}>koryo</span>
          </div>
          <div style={{ width: '1px', height: '20px', background: '#374151' }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#A78BFA" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            </svg>
            <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#A78BFA', letterSpacing: '0.04em' }}>Super Admin</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '0.75rem', color: '#6B7280' }}>{user.email}</span>
          <button
            onClick={() => router.push('/')}
            style={{ padding: '6px 14px', borderRadius: '8px', border: '1px solid #374151', background: 'transparent', color: '#9CA3AF', fontSize: '0.78rem', cursor: 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
          >
            Back to app
          </button>
        </div>
      </header>

      {/* Content */}
      <main style={{ flex: 1, maxWidth: '960px', width: '100%', margin: '0 auto', padding: '40px 24px' }}>

        {/* Page header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '32px' }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#111827', margin: 0 }}>Workspaces</h1>
            <p style={{ fontSize: '0.82rem', color: '#6B7280', marginTop: '4px' }}>
              {workspaces.length} workspace{workspaces.length !== 1 ? 's' : ''} registered
            </p>
          </div>
          <button
            onClick={() => { setShowCreate(true); setCreateError(''); setCreateSuccess(''); }}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 18px', borderRadius: '10px', border: 'none', background: '#4F46E5', color: 'white', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            New workspace
          </button>
        </div>

        {actionError && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '10px', padding: '10px 16px', marginBottom: '20px', fontSize: '0.82rem', color: '#DC2626' }}>
            {actionError}
          </div>
        )}

        {/* Workspace list */}
        {fetching ? (
          <div style={{ textAlign: 'center', paddingTop: '80px', color: '#9CA3AF', fontSize: '0.85rem' }}>Loading workspaces...</div>
        ) : workspaces.length === 0 ? (
          <div style={{ textAlign: 'center', paddingTop: '80px', color: '#9CA3AF', fontSize: '0.85rem' }}>No workspaces yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {workspaces.map(w => {
              const isOnTrial = w.plan === 'trial';
              const days = isOnTrial ? daysLeft(w.trial_ends_at) : null;
              const isExpired = days !== null && days < 0;
              const isBusy = switching === w.slack_team_id || creatingAccess === w.slack_team_id;
              return (
                <div
                  key={w.id}
                  style={{ background: 'white', border: '1px solid rgba(0,0,0,0.07)', borderRadius: '14px', padding: '20px 24px', display: 'flex', alignItems: 'center', gap: '20px' }}
                >
                  {/* Workspace icon */}
                  <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: '#111827', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="22" height="22" viewBox="0 0 36 36" fill="none">
                      <polyline points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18" stroke="#818CF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                      <circle cx="34" cy="18" r="2" fill="#4F46E5"/>
                    </svg>
                  </div>

                  {/* Main info */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                      <span style={{ fontSize: '1rem', fontWeight: 700, color: '#111827' }}>{w.team_name}</span>
                      <PlanBadge plan={w.plan} tier={w.plan_tier} />
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
                      <span style={{ fontSize: '0.72rem', color: '#9CA3AF', fontFamily: 'monospace' }}>{w.slack_team_id}</span>
                      <span style={{ fontSize: '0.72rem', color: '#9CA3AF' }}>
                        {w.active_users} active · {w.user_count} total users
                      </span>
                      <span style={{ fontSize: '0.72rem', color: '#9CA3AF' }}>
                        Created {formatDate(w.created_at)}
                      </span>
                      {isOnTrial && days !== null && (
                        <span style={{ fontSize: '0.72rem', color: isExpired ? '#DC2626' : days <= 5 ? '#D97706' : '#6B7280' }}>
                          {isExpired
                            ? `Trial expired ${Math.abs(days)} day${Math.abs(days) !== 1 ? 's' : ''} ago`
                            : `Trial ends in ${days} day${days !== 1 ? 's' : ''}`}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Plan selector */}
                  <div style={{ flexShrink: 0 }}>
                    <select
                      value={
                        w.plan === 'trial' ? 'trial_standard'
                        : w.plan_tier === 'ai' ? 'active_ai'
                        : 'active_standard'
                      }
                      onChange={e => handlePlanChange(w.slack_team_id, e.target.value)}
                      disabled={changingPlan === w.slack_team_id}
                      style={{
                        padding: '6px 10px', borderRadius: '8px',
                        border: '1.5px solid #E5E7EB', background: 'white',
                        fontSize: '0.78rem', color: '#374151', cursor: 'pointer',
                        fontFamily: 'var(--font-sora), Arial, sans-serif',
                        opacity: changingPlan === w.slack_team_id ? 0.5 : 1,
                      }}
                    >
                      <option value="trial_standard">Standard Trial</option>
                      <option value="active_standard">Standard</option>
                      <option value="active_ai">AI</option>
                    </select>
                  </div>

                  {/* Enter / Create user button */}
                  <div style={{ flexShrink: 0 }}>
                    {w.can_switch ? (
                      <button
                        onClick={() => handleSwitch(w.slack_team_id)}
                        disabled={isBusy}
                        style={{
                          padding: '8px 18px', borderRadius: '9px', border: 'none',
                          background: isBusy ? '#C7D2FE' : '#4F46E5',
                          color: 'white', fontSize: '0.82rem', fontWeight: 600,
                          cursor: isBusy ? 'not-allowed' : 'pointer',
                          fontFamily: 'var(--font-sora), Arial, sans-serif',
                          display: 'flex', alignItems: 'center', gap: '6px',
                        }}
                      >
                        {isBusy ? 'Loading...' : (
                          <>
                            Enter
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="9 18 15 12 9 6"/>
                            </svg>
                          </>
                        )}
                      </button>
                    ) : (
                      <button
                        onClick={() => handleCreateAccess(w.slack_team_id)}
                        disabled={isBusy}
                        style={{
                          padding: '8px 16px', borderRadius: '9px',
                          border: '1.5px solid #E5E7EB',
                          background: isBusy ? '#F9FAFB' : 'white',
                          color: isBusy ? '#9CA3AF' : '#4F46E5',
                          fontSize: '0.82rem', fontWeight: 600,
                          cursor: isBusy ? 'not-allowed' : 'pointer',
                          fontFamily: 'var(--font-sora), Arial, sans-serif',
                          display: 'flex', alignItems: 'center', gap: '6px',
                        }}
                      >
                        {isBusy ? 'Creating...' : (
                          <>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                              <circle cx="8.5" cy="7" r="4"/>
                              <line x1="20" y1="8" x2="20" y2="14"/>
                              <line x1="23" y1="11" x2="17" y2="11"/>
                            </svg>
                            Create user
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Copy login link */}
                  <button
                    onClick={() => handleCopyLink(w.slack_team_id)}
                    title="Copy workspace login link"
                    style={{
                      flexShrink: 0, padding: '8px 12px', borderRadius: '9px',
                      border: '1.5px solid #E5E7EB',
                      background: copiedId === w.slack_team_id ? '#F0FDF4' : 'white',
                      color: copiedId === w.slack_team_id ? '#16A34A' : '#6B7280',
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px',
                      fontSize: '0.75rem', fontWeight: 500,
                      fontFamily: 'var(--font-sora), Arial, sans-serif',
                      transition: 'all 0.15s',
                    }}
                  >
                    {copiedId === w.slack_team_id ? (
                      <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12"/>
                        </svg>
                        Copied
                      </>
                    ) : (
                      <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                        </svg>
                        Copy link
                      </>
                    )}
                  </button>

                  {/* Delete button */}
                  <button
                    onClick={() => setDeleteConfirm(w)}
                    title="Delete workspace"
                    style={{
                      flexShrink: 0, padding: '8px', borderRadius: '9px',
                      border: '1.5px solid #FEE2E2', background: 'white',
                      color: '#EF4444', cursor: 'pointer', display: 'flex', alignItems: 'center',
                    }}
                    onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#FEF2F2'; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'white'; }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="3 6 5 6 21 6"/>
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                      <path d="M10 11v6M14 11v6"/>
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Delete confirmation modal */}
      {deleteConfirm && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: '24px' }}>
          <div style={{ background: 'white', borderRadius: '18px', padding: '36px 32px', width: '100%', maxWidth: '420px', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '20px' }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#EF4444" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                <path d="M10 11v6M14 11v6"/>
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
              </svg>
            </div>
            <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#111827', margin: '0 0 8px' }}>
              Delete workspace?
            </h2>
            <p style={{ fontSize: '0.85rem', color: '#6B7280', margin: '0 0 6px' }}>
              You are about to permanently delete <strong style={{ color: '#111827' }}>{deleteConfirm.team_name}</strong>.
            </p>
            <p style={{ fontSize: '0.82rem', color: '#EF4444', margin: '0 0 28px', background: '#FEF2F2', padding: '10px 14px', borderRadius: '8px', border: '1px solid #FECACA' }}>
              This will delete all users, surveys, responses, and settings associated with this workspace. This action cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={() => setDeleteConfirm(null)}
                disabled={deleting}
                style={{ flex: 1, padding: '10px', borderRadius: '9px', border: '1.5px solid #E5E7EB', background: 'white', fontSize: '0.85rem', cursor: 'pointer', color: '#374151', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                style={{ flex: 1, padding: '10px', borderRadius: '9px', border: 'none', background: deleting ? '#FCA5A5' : '#EF4444', color: 'white', fontSize: '0.85rem', fontWeight: 600, cursor: deleting ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
              >
                {deleting ? 'Deleting...' : 'Delete workspace'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create workspace modal */}
      {showCreate && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: '24px' }}>
          <div style={{ background: 'white', borderRadius: '18px', padding: '36px 32px', width: '100%', maxWidth: '460px', boxShadow: '0 20px 60px rgba(0,0,0,0.2)', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#111827', margin: 0 }}>New workspace</h2>
              <button onClick={() => setShowCreate(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9CA3AF', lineHeight: 1 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <p style={{ fontSize: '0.8rem', color: '#9CA3AF', marginBottom: '24px' }}>
              Create a workspace manually — useful for clients without Slack. Note: surveys via Slack DM will not be available.
            </p>
            <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '6px' }}>Workspace name *</label>
                <input
                  value={createForm.team_name}
                  onChange={e => setCreateForm(f => ({ ...f, team_name: e.target.value }))}
                  placeholder="Acme Corp"
                  required
                  style={inputStyle}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '6px' }}>
                  Workspace ID
                  <span style={{ fontWeight: 400, color: '#9CA3AF', marginLeft: '6px' }}>— optional, auto-generated if empty</span>
                </label>
                <input
                  value={createForm.slack_team_id}
                  onChange={e => setCreateForm(f => ({ ...f, slack_team_id: e.target.value }))}
                  placeholder="e.g. T0123ABCDE (leave empty to auto-generate)"
                  style={{ ...inputStyle, fontFamily: 'monospace' }}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '6px' }}>Plan tier</label>
                <select
                  value={createForm.plan_tier}
                  onChange={e => setCreateForm(f => ({ ...f, plan_tier: e.target.value }))}
                  style={{ ...inputStyle, cursor: 'pointer' }}
                >
                  <option value="standard">Standard</option>
                  <option value="ai">AI</option>
                </select>
              </div>

              {/* Divider */}
              <div style={{ borderTop: '1px solid #F3F4F6', paddingTop: '4px' }}>
                <p style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', margin: '0 0 4px' }}>Invite HR Admin</p>
                <p style={{ fontSize: '0.72rem', color: '#9CA3AF', margin: '0 0 14px' }}>
                  Optional — creates an HR Admin user and sends them a setup email.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div>
                    <label style={{ fontSize: '0.72rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '6px' }}>Name</label>
                    <input
                      value={createForm.invite_name}
                      onChange={e => setCreateForm(f => ({ ...f, invite_name: e.target.value }))}
                      placeholder="Jane Smith"
                      style={inputStyle}
                      onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                      onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '0.72rem', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '6px' }}>Email</label>
                    <input
                      type="email"
                      value={createForm.invite_email}
                      onChange={e => setCreateForm(f => ({ ...f, invite_email: e.target.value }))}
                      placeholder="jane@acmecorp.com"
                      style={inputStyle}
                      onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                      onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')}
                    />
                  </div>
                </div>
              </div>

              {createError && (
                <p style={{ fontSize: '0.78rem', color: '#DC2626', background: '#FEF2F2', padding: '8px 12px', borderRadius: '8px', border: '1px solid #FECACA', margin: 0 }}>
                  {createError}
                </p>
              )}
              {createSuccess && (
                <p style={{ fontSize: '0.78rem', color: '#16A34A', background: '#F0FDF4', padding: '8px 12px', borderRadius: '8px', border: '1px solid #BBF7D0', margin: 0 }}>
                  {createSuccess}
                </p>
              )}

              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  style={{ flex: 1, padding: '10px', borderRadius: '9px', border: '1.5px solid #E5E7EB', background: 'white', fontSize: '0.85rem', cursor: 'pointer', color: '#374151', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createLoading}
                  style={{ flex: 1, padding: '10px', borderRadius: '9px', border: 'none', background: createLoading ? '#C7D2FE' : '#4F46E5', color: 'white', fontSize: '0.85rem', fontWeight: 600, cursor: createLoading ? 'not-allowed' : 'pointer', fontFamily: 'var(--font-sora), Arial, sans-serif' }}
                >
                  {createLoading ? 'Creating...' : 'Create workspace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

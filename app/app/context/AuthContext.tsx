'use client';
import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import api from '../lib/api';

type AppRole = 'hr_admin' | 'polls_creator' | 'end_user';
export type PlanTier = 'standard' | 'ai' | null;

interface AuthUser {
  id: string;
  name: string;
  email: string;
  app_role: AppRole;
  is_super_admin?: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  planTier: PlanTier;
  isAIEnabled: boolean;
  hasSlack: boolean;
  workspaceName: string | null;
  login: (email: string, password: string, workspace_id?: string) => Promise<void>;
  setSession: (token: string, user: AuthUser) => void;
  logout: () => void;
  refreshPlanTier: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [planTier, setPlanTier] = useState<PlanTier>(null);
  const [isAIEnabled, setIsAIEnabled] = useState(false);
  const [hasSlack, setHasSlack] = useState(true);
  const [workspaceName, setWorkspaceName] = useState<string | null>(null);

  const logout = useCallback(() => {
    localStorage.removeItem('koryo-token');
    localStorage.removeItem('koryo-user');
    setUser(null);
    setPlanTier(null);
    setHasSlack(true);
    setWorkspaceName(null);
  }, []);

  const refreshPlanTier = useCallback(() => {
    api.get('/api/workspace/trial')
      .then(r => {
        const tier = r.data.planTier || 'standard';
        const plan = r.data.plan || 'trial';
        setPlanTier(tier);
        setIsAIEnabled(plan === 'trial' || tier === 'ai');
        setHasSlack(r.data.hasSlack !== false);
        setWorkspaceName(r.data.teamName || null);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('koryo-token');
    if (!token) { setLoading(false); return; }
    api.get('/api/auth/me')
      .then(res => {
        setUser(res.data.user);
        refreshPlanTier();
      })
      .catch(() => { localStorage.removeItem('koryo-token'); localStorage.removeItem('koryo-user'); })
      .finally(() => setLoading(false));
  }, [refreshPlanTier]);

  const login = async (email: string, password: string, workspace_id?: string) => {
    const res = await api.post('/api/auth/login', { email, password, ...(workspace_id && { workspace_id }) });
    localStorage.setItem('koryo-token', res.data.token);
    setUser(res.data.user);
    refreshPlanTier();
  };

  // Adopt a token/user obtained outside the normal login call (signup, reset-password)
  const setSession = (token: string, user: AuthUser) => {
    localStorage.setItem('koryo-token', token);
    localStorage.setItem('koryo-user', JSON.stringify(user));
    setUser(user);
    refreshPlanTier();
  };

  return (
    <AuthContext.Provider value={{ user, loading, planTier, isAIEnabled, hasSlack, workspaceName, login, setSession, logout, refreshPlanTier }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

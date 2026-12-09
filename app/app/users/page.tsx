'use client';
import { useState, useEffect, useRef, useMemo } from 'react';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useTourAction } from '../components/Tour';

type CustomField = { id: number; field_key: string; field_label: string };
type ColId = 'name' | 'email' | 'role' | 'app_role' | 'survey_channel' | 'join_date' | string;

const STATIC_COLS: ColId[] = ['name', 'email', 'role', 'app_role', 'survey_channel', 'join_date'];
const COL_LABELS: Record<string, string> = {
  name: 'Name', email: 'Email', role: 'Job role',
  app_role: 'Access', survey_channel: 'Survey channel', join_date: 'Start date',
};
const APP_ROLE_LABELS: Record<string, string> = {
  hr_admin: 'HR Admin', polls_creator: 'Polls Creator', end_user: 'End User',
};
const PREF_KEY = 'users_col_order';

export default function UsersPage() {
  const { hasSlack } = useAuth();
  const [users, setUsers] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [connectingSlack, setConnectingSlack] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [editingUser, setEditingUser] = useState<string | null>(null);
  const [editData, setEditData] = useState<{ join_date: string; role: string; app_role: string; custom_data: Record<string, string> }>({
    join_date: '', role: '', app_role: 'end_user', custom_data: {},
  });
  const [updatingChannel, setUpdatingChannel] = useState<string | null>(null);
  const [sendingSetup, setSendingSetup] = useState<string | null>(null);
  const [deletingUser, setDeletingUser] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<any | null>(null);
  const [expandedGroupMembers, setExpandedGroupMembers] = useState<number | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupMembers, setEditGroupMembers] = useState<string[]>([]);

  // Custom fields management
  const [showAddField, setShowAddField] = useState(false);
  const [newFieldLabel, setNewFieldLabel] = useState('');
  const [addingField, setAddingField] = useState(false);

  // Create user
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [createUserData, setCreateUserData] = useState({ email: '', app_role: 'end_user', name: '', role: '', join_date: '' });
  const [creatingUser, setCreatingUser] = useState(false);

  // Import
  const [showImportMenu, setShowImportMenu] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ created: number; updated: number; skipped: number; errors: string[] } | null>(null);
  const [syncResult, setSyncResult] = useState<{ synced: number; new: number; deactivated: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importMenuRef = useRef<HTMLDivElement>(null);

  // Table interactivity
  const [colOrder, setColOrder] = useState<ColId[]>(STATIC_COLS);
  const [filterText, setFilterText] = useState('');
  const [sortCol, setSortCol] = useState<ColId | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [dragCol, setDragCol] = useState<ColId | null>(null);
  const [dragOverCol, setDragOverCol] = useState<ColId | null>(null);

  useEffect(() => {
    loadUsers();
    loadGroups();
    loadCustomFields();
  }, []);

  // Surface a failed "Connect Slack" redirect (see app/api/slack/oauth/callback/route.ts)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const slackError = params.get('slack_error');
    if (slackError) {
      alert(slackError === 'oauth_failed' ? 'Slack connection failed. Please try again.' : slackError);
      params.delete('slack_error');
      const qs = params.toString();
      window.history.replaceState({}, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    }
  }, []);

  // Close import menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (importMenuRef.current && !importMenuRef.current.contains(e.target as Node)) {
        setShowImportMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useTourAction(action => {
    if (action === 'users:open-import') setShowImportMenu(true);
    if (action === 'reset') setShowImportMenu(false);
  });

  // Load saved column order from DB on mount
  useEffect(() => {
    api.get(`/api/preferences/${PREF_KEY}`).then(res => {
      if (res.data.value) setColOrder(res.data.value);
    }).catch(() => {});
  }, []);

  // Sync column order when custom fields change (add/remove cf_ entries)
  // Uses functional setState to avoid stale closure on colOrder
  useEffect(() => {
    const cfIds = customFields.map(f => `cf_${f.id}`);
    setColOrder(prev => {
      let order = [...prev];
      for (const cfId of cfIds) {
        if (!order.includes(cfId)) order = [...order, cfId];
      }
      order = order.filter(id => !id.startsWith('cf_') || cfIds.includes(id));
      // Only update if actually changed to avoid re-render loop
      if (order.length === prev.length && order.every((id, i) => id === prev[i])) return prev;
      return order;
    });
  }, [customFields]);

  const saveColOrder = (newOrder: ColId[]) => {
    setColOrder(newOrder);
    api.put(`/api/preferences/${PREF_KEY}`, { value: newOrder }).catch(() => {});
  };

  const loadUsers = async () => {
    const res = await api.get('/api/users');
    setUsers(res.data.users);
  };

  const loadGroups = async () => {
    const res = await api.get('/api/groups');
    setGroups(res.data.groups);
  };

  const loadCustomFields = async () => {
    const res = await api.get('/api/custom-fields');
    setCustomFields(res.data.fields);
  };

  const syncUsers = async () => {
    setSyncing(true);
    try {
      const res = await api.get('/api/users/sync');
      setSyncResult({ synced: res.data.synced, new: res.data.new, deactivated: res.data.deactivated });
      loadUsers();
    } catch (error: any) {
      alert(error?.response?.data?.error || 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const connectSlack = async () => {
    setConnectingSlack(true);
    try {
      const res = await api.get('/api/slack/attach-url');
      window.location.href = res.data.url;
    } catch (error: any) {
      alert(error?.response?.data?.error || 'Could not start the Slack connection');
      setConnectingSlack(false);
    }
  };

  const addCustomField = async () => {
    if (!newFieldLabel.trim()) return;
    setAddingField(true);
    try {
      await api.post('/api/custom-fields', { label: newFieldLabel.trim() });
      setNewFieldLabel('');
      setShowAddField(false);
      await loadCustomFields();
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Error adding field');
    } finally {
      setAddingField(false);
    }
  };

  const deleteCustomField = async (id: number) => {
    if (!confirm('Delete this custom field? Data stored in this field will remain on users but won\'t be visible.')) return;
    await api.delete(`/api/custom-fields/${id}`);
    await loadCustomFields();
  };

  const downloadTemplate = async () => {
    try {
      const res = await api.get('/api/users/template', { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'koryo_users_template.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert('Error downloading template');
    }
    setShowImportMenu(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true);
    setShowImportMenu(false);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.post('/api/users/import', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setImportResult(res.data);
      await loadUsers();
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const toggleMember = (id: string) => {
    setSelectedMembers(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const createGroup = async () => {
    if (!groupName.trim() || selectedMembers.length === 0) {
      alert('Add a name and select at least one member');
      return;
    }
    await api.post('/api/groups', { name: groupName, member_ids: selectedMembers });
    setGroupName('');
    setSelectedMembers([]);
    setShowCreateGroup(false);
    loadGroups();
  };

  const deleteGroup = async (id: number) => {
    if (!confirm('Delete this group?')) return;
    await api.delete(`/api/groups/${id}`);
    loadGroups();
  };

  const saveUser = async (userId: string) => {
    try {
      const user = users.find(u => u.id === userId);
      await api.put(`/api/users/${userId}`, {
        join_date: editData.join_date,
        role: editData.role,
        custom_data: editData.custom_data,
      });
      if (editData.app_role !== (user?.app_role || 'end_user')) {
        await api.put(`/api/users/${userId}/app-role`, { app_role: editData.app_role });
      }
      setEditingUser(null);
      await loadUsers();
    } catch (error) {
      console.error('Error saving user:', error);
      alert('Error saving. Check console.');
    }
  };

  const openEditGroup = (g: any) => {
    setEditingGroup(g);
    setEditGroupName(g.name);
    setEditGroupMembers(g.member_ids || []);
  };

  const saveGroupEdit = async () => {
    await api.put(`/api/groups/${editingGroup.id}`, { name: editGroupName, member_ids: editGroupMembers });
    setEditingGroup(null);
    loadGroups();
  };

  const toggleEditMember = (id: string) => {
    setEditGroupMembers(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const getUserName = (id: string) => users.find(u => u.id === id)?.name || id;

  const deleteUser = async (userId: string, userName: string) => {
    if (!confirm(`Delete "${userName}"? This cannot be undone.`)) return;
    setDeletingUser(userId);
    try {
      await api.delete(`/api/users/${userId}`);
      await loadUsers();
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Error deleting user');
    } finally {
      setDeletingUser(null);
    }
  };

  const createUser = async () => {
    if (!createUserData.email.trim()) return alert('Email is required');
    setCreatingUser(true);
    try {
      await api.post('/api/users', {
        email: createUserData.email.trim(),
        app_role: createUserData.app_role,
        name: createUserData.name.trim() || undefined,
        role: createUserData.role.trim() || undefined,
        join_date: createUserData.join_date || undefined,
      });
      setShowCreateUser(false);
      setCreateUserData({ email: '', app_role: 'end_user', name: '', role: '', join_date: '' });
      await loadUsers();
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Error creating user');
    } finally {
      setCreatingUser(false);
    }
  };

  const updateSurveyChannel = async (userId: string, survey_channel: string) => {
    setUpdatingChannel(userId);
    try {
      await api.put(`/api/users/${userId}/survey-channel`, { survey_channel });
      await loadUsers();
    } finally {
      setUpdatingChannel(null);
    }
  };

  const sendSetupEmail = async (userId: string) => {
    setSendingSetup(userId);
    try {
      await api.post(`/api/users/${userId}/send-setup-email`);
      // Update local state immediately — no full reload needed
      setUsers(prev => prev.map(u => u.id === userId ? { ...u, needs_setup: false } : u));
    } catch (err: any) {
      alert(err?.response?.data?.error || 'Could not send setup email');
    } finally {
      setSendingSetup(null);
    }
  };

  // ── Sort ────────────────────────────────────────────────────────────────────
  const handleSort = (col: ColId) => {
    if (sortCol === col) {
      if (sortDir === 'asc') setSortDir('desc');
      else { setSortCol(null); setSortDir('asc'); }
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  // ── Drag-and-drop column reorder ─────────────────────────────────────────
  const handleDragStart = (e: React.DragEvent, col: ColId) => {
    setDragCol(col);
    e.dataTransfer.effectAllowed = 'move';
  };
  const handleDragOver = (e: React.DragEvent, col: ColId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverCol(col);
  };
  const handleDrop = (e: React.DragEvent, col: ColId) => {
    e.preventDefault();
    if (!dragCol || dragCol === col) { setDragCol(null); setDragOverCol(null); return; }
    const newOrder = [...colOrder];
    const fromIdx = newOrder.indexOf(dragCol);
    const toIdx = newOrder.indexOf(col);
    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, dragCol);
    saveColOrder(newOrder);
    setDragCol(null);
    setDragOverCol(null);
  };
  const handleDragEnd = () => { setDragCol(null); setDragOverCol(null); };

  // ── Filter + sort ─────────────────────────────────────────────────────────
  const displayedUsers = useMemo(() => {
    let list = [...users];
    if (filterText) {
      const q = filterText.toLowerCase();
      list = list.filter(u =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q)
      );
    }
    if (sortCol) {
      list.sort((a, b) => {
        let va = '', vb = '';
        if (sortCol.startsWith('cf_')) {
          const cfId = parseInt(sortCol.slice(3));
          const cf = customFields.find(f => f.id === cfId);
          va = cf ? (a.custom_data?.[cf.field_key] || '') : '';
          vb = cf ? (b.custom_data?.[cf.field_key] || '') : '';
        } else if (sortCol === 'app_role') {
          va = APP_ROLE_LABELS[a.app_role || 'end_user'];
          vb = APP_ROLE_LABELS[b.app_role || 'end_user'];
        } else if (sortCol === 'join_date') {
          va = a.join_date || '';
          vb = b.join_date || '';
        } else {
          va = (a[sortCol as keyof typeof a] as string) || '';
          vb = (b[sortCol as keyof typeof b] as string) || '';
        }
        const cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return list;
  }, [users, filterText, sortCol, sortDir, customFields]);

  // ── Column header renderer ───────────────────────────────────────────────
  const SortArrow = ({ col }: { col: ColId }) => {
    if (col === 'survey_channel') return null;
    if (sortCol !== col) return <span style={{ color: '#D1D5DB', fontSize: '11px', marginLeft: '3px' }}>↕</span>;
    return <span style={{ color: '#4F46E5', fontSize: '11px', marginLeft: '3px' }}>{sortDir === 'asc' ? '↑' : '↓'}</span>;
  };

  const thStyle = (col: ColId): React.CSSProperties => ({
    textAlign: 'left', padding: '10px 12px', fontSize: '0.8125rem', fontWeight: 500,
    color: sortCol === col ? '#4F46E5' : '#6B7280',
    cursor: col === 'survey_channel' ? 'grab' : 'pointer',
    userSelect: 'none',
    borderBottom: dragOverCol === col ? '2px solid #4F46E5' : '2px solid transparent',
    background: dragCol === col ? 'rgba(79,70,229,0.04)' : undefined,
    whiteSpace: 'nowrap',
    transition: 'color 0.1s',
  });

  const renderTh = (col: ColId) => {
    const isCf = col.startsWith('cf_');
    const cfId = isCf ? parseInt(col.slice(3)) : null;
    const cf = cfId !== null ? customFields.find(f => f.id === cfId) : null;
    const label = isCf ? (cf?.field_label || '') : COL_LABELS[col];

    return (
      <th
        key={col}
        draggable
        onDragStart={e => handleDragStart(e, col)}
        onDragOver={e => handleDragOver(e, col)}
        onDrop={e => handleDrop(e, col)}
        onDragEnd={handleDragEnd}
        onClick={() => col !== 'survey_channel' && handleSort(col)}
        style={thStyle(col)}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <span style={{ color: '#D1D5DB', fontSize: '10px', cursor: 'grab', marginRight: '1px' }} title="Drag to reorder">⠿</span>
          {label}
          <SortArrow col={col} />
          {isCf && cf && (
            <button
              onClick={e => { e.stopPropagation(); deleteCustomField(cf.id); }}
              title="Remove field"
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#D1D5DB', fontSize: '13px', lineHeight: 1, padding: '0 1px', marginLeft: '2px' }}
              onMouseEnter={e => (e.currentTarget.style.color = '#EF4444')}
              onMouseLeave={e => (e.currentTarget.style.color = '#D1D5DB')}
            >×</button>
          )}
        </span>
      </th>
    );
  };

  // ── Cell renderer ────────────────────────────────────────────────────────
  const renderTd = (col: ColId, user: any, isImported: boolean, isEditing: boolean) => {
    if (col === 'name') return (
      <td key={col} className="p-3 text-gray-800 font-medium" style={{ whiteSpace: 'nowrap' }}>
        {user.name}
        {isImported && (
          <span style={{ marginLeft: '6px', fontSize: '10px', padding: '1px 5px', borderRadius: '4px', background: '#EEF2FF', color: '#4F46E5', fontWeight: 500 }}>created</span>
        )}
      </td>
    );

    if (col === 'email') return (
      <td key={col} className="p-3 text-gray-500 text-sm">{user.email || '—'}</td>
    );

    if (col === 'role') return isEditing ? (
      <td key={col} className="p-2">
        <input
          type="text"
          className="border rounded p-1 text-sm w-full text-gray-800 bg-white"
          value={editData.role}
          onChange={e => setEditData(d => ({ ...d, role: e.target.value }))}
          placeholder="Job title..."
          style={{ minWidth: '100px' }}
        />
      </td>
    ) : (
      <td key={col} className="p-3 text-gray-500 text-sm">{user.role || '—'}</td>
    );

    if (col === 'app_role') return isEditing ? (
      <td key={col} className="p-2">
        <select
          value={editData.app_role}
          onChange={e => setEditData(d => ({ ...d, app_role: e.target.value }))}
          className="border rounded p-1 text-sm text-gray-800 bg-white"
          style={{ minWidth: '130px' }}
        >
          <option value="hr_admin">HR Admin</option>
          <option value="polls_creator">Polls Creator</option>
          <option value="end_user">End User</option>
        </select>
      </td>
    ) : (
      <td key={col} className="p-3 text-sm" style={{ whiteSpace: 'nowrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', alignItems: 'flex-start' }}>
          <span style={{ color: '#6B7280' }}>{APP_ROLE_LABELS[user.app_role || 'end_user']}</span>
          {user.needs_setup && (
            <button
              onClick={() => sendSetupEmail(user.id)}
              disabled={sendingSetup === user.id}
              title="Send password setup email to this user"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '4px',
                padding: '2px 8px', borderRadius: '99px', border: '1px solid #FCD34D',
                background: '#FFFBEB', color: '#92400E',
                fontSize: '0.7rem', fontWeight: 600, cursor: sendingSetup === user.id ? 'not-allowed' : 'pointer',
                opacity: sendingSetup === user.id ? 0.6 : 1,
                fontFamily: 'inherit', transition: 'all 0.15s', lineHeight: 1.4,
              }}
              onMouseEnter={e => { if (sendingSetup !== user.id) { (e.currentTarget as HTMLButtonElement).style.background = '#FEF3C7'; } }}
              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = '#FFFBEB'; }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
              </svg>
              {sendingSetup === user.id ? 'Sending...' : 'Send setup'}
            </button>
          )}
        </div>
      </td>
    );

    if (col === 'survey_channel') return (
      <td key={col} className="p-2">
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <button
            onClick={() => (!isImported && hasSlack) && updateSurveyChannel(user.id, 'slack')}
            disabled={updatingChannel === user.id || isImported || !hasSlack}
            title={!hasSlack ? 'Workspace not connected to Slack — email only' : isImported ? 'Manually created users can only receive via email' : 'Send via Slack'}
            style={{
              padding: '5px 7px', borderRadius: '7px 0 0 7px',
              border: '1px solid #e5e7eb', borderRight: 'none', background: '#f9fafb',
              cursor: (isImported || !hasSlack) ? 'not-allowed' : 'pointer',
              opacity: (isImported || !hasSlack) ? 0.35 : 1, display: 'flex', alignItems: 'center',
            }}
          >
            <svg width="15" height="15" viewBox="0 0 54 54" xmlns="http://www.w3.org/2000/svg" style={{ opacity: (user.survey_channel || 'slack') === 'slack' ? 1 : 0.3 }}>
              <path d="M19.712.133a5.381 5.381 0 0 0-5.376 5.387 5.381 5.381 0 0 0 5.376 5.386h5.376V5.52A5.381 5.381 0 0 0 19.712.133m0 14.365H5.376A5.381 5.381 0 0 0 0 19.884a5.381 5.381 0 0 0 5.376 5.387h14.336a5.381 5.381 0 0 0 5.376-5.387 5.381 5.381 0 0 0-5.376-5.386" fill="#36C5F0"/>
              <path d="M53.76 19.884a5.381 5.381 0 0 0-5.376-5.386 5.381 5.381 0 0 0-5.376 5.386v5.387h5.376a5.381 5.381 0 0 0 5.376-5.387m-14.336 0V5.52A5.381 5.381 0 0 0 34.048.133a5.381 5.381 0 0 0-5.376 5.387v14.364a5.381 5.381 0 0 0 5.376 5.387 5.381 5.381 0 0 0 5.376-5.387" fill="#2EB67D"/>
              <path d="M34.048 54a5.381 5.381 0 0 0 5.376-5.387 5.381 5.381 0 0 0-5.376-5.386h-5.376v5.386A5.381 5.381 0 0 0 34.048 54m0-14.365h14.336a5.381 5.381 0 0 0 5.376-5.386 5.381 5.381 0 0 0-5.376-5.387H34.048a5.381 5.381 0 0 0-5.376 5.387 5.381 5.381 0 0 0 5.376 5.386" fill="#ECB22E"/>
              <path d="M0 34.249a5.381 5.381 0 0 0 5.376 5.386 5.381 5.381 0 0 0 5.376-5.386v-5.387H5.376A5.381 5.381 0 0 0 0 34.249m14.336 0v14.364A5.381 5.381 0 0 0 19.712 54a5.381 5.381 0 0 0 5.376-5.387V34.249a5.381 5.381 0 0 0-5.376-5.387 5.381 5.381 0 0 0-5.376 5.387" fill="#E01E5A"/>
            </svg>
          </button>
          <button
            onClick={() => updateSurveyChannel(user.id, 'email')}
            disabled={updatingChannel === user.id || !user.email}
            title={user.email ? 'Send via email' : 'No email address stored'}
            style={{
              padding: '5px 7px', borderRadius: '0 7px 7px 0',
              border: '1px solid #e5e7eb',
              background: (!hasSlack || user.survey_channel === 'email') ? '#4F46E5' : '#f9fafb',
              cursor: user.email ? 'pointer' : 'not-allowed',
              opacity: user.email ? 1 : 0.4, display: 'flex', alignItems: 'center',
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={(!hasSlack || user.survey_channel === 'email') ? 'white' : '#9ca3af'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
            </svg>
          </button>
        </div>
        {user.survey_channel === 'email' && !user.email && (
          <p style={{ color: '#EF4444', fontSize: '10px', marginTop: '2px' }}>⚠ No email</p>
        )}
      </td>
    );

    if (col === 'join_date') return isEditing ? (
      <td key={col} className="p-2">
        <input
          type="date"
          className="border rounded p-1 text-sm text-gray-800 bg-white"
          value={editData.join_date}
          onChange={e => setEditData(d => ({ ...d, join_date: e.target.value }))}
        />
      </td>
    ) : (
      <td key={col} className="p-3 text-gray-500 text-sm">
        {user.join_date ? new Date(user.join_date).toLocaleDateString('en-GB') : '—'}
      </td>
    );

    // Custom field
    if (col.startsWith('cf_')) {
      const cfId = parseInt(col.slice(3));
      const cf = customFields.find(f => f.id === cfId);
      if (!cf) return <td key={col} />;
      return isEditing ? (
        <td key={col} className="p-2">
          <input
            type="text"
            className="border rounded p-1 text-sm w-full text-gray-800 bg-white"
            value={editData.custom_data[cf.field_key] || ''}
            onChange={e => setEditData(d => ({ ...d, custom_data: { ...d.custom_data, [cf.field_key]: e.target.value } }))}
            placeholder={cf.field_label}
            style={{ minWidth: '80px' }}
          />
        </td>
      ) : (
        <td key={col} className="p-3 text-gray-500 text-sm">
          {(user.custom_data || {})[cf.field_key] || '—'}
        </td>
      );
    }

    return <td key={col} />;
  };

  return (
    <div className="page-container p-6" style={{ minHeight: '100%' }}>
      <div style={{ width: '100%' }}>
        <div className="flex items-center gap-3 mb-6">
          <div style={{ width: '42px', height: '42px', borderRadius: '10px', backgroundColor: 'rgba(129,140,248,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#818CF8', flexShrink: 0 }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Users</h1>
        </div>

        {/* Sync result banner */}
        {syncResult && (
          <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '10px', padding: '12px 16px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <p style={{ fontWeight: 600, color: '#1D4ED8', fontSize: '0.875rem' }}>Sync complete</p>
              <p style={{ fontSize: '0.8rem', color: '#1E40AF', marginTop: '2px' }}>
                {syncResult.new} new · {syncResult.deactivated} deactivated · {syncResult.synced} total active
              </p>
            </div>
            <button onClick={() => setSyncResult(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6B7280', fontSize: '18px', lineHeight: 1 }}>×</button>
          </div>
        )}

        {/* Import result banner */}
        {importResult && (
          <div style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '10px', padding: '12px 16px', marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <p style={{ fontWeight: 600, color: '#15803D', fontSize: '0.875rem' }}>Import complete</p>
              <p style={{ fontSize: '0.8rem', color: '#166534', marginTop: '2px' }}>
                {importResult.created} created · {importResult.updated} updated · {importResult.skipped} skipped
              </p>
              {importResult.errors.length > 0 && (
                <p style={{ fontSize: '0.75rem', color: '#92400E', marginTop: '4px' }}>{importResult.errors.slice(0, 3).join(' · ')}</p>
              )}
            </div>
            <button onClick={() => setImportResult(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6B7280', fontSize: '18px', lineHeight: 1 }}>×</button>
          </div>
        )}

        {/* USERS */}
        <div className="bg-white rounded-xl shadow p-6 mb-6" style={{ position: 'relative', zIndex: 10 }}>
          <div className="flex justify-between items-center mb-4" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <h2 className="font-semibold text-gray-700 text-lg">Workspace members</h2>
            <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
              <button
                onClick={() => { loadUsers(); loadGroups(); loadCustomFields(); }}
                className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-300 text-sm"
              >
                Refresh
              </button>

              {/* Import Data dropdown */}
              <div style={{ position: 'relative' }} ref={importMenuRef}>
                <button
                  data-tour="users-import"
                  onClick={() => setShowImportMenu(v => !v)}
                  disabled={importing}
                  style={{
                    padding: '8px 14px', borderRadius: '8px', border: '1.5px solid #E5E7EB',
                    background: 'white', color: '#374151', fontSize: '0.875rem', fontWeight: 500,
                    cursor: importing ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                    fontFamily: 'inherit',
                  }}
                >
                  {importing ? 'Importing...' : (
                    <>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
                      </svg>
                      Import data
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"/></svg>
                    </>
                  )}
                </button>
                {showImportMenu && (
                  <div data-tour="users-import" style={{
                    position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 9999,
                    background: 'white', border: '1px solid #E5E7EB', borderRadius: '10px',
                    boxShadow: '0 4px 20px rgba(0,0,0,0.1)', minWidth: '180px', overflow: 'hidden',
                  }}>
                    <button
                      onClick={downloadTemplate}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', width: '100%', padding: '10px 14px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.875rem', color: '#374151', textAlign: 'left', fontFamily: 'inherit' }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#F9FAFB')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'none')}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                      </svg>
                      Download template
                    </button>
                    <div style={{ borderTop: '1px solid #F3F4F6' }} />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      style={{ display: 'flex', alignItems: 'center', gap: '10px', width: '100%', padding: '10px 14px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.875rem', color: '#374151', textAlign: 'left', fontFamily: 'inherit' }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#F9FAFB')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'none')}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
                      </svg>
                      Upload file
                    </button>
                  </div>
                )}
                <input ref={fileInputRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleFileUpload} />
              </div>

              <button
                data-tour="users-create"
                onClick={() => setShowCreateUser(true)}
                style={{
                  padding: '8px 14px', borderRadius: '8px', border: '1.5px solid #E5E7EB',
                  background: 'white', color: '#374151', fontSize: '0.875rem', fontWeight: 500,
                  cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'inherit',
                }}
              >
                + Create user
              </button>
              <button
                data-tour="users-slack"
                onClick={hasSlack ? syncUsers : connectSlack}
                disabled={syncing || connectingSlack}
                className="btn-liquid"
                title={hasSlack ? undefined : 'Connect this company to a Slack workspace to import its members'}
              >
                {hasSlack ? (syncing ? 'Syncing...' : 'Sync from Slack') : (connectingSlack ? 'Redirecting...' : 'Connect Slack')}
              </button>
            </div>
          </div>

          {/* Filter input */}
          {users.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <div style={{ position: 'relative', maxWidth: '280px' }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                  style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}>
                  <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
                <input
                  type="text"
                  placeholder="Filter by name, email or role..."
                  value={filterText}
                  onChange={e => setFilterText(e.target.value)}
                  style={{
                    width: '100%', padding: '7px 10px 7px 32px', border: '1px solid #E5E7EB',
                    borderRadius: '8px', fontSize: '0.8125rem', color: '#374151', background: '#FAFAFA',
                    outline: 'none', fontFamily: 'inherit',
                  }}
                  onFocus={e => (e.currentTarget.style.borderColor = '#818CF8')}
                  onBlur={e => (e.currentTarget.style.borderColor = '#E5E7EB')}
                />
                {filterText && (
                  <button
                    onClick={() => setFilterText('')}
                    style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#9CA3AF', fontSize: '16px', lineHeight: 1, padding: 0 }}
                  >×</button>
                )}
              </div>
              {filterText && (
                <p style={{ fontSize: '0.75rem', color: '#9CA3AF', marginTop: '4px' }}>
                  {displayedUsers.length} of {users.length} users
                </p>
              )}
            </div>
          )}

          {users.length > 0 && (
            <div className="table-scroll-mobile overflow-x-auto">
              <table className="w-full" style={{ minWidth: '700px', borderCollapse: 'collapse' }}>
                <thead style={{ background: '#F9FAFB', borderBottom: '1px solid #F3F4F6' }}>
                  <tr>
                    {colOrder.map(col => renderTh(col))}
                    {/* Actions — fixed, not reorderable */}
                    <th style={{ textAlign: 'left', padding: '10px 12px', fontSize: '0.8125rem', fontWeight: 500, color: '#6B7280', whiteSpace: 'nowrap' }}>Actions</th>
                    {/* Add field — always last */}
                    {customFields.length < 3 && (
                      <th style={{ padding: '10px 12px' }}>
                        {showAddField ? (
                          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <input
                              autoFocus
                              className="border rounded p-1 text-xs text-gray-800 bg-white"
                              style={{ width: '110px' }}
                              placeholder="Field name..."
                              value={newFieldLabel}
                              onChange={e => setNewFieldLabel(e.target.value)}
                              onKeyDown={e => { if (e.key === 'Enter') addCustomField(); if (e.key === 'Escape') { setShowAddField(false); setNewFieldLabel(''); } }}
                            />
                            <button
                              onClick={addCustomField}
                              disabled={addingField || !newFieldLabel.trim()}
                              style={{ background: '#4F46E5', border: 'none', borderRadius: '4px', color: 'white', fontSize: '11px', padding: '2px 7px', cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {addingField ? '...' : 'Add'}
                            </button>
                            <button
                              onClick={() => { setShowAddField(false); setNewFieldLabel(''); }}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9CA3AF', fontSize: '14px', lineHeight: 1 }}
                            >×</button>
                          </span>
                        ) : (
                          <button
                            data-tour="users-add-field"
                            onClick={() => setShowAddField(true)}
                            title="Add custom field"
                            style={{ display: 'flex', alignItems: 'center', gap: '3px', background: 'none', border: '1.5px dashed #D1D5DB', borderRadius: '6px', color: '#9CA3AF', fontSize: '11px', fontWeight: 500, padding: '2px 8px', cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
                            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = '#4F46E5'; (e.currentTarget as HTMLButtonElement).style.color = '#4F46E5'; }}
                            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.borderColor = '#D1D5DB'; (e.currentTarget as HTMLButtonElement).style.color = '#9CA3AF'; }}
                          >
                            + Add field
                          </button>
                        )}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {displayedUsers.length === 0 ? (
                    <tr>
                      <td colSpan={colOrder.length + 2} style={{ padding: '24px', textAlign: 'center', color: '#9CA3AF', fontSize: '0.875rem' }}>
                        No users match "{filterText}"
                      </td>
                    </tr>
                  ) : displayedUsers.map((user, rowIdx) => {
                    const isImported = !user.slack_user_id;
                    const isEditing = editingUser === user.id;
                    return (
                      <tr key={user.id} style={{ borderBottom: '1px solid #F9FAFB' }} className="hover:bg-gray-50">
                        {colOrder.map(col => renderTd(col, user, isImported, isEditing))}

                        {/* Actions */}
                        {isEditing ? (
                          <td className="p-2">
                            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                              <button onClick={() => saveUser(user.id)} className="bg-green-600 text-white px-2 py-1 rounded text-xs">Save</button>
                              <button onClick={() => setEditingUser(null)} className="bg-gray-200 text-gray-700 px-2 py-1 rounded text-xs">Cancel</button>
                            </div>
                          </td>
                        ) : (
                          <td className="p-3">
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              <button
                                title="Edit"
                                data-tour={rowIdx === 0 ? 'users-edit' : undefined}
                                onClick={() => {
                                  setEditingUser(user.id);
                                  setEditData({
                                    join_date: user.join_date?.split('T')[0] || '',
                                    role: user.role || '',
                                    app_role: user.app_role || 'end_user',
                                    custom_data: { ...(user.custom_data || {}) },
                                  });
                                }}
                                style={{ background: 'rgba(129,140,248,0.1)', border: 'none', borderRadius: '6px', padding: '5px 6px', cursor: 'pointer', color: '#818CF8', display: 'flex', alignItems: 'center', transition: 'background 0.15s' }}
                                onMouseEnter={e => (e.currentTarget.style.background = 'rgba(129,140,248,0.2)')}
                                onMouseLeave={e => (e.currentTarget.style.background = 'rgba(129,140,248,0.1)')}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                                </svg>
                              </button>
                              <button
                                title="Delete"
                                disabled={deletingUser === user.id}
                                onClick={() => deleteUser(user.id, user.name)}
                                style={{ background: 'rgba(239,68,68,0.08)', border: 'none', borderRadius: '6px', padding: '5px 6px', cursor: 'pointer', color: '#F87171', display: 'flex', alignItems: 'center', transition: 'background 0.15s', opacity: deletingUser === user.id ? 0.5 : 1 }}
                                onMouseEnter={e => (e.currentTarget.style.background = 'rgba(239,68,68,0.16)')}
                                onMouseLeave={e => (e.currentTarget.style.background = 'rgba(239,68,68,0.08)')}
                              >
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                                </svg>
                              </button>
                            </div>
                          </td>
                        )}
                        {/* Empty td for + Add field column */}
                        {customFields.length < 3 && <td />}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {users.length === 0 && (
            <p className="text-gray-400 text-sm">No users yet. Click "Sync from Slack" to import them.</p>
          )}
        </div>

        {/* GROUPS */}
        <div className="bg-white rounded-xl shadow p-6" data-tour="users-groups">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-semibold text-gray-700 text-lg">Groups</h2>
            <button onClick={() => setShowCreateGroup(!showCreateGroup)} className="btn-liquid">
              + Create group
            </button>
          </div>

          {showCreateGroup && (
            <div className="border rounded-xl p-4 mb-4 bg-gray-50">
              <input
                className="w-full border rounded-lg p-2 mb-3 text-gray-800"
                placeholder="Group name (e.g. Engineering, HR...)"
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
              />
              <p className="text-sm text-gray-500 mb-2">Select members:</p>
              <div className="divide-y border rounded-lg bg-white mb-3 max-h-48 overflow-y-auto">
                {users.map(user => (
                  <label key={user.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                    <input type="checkbox" checked={selectedMembers.includes(user.id)} onChange={() => toggleMember(user.id)} className="accent-blue-600" />
                    <span className="text-gray-700 text-sm">{user.name}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-500">{selectedMembers.length} member{selectedMembers.length !== 1 ? 's' : ''} selected</span>
                <div className="flex gap-2">
                  <button onClick={() => setShowCreateGroup(false)} className="bg-gray-200 text-gray-700 px-3 py-1 rounded-lg text-sm">Cancel</button>
                  <button onClick={createGroup} className="bg-blue-600 text-white px-3 py-1 rounded-lg text-sm hover:bg-blue-700">Save group</button>
                </div>
              </div>
            </div>
          )}

          {groups.length === 0 ? (
            <p className="text-gray-400 text-sm">No groups yet.</p>
          ) : (
            groups.map(g => (
              <div key={g.id} className="border-b last:border-0">
                <div className="flex justify-between items-center py-3">
                  <div>
                    <p className="font-medium text-gray-800">{g.name}</p>
                    <button
                      onClick={() => setExpandedGroupMembers(expandedGroupMembers === g.id ? null : g.id)}
                      className="text-sm text-indigo-500 hover:text-indigo-700"
                    >
                      {g.member_ids?.length} member{g.member_ids?.length !== 1 ? 's' : ''} {expandedGroupMembers === g.id ? '▲' : '▼'}
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => openEditGroup(g)} className="text-blue-500 hover:text-blue-700 text-sm">Edit</button>
                    <button onClick={() => deleteGroup(g.id)} className="text-red-400 hover:text-red-600 text-sm">Delete</button>
                  </div>
                </div>
                {expandedGroupMembers === g.id && (
                  <div className="pb-3 pl-2">
                    <div className="border rounded-lg bg-gray-50 divide-y">
                      {g.member_ids?.map((id: string) => (
                        <div key={id} className="px-3 py-2 text-sm text-gray-700">{getUserName(id)}</div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* MODAL CREATE USER */}
        {showCreateUser && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md">
              <h2 className="font-bold text-gray-800 mb-1">Create user</h2>
              <p className="text-sm text-gray-500 mb-4">Surveys will be sent via email.</p>

              <div className="flex flex-col gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Email <span className="text-red-500">*</span></label>
                  <input
                    className="w-full border rounded-lg p-2 text-gray-800 text-sm"
                    placeholder="user@company.com"
                    type="email"
                    value={createUserData.email}
                    onChange={e => setCreateUserData(d => ({ ...d, email: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Access <span className="text-red-500">*</span></label>
                  <select
                    className="w-full border rounded-lg p-2 text-gray-800 text-sm bg-white"
                    value={createUserData.app_role}
                    onChange={e => setCreateUserData(d => ({ ...d, app_role: e.target.value }))}
                  >
                    <option value="end_user">End User</option>
                    <option value="polls_creator">Polls Creator</option>
                    <option value="hr_admin">HR Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Name</label>
                  <input
                    className="w-full border rounded-lg p-2 text-gray-800 text-sm"
                    placeholder="Full name (optional)"
                    value={createUserData.name}
                    onChange={e => setCreateUserData(d => ({ ...d, name: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Job role</label>
                  <input
                    className="w-full border rounded-lg p-2 text-gray-800 text-sm"
                    placeholder="e.g. Engineer, Manager... (optional)"
                    value={createUserData.role}
                    onChange={e => setCreateUserData(d => ({ ...d, role: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Start date</label>
                  <input
                    className="w-full border rounded-lg p-2 text-gray-800 text-sm"
                    type="date"
                    value={createUserData.join_date}
                    onChange={e => setCreateUserData(d => ({ ...d, join_date: e.target.value }))}
                  />
                </div>
              </div>

              <div className="flex gap-2 mt-5">
                <button
                  onClick={() => { setShowCreateUser(false); setCreateUserData({ email: '', app_role: 'end_user', name: '', role: '', join_date: '' }); }}
                  className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm"
                >
                  Cancel
                </button>
                <button
                  onClick={createUser}
                  disabled={creatingUser || !createUserData.email.trim()}
                  className="flex-1 bg-blue-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-blue-700"
                  style={{ opacity: creatingUser || !createUserData.email.trim() ? 0.6 : 1, cursor: creatingUser || !createUserData.email.trim() ? 'not-allowed' : 'pointer' }}
                >
                  {creatingUser ? 'Creating...' : 'Create user'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL EDIT GROUP */}
        {editingGroup && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md max-h-[80vh] overflow-y-auto">
              <h2 className="font-bold text-gray-800 mb-4">Edit group</h2>
              <input
                className="w-full border rounded-lg p-2 mb-3 text-gray-800"
                placeholder="Group name"
                value={editGroupName}
                onChange={e => setEditGroupName(e.target.value)}
              />
              <p className="text-sm text-gray-500 mb-2">Members:</p>
              <div className="divide-y border rounded-lg bg-white mb-4 max-h-48 overflow-y-auto">
                {users.map(user => (
                  <label key={user.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                    <input type="checkbox" checked={editGroupMembers.includes(user.id)} onChange={() => toggleEditMember(user.id)} className="accent-blue-600" />
                    <span className="text-gray-700 text-sm">{user.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-sm text-gray-500 mb-4">{editGroupMembers.length} member{editGroupMembers.length !== 1 ? 's' : ''} selected</p>
              <div className="flex gap-2">
                <button onClick={() => setEditingGroup(null)} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg">Cancel</button>
                <button onClick={saveGroupEdit} className="flex-1 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700">Save changes</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

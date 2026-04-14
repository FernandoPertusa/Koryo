'use client';
import { useState, useEffect } from 'react';
import api from '../lib/api';

export default function UsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [editingUser, setEditingUser] = useState<string | null>(null);
  const [editData, setEditData] = useState<{join_date: string, role: string, app_role: string}>({ join_date: '', role: '', app_role: 'end_user' });
  const [updatingAppRole, setUpdatingAppRole] = useState<string | null>(null);
  const [updatingChannel, setUpdatingChannel] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<any | null>(null);
  const [expandedGroupMembers, setExpandedGroupMembers] = useState<number | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupMembers, setEditGroupMembers] = useState<string[]>([]);

  useEffect(() => {
    loadUsers();
    loadGroups();
  }, []);

  const loadUsers = async () => {
    const res = await api.get('/api/users');
    setUsers(res.data.users);
  };

  const loadGroups = async () => {
    const res = await api.get('/api/groups');
    setGroups(res.data.groups);
  };

  const syncUsers = async () => {
    setSyncing(true);
    const res = await api.get('/api/users/sync');
    setSyncing(false);
    alert(`${res.data.synced} users synced`);
    loadUsers();
  };

  const toggleMember = (id: string) => {
    setSelectedMembers(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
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
      await api.put(`/api/users/${userId}`, { join_date: editData.join_date, role: editData.role });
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
    await api.put(`/api/groups/${editingGroup.id}`, {
      name: editGroupName,
      member_ids: editGroupMembers
    });
    setEditingGroup(null);
    loadGroups();
  };

  const toggleEditMember = (id: string) => {
    setEditGroupMembers(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const getUserName = (id: string) => users.find(u => u.id === id)?.name || id;

  const updateAppRole = async (userId: string, app_role: string) => {
    setUpdatingAppRole(userId);
    try {
      await api.put(`/api/users/${userId}/app-role`, { app_role });
      await loadUsers();
    } finally {
      setUpdatingAppRole(null);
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

  const APP_ROLE_LABELS: Record<string, string> = {
    hr_admin: 'HR Admin',
    polls_creator: 'Polls Creator',
    end_user: 'End User',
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

        {/* USERS */}
        <div className="bg-white rounded-xl shadow p-6 mb-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-semibold text-gray-700 text-lg">Workspace members</h2>
            <div className="flex gap-2">
              <button
                onClick={() => { loadUsers(); loadGroups(); }}
                className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-300 text-sm"
              >
                Refresh
              </button>
              <button
                onClick={syncUsers}
                disabled={syncing}
                className="btn-liquid"              >
                {syncing ? 'Syncing...' : 'Sync from Slack'}
              </button>
            </div>
          </div>

          {users.length > 0 && (
            <div className="table-scroll-mobile overflow-x-auto">
              <table className="w-full" style={{ minWidth: '700px' }}>
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Name</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Email</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Job role</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Access</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Survey channel</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Start date</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map(user => (
                    <tr key={user.id} className="border-b last:border-0 hover:bg-gray-50">
                      <td className="p-3 text-gray-800 font-medium">{user.name}</td>
                      <td className="p-3 text-gray-500 text-sm">{user.email || '—'}</td>

                      {editingUser === user.id ? (
                        <td className="p-2">
                          <input
                            type="text"
                            className="border rounded p-1 text-sm w-full text-gray-800 bg-white"
                            value={editData.role}
                            onChange={e => setEditData(d => ({ ...d, role: e.target.value }))}
                            placeholder="Job title..."
                          />
                        </td>
                      ) : (
                        <td className="p-3 text-gray-500 text-sm">{user.role || '—'}</td>
                      )}

                      {/* App role */}
                      {editingUser === user.id ? (
                        <td className="p-2">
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
                        <td className="p-3 text-gray-500 text-sm">{APP_ROLE_LABELS[user.app_role || 'end_user']}</td>
                      )}

                      {/* Survey channel toggle */}
                      <td className="p-2">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => updateSurveyChannel(user.id, 'slack')}
                            disabled={updatingChannel === user.id}
                            title="Slack"
                            style={{
                              padding: '3px 8px',
                              borderRadius: '6px 0 0 6px',
                              border: '1px solid #d1d5db',
                              borderRight: 'none',
                              fontSize: '12px',
                              fontWeight: (user.survey_channel || 'slack') === 'slack' ? 700 : 400,
                              background: (user.survey_channel || 'slack') === 'slack' ? '#4F46E5' : '#f9fafb',
                              color: (user.survey_channel || 'slack') === 'slack' ? 'white' : '#6b7280',
                              cursor: 'pointer',
                              transition: 'all .15s',
                            }}
                          >
                            Slack
                          </button>
                          <button
                            onClick={() => updateSurveyChannel(user.id, 'email')}
                            disabled={updatingChannel === user.id}
                            title={user.email ? 'Email' : 'No email address stored'}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '0 6px 6px 0',
                              border: '1px solid #d1d5db',
                              fontSize: '12px',
                              fontWeight: user.survey_channel === 'email' ? 700 : 400,
                              background: user.survey_channel === 'email' ? '#4F46E5' : '#f9fafb',
                              color: user.survey_channel === 'email' ? 'white' : '#6b7280',
                              cursor: user.email ? 'pointer' : 'not-allowed',
                              opacity: user.email ? 1 : 0.5,
                              transition: 'all .15s',
                            }}
                          >
                            Email
                          </button>
                        </div>
                        {user.survey_channel === 'email' && !user.email && (
                          <p style={{ color: '#EF4444', fontSize: '10px', marginTop: '2px' }}>⚠ No email</p>
                        )}
                      </td>

                      {editingUser === user.id ? (
                        <td className="p-2">
                          <input
                            type="date"
                            className="border rounded p-1 text-sm text-gray-800 bg-white"
                            value={editData.join_date}
                            onChange={e => setEditData(d => ({ ...d, join_date: e.target.value }))}
                          />
                        </td>
                      ) : (
                        <td className="p-3 text-gray-500 text-sm">
                          {user.join_date ? new Date(user.join_date).toLocaleDateString('en-GB') : '—'}
                        </td>
                      )}

                      {editingUser === user.id ? (
                        <td className="p-2 flex gap-1">
                          <button
                            onClick={() => saveUser(user.id)}
                            className="bg-green-600 text-white px-2 py-1 rounded text-xs"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setEditingUser(null)}
                            className="bg-gray-200 text-gray-700 px-2 py-1 rounded text-xs"
                          >
                            Cancel
                          </button>
                        </td>
                      ) : (
                        <td className="p-3">
                          <button
                            onClick={() => {
                              setEditingUser(user.id);
                              setEditData({
                                join_date: user.join_date?.split('T')[0] || '',
                                role: user.role || '',
                                app_role: user.app_role || 'end_user',
                              });
                            }}
                            className="text-blue-500 hover:text-blue-700 text-xs"
                          >
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {users.length === 0 && (
            <p className="text-gray-400 text-sm">No users yet. Click "Sync from Slack" to import them.</p>
          )}
        </div>

        {/* GROUPS */}
        <div className="bg-white rounded-xl shadow p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-semibold text-gray-700 text-lg">Groups</h2>
            <button
              onClick={() => setShowCreateGroup(!showCreateGroup)}
              className="btn-liquid"
            >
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
                    <input
                      type="checkbox"
                      checked={selectedMembers.includes(user.id)}
                      onChange={() => toggleMember(user.id)}
                      className="accent-blue-600"
                    />
                    <span className="text-gray-700 text-sm">{user.name}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-500">
                  {selectedMembers.length} member{selectedMembers.length !== 1 ? 's' : ''} selected
                </span>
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
                    <input
                      type="checkbox"
                      checked={editGroupMembers.includes(user.id)}
                      onChange={() => toggleEditMember(user.id)}
                      className="accent-blue-600"
                    />
                    <span className="text-gray-700 text-sm">{user.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-sm text-gray-500 mb-4">
                {editGroupMembers.length} member{editGroupMembers.length !== 1 ? 's' : ''} selected
              </p>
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
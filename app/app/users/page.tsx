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
  const [editData, setEditData] = useState<{join_date: string, role: string}>({ join_date: '', role: '' });
  const [editingGroup, setEditingGroup] = useState<any | null>(null);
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
    alert(`${res.data.synced} usuarios sincronizados`);
    loadUsers();
  };

  const toggleMember = (id: string) => {
    setSelectedMembers(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const createGroup = async () => {
    if (!groupName.trim() || selectedMembers.length === 0) {
      alert('Añade un nombre y selecciona al menos un miembro');
      return;
    }
    await api.post('/api/groups', { name: groupName, member_ids: selectedMembers });
    setGroupName('');
    setSelectedMembers([]);
    setShowCreateGroup(false);
    loadGroups();
  };

  const deleteGroup = async (id: number) => {
    if (!confirm('¿Eliminar este grupo?')) return;
    await api.delete(`/api/groups/${id}`);
    loadGroups();
  };

  const saveUser = async (userId: string) => {
    await api.put(`/api/users/${userId}`, editData);
    setEditingUser(null);
    loadUsers();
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

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">👥 Usuarios</h1>

        {/* USUARIOS */}
        <div className="bg-white rounded-xl shadow p-6 mb-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-semibold text-gray-700 text-lg">Miembros del workspace</h2>
            <div className="flex gap-2">
              <button
                onClick={() => { loadUsers(); loadGroups(); }}
                className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-300 text-sm"
              >
                Actualizar
              </button>
              <button
                onClick={syncUsers}
                disabled={syncing}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm"
              >
                {syncing ? 'Sincronizando...' : 'Sincronizar desde Slack'}
              </button>
            </div>
          </div>

          {users.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Nombre</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Email</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Cargo</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Fecha incorporación</th>
                    <th className="text-left p-3 text-gray-600 font-medium text-sm">Acciones</th>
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
                            className="border rounded p-1 text-sm w-full"
                            value={editData.role}
                            onChange={e => setEditData(d => ({ ...d, role: e.target.value }))}
                            placeholder="Cargo..."
                          />
                        </td>
                      ) : (
                        <td className="p-3 text-gray-500 text-sm">{user.role || '—'}</td>
                      )}

                      {editingUser === user.id ? (
                        <td className="p-2">
                          <input
                            type="date"
                            className="border rounded p-1 text-sm"
                            value={editData.join_date}
                            onChange={e => setEditData(d => ({ ...d, join_date: e.target.value }))}
                          />
                        </td>
                      ) : (
                        <td className="p-3 text-gray-500 text-sm">
                          {user.join_date ? new Date(user.join_date).toLocaleDateString('es-ES') : '—'}
                        </td>
                      )}

                      {editingUser === user.id ? (
                        <td className="p-2 flex gap-1">
                          <button
                            onClick={() => saveUser(user.id)}
                            className="bg-green-600 text-white px-2 py-1 rounded text-xs"
                          >
                            Guardar
                          </button>
                          <button
                            onClick={() => setEditingUser(null)}
                            className="bg-gray-200 text-gray-700 px-2 py-1 rounded text-xs"
                          >
                            Cancelar
                          </button>
                        </td>
                      ) : (
                        <td className="p-3">
                          <button
                            onClick={() => {
                              setEditingUser(user.id);
                              setEditData({
                                join_date: user.join_date?.split('T')[0] || '',
                                role: user.role || ''
                              });
                            }}
                            className="text-blue-500 hover:text-blue-700 text-xs"
                          >
                            Editar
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
            <p className="text-gray-400 text-sm">No hay usuarios. Pulsa "Sincronizar desde Slack" para importarlos.</p>
          )}
        </div>

        {/* GRUPOS */}
        <div className="bg-white rounded-xl shadow p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="font-semibold text-gray-700 text-lg">Grupos</h2>
            <button
              onClick={() => setShowCreateGroup(!showCreateGroup)}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 text-sm"
            >
              + Crear grupo
            </button>
          </div>

          {showCreateGroup && (
            <div className="border rounded-xl p-4 mb-4 bg-gray-50">
              <input
                className="w-full border rounded-lg p-2 mb-3 text-gray-800"
                placeholder="Nombre del grupo (ej: Finanzas, HR...)"
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
              />
              <p className="text-sm text-gray-500 mb-2">Selecciona los miembros:</p>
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
                <span className="text-sm text-gray-500">{selectedMembers.length} miembro{selectedMembers.length !== 1 ? 's' : ''} seleccionado{selectedMembers.length !== 1 ? 's' : ''}</span>
                <div className="flex gap-2">
                  <button onClick={() => setShowCreateGroup(false)} className="bg-gray-200 text-gray-700 px-3 py-1 rounded-lg text-sm">Cancelar</button>
                  <button onClick={createGroup} className="bg-blue-600 text-white px-3 py-1 rounded-lg text-sm hover:bg-blue-700">Guardar grupo</button>
                </div>
              </div>
            </div>
          )}

          {groups.length === 0 ? (
            <p className="text-gray-400 text-sm">No hay grupos todavía.</p>
          ) : (
            groups.map(g => (
              <div key={g.id} className="flex justify-between items-center border-b py-3 last:border-0">
                <div>
                  <p className="font-medium text-gray-800">{g.name}</p>
                  <p className="text-sm text-gray-400">
                    {g.member_ids?.length} miembro{g.member_ids?.length !== 1 ? 's' : ''}: {g.member_ids?.map(getUserName).join(', ')}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => openEditGroup(g)}
                    className="text-blue-500 hover:text-blue-700 text-sm"
                  >
                    Editar
                  </button>
                  <button
                    onClick={() => deleteGroup(g.id)}
                    className="text-red-400 hover:text-red-600 text-sm"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* MODAL EDITAR GRUPO */}
        {editingGroup && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md max-h-[80vh] overflow-y-auto">
              <h2 className="font-bold text-gray-800 mb-4">Editar grupo</h2>
              <input
                className="w-full border rounded-lg p-2 mb-3 text-gray-800"
                placeholder="Nombre del grupo"
                value={editGroupName}
                onChange={e => setEditGroupName(e.target.value)}
              />
              <p className="text-sm text-gray-500 mb-2">Miembros:</p>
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
              <p className="text-sm text-gray-500 mb-4">{editGroupMembers.length} miembro{editGroupMembers.length !== 1 ? 's' : ''} seleccionado{editGroupMembers.length !== 1 ? 's' : ''}</p>
              <div className="flex gap-2">
                <button
                  onClick={() => setEditingGroup(null)}
                  className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg"
                >
                  Cancelar
                </button>
                <button
                  onClick={saveGroupEdit}
                  className="flex-1 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700"
                >
                  Guardar cambios
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
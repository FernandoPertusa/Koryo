'use client';
import { useState } from 'react';
import api from '../lib/api';

export default function UsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [syncing, setSyncing] = useState(false);

  const syncUsers = async () => {
    setSyncing(true);
    const res = await api.get('/api/users/sync');
    setSyncing(false);
    alert(`${res.data.synced} usuarios sincronizados`);
    loadUsers();
  };

  const loadUsers = async () => {
    const res = await api.get('/api/users');
    setUsers(res.data.users);
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-3xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">👥 Usuarios</h1>
          <div className="flex gap-2">
            <button
              onClick={loadUsers}
              className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-300"
            >
              Ver usuarios
            </button>
            <button
              onClick={syncUsers}
              disabled={syncing}
              className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {syncing ? 'Sincronizando...' : 'Sincronizar desde Slack'}
            </button>
          </div>
        </div>

        {users.length > 0 && (
          <div className="bg-white rounded-xl shadow overflow-hidden">
            <table className="w-full">
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="text-left p-4 text-gray-600 font-medium">Nombre</th>
                  <th className="text-left p-4 text-gray-600 font-medium">Email</th>
                  <th className="text-left p-4 text-gray-600 font-medium">Slack ID</th>
                </tr>
              </thead>
              <tbody>
                {users.map(user => (
                  <tr key={user.id} className="border-b last:border-0 hover:bg-gray-50">
                    <td className="p-4 text-gray-800">{user.name}</td>
                    <td className="p-4 text-gray-500">{user.email || '—'}</td>
                    <td className="p-4 text-gray-400 text-sm">{user.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
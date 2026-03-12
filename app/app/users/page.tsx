'use client';
import { useState, useEffect } from 'react';
import axios from 'axios';

const API = process.env.NEXT_PUBLIC_API_URL;

export default function UsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [syncing, setSyncing] = useState(false);

  const syncUsers = async () => {
    setSyncing(true);
    await axios.get(`${API}/api/users/sync`);
    setSyncing(false);
    alert('Usuarios sincronizados');
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-3xl mx-auto">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">👥 Usuarios</h1>
          <button
            onClick={syncUsers}
            disabled={syncing}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {syncing ? 'Sincronizando...' : 'Sincronizar desde Slack'}
          </button>
        </div>
        <p className="text-gray-500">Haz clic en "Sincronizar desde Slack" para importar los miembros de tu workspace.</p>
      </div>
    </div>
  );
}
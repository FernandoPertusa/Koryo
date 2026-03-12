'use client';
import { useState } from 'react';
import api from '../lib/api';

export default function SurveysPage() {
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState(['', '', '']);
  const [sending, setSending] = useState(false);
  const [surveyId, setSurveyId] = useState<number | null>(null);
  const [userIds, setUserIds] = useState('');

  const createSurvey = async () => {
    const qs = questions.filter(q => q.trim() !== '').map(text => ({ text }));
    const res = await api.post('/api/surveys', { title, questions: qs });
    setSurveyId(res.data.id);
    alert(`Encuesta creada con ID: ${res.data.id}`);
  };

  const sendSurvey = async () => {
    if (!surveyId) return alert('Primero crea una encuesta');
    setSending(true);
    const ids = userIds.split(',').map(id => id.trim()).filter(Boolean);
    await api.post(`/api/surveys/${surveyId}/send`, { user_ids: ids });
    setSending(false);
    alert('Encuesta enviada por Slack');
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📋 Encuestas</h1>

        <div className="bg-white rounded-xl shadow p-6 mb-6">
          <h2 className="font-semibold text-gray-700 mb-4">Crear encuesta</h2>
          <input
            className="w-full border rounded-lg p-2 mb-4 text-gray-800"
            placeholder="Título de la encuesta"
            value={title}
            onChange={e => setTitle(e.target.value)}
          />
          {questions.map((q, i) => (
            <input
              key={i}
              className="w-full border rounded-lg p-2 mb-2 text-gray-800"
              placeholder={`Pregunta ${i + 1}`}
              value={q}
              onChange={e => {
                const updated = [...questions];
                updated[i] = e.target.value;
                setQuestions(updated);
              }}
            />
          ))}
          <button
            onClick={createSurvey}
            className="mt-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 w-full"
          >
            Guardar encuesta
          </button>
        </div>

        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="font-semibold text-gray-700 mb-4">Enviar encuesta</h2>
          <input
            className="w-full border rounded-lg p-2 mb-4 text-gray-800"
            placeholder="IDs de usuarios separados por coma (ej: U123, U456)"
            value={userIds}
            onChange={e => setUserIds(e.target.value)}
          />
          <button
            onClick={sendSurvey}
            disabled={sending}
            className="bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 w-full disabled:opacity-50"
          >
            {sending ? 'Enviando...' : 'Enviar por Slack'}
          </button>
        </div>
      </div>
    </div>
  );
}
'use client';
import { useState, useEffect } from 'react';
import api from '../lib/api';

export default function SurveysPage() {
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState(['', '', '']);
  const [sending, setSending] = useState(false);
  const [surveys, setSurveys] = useState<any[]>([]);
  const [selectedSurvey, setSelectedSurvey] = useState<number | null>(null);
  const [userIds, setUserIds] = useState('');
  const [showSendModal, setShowSendModal] = useState(false);

  useEffect(() => {
    loadSurveys();
  }, []);

  const loadSurveys = async () => {
    const res = await api.get('/api/surveys');
    setSurveys(res.data.surveys);
  };

  const createSurvey = async () => {
    const qs = questions.filter(q => q.trim() !== '').map(text => ({ text }));
    await api.post('/api/surveys', { title, questions: qs });
    setTitle('');
    setQuestions(['', '', '']);
    alert('Encuesta creada');
    loadSurveys();
  };

  const sendSurvey = async () => {
    if (!selectedSurvey) return;
    setSending(true);
    const ids = userIds.split(',').map(id => id.trim()).filter(Boolean);
    await api.post(`/api/surveys/${selectedSurvey}/send`, { user_ids: ids });
    setSending(false);
    setShowSendModal(false);
    setUserIds('');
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
          <h2 className="font-semibold text-gray-700 mb-4">Encuestas creadas</h2>
          {surveys.length === 0 ? (
            <p className="text-gray-400">No hay encuestas todavía.</p>
          ) : (
            surveys.map(s => (
              <div key={s.id} className="flex justify-between items-center border-b py-3 last:border-0">
                <div>
                  <p className="font-medium text-gray-800">{s.title}</p>
                  <p className="text-sm text-gray-400">{s.questions.length} preguntas · ID: {s.id}</p>
                </div>
                <button
                  onClick={() => { setSelectedSurvey(s.id); setShowSendModal(true); }}
                  className="bg-green-600 text-white px-3 py-1 rounded-lg text-sm hover:bg-green-700"
                >
                  Enviar
                </button>
              </div>
            ))
          )}
        </div>

        {showSendModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center">
            <div className="bg-white rounded-xl p-6 w-full max-w-md">
              <h2 className="font-bold text-gray-800 mb-4">Enviar encuesta</h2>
              <input
                className="w-full border rounded-lg p-2 mb-4 text-gray-800"
                placeholder="IDs de usuarios separados por coma (ej: U123, U456)"
                value={userIds}
                onChange={e => setUserIds(e.target.value)}
              />
              <div className="flex gap-2">
                <button
                  onClick={() => setShowSendModal(false)}
                  className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-300"
                >
                  Cancelar
                </button>
                <button
                  onClick={sendSurvey}
                  disabled={sending}
                  className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50"
                >
                  {sending ? 'Enviando...' : 'Enviar por Slack'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
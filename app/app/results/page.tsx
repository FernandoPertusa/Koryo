'use client';
import { useState } from 'react';
import api from '../lib/api';

export default function ResultsPage() {
  const [surveyId, setSurveyId] = useState('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const loadResults = async () => {
    setLoading(true);
    const res = await api.get(`/api/surveys/${surveyId}/results`);
    setData(res.data);
    setLoading(false);
  };

  const aggregated: Record<string, number[]> = {};
  if (data) {
    data.responses.forEach((r: any) => {
      Object.entries(r.answers).forEach(([key, val]) => {
        if (!aggregated[key]) aggregated[key] = [];
        aggregated[key].push(Number(val));
      });
    });
  }

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📊 Resultados</h1>

        <div className="bg-white rounded-xl shadow p-6 mb-6 flex gap-3">
          <input
            className="flex-1 border rounded-lg p-2 text-gray-800"
            placeholder="ID de la encuesta (ej: 1)"
            value={surveyId}
            onChange={e => setSurveyId(e.target.value)}
          />
          <button
            onClick={loadResults}
            disabled={loading}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? 'Cargando...' : 'Ver resultados'}
          </button>
        </div>

        {data && (
          <div className="bg-white rounded-xl shadow p-6">
            <h2 className="font-bold text-gray-800 text-lg mb-1">{data.title}</h2>
            <p className="text-gray-500 mb-6">{data.responses.length} respuestas recibidas</p>
            {Object.entries(aggregated).map(([key, values]) => {
              const index = parseInt(key.replace('answer_', ''));
              const questionText = data.questions[index]?.text || key;
              const avg = values.reduce((a: number, b: number) => a + b, 0) / values.length;
              return (
                <div key={key} className="mb-6">
                  <div className="flex justify-between mb-1">
                    <span className="text-gray-700 font-medium">{questionText}</span>
                    <span className="text-gray-500">{avg.toFixed(1)} / 10</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-3">
                    <div
                      className="bg-blue-600 h-3 rounded-full"
                      style={{ width: `${(avg / 10) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
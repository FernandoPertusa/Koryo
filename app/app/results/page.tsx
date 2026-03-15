'use client';
import { useState } from 'react';
import api from '../lib/api';

const ScoreBar = ({ label, values }: { label: string; values: number[] }) => {
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  const color = avg >= 7 ? '#10B981' : avg >= 5 ? '#F59E0B' : '#EF4444';
  return (
    <div className="mb-5">
      <div className="flex justify-between mb-1">
        <span className="text-gray-700 text-sm flex-1 mr-4">{label}</span>
        <span className="text-gray-500 text-sm shrink-0">
          {avg.toFixed(1)} / 10
          <span className="text-gray-400 ml-1 text-xs">({values.length} resp.)</span>
        </span>
      </div>
      <div className="w-full bg-gray-200 rounded-full h-3">
        <div
          style={{ width: `${(avg / 10) * 100}%`, backgroundColor: color }}
          className="h-3 rounded-full transition-all"
        />
      </div>
    </div>
  );
};

export default function ResultsPage() {
  const [search, setSearch] = useState('');
  const [surveyList, setSurveyList] = useState<any[]>([]);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'question' | 'category' | 'subcategory'>('question');

  const searchSurveys = async (term: string) => {
    setSearch(term);
    if (!term) { setSurveyList([]); return; }
    const res = await api.get(`/api/surveys?search=${encodeURIComponent(term)}`);
    setSurveyList(res.data.surveys);
  };

  const loadResults = async (id: number) => {
    setLoading(true);
    const res = await api.get(`/api/surveys/${id}/results`);
    setData(res.data);
    setLoading(false);
  };

  // Agrupar respuestas por pregunta
  const aggregated: Record<string, number[]> = {};
  if (data) {
    data.responses.forEach((r: any) => {
      Object.entries(r.answers).forEach(([key, val]) => {
        if (!aggregated[key]) aggregated[key] = [];
        aggregated[key].push(Number(val));
      });
    });
  }

  // Agrupar por categoría
  const groupedByCategory: Record<string, number[]> = {};
  const groupedBySub: Record<string, number[]> = {};
  if (data) {
    data.responses.forEach((r: any) => {
      Object.entries(r.answers).forEach(([key, val]) => {
        const index = parseInt(key.replace('answer_', ''));
        const q = data.questions[index];
        const cat = q?.category || 'Sin categoría';
        const sub = q?.sub || 'Sin subcategoría';
        if (!groupedByCategory[cat]) groupedByCategory[cat] = [];
        groupedByCategory[cat].push(Number(val));
        if (!groupedBySub[sub]) groupedBySub[sub] = [];
        groupedBySub[sub].push(Number(val));
      });
    });
  }

  const exportCSV = () => {
    if (!data) return;
    const rows = [['Pregunta', 'Categoría', 'Subcategoría', 'Media', 'Respuestas']];
    Object.entries(aggregated).forEach(([key, values]) => {
      const index = parseInt(key.replace('answer_', ''));
      const q = data.questions[index];
      const avg = (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2);
      rows.push([q?.text || key, q?.category || '', q?.sub || '', avg, values.length.toString()]);
    });
    const csv = rows.map(r => r.map(c => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resultados-${data.title}-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📊 Resultados</h1>

        {/* BUSCADOR */}
        <div className="bg-white rounded-xl shadow p-6 mb-6">
          <div className="relative">
            <input
              className="w-full border rounded-lg p-3 text-gray-800"
              placeholder="Buscar encuesta por nombre o ID..."
              value={search}
              onChange={e => searchSurveys(e.target.value)}
            />
            {surveyList.length > 0 && (
              <div className="absolute top-full left-0 right-0 bg-white border rounded-lg shadow-lg z-10 mt-1">
                {surveyList.map(s => (
                  <button
                    key={s.id}
                    onClick={() => {
                      setSearch(s.title);
                      setSurveyList([]);
                      loadResults(s.id);
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-blue-50 border-b last:border-0"
                  >
                    <span className="font-medium text-gray-800">{s.title}</span>
                    <span className="text-gray-400 text-sm ml-2">ID: {s.id}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {loading && <p className="text-gray-400 text-sm mt-3">Cargando...</p>}
        </div>

        {/* RESULTADOS */}
        {data && (
          <div className="bg-white rounded-xl shadow p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h2 className="font-bold text-gray-800 text-lg">{data.title}</h2>
                <p className="text-gray-500 text-sm">{data.responses.length} respuestas recibidas</p>
              </div>
              <button
                onClick={exportCSV}
                className="bg-gray-100 text-gray-600 px-3 py-2 rounded-lg text-sm hover:bg-gray-200"
              >
                Exportar CSV
              </button>
            </div>

            {/* TABS DE VISTA */}
            <div className="flex gap-0 mb-6 border-b">
              {(['question', 'category', 'subcategory'] as const).map(v => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                    view === v
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700'
                  }`}
                >
                  {{ question: 'Por pregunta', category: 'Por categoría', subcategory: 'Por subcategoría' }[v]}
                </button>
              ))}
            </div>

            {/* VISTA POR PREGUNTA */}
            {view === 'question' && Object.entries(aggregated).map(([key, values]) => {
              const index = parseInt(key.replace('answer_', ''));
              const questionText = data.questions[index]?.text || key;
              return <ScoreBar key={key} label={questionText} values={values} />;
            })}

            {/* VISTA POR CATEGORÍA */}
            {view === 'category' && Object.entries(groupedByCategory).map(([cat, values]) => (
              <ScoreBar key={cat} label={cat} values={values} />
            ))}

            {/* VISTA POR SUBCATEGORÍA */}
            {view === 'subcategory' && Object.entries(groupedBySub).map(([sub, values]) => (
              <ScoreBar key={sub} label={sub} values={values} />
            ))}

            {data.responses.length === 0 && (
              <p className="text-gray-400 text-sm">Esta encuesta aún no tiene respuestas.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
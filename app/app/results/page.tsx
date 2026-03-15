'use client';
import { useState, useEffect } from 'react';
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
  const [allSurveys, setAllSurveys] = useState<any[]>([]);
  const [filteredSurveys, setFilteredSurveys] = useState<any[]>([]);
  const [selectedSurvey, setSelectedSurvey] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'question' | 'category' | 'subcategory'>('question');
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);


  useEffect(() => {
    loadAllSurveys();
  }, []);

  const loadAllSurveys = async () => {
    const res = await api.get('/api/surveys/with-stats');
    setAllSurveys(res.data.surveys);
    setFilteredSurveys(res.data.surveys);
  };

  const handleSearch = (term: string) => {
    setSearch(term);
    if (!term) {
      setFilteredSurveys(allSurveys);
      return;
    }
    const lower = term.toLowerCase();
    setFilteredSurveys(allSurveys.filter(s =>
      s.title.toLowerCase().includes(lower) || s.id.toString() === term
    ));
  };

  const loadResults = async (survey: any) => {
    if (selectedSurvey?.id === survey.id) {
      setSelectedSurvey(null);
      setData(null);
      return;
    }
    setSelectedSurvey(survey);
    setLoading(true);
    const res = await api.get(`/api/surveys/${survey.id}/results`);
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

  const groupedByCategory: Record<string, number[]> = {};
  const groupedBySub: Record<string, number[]> = {};
  if (data) {
    data.responses.forEach((r: any) => {
      Object.entries(r.answers).forEach(([key, val]) => {
        const index = parseInt(key.replace('answer_', ''));
        const q = data.questions[index];
        const cat = q?.category || 'Uncategorized';
        const sub = q?.sub || 'Uncategorized';
        if (!groupedByCategory[cat]) groupedByCategory[cat] = [];
        groupedByCategory[cat].push(Number(val));
        if (!groupedBySub[sub]) groupedBySub[sub] = [];
        groupedBySub[sub].push(Number(val));
      });
    });
  }

  const exportCSV = () => {
    if (!data) return;
    const rows = [['Question', 'Category', 'Subcategory', 'Average', 'Responses']];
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
    a.download = `results-${data.title}-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

const analyzeWithAI = async () => {
    if (!data) return;
    setAnalyzing(true);
    setAnalysis(null);

    const scores: Record<string, string> = {};
    Object.entries(groupedByCategory).forEach(([cat, values]) => {
      const avg = values.reduce((a, b) => a + b, 0) / values.length;
      scores[cat] = avg.toFixed(1);
    });

    const questionScores = Object.entries(aggregated).map(([key, values]) => {
      const index = parseInt(key.replace('answer_', ''));
      const avg = values.reduce((a, b) => a + b, 0) / values.length;
      return { text: data.questions[index]?.text || key, score: avg.toFixed(1) };
    }).sort((a, b) => parseFloat(a.score) - parseFloat(b.score));

    const res = await api.post(`/api/surveys/${selectedSurvey?.id}/analyze`, {
      title: data.title,
      questions: questionScores,
      scores,
      responseRate,
      responded: data.responded,
      sentTo: data.sent_to,
    });

    setAnalysis(res.data.analysis);
    setAnalyzing(false);
  };

  const responseRate = data
  ? Math.round((data.responded / Math.max(data.sent_to, 1)) * 100)
  : 0;

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📊 Results</h1>

        {/* SEARCH */}
        <div className="bg-white rounded-xl shadow p-4 mb-4">
          <input
            className="w-full border rounded-lg p-3 text-gray-800"
            placeholder="Search survey by name or ID..."
            value={search}
            onChange={e => handleSearch(e.target.value)}
          />
        </div>

        {/* SURVEY LIST */}
        <div className="bg-white rounded-xl shadow mb-6 overflow-hidden">
          {filteredSurveys.length === 0 ? (
            <p className="text-gray-400 text-sm p-6">No surveys found.</p>
          ) : (
            filteredSurveys.map(s => (
              <div key={s.id}>
                {/* SURVEY ROW */}
                <button
                  onClick={() => loadResults(s)}
                  className={`w-full text-left px-6 py-4 border-b hover:bg-gray-50 transition-colors ${
                    selectedSurvey?.id === s.id ? 'bg-indigo-50 border-l-4 border-l-indigo-500' : ''
                  }`}
                >
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="font-medium text-gray-800">{s.title}</p>
                      <div className="flex gap-4 mt-1">
                        <span className="text-xs text-gray-400">
                          {s.questions?.length} question{s.questions?.length !== 1 ? 's' : ''}
                        </span>
                        {s.last_sent_at ? (
                          <span className="text-xs text-gray-400">
                            Last sent: {new Date(s.last_sent_at).toLocaleDateString('en-GB', {
                              day: '2-digit', month: 'short', year: 'numeric',
                              hour: '2-digit', minute: '2-digit'
                            })}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-300">Not sent yet</span>
                        )}
                        {s.response_count > 0 && (
                          <span className="text-xs text-green-600 font-medium">
                            {s.response_count} response{s.response_count !== 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="text-gray-400 text-sm">
                      {selectedSurvey?.id === s.id ? '▲' : '▼'}
                    </span>
                  </div>
                </button>

                {/* RESULTS PANEL */}
                {selectedSurvey?.id === s.id && (
                  <div className="px-6 py-5 bg-gray-50 border-b">
                    {loading ? (
                      <p className="text-gray-400 text-sm">Loading...</p>
                    ) : data ? (
                      <>
                        {/* STATS ROW */}
                        <div className="flex gap-4 mb-6">
  <div className="bg-white rounded-lg px-4 py-3 border flex-1 text-center">
    <p className="text-2xl font-bold text-gray-800">{data.responded}</p>
    <p className="text-xs text-gray-400 mt-1">Users responded</p>
  </div>
  <div className="bg-white rounded-lg px-4 py-3 border flex-1 text-center">
    <p className="text-2xl font-bold text-gray-800">{data.sent_to}</p>
    <p className="text-xs text-gray-400 mt-1">People surveyed</p>
  </div>
  <div className={`rounded-lg px-4 py-3 border flex-1 text-center ${
    responseRate >= 70 ? 'bg-green-50' : responseRate >= 40 ? 'bg-yellow-50' : 'bg-red-50'
  }`}>
    <p className={`text-2xl font-bold ${
      responseRate >= 70 ? 'text-green-600' : responseRate >= 40 ? 'text-yellow-600' : 'text-red-500'
    }`}>{responseRate}%</p>
    <p className="text-xs text-gray-400 mt-1">Response rate</p>
  </div>
</div>

                        {/* EXPORT */}
                        <div className="flex justify-end mb-4">
                          <button
                            onClick={exportCSV}
                            className="bg-white border text-gray-600 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-100"
                          >
                            Export CSV
                          </button>
                        </div>

{/* AI ANALYSIS */}
                        <div className="mb-5">
                          <button
                            onClick={analyzeWithAI}
                            disabled={analyzing || data.responses.length === 0}
                            className="w-full bg-indigo-600 text-white px-4 py-2.5 rounded-lg text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2"
                          >
                            {analyzing ? (
                              <>⟳ Analyzing...</>
                            ) : (
                              <>✦ Analyze with AI</>
                            )}
                          </button>
                          {analysis && (
                            <div className="mt-3 bg-indigo-50 border border-indigo-100 rounded-lg p-4">
                              <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wide mb-2">AI Summary</p>
                              {analysis.split('\n').filter(line => line.trim()).map((line, i) => (
                                <p key={i} className="text-sm text-gray-700 mb-1">{line}</p>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* VIEW TABS */}
                        <div className="flex gap-0 mb-5 border-b">
                          {(['question', 'category', 'subcategory'] as const).map(v => (
                            <button
                              key={v}
                              onClick={() => setView(v)}
                              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                                view === v
                                  ? 'border-indigo-600 text-indigo-600'
                                  : 'border-transparent text-gray-500 hover:text-gray-700'
                              }`}
                            >
                              {{ question: 'By question', category: 'By category', subcategory: 'By subcategory' }[v]}
                            </button>
                          ))}
                        </div>

                        {/* SCORES */}
                        {view === 'question' && Object.entries(aggregated).map(([key, values]) => {
                          const index = parseInt(key.replace('answer_', ''));
                          const questionText = data.questions[index]?.text || key;
                          return <ScoreBar key={key} label={questionText} values={values} />;
                        })}

                        {view === 'category' && Object.entries(groupedByCategory).map(([cat, values]) => (
                          <ScoreBar key={cat} label={cat} values={values} />
                        ))}

                        {view === 'subcategory' && Object.entries(groupedBySub).map(([sub, values]) => (
                          <ScoreBar key={sub} label={sub} values={values} />
                        ))}

                        {data.responses.length === 0 && (
                          <p className="text-gray-400 text-sm">This survey has no responses yet.</p>
                        )}
                      </>
                    ) : null}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
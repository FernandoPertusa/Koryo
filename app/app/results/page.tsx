'use client';
import { useState, useEffect } from 'react';
import api from '../lib/api';

export default function ResultsPage() {
  const [search, setSearch] = useState('');
  const [allSurveys, setAllSurveys] = useState<any[]>([]);
  const [filteredSurveys, setFilteredSurveys] = useState<any[]>([]);
  const [selectedSurvey, setSelectedSurvey] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});
  const [allExpanded, setAllExpanded] = useState(false);
  const [surveyScores, setSurveyScores] = useState<Record<number, number>>({});

  useEffect(() => { loadAllSurveys(); }, []);

  const loadAllSurveys = async () => {
    const res = await api.get('/api/surveys/with-stats');
    setAllSurveys(res.data.surveys);
    setFilteredSurveys(res.data.surveys);
    // Load scores for surveys that have responses
    res.data.surveys.forEach(async (s: any) => {
      if (s.response_count > 0) {
        try {
          const r = await api.get(`/api/surveys/${s.id}/results`);
          if (r.data.responses.length > 0) {
            const allScores: number[] = [];
            r.data.responses.forEach((resp: any) => {
              Object.values(resp.answers).forEach((v: any) => allScores.push(Number(v)));
            });
            const globalAvg = allScores.reduce((a, b) => a + b, 0) / allScores.length;
            setSurveyScores(prev => ({ ...prev, [s.id]: globalAvg }));
          }
        } catch {}
      }
    });
  };

  const handleSearch = (term: string) => {
    setSearch(term);
    if (!term) { setFilteredSurveys(allSurveys); return; }
    const lower = term.toLowerCase();
    setFilteredSurveys(allSurveys.filter(s =>
      s.title.toLowerCase().includes(lower) || s.id.toString() === term
    ));
  };

  const loadResults = async (survey: any) => {
    if (selectedSurvey?.id === survey.id) {
      setSelectedSurvey(null); setData(null); setAnalysis(null); return;
    }
    setSelectedSurvey(survey);
    setLoading(true);
    setAnalysis(null);
    setOpenCategories({});
    setAllExpanded(false);
    const res = await api.get(`/api/surveys/${survey.id}/results`);
    setData(res.data);
    setLoading(false);
  };

  const toggleCategory = (cat: string) => {
    setOpenCategories(prev => ({ ...prev, [cat]: !prev[cat] }));
  };

  const toggleAll = () => {
    const next = !allExpanded;
    setAllExpanded(next);
    const newState: Record<string, boolean> = {};
    Object.keys(buildStructure()).forEach(cat => { newState[cat] = next; });
    setOpenCategories(newState);
  };

  const buildStructure = () => {
    if (!data) return {};
    const structure: Record<string, Record<string, { questions: { text: string; scores: number[]; isLowest?: boolean }[] }>> = {};
    data.responses.forEach((r: any) => {
      Object.entries(r.answers).forEach(([key, val]) => {
        const index = parseInt(key.replace('answer_', ''));
        const q = data.questions[index];
        if (!q) return;
        const cat = q.category || 'Other';
        const sub = q.sub || 'Other';
        if (!structure[cat]) structure[cat] = {};
        if (!structure[cat][sub]) structure[cat][sub] = { questions: [] };
        const existing = structure[cat][sub].questions.find(x => x.text === q.text);
        if (existing) { existing.scores.push(Number(val)); }
        else { structure[cat][sub].questions.push({ text: q.text, scores: [Number(val)] }); }
      });
    });
    Object.values(structure).forEach(subs => {
      let lowestScore = Infinity;
      let lowestQ: any = null;
      Object.values(subs).forEach(({ questions }) => {
        questions.forEach(q => {
          const a = avg(q.scores);
          if (a < lowestScore) { lowestScore = a; lowestQ = q; }
        });
      });
      if (lowestQ) lowestQ.isLowest = true;
    });
    return structure;
  };

  const avg = (scores: number[]) => scores.reduce((a, b) => a + b, 0) / scores.length;
  const scoreColor = (score: number) => score >= 8 ? '#10B981' : score >= 5 ? '#F59E0B' : '#EF4444';
    const scoreBg = (score: number) => score >= 8 ? '#D1FAE5' : score >= 5 ? '#FEF3C7' : '#FEE2E2';
    const scoreText = (score: number) => score >= 8 ? '#065F46' : score >= 5 ? '#92400E' : '#991B1B';
    const catHeaderBg = (score: number) => score >= 8 ? 'rgba(16,185,129,0.04)' : score >= 5 ? 'rgba(245,158,11,0.04)' : 'rgba(239,68,68,0.06)';
    const scoreTrend = (score: number) => score >= 8 ? '↑' : score >= 5 ? '→' : '↓';

  const ScoreBadge = ({ score, size = 'sm' }: { score: number; size?: 'sm' | 'md' }) => (
    <span style={{
      backgroundColor: scoreBg(score), color: scoreText(score),
      fontSize: size === 'md' ? '14px' : '12px',
      fontWeight: 700, padding: size === 'md' ? '5px 12px' : '3px 8px',
      borderRadius: '20px', whiteSpace: 'nowrap'
    }}>
      {score.toFixed(1)} {scoreTrend(score)}
    </span>
  );

  const SegmentedBar = ({ score, height = 8 }: { score: number; height?: number }) => {
  const pct = (score / 10) * 100;
  const color = score >= 8 ? '#10B981' : score >= 5 ? '#F59E0B' : '#EF4444';
  return (
    <div style={{ width: '100%' }}>
      <div style={{ position: 'relative', height, background: '#F3F4F6', borderRadius: height, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, backgroundColor: color, borderRadius: height, transition: 'width 0.3s ease' }} />
        <div style={{ position: 'absolute', top: 0, left: '40%', width: '1px', height: '100%', background: 'white', opacity: 0.6 }} />
        <div style={{ position: 'absolute', top: 0, left: '70%', width: '1px', height: '100%', background: 'white', opacity: 0.6 }} />
      </div>
    </div>
  );
};

  const structure = buildStructure();
  const responseRate = data ? Math.round((data.responded / Math.max(data.sent_to, 1)) * 100) : 0;

  const globalScore = Object.keys(structure).length > 0
    ? avg(Object.values(structure).map(subs => {
        const allScores = Object.values(subs).flatMap(s => s.questions.flatMap(q => q.scores));
        return avg(allScores);
      }))
    : null;

  const sortedCategories = Object.entries(structure).sort(([, subsA], [, subsB]) => {
    const scoreA = avg(Object.values(subsA).flatMap(s => s.questions.flatMap(q => q.scores)));
    const scoreB = avg(Object.values(subsB).flatMap(s => s.questions.flatMap(q => q.scores)));
    return scoreA - scoreB;
  });

  const analyzeWithAI = async () => {
    if (!data) return;
    setAnalyzing(true);
    setAnalysis(null);
    const scores: Record<string, string> = {};
    sortedCategories.forEach(([cat, subs]) => {
      const allScores = Object.values(subs).flatMap(s => s.questions.flatMap(q => q.scores));
      scores[cat] = avg(allScores).toFixed(1);
    });
    const questionScores = data.questions.map((q: any, i: number) => {
      const key = `answer_${i}`;
      const vals = data.responses.map((r: any) => Number(r.answers[key])).filter(Boolean);
      return { text: q.text, score: vals.length ? avg(vals).toFixed(1) : '0' };
    }).sort((a: any, b: any) => parseFloat(a.score) - parseFloat(b.score));
    const res = await api.post('/api/analyze', {
      title: data.title, questions: questionScores, scores,
      responseRate, responded: data.responded, sentTo: data.sent_to,
    });
    setAnalysis(res.data.analysis);
    setAnalyzing(false);
  };

  const exportCSV = () => {
    if (!data) return;
    const rows = [['Category', 'Subcategory', 'Question', 'Average', 'Responses']];
    sortedCategories.forEach(([cat, subs]) => {
      Object.entries(subs).forEach(([sub, { questions }]) => {
        questions.forEach(q => {
          rows.push([cat, sub, q.text, avg(q.scores).toFixed(2), q.scores.length.toString()]);
        });
      });
    });
    const csv = rows.map(r => r.map(c => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `results-${data.title}-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📊 Results</h1>

        <div className="bg-white rounded-xl shadow p-4 mb-4">
          <input
            className="w-full border rounded-lg p-3 text-gray-800"
            placeholder="Search survey by name or ID..."
            value={search}
            onChange={e => handleSearch(e.target.value)}
          />
        </div>

        <div className="bg-white rounded-xl shadow mb-6 overflow-hidden">
          {filteredSurveys.length === 0 ? (
            <p className="text-gray-400 text-sm p-6">No surveys found.</p>
          ) : (
            filteredSurveys.map(s => (
              <div key={s.id}>
                <button
                  onClick={() => loadResults(s)}
                  className={`w-full text-left px-6 py-4 border-b hover:bg-gray-50 transition-colors ${selectedSurvey?.id === s.id ? 'bg-indigo-50 border-l-4 border-l-indigo-500' : ''}`}
                >
                  <div className="flex justify-between items-center">
                    <div>
                      <p className="font-medium text-gray-800">{s.title}</p>
                      <div className="flex gap-4 mt-1">
                        <span className="text-xs text-gray-400">{s.questions?.length} question{s.questions?.length !== 1 ? 's' : ''}</span>
                        {s.last_sent_at ? (
                          <span className="text-xs text-gray-400">Last sent: {new Date(s.last_sent_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                        ) : (
                          <span className="text-xs text-gray-300">Not sent yet</span>
                        )}
                        {s.response_count > 0 && (
                          <span className="text-xs text-green-600 font-medium">{s.response_count} response{s.response_count !== 1 ? 's' : ''}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {surveyScores[s.id] !== undefined && (
                        <ScoreBadge score={surveyScores[s.id]} size="md" />
                      )}
                      <span className="text-gray-400 text-sm">{selectedSurvey?.id === s.id ? '▲' : '▼'}</span>
                    </div>
                  </div>
                </button>

                {selectedSurvey?.id === s.id && (
                  <div className="px-6 py-5 bg-gray-50 border-b">
                    {loading ? (
                      <p className="text-gray-400 text-sm">Loading...</p>
                    ) : data ? (
                      <>
                        {/* STATS */}
                        <div className="flex gap-4 mb-5">
                          <div className="rounded-lg px-4 py-3 flex-1 text-center" style={{ background: '#F9FAFB', border: '1px solid #E5E7EB' }}>
                            <p className="text-2xl font-bold text-gray-800">{data.responded}</p>
                            <p className="text-xs text-gray-400 mt-1">Responded</p>
                          </div>
                          <div className="rounded-lg px-4 py-3 flex-1 text-center" style={{ background: '#F9FAFB', border: '1px solid #E5E7EB' }}>
                            <p className="text-2xl font-bold text-gray-800">{data.sent_to}</p>
                            <p className="text-xs text-gray-400 mt-1">Surveyed</p>
                          </div>
                          <div className="rounded-lg px-4 py-3 flex-1 text-center" style={{
                            background: responseRate >= 70 ? '#D1FAE5' : responseRate >= 40 ? '#FEF3C7' : '#FEE2E2',
                            border: `1px solid ${responseRate >= 70 ? '#6EE7B7' : responseRate >= 40 ? '#FCD34D' : '#FCA5A5'}`
                          }}>
                            <p className="text-2xl font-bold" style={{ color: responseRate >= 70 ? '#065F46' : responseRate >= 40 ? '#92400E' : '#991B1B' }}>{responseRate}%</p>
                            <p className="text-xs mt-1" style={{ color: responseRate >= 70 ? '#065F46' : responseRate >= 40 ? '#92400E' : '#991B1B' }}>Response rate</p>
                          </div>
                        </div>

                        {/* GLOBAL SCORE */}
                        {globalScore !== null && (
                          <div className="bg-white rounded-xl border p-5 mb-5">
                            <div className="flex items-center gap-5">
                              <div className="text-center shrink-0">
                                <p className="font-bold leading-none" style={{ fontSize: '3.5rem', color: scoreColor(globalScore) }}>
                                  {globalScore.toFixed(1)}
                                </p>
                                <p className="text-xs text-gray-400 mt-1">Overall score</p>
                              </div>
                              <div className="flex-1">
                                <SegmentedBar score={globalScore} height={10} />
                                <div className="flex justify-between mt-1">
                                  <span className="text-xs text-gray-400">0</span>
                                  <span className="text-xs text-gray-400">5</span>
                                  <span className="text-xs text-gray-400">10</span>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* ACTIONS */}
                        <div className="flex gap-2 mb-5">
                          {analyzing ? (
                            <button className="btn-analyzing flex-1" disabled><span>✦ Analyzing...</span></button>
                          ) : (
                            <button onClick={analyzeWithAI} disabled={data.responses.length === 0} className="glow-on-hover flex-1">✦ Analyze with AI</button>
                          )}
                          <button onClick={exportCSV} className="bg-white border text-gray-600 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-100">Export CSV</button>
                        </div>

                        {/* AI ANALYSIS */}
                        {analysis && (
                          <div className="mb-5 bg-indigo-50 border border-indigo-100 rounded-lg p-4">
                            <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wide mb-2">AI Summary</p>
                            {analysis.split('\n').filter(line => line.trim()).map((line, i) => (
                              <p key={i} className="text-sm text-gray-700 mb-1">{line}</p>
                            ))}
                          </div>
                        )}

                        {/* EXPAND/COLLAPSE ALL */}
                        {sortedCategories.length > 0 && (
                          <div className="flex justify-between items-center mb-3">
                            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Categories · lowest first</p>
                            <button onClick={toggleAll} className="text-xs text-indigo-500 hover:text-indigo-700">
                              {allExpanded ? 'Collapse all ▲' : 'Expand all ▼'}
                            </button>
                          </div>
                        )}

                        {/* CATEGORIES */}
                        {sortedCategories.map(([cat, subs]) => {
                          const catScores = Object.values(subs).flatMap(s => s.questions.flatMap(q => q.scores));
                          const catAvg = avg(catScores);
                          const isOpen = openCategories[cat];
                          const totalQuestions = Object.values(subs).reduce((acc, s) => acc + s.questions.length, 0);

                          return (
                            <div key={cat} className="mb-3 bg-white rounded-xl border overflow-hidden">
                              <button
                                onClick={() => toggleCategory(cat)}
                                className="w-full flex items-center justify-between px-5 py-4 transition-colors"
                                style={{ backgroundColor: catHeaderBg(catAvg) }}
                              >
                                <div className="flex items-center gap-3">
                                  <span className="font-semibold text-gray-800">{cat}</span>
                                  <span className="text-xs text-gray-400">{totalQuestions} question{totalQuestions !== 1 ? 's' : ''}</span>
                                </div>
                                <div className="flex items-center gap-3">
                                  <div className="flex items-center gap-2 w-32">
                                    <SegmentedBar score={catAvg} height={6} />
                                  </div>
                                  <ScoreBadge score={catAvg} />
                                  <span className="text-gray-400 text-xs">{isOpen ? '▲' : '▼'}</span>
                                </div>
                              </button>

                              {isOpen && (
                                <div className="border-t">
                                  {Object.entries(subs).map(([sub, { questions }]) => {
                                    const subScores = questions.flatMap(q => q.scores);
                                    const subAvg = avg(subScores);

                                    return (
                                      <div key={sub} className="border-b last:border-0">
                                        <div className="flex items-center justify-between px-5 py-3 bg-gray-50">
                                          <span className="text-sm font-medium text-gray-600">{sub}</span>
                                          <div className="flex items-center gap-2">
                                            <div className="w-16">
                                              <SegmentedBar score={subAvg} height={4} />
                                            </div>
                                            <ScoreBadge score={subAvg} />
                                          </div>
                                        </div>

                                        {questions.map((q, qi) => {
                                          const qAvg = avg(q.scores);
                                          return (
                                            <div
                                              key={qi}
                                              className="flex items-center justify-between px-6 py-2.5 hover:bg-blue-50 border-t border-gray-100"
                                              style={{ borderLeft: q.isLowest ? '3px solid #EF4444' : '3px solid transparent' }}
                                            >
                                              <span className="text-sm text-gray-600 flex-1 mr-4">{q.text}</span>
                                              <div className="flex items-center gap-2 shrink-0">
                                                <div className="w-12">
                                                  <SegmentedBar score={qAvg} height={3} />
                                                </div>
                                                <span className="text-xs font-medium text-gray-500 w-8 text-right">{qAvg.toFixed(1)}</span>
                                                <span className="text-xs text-gray-300">{q.scores.length}/{data.sent_to}</span>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}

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
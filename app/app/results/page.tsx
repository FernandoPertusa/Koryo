'use client';
import { useState, useEffect, useRef } from 'react';
import api, { streamAI, StreamError, type AISummary } from '../lib/api';
import { overallScore, roundScore } from '../lib/scores';
import { MIN_RESPONSES } from '../lib/minResponses';
import { resultsPdf } from '../lib/resultsPdf';
import { useAuth } from '../context/AuthContext';
import { useTourAction } from '../components/Tour';
import { InsightsPanel, AISummaryCard, type Insights } from '../components/ResultsInsights';

const NPS_QUESTION_MARKER = 'recommend this company as a place to work';

function detectNpsQuestion(questions: any[]): number {
  return questions.findIndex((q: any) =>
    q.text?.toLowerCase().includes(NPS_QUESTION_MARKER)
  );
}

function calculateNPS(responses: any[], npsIndex: number) {
  const scores = responses
    .map((r: any) => Number(r.answers[`answer_${npsIndex}`]))
    .filter(v => !isNaN(v) && v > 0);
  if (scores.length === 0) return null;
  const promoters = scores.filter(s => s >= 9).length;
  const detractors = scores.filter(s => s <= 6).length;
  const passives = scores.filter(s => s === 7 || s === 8).length;
  const total = scores.length;
  const nps = Math.round((promoters / total) * 100) - Math.round((detractors / total) * 100);
  return {
    nps,
    promoters,
    detractors,
    passives,
    total,
    promotersPct: Math.round((promoters / total) * 100),
    detractorsPct: Math.round((detractors / total) * 100),
    passivesPct: Math.round((passives / total) * 100),
  };
}

export default function ResultsPage() {
  const { user, isAIEnabled } = useAuth();
  const isPollsCreator = user?.app_role === 'polls_creator';
  const isAdmin = user?.app_role === 'hr_admin';
  const [search, setSearch] = useState('');
  const [allSurveys, setAllSurveys] = useState<any[]>([]);
  const [surveysLoaded, setSurveysLoaded] = useState(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [filteredSurveys, setFilteredSurveys] = useState<any[]>([]);
  const [selectedSurvey, setSelectedSurvey] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [summary, setSummary] = useState<AISummary | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [summaryFocusCount, setSummaryFocusCount] = useState(0);
  const resultsRequestRef = useRef(0); // ignores responses for a survey that is no longer selected
  const [analyzeElapsed, setAnalyzeElapsed] = useState(0);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const [trends, setTrends] = useState<any>(null);
  const [loadingTrends, setLoadingTrends] = useState(false);
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});
  const [allExpanded, setAllExpanded] = useState(false);
  const [surveyScores, setSurveyScores] = useState<Record<number, number>>({});
  const [timelineAll, setTimelineAll] = useState<{ id: number; title: string; date: string; score: number; categoryScores: Record<string, number>; nps: number | null }[]>([]);
  const [timelineSelected, setTimelineSelected] = useState<number[]>([]);
  const [timelineView, setTimelineView] = useState<'global' | 'category' | 'nps'>('global');
  const [showTimelineDropdown, setShowTimelineDropdown] = useState(false);
  const [activeTab, setActiveTab] = useState<'categories' | 'radar'>('categories');
  const [scoreView, setScoreView] = useState<'score' | 'nps'>('score');
  const [activeResultsTab, setActiveResultsTab] = useState<'engagement' | 'polls'>(isPollsCreator ? 'polls' : 'engagement');
  const radarRef = useRef<HTMLCanvasElement>(null);
  const radarChartRef = useRef<any>(null);
  const timelineRef = useRef<HTMLCanvasElement>(null);
  const timelineChartRef = useRef<any>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => { loadAllSurveys(); }, []);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowTimelineDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  useEffect(() => {
    if (timelineAll.length >= 2) {
      const t = setTimeout(() => drawTimeline(), 100);
      return () => clearTimeout(t);
    }
  }, [timelineSelected, timelineView, timelineAll]);

  useEffect(() => {
    if (activeTab === 'radar' && data && Object.keys(buildStructure()).length > 0) {
      const t = setTimeout(() => drawRadar(), 100);
      return () => clearTimeout(t);
    }
  }, [activeTab, data]);

  // Reset scoreView and AI state when survey changes
  useEffect(() => {
    setScoreView('score');
    setSummary(null);
    setAnalysisError(null);
  }, [selectedSurvey]);

  // Reset selection when switching tabs
  useEffect(() => {
    setSelectedSurvey(null);
    setData(null);
    setInsights(null);
    setSearch('');
    setFilteredSurveys(allSurveys);
    if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
  }, [activeResultsTab]);

  const loadAllSurveys = async () => {
    const res = await api.get('/api/surveys/with-stats');
    setAllSurveys(res.data.surveys);
    setFilteredSurveys(res.data.surveys);
    setSurveysLoaded(true);

    const answered = res.data.surveys.filter((s: any) => s.survey_type !== 'polls' && s.response_count >= MIN_RESPONSES && s.last_sent_at);
    // Sample surveys never share a chart with real ones
    const real = answered.filter((s: any) => !s.is_sample);
    const eligible = real.length > 0 ? real : answered;
    const results = await Promise.all(
      eligible.map((s: any) => api.get(`/api/surveys/${s.id}/results`).catch(() => null))
    );
    const tl: typeof timelineAll = [];
    const scores: Record<number, number> = {};
    eligible.forEach((s: any, i: number) => {
      const r = results[i];
      if (!r || r.data.responses.length === 0) return;
      const globalAvg = overallScore(r.data.questions, r.data.responses);
      if (globalAvg === null) return;
      scores[s.id] = globalAvg;

      const catMap: Record<string, number[]> = {};
      r.data.responses.forEach((resp: any) => {
        Object.entries(resp.answers).forEach(([key, val]) => {
          if (!key.startsWith('answer_')) return;
          const n = Number(val);
          if (isNaN(n) || n <= 0) return;
          const index = parseInt(key.replace('answer_', ''));
          const q = r.data.questions[index];
          if (!q) return;
          const cat = q.category || 'Other';
          if (!catMap[cat]) catMap[cat] = [];
          catMap[cat].push(n);
        });
      });
      const categoryScores: Record<string, number> = {};
      Object.entries(catMap).forEach(([cat, sc]) => {
        categoryScores[cat] = roundScore(sc.reduce((a, b) => a + b, 0) / sc.length);
      });

      const npsIdx = detectNpsQuestion(r.data.questions);
      const npsResult = npsIdx >= 0 ? calculateNPS(r.data.responses, npsIdx) : null;
      tl.push({ id: s.id, title: s.title, date: s.last_sent_at, score: globalAvg, categoryScores, nps: npsResult?.nps ?? null });
    });
    setSurveyScores(scores);
    tl.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    setTimelineAll(tl);
    setTimelineSelected(tl.map(t => t.id));
  };

  const CATEGORY_COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#F97316', '#84CC16'];

  const drawTimeline = () => {
    const canvas = timelineRef.current;
    if (!canvas) return;
    if (timelineChartRef.current) timelineChartRef.current.destroy();
    const filtered = timelineAll.filter(t => timelineSelected.includes(t.id));
    if (filtered.length < 2) return;

    const labels = filtered.map(d => {
      const date = new Date(d.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
      return `${d.title.length > 14 ? d.title.slice(0, 14) + '…' : d.title} (${date})`;
    });

    let datasets: any[] = [];

    if (timelineView === 'global') {
      datasets = [{
        label: 'Global score',
        data: filtered.map(d => parseFloat(d.score.toFixed(2))),
        borderColor: '#818CF8', backgroundColor: 'rgba(129,140,248,0.08)',
        borderWidth: 2.5, pointBackgroundColor: '#818CF8',
        pointRadius: 5, pointHoverRadius: 7, fill: true, tension: 0.4,
      }];
    } else if (timelineView === 'nps') {
      datasets = [{
        label: 'eNPS',
        data: filtered.map(d => d.nps),
        borderColor: '#8B5CF6', backgroundColor: 'rgba(139,92,246,0.08)',
        borderWidth: 2.5, pointBackgroundColor: '#8B5CF6',
        pointRadius: 5, pointHoverRadius: 7, fill: true, tension: 0.4,
        spanGaps: true,
      }];
    } else {
      const allCats = [...new Set(filtered.flatMap(d => Object.keys(d.categoryScores)))];
      datasets = allCats.map((cat, i) => ({
        label: cat,
        data: filtered.map(d => d.categoryScores[cat] ? parseFloat(d.categoryScores[cat].toFixed(2)) : null),
        borderColor: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
        backgroundColor: 'transparent', borderWidth: 2,
        pointBackgroundColor: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
        pointRadius: 4, pointHoverRadius: 6, fill: false, tension: 0.3, spanGaps: true,
      }));
    }

    const isNpsView = timelineView === 'nps';

    import('chart.js/auto').then((module) => {
      const Chart = module.default;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      timelineChartRef.current = new Chart(ctx, {
        type: 'line',
        data: { labels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: timelineView === 'category', position: 'bottom', labels: { font: { size: 11 }, color: '#6B7280', boxWidth: 12, padding: 12 } },
            tooltip: { callbacks: { label: (ctx: any) => ` ${ctx.dataset.label}: ${ctx.parsed.y?.toFixed(1) ?? 'N/A'}${isNpsView ? '' : ' / 10'}` } },
          },
          scales: {
            y: {
              min: isNpsView ? -100 : 0,
              max: isNpsView ? 100 : 10,
              grid: { color: 'rgba(0,0,0,0.05)' },
              ticks: { font: { size: 11 }, color: '#9CA3AF' },
            },
            x: { grid: { display: false }, ticks: { font: { size: 10 }, color: '#9CA3AF', maxRotation: 30, minRotation: 0 } },
          },
        },
      });
    });
  };

  const drawRadar = () => {
    const canvas = radarRef.current;
    if (!canvas) return;
    if (radarChartRef.current) radarChartRef.current.destroy();
    const structure = buildStructure();
    const labels = Object.keys(structure);
    const scores = labels.map(cat => {
      const allScores = Object.values(structure[cat]).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores));
      return parseFloat(avg(allScores).toFixed(2));
    });
    import('chart.js/auto').then((module) => {
      const Chart = module.default;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      radarChartRef.current = new Chart(ctx, {
        type: 'radar',
        data: {
          labels,
          datasets: [{ label: 'Score', data: scores, backgroundColor: 'rgba(79,70,229,0.15)', borderColor: '#4F46E5', borderWidth: 2, pointBackgroundColor: '#4F46E5', pointRadius: 4 }],
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            r: {
              min: 0, max: 10,
              ticks: { stepSize: 2, font: { size: 10 }, color: '#9CA3AF', backdropColor: 'transparent' },
              grid: { color: 'rgba(0,0,0,0.07)' },
              pointLabels: { font: { size: 12 }, color: '#374151' },
            },
          },
        },
      });
    });
  };

  const handleSearch = (term: string) => {
    setSearch(term);
    if (!term) { setFilteredSurveys(allSurveys); return; }
    const lower = term.toLowerCase();
    setFilteredSurveys(allSurveys.filter(s => s.title.toLowerCase().includes(lower) || s.id.toString() === term));
  };

  const loadResults = async (survey: any) => {
    if (selectedSurvey?.id === survey.id) {
      resultsRequestRef.current++;
      setSelectedSurvey(null); setData(null); setInsights(null);
      if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
      return;
    }
    analyzeAbortRef.current?.abort(); // an analysis still streaming belongs to the previous survey
    setSelectedSurvey(survey); setLoading(true); setInsights(null);
    setOpenCategories({}); setAllExpanded(false); setActiveTab('categories');
    // Start loading the AI model (~15 s on CPU) in case they click "Analyze with AI"
    if (isAIEnabled && survey.response_count >= MIN_RESPONSES) api.post('/api/ai/warmup', { task: 'analyze' }).catch(() => {});
    if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
    const isPoll = survey.survey_type === 'polls';
    const requestId = ++resultsRequestRef.current;
    try {
      const [res, ins] = await Promise.all([
        api.get(`/api/surveys/${survey.id}/results`),
        // Insights are a bonus: the results still show if they fail
        isPoll || survey.response_count < MIN_RESPONSES ? null : api.get(`/api/surveys/${survey.id}/insights`).catch(() => null),
      ]);
      if (requestId !== resultsRequestRef.current) return;
      setData(res.data);
      setInsights(ins?.data ?? null);
    } catch {
      if (requestId !== resultsRequestRef.current) return;
      setSelectedSurvey(null);
      setData(null);
    } finally {
      if (requestId === resultsRequestRef.current) setLoading(false);
    }
  };

  const addSampleData = async () => {
    setSampleBusy(true);
    try {
      const { data: { latest_id } } = await api.post('/api/sample-data');
      const res = await api.get('/api/surveys/with-stats');
      setActiveResultsTab('engagement');
      setSearch('');
      loadAllSurveys();
      const latest = res.data.surveys.find((s: any) => s.id === latest_id);
      if (latest) loadResults(latest);
    } catch {
      alert('Could not add the sample data. Please try again.');
    } finally {
      setSampleBusy(false);
    }
  };

  const removeSampleData = async () => {
    setSampleBusy(true);
    try {
      await api.delete('/api/sample-data');
      analyzeAbortRef.current?.abort();
      resultsRequestRef.current++;
      setSelectedSurvey(null); setData(null); setInsights(null); setTrends(null); setSearch('');
      await loadAllSurveys();
    } catch {
      alert('Could not remove the sample data. Please try again.');
    } finally {
      setSampleBusy(false);
    }
  };

  // Set once the tour has opened (or tried to open) a result, so a failed load isn't retried on every nudge
  const tourOpenedRef = useRef(false);
  useTourAction(action => {
    if (action === 'results:open-first' && !selectedSurvey && !tourOpenedRef.current) {
      const inTab = filteredSurveys.filter(s => (s.survey_type || 'engagement') === activeResultsTab);
      const first = inTab.find(s => s.response_count >= MIN_RESPONSES) || inTab[0];
      if (first) { tourOpenedRef.current = true; loadResults(first); }
    }
    if (action === 'reset') {
      tourOpenedRef.current = false;
      if (!isPollsCreator && activeResultsTab !== 'engagement') setActiveResultsTab('engagement');
      if (selectedSurvey) {
        setSelectedSurvey(null); setData(null); setInsights(null);
        if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
      }
    }
  });

  const toggleCategory = (cat: string) => setOpenCategories(prev => ({ ...prev, [cat]: !prev[cat] }));

  const toggleAll = () => {
    const next = !allExpanded;
    setAllExpanded(next);
    const newState: Record<string, boolean> = {};
    Object.keys(buildStructure()).forEach(cat => { newState[cat] = next; });
    setOpenCategories(newState);
  };

  const buildStructure = () => {
    if (!data) return {};
    const structure: Record<string, Record<string, { questions: { text: string; scores: number[]; isLowest?: boolean; comments: string[] }[] }>> = {};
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
        if (existing) {
          existing.scores.push(Number(val));
        } else {
          structure[cat][sub].questions.push({ text: q.text, scores: [Number(val)], comments: [] });
        }
        
      });
    });
    // Añadir comentarios por pregunta desde data.comments
    if (data.comments) {
      Object.entries(data.comments).forEach(([questionIndexStr, comments]) => {
        const questionIndex = parseInt(questionIndexStr);
        const q = data.questions[questionIndex];
        if (!q) return;
        const cat = q.category || 'Other';
        const sub = q.sub || 'Other';
        if (!structure[cat]?.[sub]) return;
        const target = structure[cat][sub].questions.find((x: any) => x.text === q.text);
        if (target && Array.isArray(comments)) {
          (comments as string[]).forEach((c: string) => {
            if (c && !target.comments.includes(c)) target.comments.push(c);
          });
        }
      });
    }
    Object.values(structure).forEach(subs => {
      let lowestScore = Infinity; let lowestQ: any = null;
      Object.values(subs).forEach(({ questions }) => {
        questions.forEach(q => { const a = avg(q.scores); if (a < lowestScore) { lowestScore = a; lowestQ = q; } });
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
  const npsColor = (nps: number) => nps >= 50 ? '#10B981' : nps >= 10 ? '#F59E0B' : nps >= 0 ? '#F97316' : '#EF4444';
  const npsLabel = (nps: number) => nps >= 50 ? 'Excellent' : nps >= 10 ? 'Good' : nps >= 0 ? 'Needs attention' : 'Critical';

  const ScoreBadge = ({ score, size = 'sm' }: { score: number; size?: 'sm' | 'md' }) => {
    if (!score || isNaN(score)) return null;
    return (
      <span style={{ backgroundColor: scoreBg(score), color: scoreText(score), fontSize: size === 'md' ? '14px' : '12px', fontWeight: 700, padding: size === 'md' ? '5px 12px' : '3px 8px', borderRadius: '20px', whiteSpace: 'nowrap' }}>
        {score.toFixed(1)} {scoreTrend(score)}
      </span>
    );
  };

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

  const hasSample = allSurveys.some(s => s.is_sample);
  const hasRealResults = allSurveys.some(s => !s.is_sample && s.survey_type !== 'polls' && s.response_count >= MIN_RESPONSES);
  const structure = buildStructure();
  const responseRate = data ? Math.round((data.responded / Math.max(data.sent_to, 1)) * 100) : 0;
  const globalScore = data ? overallScore(data.questions, data.responses) : null;
  const sortedCategories = Object.entries(structure).sort(([, subsA], [, subsB]) => {
    const scoreA = avg(Object.values(subsA).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores)));
    const scoreB = avg(Object.values(subsB).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores)));
    return scoreA - scoreB;
  });

  // NPS for current survey
  const npsIndex = data ? detectNpsQuestion(data.questions) : -1;
  const npsResult = data && npsIndex >= 0 ? calculateNPS(data.responses, npsIndex) : null;

  // Reliability indicator
  const npsReliability = npsResult
    ? responseRate >= 70 ? { label: 'Reliable', color: '#10B981', bg: '#D1FAE5' }
      : responseRate >= 40 ? { label: 'Indicative', color: '#F59E0B', bg: '#FEF3C7' }
      : { label: 'Low confidence', color: '#EF4444', bg: '#FEE2E2' }
    : null;

  const timelineHasNps = timelineAll.some(t => t.nps !== null);
  const filteredTimeline = timelineAll.filter(t => timelineSelected.includes(t.id));
  const timelineDiff = filteredTimeline.length >= 2
    ? timelineView === 'nps'
      ? (filteredTimeline[filteredTimeline.length - 1].nps ?? 0) - (filteredTimeline[0].nps ?? 0)
      : filteredTimeline[filteredTimeline.length - 1].score - filteredTimeline[0].score
    : null;

  // Seconds since "Analyze with AI" was clicked, shown while it runs
  useEffect(() => {
    if (!analyzing) return;
    const started = Date.now();
    const t = setInterval(() => setAnalyzeElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, [analyzing]);

  useEffect(() => () => analyzeAbortRef.current?.abort(), []);

  // The server writes the summary from the computed insights; the headline and each focus
  // area are shown as soon as the AI finishes writing them
  const analyzeWithAI = async () => {
    if (!data || !selectedSurvey) return;
    const controller = new AbortController();
    analyzeAbortRef.current = controller;
    setAnalyzing(true); setSummary({ headline: '', focus: [], strength: null }); setAnalysisError(null); setAnalyzeElapsed(0);
    setSummaryFocusCount(0);
    let finished = false;
    try {
      await streamAI('/api/analyze', { surveyId: selectedSurvey.id }, event => {
        if (event.type === 'start') setSummaryFocusCount(event.focusCount);
        if (event.type === 'headline') setSummary(prev => prev && { ...prev, headline: event.text });
        if (event.type === 'focus') setSummary(prev => prev && { ...prev, focus: [...prev.focus, event.item] });
        if (event.type === 'done' && event.summary) { finished = true; setSummary(event.summary); }
      }, controller.signal);
      // The connection dropped before the server said it was done
      if (!finished && !controller.signal.aborted) throw new Error('Stream ended early');
    } catch (e) {
      if (controller.signal.aborted) return;
      setSummary(null);
      if (e instanceof StreamError && e.status === 403) setAnalysisError('AI analysis is available on the Standard + AI plan.');
      else if (e instanceof StreamError && e.status === 429) setAnalysisError('Too many AI requests in a minute. Wait a moment and try again.');
      else if (e instanceof StreamError && e.status === 422) setAnalysisError('There are no scored answers to analyze yet.');
      else setAnalysisError('Something went wrong. Try again.');
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  };

  const loadTrends = async () => {
    setLoadingTrends(true);
    try {
      const res = await api.get('/api/ai/trends');
      setTrends(res.data);
    } catch (e: any) {
      if (e?.response?.status === 403) setTrends({ _upgrade: true });
      else setTrends(null);
    } finally {
      setLoadingTrends(false);
    }
  };

  const exportCSV = () => {
    if (!data) return;
    const rows = [['Category', 'Subcategory', 'Question', 'Average', 'Responses']];
    sortedCategories.forEach(([cat, subs]) => {
      Object.entries(subs).forEach(([sub, { questions }]: any) => {
        questions.forEach((q: any) => rows.push([cat, sub, q.text, avg(q.scores).toFixed(2), q.scores.length.toString()]));
      });
    });
    const csv = rows.map(r => r.map(c => `"${c}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `results-${data.title}-${new Date().toISOString().split('T')[0]}.csv`; a.click();
  };

  const exportPDF = () => {
    if (!selectedSurvey || !data) return;
    const structure = buildStructure();

    const day = (date: Date) => date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const html = resultsPdf({
      title: data.title,
      sentDate: data.last_sent_at ? day(new Date(data.last_sent_at)) : '',
      today: day(new Date()),
      overall: overallScore(data.questions, data.responses) ?? 0,
      responded: data.responded,
      sentTo: data.sent_to,
      responseRate: data.sent_to > 0 ? Math.round((data.responded / data.sent_to) * 100) : 0,
      categories: Object.entries(structure).map(([name, subs]) => ({
        name,
        score: roundScore(avg(Object.values(subs).flatMap(s => s.questions.flatMap(q => q.scores)))),
        areas: Object.entries(subs).map(([area, { questions }]) => ({
          name: area,
          questions: questions.map(q => ({ text: q.text, score: roundScore(avg(q.scores)), comments: q.comments })),
        })),
      })),
    });

    const w = window.open('', '_blank');
    if (!w) { alert('Please allow popups to export PDF.'); return; }
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <div className="page-container p-8" style={{ minHeight: '100%' }}>
      <div style={{ width: '100%' }}>
        <div className="flex items-center gap-3 mb-6">
          <div style={{ width: '42px', height: '42px', borderRadius: '10px', backgroundColor: 'rgba(96,165,250,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#60A5FA', flexShrink: 0 }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/><line x1="2" y1="20" x2="22" y2="20"/></svg>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Results</h1>
        </div>

        {/* TAB SWITCHER */}
        <div className="mb-6">
          <div className="surveys-tab-switcher">
            {!isPollsCreator && (
              <div
                className="tab-indicator"
                style={{ transform: activeResultsTab === 'polls' ? 'translateX(100%)' : 'translateX(0)' }}
              />
            )}
            {!isPollsCreator && (
              <button onClick={() => setActiveResultsTab('engagement')} className={activeResultsTab === 'engagement' ? 'active' : ''}>
                Engagement
              </button>
            )}
            <button onClick={() => setActiveResultsTab('polls')} className={activeResultsTab === 'polls' ? 'active' : ''}>
              Polls
            </button>
          </div>
        </div>

        {/* SAMPLE DATA: offered until a real survey has results to show */}
        {isAdmin && activeResultsTab === 'engagement' && surveysLoaded && (hasSample ? (
          <div className="bg-indigo-50 border border-indigo-100 rounded-xl px-5 py-3 mb-6 flex items-center justify-between gap-3 flex-wrap">
            <p className="text-sm text-gray-700">Surveys that start with “Sample” are made up. No real person answered them.</p>
            <button onClick={removeSampleData} disabled={sampleBusy} className="bg-white border text-gray-600 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-100">
              {sampleBusy ? 'Removing…' : 'Remove sample data'}
            </button>
          </div>
        ) : !hasRealResults && (
          <div className="bg-white rounded-xl shadow p-5 mb-6 flex items-center justify-between gap-4 flex-wrap">
            <div style={{ flex: '1 1 260px' }}>
              <p className="font-semibold text-gray-800">See what results look like</p>
              <p className="text-sm text-gray-500 mt-1">Add two made-up surveys, already answered by 12 people who don’t exist. Only your company sees them, and you can remove them at any time.</p>
            </div>
            <button onClick={addSampleData} disabled={sampleBusy} className="text-white px-4 py-2 rounded-lg text-sm font-semibold" style={{ background: sampleBusy ? '#C7D2FE' : '#4F46E5' }}>
              {sampleBusy ? 'Adding…' : 'Add sample data'}
            </button>
          </div>
        ))}

        {/* AI TREND ALERTS — engagement only */}
        {activeResultsTab === 'engagement' && timelineAll.length >= 2 && (
          <div className="bg-white rounded-xl shadow p-5 mb-6">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <p className="font-semibold text-gray-800">✦ Trends</p>
                <p className="text-xs text-gray-400 mt-0.5">Areas that moved by half a point or more between your last two surveys</p>
              </div>
              {isAIEnabled ? (
                !trends && (
                  <button
                    onClick={loadTrends}
                    disabled={loadingTrends}
                    style={{ padding: '6px 14px', borderRadius: 8, border: 'none', background: loadingTrends ? '#C7D2FE' : '#4F46E5', color: 'white', fontSize: '0.78rem', fontWeight: 600, cursor: loadingTrends ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}
                  >
                    {loadingTrends ? '✦ Analyzing...' : '✦ Detect trends'}
                  </button>
                )
              ) : (
                <button
                  onClick={() => alert('Trend predictions are available on Standard + AI plan. Upgrade in Settings → Billing.')}
                  style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid #E5E7EB', background: '#F3F4F6', color: '#9CA3AF', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  🔒 Detect trends
                </button>
              )}
            </div>

            {trends && !trends._upgrade && (
              <div style={{ marginTop: 16 }}>
                {trends.message ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8 }}>
                    <span style={{ fontSize: '1rem' }}>⚠️</span>
                    <p style={{ fontSize: '0.82rem', color: '#92400E', margin: 0 }}>
                      {trends.message}{trends.surveysFound !== undefined ? ` (${trends.surveysFound} found)` : ''}
                    </p>
                  </div>
                ) : trends.alerts?.length === 0 ? (
                  <p style={{ fontSize: '0.82rem', color: '#6B7280', padding: '12px', background: '#F9FAFB', borderRadius: 8 }}>
                    ✅ No significant changes detected between <strong>{trends.previousSurvey}</strong> and <strong>{trends.latestSurvey}</strong>.
                  </p>
                ) : (
                  <div>
                    <p style={{ fontSize: '0.72rem', color: '#9CA3AF', marginBottom: 10 }}>
                      Comparing <strong>{trends.previousSurvey}</strong> → <strong>{trends.latestSurvey}</strong>
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {trends.alerts?.map((alert: any, i: number) => (
                        <div key={i} style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                          padding: '10px 14px', borderRadius: 8, flexWrap: 'wrap', gap: 8,
                          background: alert.severity === 'positive' ? '#F0FDF4' : alert.severity === 'high' ? '#FEF2F2' : '#FFFBEB',
                          border: `1px solid ${alert.severity === 'positive' ? '#BBF7D0' : alert.severity === 'high' ? '#FECACA' : '#FDE68A'}`,
                        }}>
                          <span style={{ fontSize: '0.82rem', fontWeight: 600, color: alert.severity === 'positive' ? '#15803D' : alert.severity === 'high' ? '#B91C1C' : '#92400E' }}>
                            {alert.severity === 'positive' ? '↑' : '↓'} {alert.category}
                          </span>
                          <span style={{ fontSize: '0.78rem', color: '#6B7280' }}>
                            {alert.previous} → {alert.current} ({alert.delta > 0 ? '+' : ''}{alert.delta})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TIMELINE — engagement only */}
        {activeResultsTab === 'engagement' && timelineAll.length >= 2 && (
          <div className="bg-white rounded-xl shadow p-5 mb-6" data-tour="results-timeline">
            <div className="flex justify-between items-start mb-4 gap-3 flex-wrap">
              <div>
                <p className="font-semibold text-gray-800">Score over time</p>
                <p className="text-xs text-gray-400 mt-0.5">{filteredTimeline.length} survey{filteredTimeline.length !== 1 ? 's' : ''} selected</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {/* View toggle */}
                <div className="flex bg-gray-100 rounded-lg p-0.5">
                  <button onClick={() => setTimelineView('global')} className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${timelineView === 'global' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>Global</button>
                  <button onClick={() => setTimelineView('category')} className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${timelineView === 'category' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>By category</button>
                  {timelineHasNps && (
                    <button onClick={() => setTimelineView('nps')} className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${timelineView === 'nps' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>eNPS</button>
                  )}
                </div>

                {/* Survey selector */}
                <div className="relative" ref={dropdownRef}>
                  <button onClick={() => setShowTimelineDropdown(!showTimelineDropdown)} className="flex items-center gap-2 border rounded-lg px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 bg-white">
                    <span>Select surveys</span>
                    <span className="bg-indigo-100 text-indigo-600 font-semibold rounded-full px-1.5 py-0.5">{timelineSelected.length}</span>
                    <span className="text-gray-400">{showTimelineDropdown ? '▲' : '▼'}</span>
                  </button>
                  {showTimelineDropdown && (
                    <div className="absolute right-0 top-full mt-1 bg-white border rounded-xl shadow-lg z-20 w-72 overflow-hidden">
                      <div className="px-3 py-2 border-b flex justify-between items-center">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Surveys</span>
                        <div className="flex gap-2">
                          <button onClick={() => setTimelineSelected(timelineAll.map(t => t.id))} className="text-xs text-indigo-500 hover:text-indigo-700">All</button>
                          <span className="text-gray-300">|</span>
                          <button onClick={() => setTimelineSelected([])} className="text-xs text-gray-400 hover:text-gray-600">None</button>
                        </div>
                      </div>
                      <div className="max-h-56 overflow-y-auto">
                        {timelineAll.map(t => (
                          <label key={t.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 cursor-pointer">
                            <input type="checkbox" className="accent-indigo-600" checked={timelineSelected.includes(t.id)}
                              onChange={e => {
                                if (e.target.checked) setTimelineSelected(prev => [...prev, t.id]);
                                else setTimelineSelected(prev => prev.filter(id => id !== t.id));
                              }}
                            />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-gray-700 truncate">{t.title}</p>
                              <p className="text-xs text-gray-400">{new Date(t.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                            </div>
                            <div className="flex flex-col items-end gap-0.5 shrink-0">
                              <span className="text-xs font-semibold" style={{ color: scoreText(t.score) }}>{t.score.toFixed(1)}</span>
                              {t.nps !== null && <span className="text-xs" style={{ color: npsColor(t.nps) }}>NPS {t.nps > 0 ? '+' : ''}{t.nps}</span>}
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Diff badge */}
                {timelineDiff !== null && (
                  <span className="text-sm font-bold px-3 py-1 rounded-full" style={{ color: timelineDiff >= 0 ? '#065F46' : '#991B1B', backgroundColor: timelineDiff >= 0 ? '#D1FAE5' : '#FEE2E2' }}>
                    {timelineDiff >= 0 ? '↑' : '↓'} {Math.abs(timelineDiff).toFixed(1)} pts
                  </span>
                )}
              </div>
            </div>

            {filteredTimeline.length < 2 ? (
              <p className="text-gray-400 text-sm text-center py-8">Select at least 2 surveys to see the timeline.</p>
            ) : (
              <div style={{ height: timelineView === 'category' ? '220px' : '180px' }}>
                <canvas ref={timelineRef} />
              </div>
            )}

            {timelineView === 'nps' && (
              <div className="flex justify-center gap-6 mt-3">
                {[{ label: 'Excellent', range: '≥ +50', color: '#10B981' }, { label: 'Good', range: '+10 to +50', color: '#F59E0B' }, { label: 'Needs attention', range: '0 to +10', color: '#F97316' }, { label: 'Critical', range: '< 0', color: '#EF4444' }].map(b => (
                  <div key={b.label} className="flex items-center gap-1.5">
                    <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: b.color }} />
                    <span className="text-xs text-gray-500">{b.label} <span className="text-gray-300">({b.range})</span></span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SEARCH */}
        <div className="bg-white rounded-xl shadow p-4 mb-4">
          <input
            className="w-full border rounded-lg p-3 text-gray-800"
            placeholder={activeResultsTab === 'engagement' ? 'Search surveys by name or ID...' : 'Search polls by name or ID...'}
            value={search}
            onChange={e => handleSearch(e.target.value)}
          />
        </div>

        {/* SURVEY LIST */}
        <div className="bg-white rounded-xl shadow mb-6 overflow-hidden" data-tour="results-list">
          {filteredSurveys.filter(s => (s.survey_type || 'engagement') === activeResultsTab).length === 0 ? (
            <p className="text-gray-400 text-sm p-6">No {activeResultsTab === 'engagement' ? 'surveys' : 'polls'} found.</p>
          ) : (
            filteredSurveys.filter(s => (s.survey_type || 'engagement') === activeResultsTab).map(s => (
              <div key={s.id}>
                <button
                  onClick={() => loadResults(s)}
                  className={`w-full text-left px-6 py-4 border-b hover:bg-gray-50 transition-colors ${selectedSurvey?.id === s.id ? 'bg-indigo-50 border-l-4 border-l-indigo-500' : ''}`}
                >
                  <div className="flex justify-between items-center">
                    <div className="flex-1 min-w-0 mr-4">
                      <p className="font-medium text-gray-800 truncate">{s.title}</p>
                      <div className="flex gap-4 mt-1 flex-wrap">
                        <span className="text-xs text-gray-400">{s.questions?.length} question{s.questions?.length !== 1 ? 's' : ''}</span>
                        {s.last_sent_at ? (
                          <span className="text-xs text-gray-400">Last sent: {new Date(s.last_sent_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                        ) : (
                          <span className="text-xs text-gray-300">Not sent yet</span>
                        )}
                        {s.response_count > 0 && <span className="text-xs text-green-600 font-medium">{s.response_count} response{s.response_count !== 1 ? 's' : ''}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {activeResultsTab === 'engagement' && surveyScores[s.id] !== undefined && <ScoreBadge score={surveyScores[s.id]} size="md" />}
                      <span className="text-gray-400 text-sm">{selectedSurvey?.id === s.id ? '▲' : '▼'}</span>
                    </div>
                  </div>
                </button>

                {selectedSurvey?.id === s.id && (
                  <div className="px-6 py-5 bg-gray-50 border-b">
                    {loading ? <p className="text-gray-400 text-sm">Loading...</p> : data ? (
                      <>
                        {/* STATS */}
                        <div className="flex gap-4 mb-5" data-tour="results-stats">
                          <div className="rounded-lg px-4 py-3 flex-1 text-center" style={{ background: '#F9FAFB', border: '1px solid #E5E7EB' }}>
                            <p className="text-2xl font-bold text-gray-800">{data.responded}</p>
                            <p className="text-xs text-gray-400 mt-1">Responded</p>
                          </div>
                          <div className="rounded-lg px-4 py-3 flex-1 text-center" style={{ background: '#F9FAFB', border: '1px solid #E5E7EB' }}>
                            <p className="text-2xl font-bold text-gray-800">{data.sent_to}</p>
                            <p className="text-xs text-gray-400 mt-1">Surveyed</p>
                          </div>
                          <div className="rounded-lg px-4 py-3 flex-1 text-center" style={{ background: responseRate >= 70 ? '#D1FAE5' : responseRate >= 40 ? '#FEF3C7' : '#FEE2E2', border: `1px solid ${responseRate >= 70 ? '#6EE7B7' : responseRate >= 40 ? '#FCD34D' : '#FCA5A5'}` }}>
                            <p className="text-2xl font-bold" style={{ color: responseRate >= 70 ? '#065F46' : responseRate >= 40 ? '#92400E' : '#991B1B' }}>{responseRate}%</p>
                            <p className="text-xs mt-1" style={{ color: responseRate >= 70 ? '#065F46' : responseRate >= 40 ? '#92400E' : '#991B1B' }}>Response rate</p>
                          </div>
                        </div>

                        {data.withheld ? (
                          /* TOO FEW RESPONSES: the server sends no answers */
                          <div className="bg-white rounded-xl border px-5 py-6 text-center">
                            <p className="text-sm font-semibold text-gray-800">Results appear once {MIN_RESPONSES} people have answered</p>
                            <p className="text-sm text-gray-500 mt-1">
                              {data.responded} so far. In a small group it is easy to guess who said what, so scores and comments stay hidden until then.
                            </p>
                          </div>
                        ) : selectedSurvey?.survey_type === 'polls' ? (
                          /* POLL RESULTS */
                          <div className="mt-3">
                            {data.questions.map((q: any, i: number) => {
                              const answers = data.responses
                                .map((r: any) => r.answers[`answer_${i}`])
                                .filter((a: string) => a && a.trim());
                              const isPredefined = q.type === 'predefined' && q.options?.length > 0;

                              return (
                                <div key={i} className="bg-white rounded-xl border mb-3 overflow-hidden">
                                  {/* Question header */}
                                  <div className="px-5 py-3 border-b bg-gray-50 flex items-center justify-between">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <p className="text-sm font-semibold text-gray-700 truncate">{i + 1}. {q.text}</p>
                                      <span className="text-xs font-medium px-2 py-0.5 rounded-full shrink-0" style={{ backgroundColor: isPredefined ? '#EDE9FE' : '#F3F4F6', color: isPredefined ? '#7C3AED' : '#6B7280' }}>
                                        {isPredefined ? 'Options' : 'Free text'}
                                      </span>
                                    </div>
                                    <span className="text-xs text-gray-400 shrink-0 ml-3">{answers.length} response{answers.length !== 1 ? 's' : ''}</span>
                                  </div>

                                  {answers.length === 0 ? (
                                    <p className="text-gray-400 text-sm px-5 py-4">No responses yet.</p>
                                  ) : isPredefined ? (
                                    /* PREDEFINED: bar chart per option */
                                    <div className="px-5 py-4 space-y-3">
                                      {q.options.map((opt: string, oi: number) => {
                                        const count = answers.filter((a: string) => a === opt).length;
                                        const pct = answers.length > 0 ? Math.round((count / answers.length) * 100) : 0;
                                        return (
                                          <div key={oi}>
                                            <div className="flex justify-between items-center mb-1.5">
                                              <span className="text-sm text-gray-700">{opt}</span>
                                              <div className="flex items-center gap-2 shrink-0">
                                                <span className="text-xs font-semibold text-gray-500">{count}</span>
                                                <span className="text-xs text-gray-300 w-9 text-right">{pct}%</span>
                                              </div>
                                            </div>
                                            <div className="w-full bg-gray-100 rounded-full h-2">
                                              <div
                                                className="h-2 rounded-full transition-all duration-500"
                                                style={{ width: `${pct}%`, backgroundColor: '#6366F1' }}
                                              />
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    /* FREE TEXT: list of answers */
                                    <div className="divide-y">
                                      {answers.map((a: string, j: number) => (
                                        <div key={j} className="px-5 py-3 flex items-start gap-3">
                                          <span className="text-gray-200 text-xs mt-0.5 shrink-0">—</span>
                                          <p className="text-sm text-gray-700">{a}</p>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <>
                        {/* SCORE / NPS TOGGLE */}
                        {npsResult && (
                          <div className="flex gap-1 mb-4 bg-gray-100 rounded-lg p-1 w-fit" data-tour="results-score">
                            <button onClick={() => setScoreView('score')} className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all ${scoreView === 'score' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>Score</button>
                            <button onClick={() => setScoreView('nps')} className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all ${scoreView === 'nps' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>eNPS</button>
                          </div>
                        )}

                        {/* OVERALL SCORE */}
                        {scoreView === 'score' && globalScore !== null && (
                          <div className="bg-white rounded-xl border p-5 mb-5" data-tour="results-score">
                            <div className="flex items-center gap-5">
                              <div className="text-center shrink-0">
                                <p className="font-bold leading-none" style={{ fontSize: '3.5rem', color: scoreColor(globalScore) }}>{globalScore.toFixed(1)}</p>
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

                        {/* NPS WIDGET */}
                        {scoreView === 'nps' && npsResult && (
                          <div className="bg-white rounded-xl border p-5 mb-5" data-tour="results-score">
                            <div className="flex items-start justify-between mb-4">
                              <div>
                                <p className="text-xs text-gray-400 uppercase tracking-wide font-semibold mb-1">Employee NPS</p>
                                <p className="font-bold leading-none" style={{ fontSize: '3.5rem', color: npsColor(npsResult.nps) }}>
                                  {npsResult.nps > 0 ? '+' : ''}{npsResult.nps}
                                </p>
                                <p className="text-sm font-medium mt-1" style={{ color: npsColor(npsResult.nps) }}>{npsLabel(npsResult.nps)}</p>
                              </div>
                              {npsReliability && (
                                <span className="text-xs font-semibold px-3 py-1 rounded-full" style={{ backgroundColor: npsReliability.bg, color: npsReliability.color }}>
                                  {npsReliability.label}
                                </span>
                              )}
                            </div>

                            {/* Stacked bar */}
                            <div className="flex rounded-full overflow-hidden h-4 mb-3">
                              <div style={{ width: `${npsResult.detractorsPct}%`, backgroundColor: '#EF4444', transition: 'width 0.3s' }} />
                              <div style={{ width: `${npsResult.passivesPct}%`, backgroundColor: '#F59E0B', transition: 'width 0.3s' }} />
                              <div style={{ width: `${npsResult.promotersPct}%`, backgroundColor: '#10B981', transition: 'width 0.3s' }} />
                            </div>

                            {/* Legend */}
                            <div className="flex justify-between text-xs">
                              <div className="flex items-center gap-1.5">
                                <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#EF4444' }} />
                                <span className="text-gray-600">Detractors <span className="font-semibold">{npsResult.detractorsPct}%</span></span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#F59E0B' }} />
                                <span className="text-gray-600">Passives <span className="font-semibold">{npsResult.passivesPct}%</span></span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#10B981' }} />
                                <span className="text-gray-600">Promoters <span className="font-semibold">{npsResult.promotersPct}%</span></span>
                              </div>
                            </div>

                            <p className="text-xs text-gray-400 mt-3">Based on {npsResult.total} response{npsResult.total !== 1 ? 's' : ''} · eNPS = % Promoters − % Detractors</p>
                          </div>
                        )}

                        {/* KEY INSIGHTS (computed, no AI) */}
                        {insights && <InsightsPanel insights={insights} />}

                        {/* ACTIONS */}
                        <div className="flex gap-2 mb-5" data-tour="results-actions">
                          {isAIEnabled ? (
                            analyzing ? (
                              <button className="btn-analyzing flex-1" disabled title="The AI runs on our own server and usually needs 10–30 seconds">
                                <span>{summary?.headline ? `✦ Writing… ${analyzeElapsed}s` : `✦ Analyzing… ${analyzeElapsed}s`}</span>
                              </button>
                            ) : (
                              <button onClick={analyzeWithAI} disabled={data.responses.length === 0} className="glow-on-hover flex-1">✦ Analyze with AI</button>
                            )
                          ) : (
                            <button
                              onClick={() => alert('AI features are available on Standard + AI plan ($3/user/mo). Upgrade in Settings → Billing.')}
                              style={{ flex: 1, padding: '6px 12px', background: '#F3F4F6', color: '#9CA3AF', border: '1px solid #E5E7EB', borderRadius: 8, fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              🔒 Analyze with AI
                            </button>
                          )}
                          <button onClick={exportCSV} className="bg-white border text-gray-600 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-100">Export CSV</button>
                          <button onClick={exportPDF} className="bg-white border text-gray-600 px-3 py-1.5 rounded-lg text-sm hover:bg-gray-100">Export PDF</button>
                        </div>

                        {/* AI ANALYSIS */}
                        {summary && (
                          <AISummaryCard
                            summary={summary}
                            writing={analyzing}
                            focusCount={summaryFocusCount}
                            drivers={insights?.drivers}
                            lowSample={insights?.lowSample}
                          />
                        )}
                        {analysisError && (
                          <p className="mb-5 text-sm rounded-lg px-4 py-3" style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}>{analysisError}</p>
                        )}

                        {/* TABS */}
                        {data.responses.length > 0 && (
                          <div className="flex gap-1 mb-4 bg-gray-100 rounded-lg p-1" data-tour="results-breakdown">
                            <button onClick={() => setActiveTab('categories')} className={`flex-1 py-1.5 rounded-md text-sm font-medium transition-all ${activeTab === 'categories' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>Categories</button>
                            <button onClick={() => setActiveTab('radar')} className={`flex-1 py-1.5 rounded-md text-sm font-medium transition-all ${activeTab === 'radar' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>Radar chart</button>
                          </div>
                        )}

                        {/* RADAR TAB */}
                        {activeTab === 'radar' && data.responses.length > 0 && (
                          <div className="bg-white rounded-xl border p-5 mb-4">
                            <p className="text-sm font-semibold text-gray-600 mb-4">Score by category</p>
                            <div style={{ height: '300px', position: 'relative' }}><canvas ref={radarRef} /></div>
                            <div className="mt-4 grid grid-cols-2 gap-2">
                              {sortedCategories.map(([cat, subs]) => {
                                const catAvg = roundScore(avg(Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores))));
                                return (
                                  <div key={cat} className="flex items-center justify-between px-3 py-2 rounded-lg" style={{ background: '#F9FAFB' }}>
                                    <span className="text-xs text-gray-600 truncate mr-2">{cat}</span>
                                    <ScoreBadge score={catAvg} />
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* CATEGORIES TAB */}
                        {activeTab === 'categories' && (
                          <>
                            {sortedCategories.length > 0 && (
                              <div className="flex justify-between items-center mb-3">
                                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Categories · lowest first</p>
                                <button onClick={toggleAll} className="text-xs text-indigo-500 hover:text-indigo-700">{allExpanded ? 'Collapse all ▲' : 'Expand all ▼'}</button>
                              </div>
                            )}
                            {sortedCategories.map(([cat, subs], catIdx) => {
                              const catScores = Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores));
                              const catAvg = roundScore(avg(catScores));
                              const isOpen = openCategories[cat];
                              const totalQuestions = Object.values(subs).reduce((acc: number, s: any) => acc + s.questions.length, 0);
                              return (
                                <div key={cat} className="mb-3 bg-white rounded-xl border overflow-hidden" data-tour={catIdx === 0 ? 'results-breakdown' : undefined}>
                                  <button onClick={() => toggleCategory(cat)} className="w-full flex items-center justify-between px-5 py-4 transition-colors" style={{ backgroundColor: catHeaderBg(catAvg) }}>
                                    <div className="flex items-center gap-3">
                                      <span className="font-semibold text-gray-800">{cat}</span>
                                      <span className="text-xs text-gray-400">{totalQuestions} question{totalQuestions !== 1 ? 's' : ''}</span>
                                    </div>
                                    <div className="flex items-center gap-3">
                                      <div className="flex items-center gap-2 w-32"><SegmentedBar score={catAvg} height={6} /></div>
                                      <ScoreBadge score={catAvg} />
                                      <span className="text-gray-400 text-xs">{isOpen ? '▲' : '▼'}</span>
                                    </div>
                                  </button>
                                  {isOpen && (
                                    <div className="border-t">
                                      {Object.entries(subs).map(([sub, { questions }]: any) => {
                                        const subAvg = roundScore(avg(questions.flatMap((q: any) => q.scores)));
                                        return (
                                          <div key={sub} className="border-b last:border-0">
                                            <div className="flex items-center justify-between px-5 py-3 bg-gray-50">
                                              <span className="text-sm font-medium text-gray-600">{sub}</span>
                                              <div className="flex items-center gap-2">
                                                <div className="w-16"><SegmentedBar score={subAvg} height={4} /></div>
                                                <ScoreBadge score={subAvg} />
                                              </div>
                                            </div>
                                            {questions.map((q: any, qi: number) => {
                                              const qAvg = roundScore(avg(q.scores));
                                              return (
                                                <div key={qi} className="px-6 py-2.5 hover:bg-blue-50 border-t border-gray-100" style={{ borderLeft: q.isLowest ? '3px solid #EF4444' : '3px solid transparent' }}>
  <div className="flex items-center justify-between">
    <span className="text-sm text-gray-600 flex-1 mr-4">{q.text}</span>
    <div className="flex items-center gap-2 shrink-0">
      <div className="w-12"><SegmentedBar score={qAvg} height={3} /></div>
      <span className="text-xs font-medium text-gray-500 w-8 text-right">{qAvg.toFixed(1)}</span>
      <span className="text-xs text-gray-300">{q.scores.length}/{data.sent_to}</span>
    </div>
  </div>
  {/* Comentarios anónimos de esta pregunta */}
  {q.comments && q.comments.length > 0 && (
    <div className="mt-2 space-y-1">
      {q.comments.map((comment: string, ci: number) => (
        <div key={ci} className="flex items-start gap-2 bg-indigo-50 rounded-lg px-3 py-2">
          <span className="text-indigo-300 text-xs mt-0.5">💬</span>
          <p className="text-xs text-gray-600 italic">"{comment}"</p>
        </div>
      ))}
    </div>
  )}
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
                            {data.responses.length === 0 && <p className="text-gray-400 text-sm">This survey has no responses yet.</p>}
                          </>
                        )}
                          </>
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
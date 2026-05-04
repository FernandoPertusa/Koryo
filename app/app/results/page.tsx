'use client';
import { useState, useEffect, useRef } from 'react';
import api from '../lib/api';
import { useAuth } from '../context/AuthContext';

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
  const [search, setSearch] = useState('');
  const [allSurveys, setAllSurveys] = useState<any[]>([]);
  const [filteredSurveys, setFilteredSurveys] = useState<any[]>([]);
  const [selectedSurvey, setSelectedSurvey] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [analysisMode, setAnalysisMode] = useState<string | null>(null);
  const [savedAnalysis, setSavedAnalysis] = useState<{ content: string; created_at: string; created_by_name: string; mode: string } | null>(null);
  const [savingAnalysis, setSavingAnalysis] = useState(false);
  const [saveToast, setSaveToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [analysisCopied, setAnalysisCopied] = useState(false);
  // Email modal
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailMessage, setEmailMessage] = useState('');
  const [emailExtraRecipients, setEmailExtraRecipients] = useState('');
  const [emailSelectedUserIds, setEmailSelectedUserIds] = useState<string[]>([]);
  const [emailUsers, setEmailUsers] = useState<any[]>([]);
  const [emailGroups, setEmailGroups] = useState<any[]>([]);
  const [loadingEmailUsers, setLoadingEmailUsers] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  // Slack modal
  const [showSlackModal, setShowSlackModal] = useState(false);
  const [slackMessage, setSlackMessage] = useState('');
  const [slackSelectedIds, setSlackSelectedIds] = useState<string[]>([]);
  const [slackData, setSlackData] = useState<{ channels: any[]; users: any[]; groups: any[] } | null>(null);
  const [loadingSlackData, setLoadingSlackData] = useState(false);
  const [sendingSlack, setSendingSlack] = useState(false);
  const [slackSent, setSlackSent] = useState(false);
  const [sentiment, setSentiment] = useState<{ label: string; score: number } | null>(null);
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
    setAnalysis(null);
    setSentiment(null);
  }, [selectedSurvey]);

  // Reset selection when switching tabs
  useEffect(() => {
    setSelectedSurvey(null);
    setData(null);
    setAnalysis(null);
    setSearch('');
    setFilteredSurveys(allSurveys);
    if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
  }, [activeResultsTab]);

  const loadAllSurveys = async () => {
    const res = await api.get('/api/surveys/with-stats');
    setAllSurveys(res.data.surveys);
    setFilteredSurveys(res.data.surveys);

    const eligible = res.data.surveys.filter((s: any) => s.survey_type !== 'polls' && s.response_count > 0 && s.last_sent_at);
    const results = await Promise.all(
      eligible.map((s: any) => api.get(`/api/surveys/${s.id}/results`).catch(() => null))
    );
    const tl: typeof timelineAll = [];
    const scores: Record<number, number> = {};
    eligible.forEach((s: any, i: number) => {
      const r = results[i];
      if (!r || r.data.responses.length === 0) return;
      const allScores: number[] = [];
      r.data.responses.forEach((resp: any) => {
        Object.entries(resp.answers).forEach(([key, v]) => {
          if (!key.startsWith('answer_')) return;
          const n = Number(v);
          if (!isNaN(n) && n > 0) allScores.push(n);
        });
      });
      if (allScores.length === 0) return;
      const globalAvg = allScores.reduce((a, b) => a + b, 0) / allScores.length;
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
        categoryScores[cat] = sc.reduce((a, b) => a + b, 0) / sc.length;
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
      setSelectedSurvey(null); setData(null); setAnalysis(null); setSavedAnalysis(null); setAnalysisMode(null);
      if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
      return;
    }
    setSelectedSurvey(survey); setLoading(true); setAnalysis(null); setSavedAnalysis(null); setAnalysisMode(null);
    setOpenCategories({}); setAllExpanded(false); setActiveTab('categories');
    if (radarChartRef.current) { radarChartRef.current.destroy(); radarChartRef.current = null; }
    try {
      const [resultsRes, analysisRes] = await Promise.all([
        api.get(`/api/surveys/${survey.id}/results`),
        api.get(`/api/surveys/${survey.id}/analysis`).catch(() => ({ data: { analysis: null } })),
      ]);
      setData(resultsRes.data);
      if (analysisRes.data.analysis) setSavedAnalysis(analysisRes.data.analysis);
    } catch {
      setSelectedSurvey(null);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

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

  const structure = buildStructure();
  const responseRate = data ? Math.round((data.responded / Math.max(data.sent_to, 1)) * 100) : 0;
  const globalScore = Object.keys(structure).length > 0
    ? avg(Object.values(structure).map(subs => avg(Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores)))))
    : null;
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

  const analyzeWithAI = async () => {
    if (!data) return;
    setAnalyzing(true); setAnalysis(null); setSentiment(null); setAnalysisMode(null);
    try {
      const scores: Record<string, string> = {};
      sortedCategories.forEach(([cat, subs]) => {
        scores[cat] = avg(Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores))).toFixed(1);
      });
      const questionScores = data.questions.map((q: any, i: number) => {
        const vals = data.responses.map((r: any) => Number(r.answers[`answer_${i}`])).filter(Boolean);
        return { text: q.text, score: vals.length ? avg(vals).toFixed(1) : '0' };
      }).sort((a: any, b: any) => parseFloat(a.score) - parseFloat(b.score));
      const res = await api.post('/api/analyze', { title: data.title, questions: questionScores, scores, responseRate, responded: data.responded, sentTo: data.sent_to });
      setAnalysis(res.data.analysis);
      setAnalysisMode(res.data.mode || 'standard');
      if (res.data.sentiment) setSentiment({ label: res.data.sentiment, score: res.data.sentimentScore ?? 50 });
    } catch (e: any) {
      if (e?.response?.status === 403) setAnalysis('_upgrade_');
      else setAnalysis('Something went wrong. Try again.');
    } finally {
      setAnalyzing(false);
    }
  };

  const saveAnalysis = async () => {
    if (!analysis || !selectedSurvey) return;
    setSavingAnalysis(true);
    try {
      const res = await api.post(`/api/surveys/${selectedSurvey.id}/analysis`, {
        content: analysis,
        mode: analysisMode,
        responded: data?.responded,
        sentTo: data?.sent_to,
      });
      setSavedAnalysis(res.data.analysis);
      setSaveToast({ ok: true, msg: 'Analysis saved' });
    } catch (e: any) {
      setSaveToast({ ok: false, msg: e?.response?.data?.error || 'Failed to save' });
    } finally {
      setSavingAnalysis(false);
      setTimeout(() => setSaveToast(null), 3000);
    }
  };

  const copyAnalysis = () => {
    const content = analysis || savedAnalysis?.content;
    if (!content) return;
    navigator.clipboard.writeText(content);
    setAnalysisCopied(true);
    setTimeout(() => setAnalysisCopied(false), 2000);
  };

  const buildShareMessage = () => {
    if (!data || !selectedSurvey) return '';
    const title = data.title || selectedSurvey.title;
    const overallScore = globalScore ? globalScore.toFixed(1) : '—';
    const categoryLines = sortedCategories.map(([cat, subs]: any) => {
      const s = avg(Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores)));
      return `• ${cat}: ${s.toFixed(1)}/10`;
    }).join('\n');
    return `📊 Survey results: ${title}\n\nResponse rate: ${responseRate}% (${data.responded} of ${data.sent_to} employees responded)\nOverall score: ${overallScore}/10\n\nScores by category:\n${categoryLines}`;
  };

  const openEmailModal = async () => {
    setEmailMessage(buildShareMessage());
    setEmailSent(false);
    setEmailSelectedUserIds([]);
    setEmailExtraRecipients('');
    setShowEmailModal(true);
    if (emailUsers.length === 0) {
      setLoadingEmailUsers(true);
      try {
        const [usersRes, groupsRes] = await Promise.all([
          api.get('/api/users'),
          api.get('/api/groups'),
        ]);
        setEmailUsers(usersRes.data.users.filter((u: any) => u.email));
        setEmailGroups(groupsRes.data.groups || []);
      } catch {
        setEmailUsers([]);
      } finally {
        setLoadingEmailUsers(false);
      }
    }
  };

  const openSlackModal = async () => {
    setSlackMessage(buildShareMessage());
    setSlackSent(false);
    setSlackSelectedIds([]);
    setShowSlackModal(true);
    if (!slackData) {
      setLoadingSlackData(true);
      try {
        const [recipientsRes, groupsRes] = await Promise.all([
          api.get('/api/slack/recipients'),
          api.get('/api/groups'),
        ]);
        setSlackData({ ...recipientsRes.data, groups: groupsRes.data.groups || [] });
      } catch {
        setSlackData({ channels: [], users: [], groups: [] });
      } finally {
        setLoadingSlackData(false);
      }
    }
  };

  const toggleSlack = (id: string, memberIds?: string[]) => {
    if (memberIds) {
      const allSelected = memberIds.every(mid => slackSelectedIds.includes(mid));
      setSlackSelectedIds(prev => allSelected
        ? prev.filter(id => !memberIds.includes(id))
        : [...new Set([...prev, ...memberIds])]);
    } else {
      setSlackSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    }
  };

  const toggleEmailUser = (userId: string, memberIds?: string[]) => {
    if (memberIds) {
      const userEmails = emailUsers.filter(u => memberIds.includes(u.id)).map(u => u.id);
      const allSelected = userEmails.every(id => emailSelectedUserIds.includes(id));
      setEmailSelectedUserIds(prev => allSelected
        ? prev.filter(id => !userEmails.includes(id))
        : [...new Set([...prev, ...userEmails])]);
    } else {
      setEmailSelectedUserIds(prev => prev.includes(userId) ? prev.filter(x => x !== userId) : [...prev, userId]);
    }
  };

  const sendAnalysisEmail = async () => {
    if (!selectedSurvey) return;
    const userEmails = emailUsers.filter(u => emailSelectedUserIds.includes(u.id)).map(u => u.email);
    const extraEmails = emailExtraRecipients.split(',').map(e => e.trim()).filter(Boolean);
    const recipients = [...new Set([...userEmails, ...extraEmails])];
    if (recipients.length === 0) return;
    setSendingEmail(true);
    try {
      await api.post(`/api/surveys/${selectedSurvey.id}/analysis/email`, {
        content: emailMessage,
        surveyTitle: data?.title || selectedSurvey.title,
        recipients,
      });
      setEmailSent(true);
      setTimeout(() => { setShowEmailModal(false); setEmailSent(false); }, 1500);
    } catch {
      // silent fail
    } finally {
      setSendingEmail(false);
    }
  };

  const sendAnalysisSlack = async () => {
    if (slackSelectedIds.length === 0 || !selectedSurvey) return;
    setSendingSlack(true);
    try {
      await api.post(`/api/surveys/${selectedSurvey.id}/analysis/slack`, {
        content: slackMessage,
        surveyTitle: data?.title || selectedSurvey.title,
        channelIds: slackSelectedIds,
      });
      setSlackSent(true);
      setTimeout(() => { setShowSlackModal(false); setSlackSent(false); setSlackSelectedIds([]); }, 1500);
    } catch {
      // silent fail
    } finally {
      setSendingSlack(false);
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

    const allScores: number[] = [];
    data.responses.forEach((r: any) => {
      Object.entries(r.answers).forEach(([key, v]) => {
        if (!key.startsWith('answer_')) return;
        const n = Number(v);
        if (!isNaN(n) && n > 0) allScores.push(n);
      });
    });
    const overallScore = allScores.length > 0 ? allScores.reduce((a: number, b: number) => a + b, 0) / allScores.length : 0;
    const responseRate = data.sent_to > 0 ? Math.round((data.responded / data.sent_to) * 100) : 0;
    const sc = (s: number) => s >= 8 ? '#065F46' : s >= 5 ? '#92400E' : '#991B1B';
    const sbg = (s: number) => s >= 8 ? '#D1FAE5' : s >= 5 ? '#FEF3C7' : '#FEE2E2';

    const categoriesHtml = Object.entries(structure).map(([cat, subs]: [string, any]) => {
      const catScores: number[] = [];
      Object.values(subs).forEach((s: any) => s.questions.forEach((q: any) => catScores.push(...q.scores)));
      const catAvg = catScores.reduce((a: number, b: number) => a + b, 0) / catScores.length;

      const subsHtml = Object.entries(subs).map(([sub, { questions }]: [string, any]) =>
        `<tr><td colspan="2" style="padding:6px 14px 2px;font-size:11px;font-weight:600;color:#9CA3AF;text-transform:uppercase;letter-spacing:.06em;">${sub}</td></tr>` +
        questions.map((q: any) => {
          const qAvg = q.scores.reduce((a: number, b: number) => a + b, 0) / q.scores.length;
          const commentsHtml = q.comments?.length ? q.comments.map((c: string) =>
            `<div style="margin:2px 0 0 14px;font-size:11px;color:#6B7280;font-style:italic;">💬 "${c}"</div>`
          ).join('') : '';
          return `<tr>
            <td style="padding:5px 14px;font-size:13px;color:#374151;vertical-align:top;">${q.text}${commentsHtml}</td>
            <td style="padding:5px 14px;text-align:right;font-weight:700;font-size:13px;color:${sc(qAvg)};white-space:nowrap;vertical-align:top;">${qAvg.toFixed(1)}</td>
          </tr>`;
        }).join('')
      ).join('');

      return `<div style="margin-bottom:24px;border:1px solid #E5E7EB;border-radius:10px;overflow:hidden;">
        <div style="display:flex;justify-content:space-between;align-items:center;background:#F9FAFB;padding:10px 14px;">
          <span style="font-weight:700;font-size:14px;color:#111827;">${cat}</span>
          <span style="background:${sbg(catAvg)};color:${sc(catAvg)};font-weight:700;font-size:13px;padding:3px 10px;border-radius:20px;">${catAvg.toFixed(1)}</span>
        </div>
        <table style="width:100%;border-collapse:collapse;">${subsHtml}</table>
      </div>`;
    }).join('');

    const sentDate = data.last_sent_at ? new Date(data.last_sent_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Koryo — ${data.title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#111827;padding:32px;background:white}
  table{width:100%;border-collapse:collapse}
  tr:nth-child(even) td{background:#FAFAFA}
  @media print{body{padding:16px}}
</style>
</head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:28px;padding-bottom:20px;border-bottom:2px solid #E5E7EB;">
  <div>
    <div style="background:#111827;color:#818CF8;font-weight:700;font-size:13px;border-radius:8px;padding:4px 12px;display:inline-block;margin-bottom:10px;letter-spacing:-.3px;">koryo</div>
    <h1 style="font-size:22px;font-weight:700;color:#111827;margin-bottom:4px;">${data.title}</h1>
    <p style="color:#6B7280;font-size:13px;">${sentDate}</p>
  </div>
  <div style="text-align:right;">
    <div style="font-size:36px;font-weight:700;color:${sc(overallScore)};">${overallScore.toFixed(1)}</div>
    <div style="font-size:12px;color:#6B7280;margin-top:2px;">Overall score</div>
    <div style="font-size:12px;color:#6B7280;margin-top:6px;">${data.responded} / ${data.sent_to} responded &nbsp;·&nbsp; ${responseRate}%</div>
  </div>
</div>
${categoriesHtml}
<p style="margin-top:24px;font-size:11px;color:#9CA3AF;text-align:center;">Generated by Koryo · ${new Date().toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' })}</p>
</body></html>`;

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

        {/* AI TREND ALERTS — engagement only */}
        {activeResultsTab === 'engagement' && timelineAll.length >= 2 && (
          <div className="bg-white rounded-xl shadow p-5 mb-6">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <p className="font-semibold text-gray-800">✦ Trend predictions</p>
                <p className="text-xs text-gray-400 mt-0.5">AI-detected changes between your last two surveys</p>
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
          <div className="bg-white rounded-xl shadow p-5 mb-6">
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
        <div className="bg-white rounded-xl shadow mb-6 overflow-hidden">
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
                        <div className="flex gap-4 mb-5">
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

                        {selectedSurvey?.survey_type === 'polls' ? (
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
                          <div className="flex gap-1 mb-4 bg-gray-100 rounded-lg p-1 w-fit">
                            <button onClick={() => setScoreView('score')} className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all ${scoreView === 'score' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>Score</button>
                            <button onClick={() => setScoreView('nps')} className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all ${scoreView === 'nps' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500'}`}>eNPS</button>
                          </div>
                        )}

                        {/* OVERALL SCORE */}
                        {scoreView === 'score' && globalScore !== null && (
                          <div className="bg-white rounded-xl border p-5 mb-5">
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
                          <div className="bg-white rounded-xl border p-5 mb-5">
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

                        {/* ACTIONS */}
                        <div className="flex gap-2 mb-5">
                          {isAIEnabled ? (
                            analyzing ? (
                              <button className="btn-analyzing flex-1" disabled><span>✦ Analyzing...</span></button>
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
                        {(() => {
                          const activeContent = analysis && analysis !== '_upgrade_' ? analysis : null;
                          const displayContent = activeContent || savedAnalysis?.content || null;
                          const isSaved = !activeContent && !!savedAnalysis;
                          const modeBadge = (mode: string | null) => {
                            if (!mode || mode === 'standard') return null;
                            const map: Record<string, { label: string; bg: string; color: string }> = {
                              low_sample: { label: 'Low sample', bg: '#FEF9C3', color: '#92400E' },
                              high_performance: { label: 'High performance', bg: '#D1FAE5', color: '#065F46' },
                              critical: { label: 'Critical', bg: '#FEE2E2', color: '#991B1B' },
                            };
                            const m = map[mode];
                            if (!m) return null;
                            return <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: m.bg, color: m.color }}>{m.label}</span>;
                          };
                          if (!displayContent) return null;
                          return (
                            <div className="mb-5 bg-indigo-50 border border-indigo-100 rounded-xl p-4">
                              {/* Header row */}
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wide" style={{ margin: 0 }}>✦ AI Analysis</p>
                                  {modeBadge(activeContent ? analysisMode : savedAnalysis?.mode || null)}
                                </div>
                                {isSaved && savedAnalysis && (
                                  <span style={{ fontSize: '0.72rem', color: '#9CA3AF' }}>
                                    Saved {new Date(savedAnalysis.created_at).toLocaleDateString()} by {savedAnalysis.created_by_name || 'you'}
                                  </span>
                                )}
                              </div>

                              {/* Content */}
                              <div style={{ marginBottom: 14 }}>
                                {displayContent.split('\n').filter((line: string) => line.trim()).map((line: string, i: number) => {
                                  // Section headers: **Title** alone on a line
                                  if (/^\*\*[^*]+\*\*$/.test(line.trim())) {
                                    return <p key={i} style={{ fontWeight: 700, color: '#1E1B4B', fontSize: '0.82rem', margin: '12px 0 4px', borderTop: i > 0 ? '1px solid #E0E7FF' : 'none', paddingTop: i > 0 ? 10 : 0 }}>{line.replace(/\*\*/g, '')}</p>;
                                  }
                                  // Bullet points
                                  if (line.trim().startsWith('•') || line.trim().startsWith('-')) {
                                    return <p key={i} style={{ fontSize: '0.84rem', color: '#374151', margin: '3px 0', paddingLeft: 14, lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>') }} />;
                                  }
                                  // Inline bold
                                  if (/\*\*(.+?)\*\*/.test(line)) {
                                    return <p key={i} style={{ fontSize: '0.84rem', color: '#374151', margin: '3px 0', lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>') }} />;
                                  }
                                  return <p key={i} className="text-sm text-gray-700" style={{ margin: '3px 0', lineHeight: 1.6 }}>{line}</p>;
                                })}
                              </div>

                              {/* Action bar */}
                              {saveToast && (
                                <div style={{ marginBottom: 8, padding: '6px 12px', borderRadius: 7, fontSize: '0.78rem', fontWeight: 600, background: saveToast.ok ? '#D1FAE5' : '#FEE2E2', color: saveToast.ok ? '#065F46' : '#991B1B' }}>
                                  {saveToast.ok ? '✓' : '✗'} {saveToast.msg}
                                </div>
                              )}
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', borderTop: '1px solid #E0E7FF', paddingTop: 12 }}>
                                {activeContent && (
                                  <button
                                    onClick={saveAnalysis}
                                    disabled={savingAnalysis}
                                    style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', fontWeight: 600, padding: '5px 12px', borderRadius: 7, background: savingAnalysis ? '#E0E7FF' : '#4F46E5', color: 'white', border: 'none', cursor: savingAnalysis ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}
                                  >
                                    {savingAnalysis ? 'Saving...' : '💾 Save'}
                                  </button>
                                )}
                                <button
                                  onClick={copyAnalysis}
                                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', fontWeight: 600, padding: '5px 12px', borderRadius: 7, background: analysisCopied ? '#D1FAE5' : 'white', color: analysisCopied ? '#065F46' : '#374151', border: '1px solid #E0E7FF', cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                  {analysisCopied ? '✓ Copied' : '📋 Copy'}
                                </button>
                                <button
                                  onClick={openEmailModal}
                                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', fontWeight: 600, padding: '5px 12px', borderRadius: 7, background: 'white', color: '#374151', border: '1px solid #E0E7FF', cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                  ✉️ Email
                                </button>
                                <button
                                  onClick={openSlackModal}
                                  style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', fontWeight: 600, padding: '5px 12px', borderRadius: 7, background: 'white', color: '#374151', border: '1px solid #E0E7FF', cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                  💬 Slack
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        {/* EMAIL MODAL */}
                        {showEmailModal && (
                          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                            <div className="bg-white rounded-xl w-full max-w-md max-h-[85vh] overflow-hidden flex flex-col shadow-2xl">
                              <div className="px-6 py-4 border-b border-gray-100">
                                <h2 className="font-bold text-gray-800">Send by email</h2>
                              </div>
                              <div className="overflow-y-auto flex-1 px-6 py-4">
                                {loadingEmailUsers ? (
                                  <p className="text-sm text-gray-400 py-2">Loading...</p>
                                ) : (
                                  <>
                                    {emailGroups.length > 0 && (
                                      <div className="mb-4">
                                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Groups</p>
                                        <div className="divide-y border rounded-lg">
                                          {emailGroups.map((g: any) => {
                                              const groupMemberIds = (g.member_ids || []).filter((mid: string) => emailUsers.some((u: any) => u.id === mid));
                                              const allChecked = groupMemberIds.length > 0 && groupMemberIds.every((mid: string) => emailSelectedUserIds.includes(mid));
                                              return (
                                                <label key={g.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                                                  <input type="checkbox" className="accent-indigo-600"
                                                    checked={allChecked}
                                                    onChange={() => toggleEmailUser(g.id, g.member_ids || [])} />
                                                  <span className="text-gray-700 text-sm font-medium">{g.name}</span>
                                                  <span className="text-gray-400 text-xs">{g.member_ids?.length} members</span>
                                                </label>
                                              );
                                            })}
                                        </div>
                                      </div>
                                    )}
                                    <div className="mb-4">
                                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Users</p>
                                      <div className="divide-y border rounded-lg max-h-40 overflow-y-auto">
                                        {emailUsers.map((u: any) => (
                                          <label key={u.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                                            <input type="checkbox" className="accent-indigo-600"
                                              checked={emailSelectedUserIds.includes(u.id)}
                                              onChange={() => toggleEmailUser(u.id)} />
                                            <span className="text-gray-700 text-sm">{u.name}</span>
                                            <span className="text-gray-400 text-xs truncate">{u.email}</span>
                                          </label>
                                        ))}
                                      </div>
                                    </div>
                                    <div className="mb-4">
                                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Other recipients</p>
                                      <input type="text" value={emailExtraRecipients}
                                        onChange={e => setEmailExtraRecipients(e.target.value)}
                                        placeholder="other@email.com, another@email.com"
                                        className="w-full border rounded-lg px-3 py-2 text-sm text-gray-800" />
                                    </div>
                                    <div>
                                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Message</p>
                                      <textarea value={emailMessage} onChange={e => setEmailMessage(e.target.value)}
                                        rows={7} className="w-full border rounded-lg px-3 py-2 text-sm text-gray-800 resize-y leading-relaxed" />
                                    </div>
                                  </>
                                )}
                              </div>
                              <div className="px-6 py-4 border-t border-gray-100 flex gap-2 justify-end">
                                <button onClick={() => setShowEmailModal(false)} className="px-4 py-2 rounded-lg bg-gray-100 text-gray-700 text-sm">Cancel</button>
                                <button onClick={sendAnalysisEmail}
                                  disabled={sendingEmail || emailSent || (emailSelectedUserIds.length === 0 && !emailExtraRecipients.trim())}
                                  className={`px-5 py-2 rounded-lg text-sm font-semibold text-white transition-colors ${emailSent ? 'bg-green-500' : 'bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50'}`}>
                                  {emailSent ? '✓ Sent' : sendingEmail ? 'Sending...' : `Send${emailSelectedUserIds.length > 0 ? ` (${emailSelectedUserIds.length})` : ''}`}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* SLACK MODAL */}
                        {showSlackModal && (
                          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                            <div className="bg-white rounded-xl w-full max-w-md max-h-[85vh] overflow-hidden flex flex-col shadow-2xl">
                              <div className="px-6 py-4 border-b border-gray-100">
                                <h2 className="font-bold text-gray-800">Post to Slack</h2>
                              </div>
                              <div className="overflow-y-auto flex-1 px-6 py-4">
                                {loadingSlackData ? (
                                  <p className="text-sm text-gray-400 py-2">Loading...</p>
                                ) : slackData ? (
                                  <>
                                    {slackData.channels.length > 0 && (
                                      <div className="mb-4">
                                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Channels</p>
                                        <div className="divide-y border rounded-lg max-h-36 overflow-y-auto">
                                          {slackData.channels.map((c: any) => (
                                            <label key={c.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                                              <input type="checkbox" className="accent-indigo-600"
                                                checked={slackSelectedIds.includes(c.id)}
                                                onChange={() => toggleSlack(c.id)} />
                                              <span className="text-gray-700 text-sm">#{c.name}</span>
                                            </label>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    {slackData.groups.length > 0 && (
                                      <div className="mb-4">
                                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Groups</p>
                                        <div className="divide-y border rounded-lg">
                                          {slackData.groups.map((g: any) => {
                                              const memberIds = g.member_ids || [];
                                              const allChecked = memberIds.length > 0 && memberIds.every((mid: string) => slackSelectedIds.includes(mid));
                                              return (
                                                <label key={g.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                                                  <input type="checkbox" className="accent-indigo-600"
                                                    checked={allChecked}
                                                    onChange={() => toggleSlack(g.id, memberIds)} />
                                                  <span className="text-gray-700 text-sm font-medium">{g.name}</span>
                                                  <span className="text-gray-400 text-xs">{memberIds.length} members</span>
                                                </label>
                                              );
                                            })}
                                        </div>
                                      </div>
                                    )}
                                    {slackData.users.length > 0 && (
                                      <div className="mb-4">
                                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">People</p>
                                        <div className="divide-y border rounded-lg max-h-40 overflow-y-auto">
                                          {slackData.users.map((u: any) => (
                                            <label key={u.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                                              <input type="checkbox" className="accent-indigo-600"
                                                checked={slackSelectedIds.includes(u.id)}
                                                onChange={() => toggleSlack(u.id)} />
                                              <span className="text-gray-700 text-sm">{u.name}</span>
                                            </label>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    <div>
                                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Message</p>
                                      <textarea value={slackMessage} onChange={e => setSlackMessage(e.target.value)}
                                        rows={7} className="w-full border rounded-lg px-3 py-2 text-sm text-gray-800 resize-y leading-relaxed" />
                                    </div>
                                  </>
                                ) : null}
                              </div>
                              <div className="px-6 py-4 border-t border-gray-100 flex gap-2 justify-end">
                                <button onClick={() => setShowSlackModal(false)} className="px-4 py-2 rounded-lg bg-gray-100 text-gray-700 text-sm">Cancel</button>
                                <button onClick={sendAnalysisSlack}
                                  disabled={sendingSlack || slackSent || slackSelectedIds.length === 0}
                                  className={`px-5 py-2 rounded-lg text-sm font-semibold text-white transition-colors ${slackSent ? 'bg-green-500' : 'bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50'}`}>
                                  {slackSent ? '✓ Posted' : sendingSlack ? 'Posting...' : `Post${slackSelectedIds.length > 0 ? ` (${slackSelectedIds.length})` : ''}`}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* TABS */}
                        {data.responses.length > 0 && (
                          <div className="flex gap-1 mb-4 bg-gray-100 rounded-lg p-1">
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
                                const catAvg = avg(Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores)));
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
                            {sortedCategories.map(([cat, subs]) => {
                              const catScores = Object.values(subs).flatMap((s: any) => s.questions.flatMap((q: any) => q.scores));
                              const catAvg = avg(catScores);
                              const isOpen = openCategories[cat];
                              const totalQuestions = Object.values(subs).reduce((acc: number, s: any) => acc + s.questions.length, 0);
                              return (
                                <div key={cat} className="mb-3 bg-white rounded-xl border overflow-hidden">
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
                                        const subAvg = avg(questions.flatMap((q: any) => q.scores));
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
                                              const qAvg = avg(q.scores);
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
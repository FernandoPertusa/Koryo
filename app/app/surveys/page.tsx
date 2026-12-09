'use client';
import { useState, useEffect, useRef } from 'react';
import api, { streamAI, StreamError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useTourAction } from '../components/Tour';

type Question = { text: string; sub: string; };

const QUESTION_BANK: Record<string, Question[]> = {
  Engagement: [
    { text: "How likely is it that you would recommend this company as a place to work?", sub: "Engagement" },
    { text: "Would you recommend our products or services to friends and family?", sub: "Belief" },
    { text: "How likely is it that you would stay with us if offered the same job elsewhere?", sub: "Loyalty" },
    { text: "I feel like my work has an impact.", sub: "Accomplishment" },
    { text: "I regularly feel a sense of accomplishment from what I do.", sub: "Accomplishment" },
    { text: "I have enough freedom to decide how to do my work.", sub: "Autonomy" },
    { text: "I'm satisfied with the amount of flexibility I have in my work schedule.", sub: "Flexibility" },
    { text: "I feel respected by my colleagues.", sub: "Freedom of Opinion" },
    { text: "I feel that my opinions are taken into account at work.", sub: "Freedom of Opinion" },
    { text: "I feel safe to express my opinions, even if they are different.", sub: "Team" },
    { text: "I feel that I'm growing professionally.", sub: "Growth" },
    { text: "My job enables me to learn and develop new skills.", sub: "Learning" },
    { text: "My manager communicates openly and honestly with me.", sub: "Management Support" },
    { text: "My manager cares about my well-being.", sub: "Caring" },
    { text: "I get enough feedback from my manager to understand if I'm doing my job well.", sub: "Openness" },
    { text: "The work I do is meaningful to me.", sub: "Meaningful Work" },
    { text: "I understand how my work contributes to the success of the company.", sub: "Mission" },
    { text: "I have confidence in the leadership of this company.", sub: "Strategy" },
    { text: "In my team, people help each other to get the job done.", sub: "Peer Relationships" },
    { text: "I know the company will recognize me for the impact I've made.", sub: "Recognition" },
    { text: "I am rewarded fairly for my contributions.", sub: "Reward" },
    { text: "My workload is manageable.", sub: "Workload" },
  ],
  "Diversity & Inclusion": [
    { text: "I'm satisfied with our efforts to support diversity and inclusion.", sub: "Diversity and Inclusion" },
    { text: "People from all backgrounds are treated fairly.", sub: "Equality" },
    { text: "At this company, people of all backgrounds are accepted for who they are.", sub: "Inclusiveness" },
    { text: "I feel a sense of belonging here.", sub: "Belonging" },
    { text: "I feel like I'm valued as a person.", sub: "Feeling valued" },
    { text: "I'm confident I won't be discriminated against.", sub: "Non-discrimination" },
    { text: "People of all backgrounds have the same opportunities here.", sub: "Fair opportunities" },
  ],
  "Health & Wellbeing": [
    { text: "Employee health and wellbeing is a priority at this company.", sub: "Health and Wellbeing" },
    { text: "I am satisfied with the balance between my private and work life.", sub: "Balance" },
    { text: "The company supports employees in looking after their mental health.", sub: "Mental Wellbeing" },
    { text: "Any stress in my role is easily manageable.", sub: "Role-related stress" },
    { text: "I feel able to take time away from work when I am unwell.", sub: "Taking sick days" },
    { text: "I have mutually supportive relationships with people at work.", sub: "Social Wellbeing" },
  ],
  "Transformation & Change": [
    { text: "Organizational change is managed well at this company.", sub: "Transformation and Change" },
    { text: "I believe planned changes contribute to the future success of the organization.", sub: "Belief in Change" },
    { text: "I am kept informed on the status of organizational changes.", sub: "Communicating Change" },
    { text: "The reasons for change are well communicated.", sub: "Rationale for Change" },
    { text: "I am encouraged to share my views on any changes that happen.", sub: "Individual Input" },
  ],
};

const detectCategory = (q: Question): string => {
  for (const [cat, questions] of Object.entries(QUESTION_BANK)) {
    if (questions.some(bq => bq.text === q.text)) return cat;
  }
  return 'Custom';
};

const CATEGORIES: Record<string, string[]> = {
  'Engagement': ['Engagement', 'Belief', 'Loyalty', 'Accomplishment', 'Autonomy', 'Flexibility', 'Freedom of Opinion', 'Team', 'Growth', 'Learning', 'Management Support', 'Caring', 'Openness', 'Meaningful Work', 'Mission', 'Strategy', 'Peer Relationships', 'Recognition', 'Reward', 'Workload'],
  'Diversity & Inclusion': ['Diversity and Inclusion', 'Equality', 'Inclusiveness', 'Belonging', 'Feeling valued', 'Non-discrimination', 'Fair opportunities'],
  'Health & Wellbeing': ['Health and Wellbeing', 'Balance', 'Mental Wellbeing', 'Role-related stress', 'Taking sick days', 'Social Wellbeing'],
  'Transformation & Change': ['Transformation and Change', 'Belief in Change', 'Communicating Change', 'Rationale for Change', 'Individual Input'],
};

// How many questions "AI Suggest" asks for (the server decides; this only sizes the placeholders)
const SUGGESTED_QUESTION_COUNT = 3;

const Toggle = ({ checked, onChange }: { checked: boolean; onChange: () => void }) => (
  <label style={{ position: 'relative', display: 'inline-block', width: '44px', height: '24px', flexShrink: 0 }}>
    <input type="checkbox" checked={checked} onChange={onChange} style={{ opacity: 0, width: 0, height: 0, position: 'absolute' }} />
    <span style={{ position: 'absolute', cursor: 'pointer', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: checked ? '#4F46E5' : '#E5E7EB', borderRadius: '24px', transition: '0.3s' }}>
      <span style={{ position: 'absolute', height: '18px', width: '18px', left: checked ? '23px' : '3px', bottom: '3px', backgroundColor: 'white', borderRadius: '50%', transition: '0.3s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
    </span>
  </label>
);

const rateColor = (rate: number) => {
  if (rate >= 70) return { bg: '#DCFCE7', text: '#15803D' };
  if (rate >= 40) return { bg: '#FEF9C3', text: '#A16207' };
  return { bg: '#FEE2E2', text: '#B91C1C' };
};

export default function SurveysPage() {
  const { user, isAIEnabled } = useAuth();
  const isPollsCreator = user?.app_role === 'polls_creator';
  const [suggestingAI, setSuggestingAI] = useState(false);
  const [suggestedSoFar, setSuggestedSoFar] = useState(0);
  const [aiElapsed, setAiElapsed] = useState(0);
  const suggestAbortRef = useRef<AbortController | null>(null);
  // Custom questions (by text) the AI is categorising right now
  const [categorizing, setCategorizing] = useState<Record<string, boolean>>({});
  const [editingQuestion, setEditingQuestion] = useState<number | null>(null);
  const [editingText, setEditingText] = useState('');
  const [title, setTitle] = useState('');
  const [activeQuestions, setActiveQuestions] = useState<Record<string, boolean>>({});
  const [customQuestion, setCustomQuestion] = useState('');
  const [customQuestions, setCustomQuestions] = useState<{ text: string; active: boolean; category: string; sub: string }[]>([]);
  const [surveys, setSurveys] = useState<any[]>([]);
  const [sending, setSending] = useState(false);
  const [selectedSurvey, setSelectedSurvey] = useState<number | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [showSendModal, setShowSendModal] = useState(false);
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState<number | null>(null);
  const [historyStats, setHistoryStats] = useState<{ sent_to: number; responded: number; last_sent_at: string | null } | null>(null);
  const [showConfirmSend, setShowConfirmSend] = useState(false);
  const [surveyToDelete, setSurveyToDelete] = useState<number | null>(null);
  const [cloningSurvey, setCloningSurvey] = useState<any | null>(null);
  const [cloneTitle, setCloneTitle] = useState('');
  const [deadline, setDeadline] = useState('');
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [schedulingSurvey, setSchedulingSurvey] = useState<any | null>(null);
  const [scheduleData, setScheduleData] = useState({ scheduled_at: '', user_ids: [] as string[], deadline: '', reminder_enabled: false });
  const [showPreview, setShowPreview] = useState(false);
  const [showQuestionsModal, setShowQuestionsModal] = useState<any | null>(null);
  const [reminderSurvey, setReminderSurvey] = useState<any | null>(null);
  const [reminderMessage, setReminderMessage] = useState('');
  const [sendingReminder, setSendingReminder] = useState(false);
  const [surveyDates, setSurveyDates] = useState<Record<number, string>>({});
  const [expandedDetails, setExpandedDetails] = useState<Record<number, boolean>>({});
  const [sendsCache, setSendsCache] = useState<Record<number, any[]>>({});
  const [closingConfirm, setClosingConfirm] = useState<number | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showSurveyList, setShowSurveyList] = useState(true);
  const [filterMode, setFilterMode] = useState<'all' | 'sent' | 'drafts'>('all');
  const [activeTab, setActiveTab] = useState<'engagement' | 'polls'>(isPollsCreator ? 'polls' : 'engagement');

  useTourAction(action => {
    if (action === 'surveys:engagement' || action === 'reset') {
      setShowCreateForm(false);
      setShowSurveyList(true);
      setFilterMode('all');
      if (action === 'surveys:engagement' && !isPollsCreator) setActiveTab('engagement');
    }
    if (action === 'surveys:new-survey' && !isPollsCreator) { setActiveTab('engagement'); setShowCreateForm(true); }
    if (action === 'surveys:new-poll') { setActiveTab('polls'); setShowCreateForm(true); }
  });
  const [pollTitle, setPollTitle] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollQuestions, setPollQuestions] = useState<{ text: string; type: 'free' | 'predefined'; options: string[]; newOption: string }[]>([]);

  useEffect(() => {
    loadSurveys();
    loadUsers();
    loadGroups();
  }, []);

  // The AI model takes ~15 s to load: start loading it as soon as the survey form opens
  const showingSurveyForm = showCreateForm && activeTab === 'engagement';
  useEffect(() => {
    if (showingSurveyForm && isAIEnabled) api.post('/api/ai/warmup', { task: 'suggest' }).catch(() => {});
  }, [showingSurveyForm, isAIEnabled]);

  // Custom questions are categorised by a smaller model: load it once the user starts writing one
  const categorizerWarmedAt = useRef(0);
  const warmUpCategorizer = () => {
    if (!isAIEnabled || Date.now() - categorizerWarmedAt.current < 5 * 60_000) return;
    categorizerWarmedAt.current = Date.now();
    api.post('/api/ai/warmup', { task: 'categorize' }).catch(() => {});
  };

  // Seconds since "AI Suggest" was clicked, shown while it runs
  useEffect(() => {
    if (!suggestingAI) return;
    const started = Date.now();
    const t = setInterval(() => setAiElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, [suggestingAI]);

  // Stop a running suggestion if the user leaves the page
  useEffect(() => () => suggestAbortRef.current?.abort(), []);

  useEffect(() => {
    const sent = surveys.filter(s => hasSent(s));
    if (sent.length === 0) return;
    Promise.all(
      sent.map(s => api.get(`/api/surveys/${s.id}/results`).catch(() => null))
    ).then(results => {
      const updates: Record<number, string> = {};
      results.forEach((r, i) => {
        if (r?.data?.last_sent_at) updates[sent[i].id] = r.data.last_sent_at;
      });
      if (Object.keys(updates).length > 0) setSurveyDates(prev => ({ ...prev, ...updates }));
    });
  }, [surveys]);

  const loadUsers = async () => {
    const res = await api.get('/api/users');
    setUsers(res.data.users);
  };

  const loadGroups = async () => {
    const res = await api.get('/api/groups');
    setGroups(res.data.groups);
  };

  const loadSurveys = async () => {
    const res = await api.get('/api/surveys');
    setSurveys(res.data.surveys);
  };

  const loadHistory = async (surveyId: number) => {
    try {
      const res = await api.get(`/api/surveys/${surveyId}/results`);
      setHistoryStats({
        sent_to: res.data.sent_to,
        responded: res.data.responded,
        last_sent_at: res.data.last_sent_at,
      });
      setShowHistory(surveyId);
    } catch {
      setShowHistory(null);
      setHistoryStats(null);
    }
  };

  const openReminderModal = (s: any) => {
    const deadline = s.last_deadline;
    const deadlineText = deadline
      ? `\n⏰ Closes on ${new Date(deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}.`
      : '';
    setReminderMessage(`Still time to share your thoughts! 💬\n"${s.title}" is still open — your feedback helps us improve.${deadlineText}`);
    setReminderSurvey(s);
  };

  const getUserNames = (userIds: string[]): string => {
    if (!users.length) return `${userIds.length} recipient${userIds.length !== 1 ? 's' : ''}`;
    const names = userIds.map(id => users.find(u => u.id === id)?.name || id);
    if (names.length <= 5) return names.join(', ');
    return `${names.slice(0, 5).join(', ')} +${names.length - 5} more`;
  };

  const toggleDetails = async (surveyId: number) => {
    if (expandedDetails[surveyId]) {
      setExpandedDetails(prev => ({ ...prev, [surveyId]: false }));
      return;
    }
    if (!sendsCache[surveyId]) {
      try {
        const res = await api.get(`/api/surveys/${surveyId}/sends`);
        setSendsCache(prev => ({ ...prev, [surveyId]: res.data.sends }));
      } catch {}
    }
    setExpandedDetails(prev => ({ ...prev, [surveyId]: true }));
  };

  const closeSurvey = async (surveyId: number) => {
    try {
      await api.post(`/api/surveys/${surveyId}/close`);
      setClosingConfirm(null);
      const res = await api.get(`/api/surveys/${surveyId}/sends`);
      setSendsCache(prev => ({ ...prev, [surveyId]: res.data.sends }));
      loadSurveys();
    } catch (e: any) {
      alert(e?.response?.data?.error || 'Error closing survey');
    }
  };

  const sendManualReminder = async () => {
    if (!reminderSurvey || !reminderMessage.trim()) return;
    setSendingReminder(true);
    try {
      const res = await api.post(`/api/surveys/${reminderSurvey.id}/remind`, { message: reminderMessage });
      alert(`Reminder sent to ${res.data.reminded} people ✅`);
      setReminderSurvey(null);
      setReminderMessage('');
    } catch (e) {
      alert('Error sending reminder');
    }
    setSendingReminder(false);
  };

  const toggleBankQuestion = (q: Question) => {
    setActiveQuestions(prev => ({ ...prev, [q.text]: !prev[q.text] }));
  };

  // Asks the AI for a category. `onlyIfEmpty` (used when it runs on its own after adding a
  // question) keeps a category the user picked meanwhile.
  const categorizeQuestion = async (text: string, onlyIfEmpty = false) => {
    setCategorizing(prev => ({ ...prev, [text]: true }));
    try {
      const res = await api.post('/api/categorize-question', { question: text });
      const { category, subcategory } = res.data as { category: string; subcategory: string };
      if (!category) return;
      setCustomQuestions(prev => prev.map(item =>
        item.text === text && (!onlyIfEmpty || !item.category) ? { ...item, category, sub: subcategory } : item
      ));
    } catch {
      if (!onlyIfEmpty) alert('AI categorization failed. Try again or pick the category yourself.');
    } finally {
      setCategorizing(prev => { const next = { ...prev }; delete next[text]; return next; });
    }
  };

  const addCustomQuestion = () => {
    const text = customQuestion.trim();
    if (!text) return;
    setCustomQuestions(prev => [...prev, { text, active: true, category: '', sub: '' }]);
    setCustomQuestion('');
    if (isAIEnabled) categorizeQuestion(text, true);
  };

  // Questions are streamed: each one is added as soon as the AI has written it
  const suggestQuestionsWithAI = async () => {
    if (!title.trim()) { alert('Add a survey title first so AI knows the topic'); return; }
    const controller = new AbortController();
    suggestAbortRef.current = controller;
    setSuggestingAI(true);
    setSuggestedSoFar(0);
    setAiElapsed(0);
    try {
      const existing = [
        ...Object.keys(activeQuestions).filter(k => activeQuestions[k]),
        ...customQuestions.map(q => q.text),
      ];
      await streamAI('/api/ai/suggest-questions', { topic: title, existingQuestions: existing }, event => {
        if (event.type !== 'question') return;
        const q = event.question;
        setSuggestedSoFar(n => n + 1);
        setCustomQuestions(prev => [...prev, { text: q.text, active: true, category: q.category || 'Custom', sub: q.sub || 'Custom' }]);
      }, controller.signal);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (e instanceof StreamError && e.status === 403) alert('AI features require Standard + AI plan. Upgrade in Settings.');
      else if (e instanceof StreamError && e.status === 429) alert('Too many AI requests in a minute. Wait a moment and try again.');
      else alert('Something went wrong. Try again.');
    } finally {
      if (suggestAbortRef.current === controller) suggestAbortRef.current = null;
      setSuggestingAI(false);
    }
  };

  const toggleCustomQuestion = (i: number) => {
    setCustomQuestions(prev => prev.map((q, idx) => idx === i ? { ...q, active: !q.active } : q));
  };

  const removeCustomQuestion = (i: number) => {
    setCustomQuestions(prev => prev.filter((_, idx) => idx !== i));
  };

  const totalActive = Object.values(activeQuestions).filter(Boolean).length + customQuestions.filter(q => q.active).length;

  const createSurvey = async () => {
    if (!title.trim() || totalActive === 0) {
      alert('Add a title and at least one question');
      return;
    }
    const questions = [
      ...Object.entries(activeQuestions)
        .filter(([_, active]) => active)
        .map(([text]) => {
          const found = Object.values(QUESTION_BANK).flat().find(q => q.text === text);
          return { text, category: found ? detectCategory(found) : 'Custom', sub: found?.sub || 'Custom' };
        }),
      ...customQuestions.filter(q => q.active).map(q => ({ text: q.text, category: q.category || 'Custom', sub: q.sub || 'Custom' })),
    ];
    try {
      await api.post('/api/surveys', { title, questions });
      setTitle('');
      setActiveQuestions({});
      setCustomQuestions([]);
      alert('Survey created ✅');
      setShowCreateForm(false);
      loadSurveys();
    } catch (e: any) {
      alert(e?.response?.data?.error || 'Error creating survey');
    }
  };

  const addPollQuestion = () => {
    if (!pollQuestion.trim()) return;
    setPollQuestions(prev => [...prev, { text: pollQuestion.trim(), type: 'free', options: [], newOption: '' }]);
    setPollQuestion('');
  };

  const updatePollQuestion = (i: number, updates: Partial<{ text: string; type: 'free' | 'predefined'; options: string[]; newOption: string }>) => {
    setPollQuestions(prev => prev.map((q, idx) => idx === i ? { ...q, ...updates } : q));
  };

  const addPollOption = (i: number) => {
    const q = pollQuestions[i];
    if (!q.newOption.trim() || q.options.length >= 10) return;
    updatePollQuestion(i, { options: [...q.options, q.newOption.trim()], newOption: '' });
  };

  const createPoll = async () => {
    if (!pollTitle.trim() || pollQuestions.length === 0) {
      alert('Add a title and at least one question');
      return;
    }
    const invalid = pollQuestions.find(q => q.type === 'predefined' && q.options.length < 2);
    if (invalid) {
      alert('Predefined questions need at least 2 options');
      return;
    }
    const questions = pollQuestions.map(q => ({ text: q.text, category: 'Poll', sub: 'Poll', type: q.type, options: q.options }));
    try {
      await api.post('/api/surveys', { title: pollTitle, questions, survey_type: 'polls' });
      setPollTitle('');
      setPollQuestions([]);
      alert('Poll created ✅');
      setShowCreateForm(false);
      loadSurveys();
    } catch (e: any) {
      alert(e?.response?.data?.error || 'Error creating poll');
    }
  };

  const deleteSurvey = async (id: number) => {
    await api.delete(`/api/surveys/${id}`);
    setSurveyToDelete(null);
    loadSurveys();
  };

  const hasSent = (s: any) => Number(s.send_count) > 0;

  const sendSurvey = async () => {
    if (!selectedSurvey || selectedUserIds.length === 0) return;
    setSending(true);
    try {
      await api.post(`/api/surveys/${selectedSurvey}/send`, {
        user_ids: selectedUserIds,
        deadline: deadline ? new Date(deadline).toISOString() : null,
        reminder_enabled: reminderEnabled,
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setShowSendModal(false);
      setShowConfirmSend(false);
      setSelectedUserIds([]);
      setDeadline('');
      setReminderEnabled(false);
      loadSurveys();
    } catch (e: any) {
      alert(e?.response?.data?.error || 'Error sending survey');
    } finally {
      setSending(false);
    }
  };

  const filteredSurveys = surveys.filter(s => (s.survey_type || 'engagement') === activeTab);
  const sentCount = filteredSurveys.filter(s => hasSent(s)).length;
  const draftCount = filteredSurveys.filter(s => !hasSent(s) && !s.scheduled_at).length;
  const displayedSurveys = filterMode === 'sent'
    ? filteredSurveys.filter(s => hasSent(s))
    : filterMode === 'drafts'
    ? filteredSurveys.filter(s => !hasSent(s) && !s.scheduled_at)
    : filteredSurveys;

  return (
    <div className="page-container p-6" style={{ minHeight: '100%' }}>
      <div style={{ width: '100%' }}>
        <div className="flex items-center justify-between mb-6" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div className="flex items-center gap-3">
            <div style={{ width: '42px', height: '42px', borderRadius: '10px', backgroundColor: 'rgba(167,139,250,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#A78BFA', flexShrink: 0 }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Surveys</h1>
              <p className="text-xs text-gray-400 mt-0.5">Manage and track your team surveys</p>
            </div>
          </div>
          <button
            data-tour="surveys-new"
            onClick={() => setShowCreateForm(f => !f)}
            style={{
              display: 'flex', alignItems: 'center', gap: '7px',
              padding: '9px 18px', borderRadius: '10px',
              fontSize: '13px', fontWeight: 600, border: 'none', cursor: 'pointer',
              transition: 'background 0.2s, color 0.2s, box-shadow 0.2s',
              background: showCreateForm ? '#F3F4F6' : '#4F46E5',
              color: showCreateForm ? '#6B7280' : 'white',
              boxShadow: showCreateForm ? 'none' : '0 2px 8px rgba(79,70,229,0.28)',
            }}
          >
            {showCreateForm ? (
              <>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                Cancel
              </>
            ) : (
              <>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                {activeTab === 'polls' ? 'New poll' : 'New survey'}
              </>
            )}
          </button>
        </div>

        {/* TAB SWITCHER */}
        <div className="mb-5">
          <div className="surveys-tab-switcher" data-tour="surveys-tabs">
            {!isPollsCreator && (
              <div
                className="tab-indicator"
                style={{ transform: activeTab === 'polls' ? 'translateX(100%)' : 'translateX(0)' }}
              />
            )}
            {!isPollsCreator && (
              <button onClick={() => { setActiveTab('engagement'); setShowCreateForm(false); setFilterMode('all'); }} className={activeTab === 'engagement' ? 'active' : ''}>
                Engagement
              </button>
            )}
            <button onClick={() => { setActiveTab('polls'); setShowCreateForm(false); setFilterMode('all'); }} className={activeTab === 'polls' ? 'active' : ''}>
              Polls
            </button>
          </div>
        </div>

        {/* STATS CARDS */}
        <div className="stat-cards-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '20px' }}>
          {/* Created — resets filter */}
          <button
            onClick={() => { setFilterMode('all'); setShowSurveyList(true); }}
            style={{
              background: 'white', border: filterMode === 'all' ? '2px solid #4F46E5' : '1px solid #E5E7EB',
              borderRadius: '12px', padding: filterMode === 'all' ? '15px' : '16px',
              display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer',
              boxShadow: filterMode === 'all' ? '0 0 0 3px rgba(79,70,229,0.08)' : 'none',
              transition: 'all 0.15s', textAlign: 'left',
            }}
          >
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', backgroundColor: filterMode === 'all' ? '#EEF2FF' : '#F5F5F5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'background 0.15s' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={filterMode === 'all' ? '#4F46E5' : '#9CA3AF'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </div>
            <div>
              <p style={{ fontSize: '22px', fontWeight: 700, color: '#111827', lineHeight: 1.1 }}>{filteredSurveys.length}</p>
              <p style={{ fontSize: '11px', color: filterMode === 'all' ? '#4F46E5' : '#9CA3AF', marginTop: '3px', fontWeight: filterMode === 'all' ? 600 : 400 }}>{activeTab === 'polls' ? 'Polls' : 'Surveys'} created</p>
            </div>
          </button>

          {/* Sent */}
          <button
            onClick={() => { setFilterMode(m => m === 'sent' ? 'all' : 'sent'); setShowSurveyList(true); }}
            style={{
              background: 'white', border: filterMode === 'sent' ? '2px solid #059669' : '1px solid #E5E7EB',
              borderRadius: '12px', padding: filterMode === 'sent' ? '15px' : '16px',
              display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer',
              boxShadow: filterMode === 'sent' ? '0 0 0 3px rgba(5,150,105,0.08)' : 'none',
              transition: 'all 0.15s', textAlign: 'left',
            }}
          >
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', backgroundColor: filterMode === 'sent' ? '#DCFCE7' : '#F5F5F5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'background 0.15s' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={filterMode === 'sent' ? '#059669' : '#9CA3AF'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </div>
            <div>
              <p style={{ fontSize: '22px', fontWeight: 700, color: '#111827', lineHeight: 1.1 }}>{sentCount}</p>
              <p style={{ fontSize: '11px', color: filterMode === 'sent' ? '#059669' : '#9CA3AF', marginTop: '3px', fontWeight: filterMode === 'sent' ? 600 : 400 }}>Sent to team</p>
            </div>
          </button>

          {/* Drafts */}
          <button
            onClick={() => { setFilterMode(m => m === 'drafts' ? 'all' : 'drafts'); setShowSurveyList(true); }}
            style={{
              background: 'white', border: filterMode === 'drafts' ? '2px solid #D97706' : '1px solid #E5E7EB',
              borderRadius: '12px', padding: filterMode === 'drafts' ? '15px' : '16px',
              display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer',
              boxShadow: filterMode === 'drafts' ? '0 0 0 3px rgba(217,119,6,0.08)' : 'none',
              transition: 'all 0.15s', textAlign: 'left',
            }}
          >
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', backgroundColor: filterMode === 'drafts' ? '#FEF3C7' : '#F5F5F5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transition: 'background 0.15s' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={filterMode === 'drafts' ? '#D97706' : '#9CA3AF'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
            </div>
            <div>
              <p style={{ fontSize: '22px', fontWeight: 700, color: '#111827', lineHeight: 1.1 }}>{draftCount}</p>
              <p style={{ fontSize: '11px', color: filterMode === 'drafts' ? '#D97706' : '#9CA3AF', marginTop: '3px', fontWeight: filterMode === 'drafts' ? 600 : 400 }}>Drafts</p>
            </div>
          </button>
        </div>

        {/* CREATE SURVEY */}
        {activeTab === 'engagement' && showCreateForm && <div className="bg-white rounded-xl shadow p-6 mb-4">
          <div className="flex items-center justify-between mb-5">
            <h2 className="font-semibold text-gray-800 text-base">New survey</h2>
            <button onClick={() => setShowCreateForm(false)} style={{ color: '#9CA3AF', background: 'none', border: 'none', cursor: 'pointer', padding: '4px', lineHeight: 1 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <input
            data-tour="surveys-title"
            className="w-full border rounded-lg p-3 mb-5 text-gray-800"
            placeholder="Survey title"
            value={title}
            onChange={e => setTitle(e.target.value)}
          />

          {/* QUESTION BANK */}
          <div className="mb-5" data-tour="surveys-bank">
            <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Question bank</p>
            {Object.entries(QUESTION_BANK).map(([category, questions]) => (
              <div key={category} className="border rounded-lg mb-2 overflow-hidden">
                <button
                  onClick={() => setOpenCategory(openCategory === category ? null : category)}
                  className="w-full flex justify-between items-center px-4 py-3 bg-gray-50 hover:bg-gray-100 text-left"
                >
                  <span className="font-medium text-gray-700">{category}</span>
                  <span className="text-gray-400 text-sm">
                    {questions.filter(q => activeQuestions[q.text]).length}/{questions.length} active
                    {openCategory === category ? ' ▲' : ' ▼'}
                  </span>
                </button>
                {openCategory === category && (
                  <div className="divide-y">
                    {questions.map(q => (
                      <div key={q.text} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50">
                        <Toggle checked={!!activeQuestions[q.text]} onChange={() => toggleBankQuestion(q)} />
                        <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
                          <span className="text-gray-700 text-sm">{q.text}</span>
                          <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">{q.sub}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* CUSTOM QUESTIONS */}
          <div className="mb-5" data-tour="surveys-custom">
            <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Custom questions</p>
            <div className="flex gap-2 mb-3">
              <input
                className="flex-1 border rounded-lg p-2 text-gray-800 text-sm"
                placeholder="Write a question..."
                value={customQuestion}
                onChange={e => setCustomQuestion(e.target.value)}
                onFocus={warmUpCategorizer}
                onKeyDown={e => e.key === 'Enter' && addCustomQuestion()}
              />
              <button onClick={addCustomQuestion} className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-blue-700">+ Add</button>
              {isAIEnabled ? (
                <button
                  onClick={suggestQuestionsWithAI}
                  disabled={suggestingAI}
                  style={{ background: suggestingAI ? '#C7D2FE' : '#4F46E5', color: 'white', padding: '8px 14px', borderRadius: 8, border: 'none', fontSize: '0.8rem', fontWeight: 600, cursor: suggestingAI ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
                  title={`AI will suggest ${SUGGESTED_QUESTION_COUNT} questions based on your survey title`}
                >
                  {suggestingAI ? `✦ Writing… ${aiElapsed}s` : '✦ AI Suggest'}
                </button>
              ) : (
                <button
                  onClick={() => alert('AI features are available on Standard + AI plan. Upgrade in Settings → Billing.')}
                  style={{ background: '#F3F4F6', color: '#9CA3AF', padding: '8px 14px', borderRadius: 8, border: '1px solid #E5E7EB', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
                  title="Upgrade to Standard + AI to unlock"
                >
                  🔒 AI Suggest
                </button>
              )}
            </div>
            {customQuestions.map((q, i) => (
              <div key={i} className="border rounded-lg p-3 mb-2">
                <div className="flex items-center gap-3 mb-2">
                  <Toggle checked={q.active} onChange={() => toggleCustomQuestion(i)} />
                  {editingQuestion === i ? (
                    <input
                      className="flex-1 border rounded p-1 text-sm text-gray-800 bg-white"
                      value={editingText}
                      onChange={e => setEditingText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          setCustomQuestions(prev => prev.map((item, idx) => idx === i ? { ...item, text: editingText.trim() || item.text } : item));
                          setEditingQuestion(null);
                        }
                        if (e.key === 'Escape') setEditingQuestion(null);
                      }}
                      autoFocus
                    />
                  ) : (
                    <span className={`flex-1 text-sm ${q.active ? 'text-gray-700' : 'text-gray-400 line-through'}`}>{q.text}</span>
                  )}
                  {editingQuestion === i ? (
                    <button
                      onClick={() => {
                        setCustomQuestions(prev => prev.map((item, idx) => idx === i ? { ...item, text: editingText.trim() || item.text } : item));
                        setEditingQuestion(null);
                      }}
                      className="text-green-600 hover:text-green-700 text-xs font-semibold"
                    >Save</button>
                  ) : (
                    <button
                      onClick={() => { setEditingQuestion(i); setEditingText(q.text); }}
                      className="text-gray-400 hover:text-gray-600 text-xs"
                      title="Edit question"
                    >✎</button>
                  )}
                  <button onClick={() => { removeCustomQuestion(i); if (editingQuestion === i) setEditingQuestion(null); }} className="text-red-400 hover:text-red-600 text-xs">✕</button>
                </div>
                <div className="flex gap-2 mt-2">
                  <select value={q.category} onChange={e => { const cat = e.target.value; setCustomQuestions(prev => prev.map((item, idx) => idx === i ? { ...item, category: cat, sub: '' } : item)); }} className="flex-1 border rounded p-1 text-xs text-gray-700 bg-white">
                    <option value="">Category...</option>
                    {Object.keys(CATEGORIES).map(cat => <option key={cat} value={cat}>{cat}</option>)}
                  </select>
                  <select value={q.sub} onChange={e => setCustomQuestions(prev => prev.map((item, idx) => idx === i ? { ...item, sub: e.target.value } : item))} className="flex-1 border rounded p-1 text-xs text-gray-700 bg-white" disabled={!q.category}>
                    <option value="">Subcategory...</option>
                    {q.category && CATEGORIES[q.category]?.map(sub => <option key={sub} value={sub}>{sub}</option>)}
                  </select>
                  <button
                    onClick={() => categorizeQuestion(q.text)}
                    disabled={!!categorizing[q.text]}
                    title={categorizing[q.text] ? 'AI is picking a category…' : 'Let AI pick the category'}
                    className="bg-indigo-600 text-white px-2 py-1 rounded text-xs hover:bg-indigo-700 whitespace-nowrap disabled:opacity-60 disabled:cursor-wait inline-flex items-center gap-1"
                  >
                    {categorizing[q.text] ? (
                      <><span className="inline-block w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" /> AI</>
                    ) : '✦ AI'}
                  </button>
                </div>
              </div>
            ))}
            {/* Placeholders for the suggestions still being written */}
            {suggestingAI && (
              <>
                {Array.from({ length: Math.max(SUGGESTED_QUESTION_COUNT - suggestedSoFar, 0) }).map((_, i) => (
                  <div key={`pending-${i}`} className="border border-dashed border-indigo-200 rounded-lg p-3 mb-2 animate-pulse">
                    <div className="h-3 rounded bg-indigo-100 mb-2" style={{ width: `${75 - i * 12}%` }} />
                    <div className="h-2.5 rounded bg-gray-100 w-1/3" />
                  </div>
                ))}
                <p className="text-xs text-gray-400 mb-2">
                  {suggestedSoFar === 0 && aiElapsed < 3
                    ? 'Starting the AI…'
                    : `Writing question ${Math.min(suggestedSoFar + 1, SUGGESTED_QUESTION_COUNT)} of ${SUGGESTED_QUESTION_COUNT}. The AI runs on our own server, so this usually takes 20–40 seconds; questions appear as they are ready.`}
                </p>
              </>
            )}
          </div>

          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-500">{totalActive} question{totalActive !== 1 ? 's' : ''} selected</span>
            <button onClick={createSurvey} className="btn-liquid" data-tour="surveys-save">Save survey</button>
          </div>
        </div>}

        {/* CREATE POLL */}
        {activeTab === 'polls' && showCreateForm && (
          <div className="bg-white rounded-xl shadow p-6 mb-4" data-tour="surveys-poll-form">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-semibold text-gray-800 text-base">New poll</h2>
              <button onClick={() => setShowCreateForm(false)} style={{ color: '#9CA3AF', background: 'none', border: 'none', cursor: 'pointer', padding: '4px', lineHeight: 1 }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <p className="text-sm text-gray-400 mb-4">Free-form questions for events, preferences, feedback, and more.</p>
            <input
              className="w-full border rounded-lg p-3 mb-5 text-gray-800"
              placeholder="Poll title (e.g. Team offsite preferences)"
              value={pollTitle}
              onChange={e => setPollTitle(e.target.value)}
            />
            <div className="mb-5">
              <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Questions</p>
              <div className="flex gap-2 mb-3">
                <input
                  className="flex-1 border rounded-lg p-2 text-gray-800 text-sm"
                  placeholder="Write a question..."
                  value={pollQuestion}
                  onChange={e => setPollQuestion(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addPollQuestion()}
                />
                <button onClick={addPollQuestion} className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-indigo-700">+ Add</button>
              </div>
              {pollQuestions.map((q, i) => (
                <div key={i} className="border rounded-xl mb-3 overflow-hidden bg-white shadow-sm">
                  {/* Question header */}
                  <div className="flex items-center gap-3 px-4 py-3 bg-gray-50 border-b">
                    <span className="text-gray-400 text-sm font-semibold w-5 shrink-0">{i + 1}.</span>
                    <span className="flex-1 text-gray-800 text-sm font-medium">{q.text}</span>
                    <button onClick={() => setPollQuestions(prev => prev.filter((_, idx) => idx !== i))} className="text-gray-300 hover:text-red-400 text-xs transition-colors">✕</button>
                  </div>
                  {/* Type toggle */}
                  <div className="px-4 py-3">
                    <div className="flex gap-2 mb-3">
                      <button
                        onClick={() => updatePollQuestion(i, { type: 'free' })}
                        className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition-all ${q.type === 'free' ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'bg-white border-gray-200 text-gray-400 hover:border-gray-300'}`}
                      >
                        Free text
                      </button>
                      <button
                        onClick={() => updatePollQuestion(i, { type: 'predefined' })}
                        className={`flex-1 py-2 rounded-lg text-xs font-semibold border transition-all ${q.type === 'predefined' ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'bg-white border-gray-200 text-gray-400 hover:border-gray-300'}`}
                      >
                        Predefined options
                      </button>
                    </div>
                    {q.type === 'predefined' && (
                      <div>
                        {q.options.length > 0 && (
                          <div className="mb-2 space-y-1.5">
                            {q.options.map((opt, oi) => (
                              <div key={oi} className="flex items-center gap-2 bg-gray-50 rounded-lg px-3 py-2">
                                <span className="text-xs text-gray-400 font-medium w-4 shrink-0">{oi + 1}</span>
                                <span className="flex-1 text-sm text-gray-700">{opt}</span>
                                <button onClick={() => updatePollQuestion(i, { options: q.options.filter((_, oidx) => oidx !== oi) })} className="text-gray-300 hover:text-red-400 text-xs transition-colors">✕</button>
                              </div>
                            ))}
                          </div>
                        )}
                        {q.options.length < 10 && (
                          <div className="flex gap-2">
                            <input
                              className="flex-1 border rounded-lg p-2 text-gray-800 text-sm"
                              placeholder={`Option ${q.options.length + 1}...`}
                              value={q.newOption}
                              onChange={e => updatePollQuestion(i, { newOption: e.target.value })}
                              onKeyDown={e => e.key === 'Enter' && addPollOption(i)}
                            />
                            <button onClick={() => addPollOption(i)} className="bg-indigo-600 text-white px-3 py-2 rounded-lg text-xs hover:bg-indigo-700">+ Add</button>
                          </div>
                        )}
                        {q.options.length >= 10 && (
                          <p className="text-xs text-gray-400 text-center py-1">Maximum 10 options reached</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-between items-center">
              <span className="text-sm text-gray-500">{pollQuestions.length} question{pollQuestions.length !== 1 ? 's' : ''}</span>
              <button onClick={createPoll} className="btn-liquid">Save poll</button>
            </div>
          </div>
        )}

        {/* SURVEY LIST */}
        <div className="bg-white rounded-xl shadow overflow-hidden" data-tour="surveys-list">
          {/* Collapsible header */}
          <button
            onClick={() => setShowSurveyList(prev => !prev)}
            className="w-full hover:bg-gray-50 transition-colors"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 24px', border: 'none', cursor: 'pointer', background: 'transparent', textAlign: 'left' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '15px', fontWeight: 600, color: '#111827' }}>
                {activeTab === 'engagement' ? 'Engagement surveys' : 'Polls'}
              </span>
              {displayedSurveys.length > 0 && (
                <span style={{ fontSize: '11px', fontWeight: 600, padding: '2px 8px', borderRadius: '99px', background: filterMode !== 'all' ? '#EEF2FF' : '#F3F4F6', color: filterMode !== 'all' ? '#4F46E5' : '#6B7280' }}>
                  {displayedSurveys.length}{filterMode !== 'all' ? ` of ${filteredSurveys.length}` : ''}
                </span>
              )}
            </div>
            <svg
              width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="#9CA3AF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              style={{ transform: showSurveyList ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.22s ease', flexShrink: 0 }}
            >
              <polyline points="6 9 12 15 18 9"/>
            </svg>
          </button>

          {/* List content */}
          {showSurveyList && (
          <div style={{ borderTop: '1px solid #F3F4F6', padding: '16px 24px 24px' }}>
          {displayedSurveys.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0' }}>
              <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: '#F9FAFB', border: '1px solid #E5E7EB', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#D1D5DB" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              </div>
              {filterMode !== 'all' ? (
                <>
                  <p style={{ fontSize: '14px', color: '#9CA3AF', marginBottom: '4px' }}>No {filterMode === 'sent' ? 'sent' : 'draft'} {activeTab === 'engagement' ? 'surveys' : 'polls'}</p>
                  <button onClick={() => setFilterMode('all')} style={{ fontSize: '12px', color: '#4F46E5', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>Show all</button>
                </>
              ) : (
                <>
                  <p style={{ fontSize: '14px', color: '#9CA3AF', marginBottom: '4px' }}>No {activeTab === 'engagement' ? 'surveys' : 'polls'} yet</p>
                  <p style={{ fontSize: '12px', color: '#D1D5DB' }}>Click <strong style={{ color: '#4F46E5' }}>+ New {activeTab === 'polls' ? 'poll' : 'survey'}</strong> to create your first one</p>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {displayedSurveys.map(s => {
                const sent = hasSent(s);
                const rate = historyStats && showHistory === s.id
                  ? Math.round((historyStats.responded / Math.max(historyStats.sent_to, 1)) * 100)
                  : 0;

                return (
                  <div key={s.id} className="survey-card border rounded-xl p-4 bg-gray-50">

                    {/* TOP ROW */}
                    <div className="flex justify-between items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-gray-900 text-base truncate">{s.title}</p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                          <span className="text-xs text-gray-400">ID: {s.id}</span>
                          <button
                            onClick={() => setShowQuestionsModal(s)}
                            className="text-xs text-indigo-500 underline decoration-dotted hover:text-indigo-700 transition-colors"
                          >
                            {s.questions?.length} question{s.questions?.length !== 1 ? 's' : ''}
                          </button>

                          {/* Status badge */}
                          {s.scheduled_at ? (
                            <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: '#FFF7ED', color: '#C2410C' }}>
                              Scheduled · {new Date(s.scheduled_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                              <button onClick={async () => { await api.delete(`/api/surveys/${s.id}/schedule`); loadSurveys(); }} className="ml-1 hover:text-red-600">✕</button>
                            </span>
                          ) : sent ? (
                            <>
                              <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: '#D1FAE5', color: '#065F46' }}>
                                Sent{(s.last_sent_at || surveyDates[s.id]) ? ' · ' + new Date(s.last_sent_at || surveyDates[s.id]).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}
                              </span>
                              {s.last_deadline && new Date(s.last_deadline) <= new Date() && (
                                <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: '#FEE2E2', color: '#B91C1C' }}>
                                  Closed
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: '#F3F4F6', color: '#6B7280' }}>
                              Draft
                            </span>
                          )}
                        </div>
                      </div>

                      {/* ACTIONS */}
                      <div className="flex gap-2 flex-wrap justify-end shrink-0">
                        {sent ? (
                          <>
                            <button
                              onClick={() => {
                                if (showHistory === s.id) { setShowHistory(null); setHistoryStats(null); }
                                else { loadHistory(s.id); }
                              }}
                              className="text-xs text-gray-500 px-3 py-1.5 rounded-lg border bg-white hover:bg-gray-50"
                            >
                              {showHistory === s.id ? 'Hide stats ▲' : 'Stats ▼'}
                            </button>
                            <button
                              onClick={() => toggleDetails(s.id)}
                              className="text-xs text-gray-500 px-3 py-1.5 rounded-lg border bg-white hover:bg-gray-50"
                            >
                              {expandedDetails[s.id] ? 'Details ▲' : 'Details ▼'}
                            </button>
                            {!(s.last_deadline && new Date(s.last_deadline) <= new Date()) && (() => {
                              const allResponded = s.last_sent_to > 0 && s.response_count >= s.last_sent_to;
                              return (
                                <button
                                  onClick={() => !allResponded && openReminderModal(s)}
                                  disabled={allResponded}
                                  title={allResponded ? 'All recipients have responded' : undefined}
                                  className={`text-xs px-3 py-1.5 rounded-lg border ${allResponded ? 'text-gray-400 bg-gray-50 cursor-not-allowed' : 'text-yellow-600 bg-yellow-50 hover:bg-yellow-100'}`}
                                >
                                  Remind
                                </button>
                              );
                            })()}
                            {!s.last_deadline && (() => {
                              const allResponded = s.last_sent_to > 0 && s.response_count >= s.last_sent_to;
                              return (
                                <button
                                  onClick={() => !allResponded && setClosingConfirm(s.id)}
                                  disabled={allResponded}
                                  title={allResponded ? 'All recipients have responded' : undefined}
                                  className={`text-xs px-3 py-1.5 rounded-lg border ${allResponded ? 'text-gray-400 bg-gray-50 cursor-not-allowed' : 'text-red-500 bg-red-50 hover:bg-red-100'}`}
                                >
                                  Close
                                </button>
                              );
                            })()}
                            <button
                              onClick={() => { setCloningSurvey(s); setCloneTitle(`Copy of ${s.title}`); }}
                              className="text-xs text-indigo-500 px-3 py-1.5 rounded-lg border bg-indigo-50 hover:bg-indigo-100"
                            >
                              Clone
                            </button>
                          </>
                        ) : (
                          <>
                            <button onClick={() => setSurveyToDelete(s.id)} className="text-xs text-red-400 px-3 py-1.5 rounded-lg border bg-red-50 hover:bg-red-100">Delete</button>
                            <button onClick={() => { setSchedulingSurvey(s); setScheduleData({ scheduled_at: '', user_ids: [], deadline: '', reminder_enabled: false }); }} className="text-xs text-orange-500 px-3 py-1.5 rounded-lg border bg-orange-50 hover:bg-orange-100">Schedule</button>
                            <button onClick={() => { setSelectedSurvey(s.id); setShowSendModal(true); }} className="text-xs text-white px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700">Send</button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* STATS (collapsible) */}
                    {showHistory === s.id && historyStats && (
                      <div className="mt-4 pt-4 border-t border-gray-200">
                        {historyStats.sent_to === 0 ? (
                          <p className="text-gray-400 text-sm">No data yet.</p>
                        ) : (
                          <div className="flex items-center gap-3">
                            <div className="flex-1">
                              <div className="flex justify-between text-xs text-gray-500 mb-1.5">
                                <span>{historyStats.responded} responded</span>
                                <span>{historyStats.sent_to} surveyed</span>
                              </div>
                              <div className="w-full bg-gray-200 rounded-full h-2">
                                <div className="h-2 rounded-full transition-all" style={{ width: `${Math.min(100, rate)}%`, backgroundColor: rateColor(rate).text }} />
                              </div>
                            </div>
                            <span className="text-sm font-semibold px-3 py-1 rounded-full whitespace-nowrap" style={{ backgroundColor: rateColor(rate).bg, color: rateColor(rate).text }}>
                              {rate}% response rate
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* DETAILS (collapsible) */}
                    {expandedDetails[s.id] && (
                      <div className="mt-3 pt-3 border-t border-gray-200">
                        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Send history</p>
                        {!sendsCache[s.id] ? (
                          <p className="text-gray-400 text-xs text-center py-3">Loading...</p>
                        ) : sendsCache[s.id].length === 0 ? (
                          <p className="text-gray-400 text-sm">No send history found.</p>
                        ) : (
                          <div className="space-y-2">
                            {sendsCache[s.id].map((send, idx) => {
                              const sendDeadlinePassed = send.deadline && new Date(send.deadline) <= new Date();
                              const sendTotal = sendsCache[s.id].length;
                              return (
                                <div key={send.id} style={{ background: 'white', border: '1px solid #E5E7EB', borderRadius: '10px', padding: '12px 14px' }}>
                                  {/* Send header */}
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                                    <span style={{ fontSize: '11px', fontWeight: 600, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                      Send #{sendTotal - idx}
                                    </span>
                                    <span style={{ fontSize: '11px', color: '#9CA3AF' }}>
                                      {new Date(send.sent_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  </div>

                                  {/* Detail rows */}
                                  <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: '6px 8px', alignItems: 'start', fontSize: '12px' }}>
                                    {/* Recipients */}
                                    <span style={{ color: '#9CA3AF', paddingTop: '1px' }}>Recipients</span>
                                    <span style={{ color: '#374151' }}>
                                      {getUserNames(send.user_ids)}{' '}
                                      <span style={{ color: '#9CA3AF' }}>({send.user_ids.length})</span>
                                    </span>

                                    {/* Sent at */}
                                    <span style={{ color: '#9CA3AF' }}>Sent at</span>
                                    <span style={{ color: '#374151' }}>
                                      {new Date(send.sent_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                    </span>

                                    {/* Deadline */}
                                    <span style={{ color: '#9CA3AF' }}>Deadline</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                      {send.deadline ? (
                                        <>
                                          <span style={{ color: sendDeadlinePassed ? '#DC2626' : '#374151' }}>
                                            {new Date(send.deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                          </span>
                                          {sendDeadlinePassed && (
                                            <span style={{ fontSize: '10px', fontWeight: 600, padding: '1px 6px', borderRadius: '99px', backgroundColor: '#FEE2E2', color: '#B91C1C' }}>
                                              passed
                                            </span>
                                          )}
                                        </>
                                      ) : (
                                        <span style={{ color: '#9CA3AF' }}>None</span>
                                      )}
                                    </span>

                                    {/* 24h Reminder */}
                                    <span style={{ color: '#9CA3AF' }}>24h reminder</span>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: '5px', color: send.reminder_enabled ? '#4F46E5' : '#9CA3AF', fontWeight: send.reminder_enabled ? 500 : 400 }}>
                                      <span style={{ width: '14px', height: '14px', borderRadius: '50%', backgroundColor: send.reminder_enabled ? '#EEF2FF' : '#F3F4F6', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '9px', flexShrink: 0 }}>
                                        {send.reminder_enabled ? '✓' : '✗'}
                                      </span>
                                      {send.reminder_enabled ? 'Enabled' : 'Disabled'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>
          )}
        </div>

        {/* SEND MODAL */}
        {showSendModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md max-h-[80vh] overflow-y-auto">
              <h2 className="font-bold text-gray-800 mb-4">Send survey</h2>
              {groups.length > 0 && (
                <div className="mb-4">
                  <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Groups</p>
                  <div className="divide-y border rounded-lg">
                    {groups.map(g => (
                      <label key={g.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                        <input type="checkbox" className="accent-blue-600" onChange={e => { const ids = g.member_ids || []; if (e.target.checked) setSelectedUserIds(prev => [...new Set([...prev, ...ids])]); else setSelectedUserIds(prev => prev.filter(id => !ids.includes(id))); }} />
                        <span className="text-gray-700 text-sm font-medium">{g.name}</span>
                        <span className="text-gray-400 text-xs">{g.member_ids?.length} members</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Individual users</p>
                <div className="divide-y border rounded-lg max-h-48 overflow-y-auto">
                  {users.map(u => (
                    <label key={u.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                      <input type="checkbox" className="accent-blue-600" checked={selectedUserIds.includes(u.id)} onChange={e => { if (e.target.checked) setSelectedUserIds(prev => [...prev, u.id]); else setSelectedUserIds(prev => prev.filter(id => id !== u.id)); }} />
                      <span className="text-gray-700 text-sm">{u.name}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Deadline <span className="text-gray-400 font-normal normal-case">(optional)</span></p>
                <input type="datetime-local" className="w-full border rounded-lg p-2 text-gray-800 text-sm" value={deadline} onChange={e => setDeadline(e.target.value)} />
              </div>
              <div className="mb-5 flex items-center justify-between bg-gray-50 rounded-lg px-4 py-3 border">
                <div>
                  <p className="text-sm font-semibold text-gray-700">24h automatic reminder</p>
                  <p className="text-xs text-gray-400 mt-0.5">Reminds non-responders every 24h until deadline or completion</p>
                </div>
                <Toggle checked={reminderEnabled} onChange={() => setReminderEnabled(!reminderEnabled)} />
              </div>
              <div className="flex gap-2">
                <button onClick={() => { setShowSendModal(false); setSelectedUserIds([]); setReminderEnabled(false); }} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg">Cancel</button>
                <button onClick={() => setShowPreview(true)} className="flex-1 bg-gray-100 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-200">Preview</button>
                <button onClick={() => setShowConfirmSend(true)} disabled={selectedUserIds.length === 0} className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg disabled:opacity-50">Send via Slack</button>
              </div>
            </div>
          </div>
        )}

        {/* CONFIRM SEND MODAL */}
        {showConfirmSend && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-sm shadow-xl">
              <h2 className="font-bold text-gray-800 mb-2">Confirm send</h2>
              <p className="text-gray-600 text-sm mb-1">You are about to send this survey to <span className="font-semibold text-gray-800">{selectedUserIds.length} recipient{selectedUserIds.length !== 1 ? 's' : ''}</span>.</p>
              {reminderEnabled && <p className="text-xs text-indigo-600 bg-indigo-50 rounded-lg px-3 py-2 mb-3">🔔 Automatic 24h reminders are enabled for this survey.</p>}
              <p className="text-gray-400 text-xs mb-6">Once sent, this survey cannot be sent again or deleted.</p>
              <div className="flex gap-2">
                <button onClick={() => setShowConfirmSend(false)} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm">Go back</button>
                <button onClick={sendSurvey} disabled={sending} className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg text-sm disabled:opacity-50">{sending ? 'Sending...' : 'Confirm & send'}</button>
              </div>
            </div>
          </div>
        )}

        {/* CONFIRM DELETE MODAL */}
        {surveyToDelete && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-sm shadow-xl">
              <h2 className="font-bold text-gray-800 mb-2">Delete survey</h2>
              <p className="text-gray-600 text-sm mb-6">This survey has not been sent yet. Are you sure you want to delete it? This action cannot be undone.</p>
              <div className="flex gap-2">
                <button onClick={() => setSurveyToDelete(null)} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm">Cancel</button>
                <button onClick={() => deleteSurvey(surveyToDelete)} className="flex-1 bg-red-500 text-white px-4 py-2 rounded-lg text-sm hover:bg-red-600">Delete</button>
              </div>
            </div>
          </div>
        )}

        {/* CLONE MODAL */}
        {cloningSurvey && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-sm shadow-xl">
              <h2 className="font-bold text-gray-800 mb-1">Clone survey</h2>
              <p className="text-gray-400 text-xs mb-4">Original: {cloningSurvey.title}</p>
              <input className="w-full border rounded-lg p-3 text-gray-800 mb-4" placeholder="New survey title" value={cloneTitle} onChange={e => setCloneTitle(e.target.value)}
                onKeyDown={async e => { if (e.key === 'Enter' && cloneTitle.trim()) { await api.post(`/api/surveys/${cloningSurvey.id}/clone`, { title: cloneTitle.trim() }); setCloningSurvey(null); setCloneTitle(''); loadSurveys(); } }}
                autoFocus
              />
              <div className="flex gap-2">
                <button onClick={() => { setCloningSurvey(null); setCloneTitle(''); }} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm">Cancel</button>
                <button onClick={async () => { if (!cloneTitle.trim()) return; await api.post(`/api/surveys/${cloningSurvey.id}/clone`, { title: cloneTitle.trim() }); setCloningSurvey(null); setCloneTitle(''); loadSurveys(); }} className="flex-1 bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-indigo-700">Clone</button>
              </div>
            </div>
          </div>
        )}

        {/* SCHEDULE MODAL */}
        {schedulingSurvey && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md max-h-[80vh] overflow-y-auto shadow-xl">
              <h2 className="font-bold text-gray-800 mb-1">Schedule survey</h2>
              <p className="text-gray-400 text-xs mb-4">{schedulingSurvey.title}</p>
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Send date & time</p>
                <input type="datetime-local" className="w-full border rounded-lg p-2 text-gray-800 text-sm" value={scheduleData.scheduled_at} onChange={e => setScheduleData(d => ({ ...d, scheduled_at: e.target.value }))} />
              </div>
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Deadline <span className="text-gray-400 font-normal normal-case">(optional)</span></p>
                <input type="datetime-local" className="w-full border rounded-lg p-2 text-gray-800 text-sm" value={scheduleData.deadline} onChange={e => setScheduleData(d => ({ ...d, deadline: e.target.value }))} />
              </div>
              {groups.length > 0 && (
                <div className="mb-4">
                  <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Groups</p>
                  <div className="divide-y border rounded-lg">
                    {groups.map(g => (
                      <label key={g.id} className="flex items-center gap-3 px-3 py-2 hover:bg-orange-50 cursor-pointer">
                        <input type="checkbox" className="accent-orange-500" onChange={e => { const ids = g.member_ids || []; if (e.target.checked) setScheduleData(d => ({ ...d, user_ids: [...new Set([...d.user_ids, ...ids])] })); else setScheduleData(d => ({ ...d, user_ids: d.user_ids.filter(id => !ids.includes(id)) })); }} />
                        <span className="text-gray-700 text-sm font-medium">{g.name}</span>
                        <span className="text-gray-400 text-xs">{g.member_ids?.length} members</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Individual users</p>
                <div className="divide-y border rounded-lg max-h-40 overflow-y-auto">
                  {users.map(u => (
                    <label key={u.id} className="flex items-center gap-3 px-3 py-2 hover:bg-orange-50 cursor-pointer">
                      <input type="checkbox" className="accent-orange-500" checked={scheduleData.user_ids.includes(u.id)} onChange={e => { if (e.target.checked) setScheduleData(d => ({ ...d, user_ids: [...d.user_ids, u.id] })); else setScheduleData(d => ({ ...d, user_ids: d.user_ids.filter(id => id !== u.id) })); }} />
                      <span className="text-gray-700 text-sm">{u.name}</span>
                    </label>
                  ))}
                </div>
              </div>
              <p className="text-sm text-gray-500 mb-4">{scheduleData.user_ids.length} recipient{scheduleData.user_ids.length !== 1 ? 's' : ''} selected</p>
              <div className="mb-5 flex items-center justify-between bg-gray-50 rounded-lg px-4 py-3 border">
                <div>
                  <p className="text-sm font-semibold text-gray-700">24h automatic reminder</p>
                  <p className="text-xs text-gray-400 mt-0.5">Reminds non-responders every 24h until deadline or completion</p>
                </div>
                <Toggle checked={scheduleData.reminder_enabled} onChange={() => setScheduleData(d => ({ ...d, reminder_enabled: !d.reminder_enabled }))} />
              </div>
              <div className="flex gap-2">
                <button onClick={() => setSchedulingSurvey(null)} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm">Cancel</button>
                <button onClick={() => { setSelectedSurvey(schedulingSurvey.id); setShowPreview(true); }} className="flex-1 bg-gray-100 text-gray-700 px-4 py-2 rounded-lg text-sm hover:bg-gray-200">Preview</button>
                <button
                  onClick={async () => {
                    if (!scheduleData.scheduled_at || scheduleData.user_ids.length === 0) return;
                    await api.post(`/api/surveys/${schedulingSurvey.id}/schedule`, { scheduled_at: new Date(scheduleData.scheduled_at).toISOString(), user_ids: scheduleData.user_ids, deadline: scheduleData.deadline ? new Date(scheduleData.deadline).toISOString() : null, reminder_enabled: scheduleData.reminder_enabled, time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
                    setSchedulingSurvey(null); loadSurveys();
                  }}
                  disabled={!scheduleData.scheduled_at || scheduleData.user_ids.length === 0}
                  className="flex-1 bg-orange-500 text-white px-4 py-2 rounded-lg text-sm hover:bg-orange-600 disabled:opacity-50"
                >Confirm schedule</button>
              </div>
            </div>
          </div>
        )}

        {/* MANUAL REMINDER MODAL */}
        {reminderSurvey && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md shadow-xl">
              <h2 className="font-bold text-gray-800 mb-1">Send reminder</h2>
              <p className="text-gray-400 text-xs mb-4">{reminderSurvey.title} · Only sent to people who haven't responded yet</p>
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Message</p>
                <textarea className="w-full border rounded-lg p-3 text-gray-800 text-sm resize-none" rows={5} value={reminderMessage} onChange={e => setReminderMessage(e.target.value)} />
                <p className="text-xs text-gray-400 mt-1">You can edit this message before sending.</p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => { setReminderSurvey(null); setReminderMessage(''); }} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm">Cancel</button>
                <button onClick={sendManualReminder} disabled={sendingReminder || !reminderMessage.trim()} className="flex-1 bg-yellow-500 text-white px-4 py-2 rounded-lg text-sm hover:bg-yellow-600 disabled:opacity-50">{sendingReminder ? 'Sending...' : 'Send reminder'}</button>
              </div>
            </div>
          </div>
        )}

        {/* SLACK PREVIEW MODAL */}
        {showPreview && selectedSurvey && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl w-full max-w-lg shadow-xl overflow-hidden">
              <div className="flex justify-between items-center px-5 py-4 border-b">
                <div>
                  <p className="font-bold text-gray-800">Slack preview</p>
                  <p className="text-xs text-gray-400">This is how employees will see the message</p>
                </div>
                <button onClick={() => setShowPreview(false)} className="text-gray-400 hover:text-gray-600 text-xl">✕</button>
              </div>
              <div className="p-5 bg-[#1a1d21] max-h-[70vh] overflow-y-auto">
                <div className="flex gap-3">
                  <div className="w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center text-white text-sm font-bold shrink-0">K</div>
                  <div className="flex-1">
                    <div className="flex items-baseline gap-2 mb-1">
                      <span className="font-bold text-white text-sm">Koryo</span>
                      <span className="text-[#ababad] text-xs">APP</span>
                      <span className="text-[#ababad] text-xs">Today</span>
                    </div>
                    <div className="bg-[#222529] rounded-lg p-4 border border-[#383838]">
                      {(() => {
                        const survey = surveys.find(s => s.id === selectedSurvey);
                        if (!survey) return null;
                        return (
                          <>
                            <p className="text-white font-bold text-sm mb-1">{survey.title}</p>
                            <p className="text-[#ababad] text-sm mb-4">Your opinion matters. Please answer these questions from 1 to 10:</p>
                            <div className="border-t border-[#383838] my-3" />
                            {survey.questions?.map((q: any, i: number) => (
                              <div key={i} className="mb-4">
                                <p className="text-white text-sm font-medium mb-2">{i + 1}. {q.text}</p>
                                <div className="flex flex-wrap gap-1">
                                  {[1,2,3,4,5,6,7,8,9,10].map(n => (
                                    <span key={n} className="bg-[#2c2d30] border border-[#484848] text-[#ababad] text-xs px-2 py-1 rounded">{n}</span>
                                  ))}
                                </div>
                              </div>
                            ))}
                            <div className="border-t border-[#383838] my-3" />
                            <button className="bg-indigo-600 text-white text-sm px-4 py-2 rounded font-medium">📩 Submit answers</button>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              </div>
              <div className="px-5 py-4 border-t flex justify-end">
                <button onClick={() => setShowPreview(false)} className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg text-sm">Close</button>
              </div>
            </div>
          </div>
        )}

        {/* QUESTIONS MODAL */}
        {showQuestionsModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl w-full max-w-lg shadow-xl overflow-hidden">
              <div className="px-6 py-4 border-b flex justify-between items-start">
                <div>
                  <p className="font-bold text-gray-900">{showQuestionsModal.title}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{showQuestionsModal.questions?.length} questions</p>
                </div>
                <button onClick={() => setShowQuestionsModal(null)} className="text-gray-400 hover:text-gray-600 text-xl leading-none">✕</button>
              </div>
              <div className="px-6 py-4 max-h-[60vh] overflow-y-auto space-y-3">
                {showQuestionsModal.questions?.map((q: any, i: number) => (
                  <div key={i} className="py-3 border-b last:border-0">
                    <div className="flex items-start gap-3">
                      <span className="text-gray-300 font-medium text-sm shrink-0 w-5 text-right mt-0.5">{i + 1}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-gray-800 text-sm">{q.text}</p>
                        {showQuestionsModal.survey_type === 'polls' ? (
                          q.type === 'predefined' && q.options?.length > 0 ? (
                            <div className="mt-2 space-y-1">
                              {q.options.map((opt: string, oi: number) => (
                                <div key={oi} className="flex items-center gap-2">
                                  <span className="text-xs text-gray-300">{oi + 1}.</span>
                                  <span className="text-xs text-gray-500 bg-gray-50 border rounded-md px-2 py-1">{opt}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="inline-block mt-1 text-xs text-gray-400 bg-gray-50 border rounded-md px-2 py-0.5">Free text</span>
                          )
                        ) : (
                          <div className="flex gap-1 mt-1">
                            {q.sub && <span className="text-xs text-indigo-500 bg-indigo-50 px-2 py-0.5 rounded-full">{q.sub}</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="px-6 py-4 border-t flex justify-end">
                <button onClick={() => setShowQuestionsModal(null)} className="bg-gray-100 text-gray-700 px-4 py-2 rounded-lg text-sm hover:bg-gray-200">Close</button>
              </div>
            </div>
          </div>
        )}

        {/* CLOSE SURVEY MODAL */}
        {closingConfirm !== null && (
          <div className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-sm shadow-xl">
              <div className="flex items-center gap-3 mb-4">
                <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#DC2626" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/>
                    <line x1="15" y1="9" x2="9" y2="15"/>
                    <line x1="9" y1="9" x2="15" y2="15"/>
                  </svg>
                </div>
                <div>
                  <h2 className="font-bold text-gray-900">Close survey</h2>
                  <p className="text-xs text-gray-400 mt-0.5">This action cannot be undone</p>
                </div>
              </div>
              <p className="text-gray-600 text-sm mb-4">The survey will be closed immediately for all recipients who have not yet responded.</p>
              <div className="bg-gray-50 rounded-lg border p-3 mb-5 space-y-2">
                <div className="flex items-start gap-2">
                  <span className="text-gray-300 mt-0.5 shrink-0">•</span>
                  <p className="text-xs text-gray-500">Non-responders will no longer see the survey message in Slack</p>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-gray-300 mt-0.5 shrink-0">•</span>
                  <p className="text-xs text-gray-500">Automatic 24h reminders will stop immediately</p>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-gray-300 mt-0.5 shrink-0">•</span>
                  <p className="text-xs text-gray-500">Responses already collected are not affected</p>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setClosingConfirm(null)}
                  className="flex-1 bg-gray-100 text-gray-700 px-4 py-2.5 rounded-lg text-sm hover:bg-gray-200 transition-colors font-medium"
                >
                  Cancel
                </button>
                <button
                  onClick={() => closeSurvey(closingConfirm!)}
                  className="flex-1 text-white px-4 py-2.5 rounded-lg text-sm font-medium transition-colors"
                  style={{ backgroundColor: '#EF4444' }}
                  onMouseOver={e => (e.currentTarget.style.backgroundColor = '#DC2626')}
                  onMouseOut={e => (e.currentTarget.style.backgroundColor = '#EF4444')}
                >
                  Close survey
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
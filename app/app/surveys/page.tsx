'use client';
import { useState, useEffect } from 'react';
import api from '../lib/api';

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

const Toggle = ({ checked, onChange }: { checked: boolean; onChange: () => void }) => (
  <label style={{ position: 'relative', display: 'inline-block', width: '44px', height: '24px', flexShrink: 0 }}>
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      style={{ opacity: 0, width: 0, height: 0, position: 'absolute' }}
    />
    <span style={{
      position: 'absolute', cursor: 'pointer', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: checked ? '#4F46E5' : '#E5E7EB',
      borderRadius: '24px', transition: '0.3s'
    }}>
      <span style={{
        position: 'absolute',
        height: '18px', width: '18px',
        left: checked ? '23px' : '3px',
        bottom: '3px',
        backgroundColor: 'white', borderRadius: '50%', transition: '0.3s',
        boxShadow: '0 1px 3px rgba(0,0,0,0.2)'
      }} />
    </span>
  </label>
);

export default function SurveysPage() {
  const [title, setTitle] = useState('');
  const [activeQuestions, setActiveQuestions] = useState<Record<string, boolean>>({});
  const [customQuestion, setCustomQuestion] = useState('');
  const [customQuestions, setCustomQuestions] = useState<{ text: string; active: boolean }[]>([]);
  const [surveys, setSurveys] = useState<any[]>([]);
  const [sending, setSending] = useState(false);
  const [selectedSurvey, setSelectedSurvey] = useState<number | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [showSendModal, setShowSendModal] = useState(false);
  const [openCategory, setOpenCategory] = useState<string | null>('Engagement');
  const [showHistory, setShowHistory] = useState<number | null>(null);
  const [history, setHistory] = useState<any[]>([]);

  useEffect(() => {
    loadSurveys();
    loadUsers();
    loadGroups();
  }, []);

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
    const res = await api.get(`/api/surveys/${surveyId}/sends`);
    setHistory(res.data.sends);
    setShowHistory(surveyId);
  };

  const toggleBankQuestion = (q: Question) => {
    setActiveQuestions(prev => ({ ...prev, [q.text]: !prev[q.text] }));
  };

  const addCustomQuestion = () => {
    if (!customQuestion.trim()) return;
    setCustomQuestions(prev => [...prev, { text: customQuestion.trim(), active: true }]);
    setCustomQuestion('');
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
      alert('Añade un título y al menos una pregunta');
      return;
    }
    const questions = [
      ...Object.entries(activeQuestions)
        .filter(([_, active]) => active)
        .map(([text]) => {
          const found = Object.values(QUESTION_BANK).flat().find(q => q.text === text);
          return { text, category: found ? detectCategory(found) : 'Custom', sub: found?.sub || 'Custom' };
        }),
      ...customQuestions.filter(q => q.active).map(q => ({ text: q.text, category: 'Custom', sub: 'Custom' })),
    ];
    await api.post('/api/surveys', { title, questions });
    setTitle('');
    setActiveQuestions({});
    setCustomQuestions([]);
    alert('Encuesta creada ✅');
    loadSurveys();
  };

  const sendSurvey = async () => {
    if (!selectedSurvey || selectedUserIds.length === 0) return;
    setSending(true);
    await api.post(`/api/surveys/${selectedSurvey}/send`, { user_ids: selectedUserIds });
    setSending(false);
    setShowSendModal(false);
    setSelectedUserIds([]);
    alert('Encuesta enviada por Slack ✅');
  };

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">📋 Encuestas</h1>

        {/* CREAR ENCUESTA */}
        <div className="bg-white rounded-xl shadow p-6 mb-6">
          <h2 className="font-semibold text-gray-700 mb-4 text-lg">Crear encuesta</h2>

          <input
            className="w-full border rounded-lg p-3 mb-5 text-gray-800"
            placeholder="Título de la encuesta"
            value={title}
            onChange={e => setTitle(e.target.value)}
          />

          {/* BANCO DE PREGUNTAS */}
          <div className="mb-5">
            <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Banco de preguntas</p>
            {Object.entries(QUESTION_BANK).map(([category, questions]) => (
              <div key={category} className="border rounded-lg mb-2 overflow-hidden">
                <button
                  onClick={() => setOpenCategory(openCategory === category ? null : category)}
                  className="w-full flex justify-between items-center px-4 py-3 bg-gray-50 hover:bg-gray-100 text-left"
                >
                  <span className="font-medium text-gray-700">{category}</span>
                  <span className="text-gray-400 text-sm">
                    {questions.filter(q => activeQuestions[q.text]).length}/{questions.length} activas
                    {openCategory === category ? ' ▲' : ' ▼'}
                  </span>
                </button>
                {openCategory === category && (
                  <div className="divide-y">
                    {questions.map(q => (
                      <div key={q.text} className="flex items-center gap-3 px-4 py-3 hover:bg-gray-50">
                        <Toggle
                          checked={!!activeQuestions[q.text]}
                          onChange={() => toggleBankQuestion(q)}
                        />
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

          {/* PREGUNTAS PERSONALIZADAS */}
          <div className="mb-5">
            <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Preguntas propias</p>
            <div className="flex gap-2 mb-3">
              <input
                className="flex-1 border rounded-lg p-2 text-gray-800 text-sm"
                placeholder="Escribe una pregunta..."
                value={customQuestion}
                onChange={e => setCustomQuestion(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && addCustomQuestion()}
              />
              <button
                onClick={addCustomQuestion}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm hover:bg-blue-700"
              >
                + Añadir
              </button>
            </div>
            {customQuestions.map((q, i) => (
              <div key={i} className="flex items-center gap-3 py-2 border-b last:border-0">
                <Toggle
                  checked={q.active}
                  onChange={() => toggleCustomQuestion(i)}
                />
                <span className={`flex-1 text-sm ${q.active ? 'text-gray-700' : 'text-gray-400 line-through'}`}>{q.text}</span>
                <button onClick={() => removeCustomQuestion(i)} className="text-red-400 hover:text-red-600 text-xs">✕</button>
              </div>
            ))}
          </div>

          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-500">{totalActive} pregunta{totalActive !== 1 ? 's' : ''} seleccionada{totalActive !== 1 ? 's' : ''}</span>
            <button
              onClick={createSurvey}
              className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 font-medium"
            >
              Guardar encuesta
            </button>
          </div>
        </div>

        {/* LISTA DE ENCUESTAS */}
        <div className="bg-white rounded-xl shadow p-6">
          <h2 className="font-semibold text-gray-700 mb-4 text-lg">Encuestas creadas</h2>
          {surveys.length === 0 ? (
            <p className="text-gray-400">No hay encuestas todavía.</p>
          ) : (
            surveys.map(s => (
              <div key={s.id}>
                <div className="flex justify-between items-center border-b py-3">
                  <div>
                    <p className="font-medium text-gray-800">{s.title}</p>
                    <p className="text-sm text-gray-400">{s.questions?.length} preguntas · ID: {s.id}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => showHistory === s.id ? setShowHistory(null) : loadHistory(s.id)}
                      className="bg-gray-100 text-gray-600 px-3 py-1 rounded-lg text-sm hover:bg-gray-200"
                    >
                      {showHistory === s.id ? 'Cerrar' : 'Historial'}
                    </button>
                    <button
                      onClick={() => { setSelectedSurvey(s.id); setShowSendModal(true); }}
                      className="bg-green-600 text-white px-3 py-1 rounded-lg text-sm hover:bg-green-700"
                    >
                      Enviar
                    </button>
                  </div>
                </div>
                {showHistory === s.id && (
                  <div className="bg-gray-50 rounded-lg p-4 mb-2 border">
                    <p className="text-sm font-semibold text-gray-600 mb-2">Historial de envíos</p>
                    {history.length === 0 ? (
                      <p className="text-gray-400 text-sm">Esta encuesta no se ha enviado todavía.</p>
                    ) : (
                      history.map((h, i) => (
                        <div key={i} className="flex justify-between items-center py-1 border-b last:border-0 text-sm">
                          <span className="text-gray-600">{new Date(h.sent_at).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                          <span className="text-gray-400">{h.user_ids?.length} destinatario{h.user_ids?.length !== 1 ? 's' : ''}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* MODAL ENVIAR */}
        {showSendModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md max-h-[80vh] overflow-y-auto">
              <h2 className="font-bold text-gray-800 mb-4">Enviar encuesta</h2>

              {groups.length > 0 && (
                <div className="mb-4">
                  <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Grupos</p>
                  <div className="divide-y border rounded-lg">
                    {groups.map(g => (
                      <label key={g.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                        <input
                          type="checkbox"
                          className="accent-blue-600"
                          onChange={e => {
                            const ids = g.member_ids || [];
                            if (e.target.checked) {
                              setSelectedUserIds(prev => [...new Set([...prev, ...ids])]);
                            } else {
                              setSelectedUserIds(prev => prev.filter(id => !ids.includes(id)));
                            }
                          }}
                        />
                        <span className="text-gray-700 text-sm font-medium">{g.name}</span>
                        <span className="text-gray-400 text-xs">{g.member_ids?.length} miembros</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-2">Usuarios individuales</p>
                <div className="divide-y border rounded-lg max-h-48 overflow-y-auto">
                  {users.map(u => (
                    <label key={u.id} className="flex items-center gap-3 px-3 py-2 hover:bg-blue-50 cursor-pointer">
                      <input
                        type="checkbox"
                        className="accent-blue-600"
                        checked={selectedUserIds.includes(u.id)}
                        onChange={e => {
                          if (e.target.checked) {
                            setSelectedUserIds(prev => [...prev, u.id]);
                          } else {
                            setSelectedUserIds(prev => prev.filter(id => id !== u.id));
                          }
                        }}
                      />
                      <span className="text-gray-700 text-sm">{u.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <p className="text-sm text-gray-500 mb-4">{selectedUserIds.length} destinatario{selectedUserIds.length !== 1 ? 's' : ''} seleccionado{selectedUserIds.length !== 1 ? 's' : ''}</p>

              <div className="flex gap-2">
                <button onClick={() => { setShowSendModal(false); setSelectedUserIds([]); }} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg">Cancelar</button>
                <button onClick={sendSurvey} disabled={sending || selectedUserIds.length === 0} className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg disabled:opacity-50">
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
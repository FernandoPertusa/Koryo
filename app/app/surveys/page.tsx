'use client';
import { useState, useEffect } from 'react';
import api from '../lib/api';

const QUESTION_BANK = {
  Engagement: [
    "How likely is it that you would recommend this company as a place to work?",
    "Would you recommend our products or services to friends and family?",
    "How likely is it that you would stay with us if offered the same job elsewhere?",
    "I feel like my work has an impact.",
    "I regularly feel a sense of accomplishment from what I do.",
    "I have enough freedom to decide how to do my work.",
    "I'm satisfied with the amount of flexibility I have in my work schedule.",
    "I feel respected by my colleagues.",
    "I feel that my opinions are taken into account at work.",
    "I feel safe to express my opinions, even if they are different.",
    "I feel that I'm growing professionally.",
    "My job enables me to learn and develop new skills.",
    "My manager communicates openly and honestly with me.",
    "My manager cares about my well-being.",
    "I get enough feedback from my manager to understand if I'm doing my job well.",
    "The work I do is meaningful to me.",
    "I understand how my work contributes to the success of the company.",
    "I have confidence in the leadership of this company.",
    "In my team, people help each other to get the job done.",
    "I know the company will recognize me for the impact I've made.",
    "I am rewarded fairly for my contributions.",
    "My workload is manageable.",
  ],
  "Diversity & Inclusion": [
    "I'm satisfied with our efforts to support diversity and inclusion.",
    "People from all backgrounds are treated fairly.",
    "At this company, people of all backgrounds are accepted for who they are.",
    "I feel a sense of belonging here.",
    "I feel like I'm valued as a person.",
    "I'm confident I won't be discriminated against.",
    "People of all backgrounds have the same opportunities here.",
  ],
  "Health & Wellbeing": [
    "Employee health and wellbeing is a priority at this company.",
    "I am satisfied with the balance between my private and work life.",
    "The company supports employees in looking after their mental health.",
    "Any stress in my role is easily manageable.",
    "I feel able to take time away from work when I am unwell.",
    "I have mutually supportive relationships with people at work.",
  ],
  "Transformation & Change": [
    "Organizational change is managed well at this company.",
    "I believe planned changes contribute to the future success of the organization.",
    "I am kept informed on the status of organizational changes.",
    "The reasons for change are well communicated.",
    "I am encouraged to share my views on any changes that happen.",
  ],
};

export default function SurveysPage() {
  const [title, setTitle] = useState('');
  const [selectedQuestions, setSelectedQuestions] = useState<string[]>([]);
  const [customQuestion, setCustomQuestion] = useState('');
  const [customQuestions, setCustomQuestions] = useState<{text: string, active: boolean}[]>([]);
  const [surveys, setSurveys] = useState<any[]>([]);
  const [sending, setSending] = useState(false);
  const [selectedSurvey, setSelectedSurvey] = useState<number | null>(null);
  const [userIds, setUserIds] = useState('');
  const [showSendModal, setShowSendModal] = useState(false);
  const [openCategory, setOpenCategory] = useState<string | null>('Engagement');

  useEffect(() => { loadSurveys(); }, []);

  const loadSurveys = async () => {
    const res = await api.get('/api/surveys');
    setSurveys(res.data.surveys);
  };

  const toggleBankQuestion = (q: string) => {
    setSelectedQuestions(prev =>
      prev.includes(q) ? prev.filter(x => x !== q) : [...prev, q]
    );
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

  const totalActive = selectedQuestions.length + customQuestions.filter(q => q.active).length;

  const createSurvey = async () => {
    if (!title.trim() || totalActive === 0) {
      alert('Añade un título y al menos una pregunta');
      return;
    }
    const questions = [
      ...selectedQuestions.map(text => ({ text })),
      ...customQuestions.filter(q => q.active).map(q => ({ text: q.text })),
    ];
    await api.post('/api/surveys', { title, questions });
    setTitle('');
    setSelectedQuestions([]);
    setCustomQuestions([]);
    alert('Encuesta creada ✅');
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
                    {questions.filter(q => selectedQuestions.includes(q)).length}/{questions.length} seleccionadas
                    {openCategory === category ? ' ▲' : ' ▼'}
                  </span>
                </button>
                {openCategory === category && (
                  <div className="divide-y">
                    {questions.map(q => (
                      <label key={q} className="flex items-start gap-3 px-4 py-3 hover:bg-blue-50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedQuestions.includes(q)}
                          onChange={() => toggleBankQuestion(q)}
                          className="mt-1 accent-blue-600"
                        />
                        <span className="text-gray-700 text-sm">{q}</span>
                      </label>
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
                <input
                  type="checkbox"
                  checked={q.active}
                  onChange={() => toggleCustomQuestion(i)}
                  className="accent-blue-600"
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
              <div key={s.id} className="flex justify-between items-center border-b py-3 last:border-0">
                <div>
                  <p className="font-medium text-gray-800">{s.title}</p>
                  <p className="text-sm text-gray-400">{s.questions?.length} preguntas · ID: {s.id}</p>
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

        {/* MODAL ENVIAR */}
        {showSendModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white rounded-xl p-6 w-full max-w-md">
              <h2 className="font-bold text-gray-800 mb-4">Enviar encuesta</h2>
              <input
                className="w-full border rounded-lg p-2 mb-4 text-gray-800"
                placeholder="IDs de usuarios separados por coma"
                value={userIds}
                onChange={e => setUserIds(e.target.value)}
              />
              <div className="flex gap-2">
                <button onClick={() => setShowSendModal(false)} className="flex-1 bg-gray-200 text-gray-700 px-4 py-2 rounded-lg">Cancelar</button>
                <button onClick={sendSurvey} disabled={sending} className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg disabled:opacity-50">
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
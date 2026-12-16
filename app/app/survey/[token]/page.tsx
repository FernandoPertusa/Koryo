'use client';
import { useState, useEffect, useRef } from 'react';
import { useParams } from 'next/navigation';
import { MIN_RESPONSES } from '../../lib/minResponses';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
const QUESTIONS_PER_PAGE = 5;

type Question = { text: string; type?: string; options?: string[] };
type Survey = { id: number; title: string; questions: Question[]; survey_type: string };

export default function PublicSurveyPage() {
  const { token } = useParams<{ token: string }>();
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [deadline, setDeadline] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'submitted' | 'already_submitted' | 'closed' | 'invalid' | 'error'>('loading');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [currentPage, setCurrentPage] = useState(0);
  const [openComments, setOpenComments] = useState<Set<number>>(new Set());
  const [savedComments, setSavedComments] = useState<Set<number>>(new Set());
  const [shakingComments, setShakingComments] = useState<Set<number>>(new Set());
  const [shakeKeys, setShakeKeys] = useState<Record<number, number>>({});
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const shakeTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`${API_URL}/api/survey/token/${token}`)
      .then(async res => {
        if (res.status === 410) {
          const data = await res.json();
          setStatus(data.error === 'Already submitted' ? 'already_submitted' : 'closed');
          return;
        }
        if (!res.ok) { setStatus('invalid'); return; }
        const data = await res.json();
        setSurvey(data.survey);
        setDeadline(data.deadline);
        if (data.partial_answers && Object.keys(data.partial_answers).length > 0) {
          setAnswers(data.partial_answers);
        }
        setStatus('ready');
      })
      .catch(() => setStatus('error'));
  }, [token]);

  useEffect(() => {
    return () => { Object.values(shakeTimers.current).forEach(clearTimeout); };
  }, []);

  const setAnswer = (key: string, value: string) => {
    setAnswers(prev => ({ ...prev, [key]: value }));
    if (key.startsWith('answer_')) {
      const idx = parseInt(key.split('_')[1]);
      const numVal = parseInt(value);
      if (!isNaN(numVal) && numVal >= 1 && numVal <= 4) {
        if (shakeTimers.current[idx]) clearTimeout(shakeTimers.current[idx]);
        setShakeKeys(prev => ({ ...prev, [idx]: (prev[idx] || 0) + 1 }));
        setShakingComments(prev => new Set([...prev, idx]));
        shakeTimers.current[idx] = setTimeout(() => {
          setShakingComments(prev => { const n = new Set(prev); n.delete(idx); return n; });
        }, 820);
      }
    }
  };

  const toggleComment = (idx: number) => {
    setOpenComments(prev => {
      const n = new Set(prev);
      if (n.has(idx)) n.delete(idx); else n.add(idx);
      return n;
    });
  };

  const saveComment = (idx: number) => {
    setOpenComments(prev => { const n = new Set(prev); n.delete(idx); return n; });
    setSavedComments(prev => new Set([...prev, idx]));
  };

  // 410: the survey closed, or was already answered, while this page was open
  const showEnded = async (res: Response) => {
    const data = await res.json().catch(() => ({}));
    setStatus(data.error === 'Survey closed' ? 'closed' : 'already_submitted');
  };

  const savePartial = async (currentAnswers: Record<string, string>) => {
    try {
      const res = await fetch(`${API_URL}/api/survey/token/${token}/partial`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: currentAnswers }),
      });
      if (res.status === 410) await showEnded(res);
    } catch { /* non-critical */ }
  };

  const totalPages = survey ? Math.ceil(survey.questions.length / QUESTIONS_PER_PAGE) : 1;
  const pageStart = currentPage * QUESTIONS_PER_PAGE;
  const pageEnd = survey ? Math.min(pageStart + QUESTIONS_PER_PAGE, survey.questions.length) : 0;
  const pageQuestions = survey?.questions.slice(pageStart, pageEnd) || [];
  const isLastPage = currentPage === totalPages - 1;

  const handleBack = () => {
    setErrorMsg('');
    setCurrentPage(prev => prev - 1);
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleNext = async () => {
    if (!survey) return;
    const missingOnPage = pageQuestions.reduce<number[]>((acc, _, pi) => {
      if (!answers[`answer_${pageStart + pi}`]) acc.push(pageStart + pi + 1);
      return acc;
    }, []);
    if (missingOnPage.length > 0) {
      const n = missingOnPage.length;
      setErrorMsg(`${n} question${n > 1 ? 's' : ''} on this page still need${n === 1 ? 's' : ''} an answer.`);
      return;
    }
    setErrorMsg('');
    await savePartial(answers);
    setCurrentPage(prev => prev + 1);
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSubmit = () => {
    if (!survey) return;
    const missingAll = survey.questions.reduce<number[]>((acc, _, i) => {
      if (!answers[`answer_${i}`]) acc.push(i + 1);
      return acc;
    }, []);
    if (missingAll.length > 0) {
      const n = missingAll.length;
      setErrorMsg(`${n} question${n > 1 ? 's' : ''} still need${n === 1 ? 's' : ''} an answer.`);
      return;
    }
    setErrorMsg('');
    setShowConfirmModal(true);
  };

  const handleConfirmSubmit = async () => {
    setShowConfirmModal(false);
    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/survey/token/${token}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
      if (res.status === 410) { await showEnded(res); return; }
      if (!res.ok) {
        const data = await res.json();
        setErrorMsg(data.error || 'Submission failed. Please try again.');
        return;
      }
      setStatus('submitted');
    } catch {
      setErrorMsg('Network error. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // --- Render states ---
  if (status === 'loading') return (
    <div style={styles.page}>
      <div style={styles.card}>
        <div style={styles.logo}>koryo</div>
        <p style={{ color: '#6B7280', textAlign: 'center' }}>Loading survey...</p>
      </div>
    </div>
  );

  if (status === 'invalid' || status === 'error') return (
    <div style={styles.page}>
      <div style={styles.card}>
        <div style={styles.logo}>koryo</div>
        <div style={styles.stateIcon}>✗</div>
        <h2 style={styles.stateTitle}>Invalid link</h2>
        <p style={styles.stateText}>This survey link is not valid. Please check the email you received and try again.</p>
      </div>
    </div>
  );

  if (status === 'already_submitted') return (
    <div style={styles.page}>
      <div style={styles.card}>
        <div style={styles.logo}>koryo</div>
        <div style={styles.stateIcon}>✓</div>
        <h2 style={styles.stateTitle}>Already responded</h2>
        <p style={styles.stateText}>You have already submitted your answers for this survey. Thank you for your feedback!</p>
      </div>
    </div>
  );

  if (status === 'closed') return (
    <div style={styles.page}>
      <div style={styles.card}>
        <div style={styles.logo}>koryo</div>
        <div style={styles.stateIcon}>○</div>
        <h2 style={styles.stateTitle}>Survey closed</h2>
        <p style={styles.stateText}>The deadline for this survey has passed. Thank you for your interest.</p>
      </div>
    </div>
  );

  if (status === 'submitted') return (
    <div style={styles.page}>
      <style>{`
        @keyframes celebrate {
          0%   { transform: scale(0.3) rotate(-20deg); opacity: 0; }
          45%  { transform: scale(1.4) rotate(10deg);  opacity: 1; }
          65%  { transform: scale(0.92) rotate(-4deg); }
          82%  { transform: scale(1.06) rotate(2deg);  }
          100% { transform: scale(1) rotate(0deg);     }
        }
        .celebrate-emoji { display: inline-block; animation: celebrate 0.95s cubic-bezier(.36,.07,.19,.97) both; }
      `}</style>
      <div style={styles.card}>
        <div style={styles.logo}>koryo</div>
        <div style={styles.stateIcon}><span className="celebrate-emoji">🎉</span></div>
        <h2 style={styles.stateTitle}>Thank you!</h2>
        <p style={styles.stateText}>Your answers have been recorded. Your feedback makes a difference.</p>
      </div>
    </div>
  );

  if (!survey) return null;
  const isPoll = survey.survey_type === 'polls';

  return (
    <div style={styles.page}>
      <style>{`
        .btn-shake { animation: shake 0.8s cubic-bezier(.36,.07,.19,.97) both; }
      `}</style>
      <div ref={cardRef} style={{ ...styles.card, maxWidth: '700px' }}>
        <div style={styles.logo}>koryo</div>

        <h1 style={{ fontSize: '1.3rem', fontWeight: 700, color: '#111827', marginBottom: '6px', textAlign: 'center' }}>
          {survey.title}
        </h1>

        {deadline && (
          <p style={{ textAlign: 'center', fontSize: '0.8rem', color: '#6B7280', marginBottom: '12px' }}>
            Deadline: {new Date(deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </p>
        )}
        {!deadline && <div style={{ marginBottom: '8px' }} />}

        {/* Disclaimer */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: '8px', padding: '9px 14px', marginBottom: '24px', textAlign: 'center' }}>
          <span style={{ color: '#6D28D9', fontSize: '0.78rem', fontWeight: 500 }}>Your name is never shown with your answers. Results only appear once {MIN_RESPONSES} people have answered. <a href="/privacy" target="_blank" rel="noopener" style={{ color: 'inherit', textDecoration: 'underline' }}>Privacy</a></span>
        </div>

        {/* Page progress */}
        {totalPages > 1 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
            <span style={{ fontSize: '0.75rem', color: '#9CA3AF' }}>
              Questions {pageStart + 1}–{pageEnd} of {survey.questions.length}
            </span>
            <div style={{ display: 'flex', gap: '4px' }}>
              {Array.from({ length: totalPages }, (_, p) => (
                <div key={p} style={{ width: '20px', height: '3px', borderRadius: '2px', background: p <= currentPage ? '#818CF8' : '#E5E7EB', transition: 'background .3s' }} />
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {pageQuestions.map((q, pi) => {
            const globalIdx = pageStart + pi;
            return (
              <div key={globalIdx} style={styles.questionCard}>
                <p style={{ fontWeight: 600, color: '#111827', marginBottom: '12px', fontSize: '0.95rem' }}>
                  {globalIdx + 1}. {q.text}
                </p>

                {isPoll && q.type === 'predefined' && q.options && q.options.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {q.options.map(opt => (
                      <label key={opt} style={styles.radioLabel}>
                        <input
                          type="radio"
                          name={`answer_${globalIdx}`}
                          value={opt}
                          checked={answers[`answer_${globalIdx}`] === opt}
                          onChange={() => setAnswer(`answer_${globalIdx}`, opt)}
                          style={{ accentColor: '#818CF8' }}
                        />
                        <span style={{ fontSize: '0.9rem', color: '#374151' }}>{opt}</span>
                      </label>
                    ))}
                  </div>
                ) : isPoll ? (
                  <input
                    type="text"
                    value={answers[`answer_${globalIdx}`] || ''}
                    onChange={e => setAnswer(`answer_${globalIdx}`, e.target.value)}
                    placeholder="Your answer..."
                    style={styles.textInput}
                  />
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {[1,2,3,4,5,6,7,8,9,10].map(n => {
                          const selected = answers[`answer_${globalIdx}`] === String(n);
                          return (
                            <button
                              key={n}
                              onClick={() => setAnswer(`answer_${globalIdx}`, String(n))}
                              style={{
                                width: '40px', height: '40px', borderRadius: '8px',
                                border: selected ? '2px solid #818CF8' : '1.5px solid #d1d5db',
                                background: selected ? '#818CF8' : 'white',
                                color: selected ? 'white' : '#374151',
                                fontWeight: selected ? 700 : 400,
                                fontSize: '0.9rem', cursor: 'pointer', transition: 'all .15s',
                              }}
                            >
                              {n}
                            </button>
                          );
                        })}
                      </div>
                      {/* Add comment button */}
                      <button
                        key={`comment-btn-${globalIdx}-${shakeKeys[globalIdx] || 0}`}
                        className={shakingComments.has(globalIdx) ? 'btn-shake' : ''}
                        onClick={() => toggleComment(globalIdx)}
                        title="Add a comment"
                        style={{
                          width: '40px', height: '40px', borderRadius: '8px', flexShrink: 0,
                          border: savedComments.has(globalIdx) ? '2px solid #818CF8' : openComments.has(globalIdx) ? '2px solid #818CF8' : '1.5px solid #d1d5db',
                          background: savedComments.has(globalIdx) ? '#818CF8' : openComments.has(globalIdx) ? '#F5F3FF' : 'white',
                          cursor: 'pointer', transition: 'all .15s',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                        }}
                      >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                          stroke={savedComments.has(globalIdx) ? 'white' : openComments.has(globalIdx) ? '#818CF8' : '#9CA3AF'}
                          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                        </svg>
                      </button>
                    </div>
                    {openComments.has(globalIdx) && (
                      <div style={{ marginTop: '10px', position: 'relative' }}>
                        <textarea
                          value={answers[`comment_${globalIdx}`] || ''}
                          onChange={e => setAnswer(`comment_${globalIdx}`, e.target.value)}
                          placeholder="Add a comment (optional)..."
                          rows={2}
                          style={{ ...styles.textInput, paddingRight: '44px', resize: 'vertical', fontFamily: 'inherit' }}
                        />
                        <button
                          onClick={() => saveComment(globalIdx)}
                          title="Save comment"
                          style={{
                            position: 'absolute', right: '8px', bottom: '8px',
                            width: '28px', height: '28px', borderRadius: '6px',
                            border: 'none', background: '#818CF8', cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12"/>
                          </svg>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {errorMsg && (
          <p style={{ color: '#EF4444', fontSize: '0.85rem', marginTop: '16px', textAlign: 'center' }}>{errorMsg}</p>
        )}

        {/* Navigation buttons */}
        <div style={{ marginTop: '28px', display: 'flex', gap: '10px' }}>
          {currentPage > 0 && (
            <button
              onClick={handleBack}
              style={{
                flex: '0 0 auto', padding: '14px 20px', borderRadius: '10px',
                background: 'white', color: '#374151', fontWeight: 600, fontSize: '0.95rem',
                border: '1.5px solid #D1D5DB', cursor: 'pointer', transition: 'all .2s',
              }}
            >
              ← Back
            </button>
          )}
          {isLastPage ? (
            <button
              onClick={handleSubmit}
              disabled={submitting}
              style={{
                flex: 1, padding: '14px', borderRadius: '10px',
                background: submitting ? '#9CA3AF' : '#818CF8',
                color: 'white', fontWeight: 700, fontSize: '0.95rem',
                border: 'none', cursor: submitting ? 'not-allowed' : 'pointer', transition: 'background .2s',
              }}
            >
              {submitting ? 'Submitting...' : '→  Submit answers'}
            </button>
          ) : (
            <button
              onClick={handleNext}
              style={{
                flex: 1, padding: '14px', borderRadius: '10px',
                background: '#111827', color: 'white', fontWeight: 700, fontSize: '0.95rem',
                border: 'none', cursor: 'pointer', transition: 'background .2s',
              }}
            >
              Next &nbsp;→
            </button>
          )}
        </div>
      </div>

      {/* Confirmation modal */}
      {showConfirmModal && (
        <div
          onClick={() => setShowConfirmModal(false)}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.5)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 1000, padding: '24px',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: 'white', borderRadius: '16px', padding: '32px 28px',
              maxWidth: '400px', width: '100%',
              boxShadow: '0 20px 60px rgba(0,0,0,0.18)',
            }}
          >
            <div style={{ textAlign: 'center', marginBottom: '8px', fontSize: '2rem' }}>📋</div>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#111827', textAlign: 'center', margin: '0 0 10px' }}>
              Submit your answers?
            </h2>
            <p style={{ color: '#6B7280', fontSize: '0.88rem', textAlign: 'center', lineHeight: 1.6, margin: '0 0 24px' }}>
              You've answered all {survey?.questions.length} questions. Once submitted, you won't be able to edit your responses.
            </p>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={() => setShowConfirmModal(false)}
                style={{
                  flex: 1, padding: '12px', borderRadius: '9px',
                  background: 'white', color: '#374151', fontWeight: 600, fontSize: '0.9rem',
                  border: '1.5px solid #D1D5DB', cursor: 'pointer',
                }}
              >
                Not yet
              </button>
              <button
                onClick={handleConfirmSubmit}
                style={{
                  flex: 1, padding: '12px', borderRadius: '9px',
                  background: '#818CF8', color: 'white', fontWeight: 700, fontSize: '0.9rem',
                  border: 'none', cursor: 'pointer',
                }}
              >
                Submit answers →
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    backgroundColor: '#eeecfb',
    backgroundImage: 'radial-gradient(#4F46E5 0.5px, #eeecfb 0.5px)',
    backgroundSize: '10px 10px',
    backgroundAttachment: 'fixed',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px 16px',
  },
  card: {
    background: 'white',
    borderRadius: '16px',
    padding: '40px 36px',
    boxShadow: '0 4px 24px rgba(0,0,0,0.07)',
    width: '100%',
    maxWidth: '480px',
  },
  logo: {
    textAlign: 'center',
    display: 'block',
    background: '#111827',
    color: '#818CF8',
    fontWeight: 700,
    fontSize: '1.1rem',
    borderRadius: '10px',
    padding: '8px 16px',
    width: 'fit-content',
    margin: '0 auto 28px',
    letterSpacing: '-0.3px',
  },
  stateIcon: {
    fontSize: '3rem',
    textAlign: 'center',
    marginBottom: '12px',
  },
  stateTitle: {
    fontSize: '1.2rem',
    fontWeight: 700,
    color: '#111827',
    textAlign: 'center',
    marginBottom: '8px',
  },
  stateText: {
    color: '#6B7280',
    fontSize: '0.9rem',
    textAlign: 'center',
    lineHeight: 1.6,
  },
  questionCard: {
    background: '#f9fafb',
    border: '1px solid #e5e7eb',
    borderRadius: '10px',
    padding: '16px',
  },
  radioLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    cursor: 'pointer',
    padding: '6px 8px',
    borderRadius: '6px',
  },
  textInput: {
    width: '100%',
    padding: '8px 12px',
    borderRadius: '7px',
    border: '1.5px solid #d1d5db',
    fontSize: '0.9rem',
    color: '#111827',
    outline: 'none',
    boxSizing: 'border-box',
  },
};

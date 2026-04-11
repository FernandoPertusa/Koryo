'use client';
import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

type Question = {
  text: string;
  type?: string;
  options?: string[];
};

type Survey = {
  id: number;
  title: string;
  questions: Question[];
  survey_type: string;
};

export default function PublicSurveyPage() {
  const { token } = useParams<{ token: string }>();
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [deadline, setDeadline] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'submitted' | 'already_submitted' | 'closed' | 'invalid' | 'error'>('loading');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!token) return;
    fetch(`${API_URL}/api/survey/token/${token}`)
      .then(async res => {
        if (res.status === 410) {
          const data = await res.json();
          setStatus(data.error === 'Already submitted' ? 'already_submitted' : 'closed');
          return;
        }
        if (!res.ok) {
          setStatus('invalid');
          return;
        }
        const data = await res.json();
        setSurvey(data.survey);
        setDeadline(data.deadline);
        setStatus('ready');
      })
      .catch(() => setStatus('error'));
  }, [token]);

  const setAnswer = (key: string, value: string) => {
    setAnswers(prev => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async () => {
    if (!survey) return;

    // Validate all questions answered
    const missing = survey.questions.findIndex((_, i) => !answers[`answer_${i}`]);
    if (missing !== -1) {
      setErrorMsg(`Please answer question ${missing + 1}.`);
      return;
    }
    setErrorMsg('');
    setSubmitting(true);

    try {
      const res = await fetch(`${API_URL}/api/survey/token/${token}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
      if (res.status === 410) {
        setStatus('already_submitted');
        return;
      }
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

  if (status === 'loading') {
    return (
      <div style={styles.page}>
        <div style={styles.card}>
          <div style={styles.logo}>koryo</div>
          <p style={{ color: '#6B7280', textAlign: 'center' }}>Loading survey...</p>
        </div>
      </div>
    );
  }

  if (status === 'invalid' || status === 'error') {
    return (
      <div style={styles.page}>
        <div style={styles.card}>
          <div style={styles.logo}>koryo</div>
          <div style={styles.stateIcon}>🔗</div>
          <h2 style={styles.stateTitle}>Invalid link</h2>
          <p style={styles.stateText}>This survey link is not valid. Please check the email you received and try again.</p>
        </div>
      </div>
    );
  }

  if (status === 'already_submitted') {
    return (
      <div style={styles.page}>
        <div style={styles.card}>
          <div style={styles.logo}>koryo</div>
          <div style={styles.stateIcon}>✅</div>
          <h2 style={styles.stateTitle}>Already responded</h2>
          <p style={styles.stateText}>You have already submitted your answers for this survey. Thank you for your feedback!</p>
        </div>
      </div>
    );
  }

  if (status === 'closed') {
    return (
      <div style={styles.page}>
        <div style={styles.card}>
          <div style={styles.logo}>koryo</div>
          <div style={styles.stateIcon}>🔒</div>
          <h2 style={styles.stateTitle}>Survey closed</h2>
          <p style={styles.stateText}>The deadline for this survey has passed. Thank you for your interest.</p>
        </div>
      </div>
    );
  }

  if (status === 'submitted') {
    return (
      <div style={styles.page}>
        <div style={styles.card}>
          <div style={styles.logo}>koryo</div>
          <div style={styles.stateIcon}>🎉</div>
          <h2 style={styles.stateTitle}>Thank you!</h2>
          <p style={styles.stateText}>Your answers have been recorded. Your feedback makes a difference.</p>
        </div>
      </div>
    );
  }

  if (!survey) return null;

  const isPoll = survey.survey_type === 'polls';

  return (
    <div style={styles.page}>
      <div style={{ ...styles.card, maxWidth: '620px' }}>
        <div style={styles.logo}>koryo</div>

        <h1 style={{ fontSize: '1.3rem', fontWeight: 700, color: '#111827', marginBottom: '6px', textAlign: 'center' }}>
          {survey.title}
        </h1>

        {deadline && (
          <p style={{ textAlign: 'center', fontSize: '0.8rem', color: '#6B7280', marginBottom: '28px' }}>
            Deadline: {new Date(deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </p>
        )}
        {!deadline && <div style={{ marginBottom: '28px' }} />}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {survey.questions.map((q, i) => (
            <div key={i} style={styles.questionCard}>
              <p style={{ fontWeight: 600, color: '#111827', marginBottom: '12px', fontSize: '0.95rem' }}>
                {i + 1}. {q.text}
              </p>

              {isPoll && q.type === 'predefined' && q.options && q.options.length > 0 ? (
                // Poll with predefined options — radio buttons
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {q.options.map(opt => (
                    <label key={opt} style={styles.radioLabel}>
                      <input
                        type="radio"
                        name={`answer_${i}`}
                        value={opt}
                        checked={answers[`answer_${i}`] === opt}
                        onChange={() => setAnswer(`answer_${i}`, opt)}
                        style={{ accentColor: '#4F46E5' }}
                      />
                      <span style={{ fontSize: '0.9rem', color: '#374151' }}>{opt}</span>
                    </label>
                  ))}
                </div>
              ) : isPoll ? (
                // Poll with free-text answer
                <input
                  type="text"
                  value={answers[`answer_${i}`] || ''}
                  onChange={e => setAnswer(`answer_${i}`, e.target.value)}
                  placeholder="Your answer..."
                  style={styles.textInput}
                />
              ) : (
                // Engagement survey — 1–10 scale
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {[1,2,3,4,5,6,7,8,9,10].map(n => {
                    const selected = answers[`answer_${i}`] === String(n);
                    return (
                      <button
                        key={n}
                        onClick={() => setAnswer(`answer_${i}`, String(n))}
                        style={{
                          width: '40px',
                          height: '40px',
                          borderRadius: '8px',
                          border: selected ? '2px solid #4F46E5' : '1.5px solid #d1d5db',
                          background: selected ? '#4F46E5' : 'white',
                          color: selected ? 'white' : '#374151',
                          fontWeight: selected ? 700 : 400,
                          fontSize: '0.9rem',
                          cursor: 'pointer',
                          transition: 'all .15s',
                        }}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>

        {errorMsg && (
          <p style={{ color: '#EF4444', fontSize: '0.85rem', marginTop: '16px', textAlign: 'center' }}>{errorMsg}</p>
        )}

        <button
          onClick={handleSubmit}
          disabled={submitting}
          style={{
            marginTop: '28px',
            width: '100%',
            padding: '14px',
            borderRadius: '10px',
            background: submitting ? '#9CA3AF' : '#4F46E5',
            color: 'white',
            fontWeight: 700,
            fontSize: '0.95rem',
            border: 'none',
            cursor: submitting ? 'not-allowed' : 'pointer',
            transition: 'background .2s',
          }}
        >
          {submitting ? 'Submitting...' : '📩 Submit answers'}
        </button>

        <p style={{ color: '#9CA3AF', fontSize: '0.72rem', textAlign: 'center', marginTop: '16px' }}>
          Your responses are confidential. This link can only be used once.
        </p>
      </div>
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
    padding: '40px 32px',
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

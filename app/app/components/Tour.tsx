'use client';
import { useState, useEffect, useCallback, useMemo, useRef, useLayoutEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '../context/AuthContext';
import api from '../lib/api';

type Step = {
  id: string;
  // Every element matching the selector is highlighted together (their bounding box).
  selector: string;
  title: string;
  body: string;
  roles: string[];
  section?: string;
  route?: string;
  // Sent to the page as a `koryo-tour` event so it can open the UI the step talks about.
  action?: string;
};

const ADMIN = ['hr_admin'];
const CREATORS = ['hr_admin', 'polls_creator'];

// Steps in order: home → users → surveys → results → settings
const BASIC_STEPS: Step[] = [
  {
    id: 'home',
    selector: '#tour-logo',
    title: 'Welcome to Koryo',
    body: 'Your employee experience platform. Navigate between sections using the sidebar on the left.',
    roles: ['hr_admin', 'polls_creator', 'end_user'],
  },
  {
    id: 'users',
    selector: '[data-tour="users"]',
    title: 'Users',
    body: 'Sync your team from Slack, manage access levels and organise members into groups for targeted surveys.',
    roles: ADMIN,
  },
  {
    id: 'surveys',
    selector: '[data-tour="surveys"]',
    title: 'Surveys',
    body: 'Create pulse surveys from a validated question bank and send them to your team via Slack or email.',
    roles: CREATORS,
  },
  {
    id: 'results',
    selector: '[data-tour="results"]',
    title: 'Results',
    body: 'Explore analytics, track engagement trends and get AI-powered insights from your survey data.',
    roles: CREATORS,
  },
  {
    id: 'settings',
    selector: '[data-tour="settings"]',
    title: 'Settings',
    body: 'Manage your subscription plan and personalise the look and feel of Koryo.',
    roles: ['hr_admin', 'polls_creator', 'end_user'],
  },
];

// "Show me more": a walkthrough of each page, opening the relevant UI as it goes.
const MORE_STEPS: Step[] = [
  {
    id: 'users-import', section: 'Users', route: '/users', action: 'users:open-import',
    selector: '[data-tour="users-import"]',
    title: 'Import from Excel',
    body: 'Download the template, fill in your employees and upload it to add your whole team at once.',
    roles: ADMIN,
  },
  {
    id: 'users-create', section: 'Users', route: '/users', action: 'reset',
    selector: '[data-tour="users-create"]',
    title: 'Create a user',
    body: 'Add a single employee by hand: name, email, job role, start date and how they receive surveys.',
    roles: ADMIN,
  },
  {
    id: 'users-slack', section: 'Users', route: '/users', action: 'reset',
    selector: '[data-tour="users-slack"]',
    title: 'Connect Slack',
    body: 'Link a Slack workspace to sync its members and send surveys as Slack DMs. Without Slack, surveys go out by email.',
    roles: ADMIN,
  },
  {
    id: 'users-edit', section: 'Users', route: '/users', action: 'reset',
    selector: '[data-tour="users-edit"]',
    title: 'Edit an employee',
    body: 'Use the pencil to update an employee: start date, job role, access level and any custom field.',
    roles: ADMIN,
  },
  {
    id: 'users-add-field', section: 'Users', route: '/users', action: 'reset',
    selector: '[data-tour="users-add-field"]',
    title: 'Add your own fields',
    body: 'Create up to three custom fields, such as Department or Location, and fill them in for each employee.',
    roles: ADMIN,
  },
  {
    id: 'users-groups', section: 'Users', route: '/users', action: 'reset',
    selector: '[data-tour="users-groups"]',
    title: 'Groups',
    body: 'Group employees by team, office or anything else, then send a survey to a whole group in one click.',
    roles: ADMIN,
  },
  {
    id: 'surveys-tabs', section: 'Surveys', route: '/surveys', action: 'surveys:engagement',
    selector: '[data-tour="surveys-tabs"]',
    title: 'Engagement surveys and polls',
    body: 'Engagement surveys measure how your team feels, using a validated question bank. Polls are quick questions with your own answer options.',
    roles: ADMIN,
  },
  {
    id: 'surveys-new', section: 'Surveys', route: '/surveys', action: 'surveys:engagement',
    selector: '[data-tour="surveys-new"]',
    title: 'New survey',
    body: 'Every survey starts here. Next, a look at the form it opens.',
    roles: ADMIN,
  },
  {
    id: 'surveys-title', section: 'Surveys', route: '/surveys', action: 'surveys:new-survey',
    selector: '[data-tour="surveys-title"]',
    title: 'Name it',
    body: 'Give the survey a title your team will recognise, such as "Q1 pulse".',
    roles: ADMIN,
  },
  {
    id: 'surveys-bank', section: 'Surveys', route: '/surveys', action: 'surveys:new-survey',
    selector: '[data-tour="surveys-bank"]',
    title: 'Pick questions from the bank',
    body: 'Open a category and switch on the questions you want. Each one is tagged with what it measures, from Autonomy to Workload.',
    roles: ADMIN,
  },
  {
    id: 'surveys-custom', section: 'Surveys', route: '/surveys', action: 'surveys:new-survey',
    selector: '[data-tour="surveys-custom"]',
    title: 'Add your own questions',
    body: 'Need something specific? Write custom questions and they are added to the survey.',
    roles: ADMIN,
  },
  {
    id: 'surveys-save', section: 'Surveys', route: '/surveys', action: 'surveys:new-survey',
    selector: '[data-tour="surveys-save"]',
    title: 'Save as a draft',
    body: 'Saving adds the survey to your list as a draft. Nothing is sent yet.',
    roles: ADMIN,
  },
  {
    id: 'surveys-list', section: 'Surveys', route: '/surveys', action: 'surveys:engagement',
    selector: '[data-tour="surveys-list"]',
    title: 'Send, schedule and follow up',
    body: 'From the list, send a survey now or schedule it: pick people or whole groups, set a deadline and turn on reminders. Each survey keeps its send history.',
    roles: CREATORS,
  },
  {
    id: 'surveys-polls', section: 'Surveys', route: '/surveys', action: 'surveys:new-poll',
    selector: '[data-tour="surveys-poll-form"]',
    title: 'Polls',
    body: 'A poll asks one or more questions with predefined answers, such as "Where should the team offsite be?". It is sent the same way as a survey.',
    roles: CREATORS,
  },
  {
    id: 'results-list', section: 'Results', route: '/results', action: 'reset',
    selector: '[data-tour="results-list"]',
    title: 'Your results',
    body: 'Every survey you have sent appears here with its number of responses and overall score. Click one to open it.',
    roles: CREATORS,
  },
  {
    id: 'results-stats', section: 'Results', route: '/results', action: 'results:open-first',
    selector: '[data-tour="results-stats"]',
    title: 'Participation',
    body: 'How many people answered out of everyone surveyed, and the response rate.',
    roles: CREATORS,
  },
  {
    id: 'results-score', section: 'Results', route: '/results', action: 'results:open-first',
    selector: '[data-tour="results-score"]',
    title: 'Score and eNPS',
    body: 'The overall score from 0 to 10, shown once 5 people have answered. Switch to eNPS to see promoters, passives and detractors.',
    roles: ADMIN,
  },
  {
    id: 'results-actions', section: 'Results', route: '/results', action: 'results:open-first',
    selector: '[data-tour="results-actions"]',
    title: 'AI analysis and exports',
    body: 'Get an AI summary of strengths and risks, or export the results to CSV or PDF.',
    roles: ADMIN,
  },
  {
    id: 'results-breakdown', section: 'Results', route: '/results', action: 'results:open-first',
    selector: '[data-tour="results-breakdown"]',
    title: 'By category',
    body: 'Scores per category, lowest first, with each question and its comments, without names. Switch to the radar chart for the big picture.',
    roles: ADMIN,
  },
  {
    id: 'results-timeline', section: 'Results', route: '/results', action: 'reset',
    selector: '[data-tour="results-timeline"]',
    title: 'Score over time',
    body: 'Once you have sent two or more surveys, compare how scores evolve: overall, by category or by eNPS.',
    roles: ADMIN,
  },
];

const TOUR_EVENT = 'koryo-tour';
export const TOUR_RESTART_EVENT = 'koryo-tour-restart';
const sendTourAction = (action: string) => window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: action }));

// How long to wait for a step's element (pages load data first) before showing the step centred.
const FIND_TIMEOUT_MS = 4000;

type Rect = { top: number; left: number; width: number; height: number };
type Phase = 'hidden' | 'welcome' | 'tour';
type Mode = 'basic' | 'more';

function unionRect(els: Element[]): Rect | null {
  const rects = els.map(el => el.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
  if (rects.length === 0) return null;
  const top = Math.min(...rects.map(r => r.top));
  const left = Math.min(...rects.map(r => r.left));
  const bottom = Math.max(...rects.map(r => r.bottom));
  const right = Math.max(...rects.map(r => r.right));
  return { top, left, width: right - left, height: bottom - top };
}

const sameRect = (a: Rect | null, b: Rect | null) =>
  !!a && !!b && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;

export default function Tour() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>('hidden');
  const [mode, setMode] = useState<Mode>('basic');
  const [stepIdx, setStepIdx] = useState(0);
  // Where the current step's element is on screen; `missing` once it failed to show up in time
  const [tracked, setTracked] = useState<{ stepId: string; rect: Rect | null; missing: boolean } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [tooltipH, setTooltipH] = useState(200);

  const role = user?.app_role || '';
  const basicSteps = useMemo(() => BASIC_STEPS.filter(s => s.roles.includes(role)), [role]);
  const moreSteps = useMemo(() => MORE_STEPS.filter(s => s.roles.includes(role)), [role]);
  const steps = mode === 'basic' ? basicSteps : moreSteps;
  const step = phase === 'tour' ? steps[stepIdx] : undefined;
  const current = step && tracked?.stepId === step.id ? tracked : null;
  const targetRect = current?.rect ?? null;
  const missing = current?.missing ?? false;

  // Save completion and hide — used when explicitly finishing or skipping inside the tour
  const completeTour = useCallback(() => {
    setPhase('hidden');
    // Close whatever the walkthrough opened; the intro never opens anything
    if (mode === 'more') sendTourAction('reset');
    api.put('/api/preferences/tour_completed', { value: true }).catch(() => {});
  }, [mode]);

  // Check preference on mount, show welcome modal after short delay
  useEffect(() => {
    if (!user) return;
    const t = setTimeout(() => {
      api.get('/api/preferences/tour_completed')
        .then(res => {
          if (!res.data.value) setPhase('welcome');
        })
        .catch(() => {});
    }, 700);
    return () => clearTimeout(t);
  }, [user]);

  // "Take the tour again" from Settings
  useEffect(() => {
    const restart = () => { setMode('basic'); setStepIdx(0); setPhase('tour'); };
    window.addEventListener(TOUR_RESTART_EVENT, restart);
    return () => window.removeEventListener(TOUR_RESTART_EVENT, restart);
  }, []);

  // Go to the step's page, ask it to open the right UI, then follow the element until the step changes
  useEffect(() => {
    if (!step) return;
    if (step.route && pathname !== step.route) { router.push(step.route); return; }

    const started = Date.now();
    let scrolled = false;
    let last: Rect | null = null;
    let gaveUp = false;
    const scroller = document.getElementById('main-content');

    const track = () => {
      const els = Array.from(document.querySelectorAll(step.selector));
      const rect = unionRect(els);
      if (!rect) {
        // Pages render after their data loads, so keep nudging them until the element appears
        // (but only until the step falls back to the centred card)
        if (step.action && Date.now() - started <= FIND_TIMEOUT_MS) sendTourAction(step.action);
        if (!gaveUp && Date.now() - started > FIND_TIMEOUT_MS) {
          gaveUp = true;
          setTracked({ stepId: step.id, rect: null, missing: true });
        }
        return;
      }
      if (!scrolled) {
        scrolled = true;
        els[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      if (gaveUp || !sameRect(rect, last)) {
        gaveUp = false;
        last = rect;
        setTracked({ stepId: step.id, rect, missing: false });
      }
    };

    if (step.action) sendTourAction(step.action);
    const first = setTimeout(track, 0);
    const interval = setInterval(track, 150);
    scroller?.addEventListener('scroll', track);
    window.addEventListener('resize', track);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
      scroller?.removeEventListener('scroll', track);
      window.removeEventListener('resize', track);
    };
  }, [step, pathname, router]);

  // The card's height decides where it fits next to the element
  useLayoutEffect(() => {
    if (tooltipRef.current) setTooltipH(tooltipRef.current.offsetHeight);
  }, [step, targetRect, missing]);

  const startTour = () => { setMode('basic'); setStepIdx(0); setPhase('tour'); };
  // "Not now" → don't persist, will reappear next session
  const dismissWelcome = () => setPhase('hidden');
  const showMore = () => { setMode('more'); setStepIdx(0); };

  const next = () => {
    if (stepIdx < steps.length - 1) setStepIdx(i => i + 1);
    else completeTour();
  };
  const back = () => {
    if (stepIdx > 0) { setStepIdx(i => i - 1); return; }
    if (mode === 'more') { sendTourAction('reset'); setMode('basic'); setStepIdx(basicSteps.length - 1); }
  };

  if (phase === 'hidden') return null;

  /* ─── Welcome modal ─────────────────────────────────────────────────── */
  if (phase === 'welcome') {
    return (
      <div
        style={{
          position: 'fixed', inset: 0, zIndex: 300,
          background: 'rgba(0,0,0,0.55)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '16px',
        }}
      >
        <div
          style={{
            background: 'white', borderRadius: '20px',
            padding: '40px 36px 32px', maxWidth: '420px', width: '100%',
            boxShadow: '0 24px 64px rgba(0,0,0,0.22)',
            textAlign: 'center', position: 'relative',
          }}
        >
          {/* Dismiss × */}
          <button
            onClick={dismissWelcome}
            style={{
              position: 'absolute', top: '14px', right: '14px',
              background: 'none', border: 'none', cursor: 'pointer',
              color: '#9CA3AF', fontSize: '22px', lineHeight: 1, padding: '4px 6px',
              fontFamily: 'var(--font-sora), Arial, sans-serif',
            }}
          >×</button>

          {/* Koryo logo mark */}
          <div
            style={{
              width: '68px', height: '68px', borderRadius: '18px',
              background: 'rgba(129,140,248,0.1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 22px',
            }}
          >
            <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
              <polyline
                points="2,18 8,18 11,8 14,26 17,14 20,22 23,18 34,18"
                stroke="#818CF8" strokeWidth="2.5"
                strokeLinecap="round" strokeLinejoin="round"
              />
              <circle cx="34" cy="18" r="2" fill="#4F46E5" />
            </svg>
          </div>

          <h2 style={{ fontSize: '1.2rem', fontWeight: 700, color: '#111827', marginBottom: '10px', lineHeight: 1.3 }}>
            Looks like it&apos;s your first time here!
          </h2>
          <p style={{ fontSize: '0.875rem', color: '#6B7280', lineHeight: 1.65, marginBottom: '28px' }}>
            Take a 30-second tour to discover what Koryo can do for your team.
            You can skip at any time.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              onClick={startTour}
              style={{
                padding: '12px 24px', borderRadius: '10px', border: 'none',
                background: '#4F46E5', color: 'white',
                fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer',
                fontFamily: 'var(--font-sora), Arial, sans-serif',
                transition: 'opacity 0.15s',
              }}
              onMouseEnter={e => (e.currentTarget.style.opacity = '0.9')}
              onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
            >
              Show me around →
            </button>
            <button
              onClick={dismissWelcome}
              style={{
                padding: '10px', borderRadius: '10px', border: 'none',
                background: 'none', color: '#9CA3AF',
                fontSize: '0.85rem', cursor: 'pointer',
                fontFamily: 'var(--font-sora), Arial, sans-serif',
              }}
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ─── Tour steps ─────────────────────────────────────────────────────── */
  if (!step || (!targetRect && !missing)) return null;

  const TOOLTIP_W = 304;
  const GAP = 18;
  const MARGIN = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

  // Padding around the highlighted element
  const PAD = 6;
  const ht = targetRect && !missing
    ? { top: targetRect.top - PAD, left: targetRect.left - PAD, width: targetRect.width + PAD * 2, height: targetRect.height + PAD * 2 }
    : null;

  // Put the card on whichever side of the element has room: right, left, below, then above
  let side: 'right' | 'left' | 'bottom' | 'top' | 'center' = 'center';
  let tooltipTop = (vh - tooltipH) / 2;
  let tooltipLeft = (vw - TOOLTIP_W) / 2;
  let arrowOffset = 0;
  if (ht) {
    const cx = ht.left + ht.width / 2;
    const cy = ht.top + ht.height / 2;
    if (ht.left + ht.width + GAP + TOOLTIP_W <= vw - MARGIN) side = 'right';
    else if (ht.left - GAP - TOOLTIP_W >= MARGIN) side = 'left';
    else if (ht.top + ht.height + GAP + tooltipH <= vh - MARGIN) side = 'bottom';
    else side = 'top';

    if (side === 'right' || side === 'left') {
      tooltipLeft = side === 'right' ? ht.left + ht.width + GAP : ht.left - GAP - TOOLTIP_W;
      tooltipTop = clamp(cy - tooltipH / 2, MARGIN, vh - tooltipH - MARGIN);
      arrowOffset = clamp(cy - tooltipTop, 18, tooltipH - 18);
    } else {
      tooltipLeft = clamp(cx - TOOLTIP_W / 2, MARGIN, vw - TOOLTIP_W - MARGIN);
      tooltipTop = side === 'bottom'
        ? ht.top + ht.height + GAP
        : clamp(ht.top - GAP - tooltipH, MARGIN, vh - tooltipH - MARGIN);
      arrowOffset = clamp(cx - tooltipLeft, 18, TOOLTIP_W - 18);
    }
  }

  const arrowStyle: React.CSSProperties | null =
    side === 'right' ? { top: arrowOffset, left: '-9px', transform: 'translateY(-50%)', borderTop: '9px solid transparent', borderBottom: '9px solid transparent', borderRight: '9px solid white' }
    : side === 'left' ? { top: arrowOffset, right: '-9px', transform: 'translateY(-50%)', borderTop: '9px solid transparent', borderBottom: '9px solid transparent', borderLeft: '9px solid white' }
    : side === 'bottom' ? { left: arrowOffset, top: '-9px', transform: 'translateX(-50%)', borderLeft: '9px solid transparent', borderRight: '9px solid transparent', borderBottom: '9px solid white' }
    : side === 'top' ? { left: arrowOffset, bottom: '-9px', transform: 'translateX(-50%)', borderLeft: '9px solid transparent', borderRight: '9px solid transparent', borderTop: '9px solid white' }
    : null;

  const isLast = stepIdx === steps.length - 1;
  const offerMore = mode === 'basic' && isLast && moreSteps.length > 0;
  const mask = 'rgba(0,0,0,0.6)';
  const font = 'var(--font-sora), Arial, sans-serif';

  return (
    <>
      {ht ? (
        <>
          {/* ── 4-rect overlay (dark mask with cutout around target) ────────── */}
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, height: Math.max(0, ht.top), background: mask, zIndex: 200 }} />
          <div style={{ position: 'fixed', top: ht.top + ht.height, left: 0, right: 0, bottom: 0, background: mask, zIndex: 200 }} />
          <div style={{ position: 'fixed', top: ht.top, left: 0, width: Math.max(0, ht.left), height: ht.height, background: mask, zIndex: 200 }} />
          <div style={{ position: 'fixed', top: ht.top, left: ht.left + ht.width, right: 0, height: ht.height, background: mask, zIndex: 200 }} />

          {/* ── Highlight ring around the target ────────────────────────────── */}
          <div
            style={{
              position: 'fixed',
              top: ht.top, left: ht.left,
              width: ht.width, height: ht.height,
              border: '2px solid #818CF8',
              borderRadius: '11px',
              boxShadow: '0 0 0 4px rgba(129,140,248,0.22), 0 0 28px rgba(129,140,248,0.45)',
              zIndex: 201,
              pointerEvents: 'none',
            }}
          />
        </>
      ) : (
        // Element not on the page (e.g. a brand-new company with no results yet): explain it centred
        <div style={{ position: 'fixed', inset: 0, background: mask, zIndex: 200 }} />
      )}

      {/* ── Tooltip card ─────────────────────────────────────────────────── */}
      <div
        ref={tooltipRef}
        style={{
          position: 'fixed',
          top: tooltipTop,
          left: tooltipLeft,
          width: TOOLTIP_W,
          background: 'white',
          borderRadius: '14px',
          padding: '20px 20px 16px',
          boxShadow: '0 8px 40px rgba(0,0,0,0.18)',
          zIndex: 202,
        }}
      >
        {arrowStyle && (
          <div
            style={{
              position: 'absolute', width: 0, height: 0,
              filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.06))',
              ...arrowStyle,
            }}
          />
        )}

        {/* Progress + close */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 600, color: '#818CF8', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
            {step.section ? `${step.section} · ` : ''}{stepIdx + 1} / {steps.length}
          </span>
          <button
            onClick={completeTour}
            title="Skip tour"
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              color: '#9CA3AF', fontSize: '20px', lineHeight: 1, padding: '0 0 0 10px',
              fontFamily: font,
            }}
          >×</button>
        </div>

        {/* Progress bar */}
        <div style={{ height: '3px', background: '#F3F4F6', borderRadius: '99px', marginBottom: '14px', overflow: 'hidden' }}>
          <div
            style={{
              height: '100%',
              width: `${((stepIdx + 1) / steps.length) * 100}%`,
              background: 'linear-gradient(90deg, #818CF8, #4F46E5)',
              borderRadius: '99px',
              transition: 'width 0.35s ease',
            }}
          />
        </div>

        <h3 style={{ fontSize: '0.975rem', fontWeight: 700, color: '#111827', margin: '0 0 6px' }}>
          {step.title}
        </h3>
        <p style={{ fontSize: '0.825rem', color: '#6B7280', lineHeight: 1.6, margin: '0 0 18px' }}>
          {step.body}
        </p>

        {/* Navigation buttons */}
        <div style={{ display: 'flex', gap: '8px' }}>
          {(stepIdx > 0 || mode === 'more') && (
            <button
              onClick={back}
              style={{
                flex: '0 0 auto', padding: '8px 14px', borderRadius: '8px',
                border: '1.5px solid #E5E7EB', background: 'white',
                fontSize: '0.82rem', color: '#374151', cursor: 'pointer',
                fontFamily: font,
              }}
            >← Back</button>
          )}
          <button
            onClick={next}
            style={offerMore ? {
              flex: 1, padding: '8px 14px', borderRadius: '8px',
              border: '1.5px solid #E5E7EB', background: 'white', color: '#374151',
              fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
              fontFamily: font,
            } : {
              flex: 1, padding: '8px 14px', borderRadius: '8px',
              border: 'none', background: '#4F46E5', color: 'white',
              fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
              fontFamily: font,
              transition: 'opacity 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.opacity = '0.9')}
            onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
          >
            {isLast ? 'Finish tour ✓' : 'Next →'}
          </button>
        </div>
        {offerMore && (
          <button
            onClick={showMore}
            style={{
              width: '100%', marginTop: '8px', padding: '9px 14px', borderRadius: '8px',
              border: 'none', background: '#4F46E5', color: 'white',
              fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer',
              fontFamily: font,
              transition: 'opacity 0.15s',
            }}
            onMouseEnter={e => (e.currentTarget.style.opacity = '0.9')}
            onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
          >
            Show me more →
          </button>
        )}
      </div>
    </>
  );
}

// Lets a page react to the tour's `action` for the current step (open a menu, a form, a result).
export function useTourAction(handler: (action: string) => void) {
  const ref = useRef(handler);
  useEffect(() => { ref.current = handler; });
  useEffect(() => {
    const listener = (e: Event) => ref.current((e as CustomEvent<string>).detail);
    window.addEventListener(TOUR_EVENT, listener);
    return () => window.removeEventListener(TOUR_EVENT, listener);
  }, []);
}

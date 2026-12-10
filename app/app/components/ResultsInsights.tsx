'use client';
import type { AISummary } from '../lib/api';

// Shapes returned by GET /api/surveys/:id/insights (server/insights.js)
export type DriverInsight = {
  driver: string;
  category: string;
  avg: number;
  favorable: number;
  unfavorable: number;
  impact: number | null;
  impactLabel: 'high' | 'medium' | 'low' | null;
  change: number | null;
};

export type Insights = {
  respondents: number;
  lowSample: boolean;
  sentTo: number;
  responseRate: number | null;
  avg: number | null;
  favorable: number;
  enps: { score: number; promoters: number; passives: number; detractors: number; n: number } | null;
  impactAvailable: boolean;
  drivers: DriverInsight[];
  focus: DriverInsight[];
  strengths: DriverInsight[];
  changes: { driver: string; category: string; previous: number; current: number; delta: number }[];
  previous: { title: string; date: string | null; avg: number | null; enps: number | null; avgChange: number | null; enpsChange: number | null } | null;
  polarized: { driver: string; category: string; favorable: number; unfavorable: number }[];
  burnoutRisk: { highDemands: string[]; lowResources: string[] } | null;
  notes: string[];
};

const IMPACT_HELP = 'How strongly this area moves with how likely people are to recommend the company as a place to work. Higher impact means improving it is more likely to raise engagement.';

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

function ImpactBadge({ label }: { label: DriverInsight['impactLabel'] }) {
  if (!label) return null;
  const style = label === 'high'
    ? { background: '#EEF2FF', color: '#4338CA' }
    : label === 'medium'
      ? { background: '#F5F3FF', color: '#6D28D9' }
      : { background: '#F3F4F6', color: '#6B7280' };
  return (
    <span title={IMPACT_HELP} className="text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={{ ...style, cursor: 'help' }}>
      {label} impact
    </span>
  );
}

function Change({ value }: { value: number | null }) {
  if (value === null || value === 0) return null;
  return (
    <span className="text-xs font-semibold whitespace-nowrap" style={{ color: value > 0 ? '#059669' : '#DC2626' }} title="Change since the previous survey">
      {value > 0 ? '↑' : '↓'} {Math.abs(value)}
    </span>
  );
}

function DriverRow({ d, tone }: { d: DriverInsight; tone: 'focus' | 'strength' }) {
  const share = tone === 'focus' ? `${d.unfavorable}% unfavorable` : `${d.favorable}% favorable`;
  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-800 truncate">{d.driver}</p>
        <p className="text-xs text-gray-400 truncate">{d.category} · {share}</p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Change value={d.change} />
        <ImpactBadge label={d.impactLabel} />
        <span className="text-sm font-bold tabular-nums" style={{ color: d.avg >= 8 ? '#059669' : d.avg >= 5 ? '#B45309' : '#DC2626' }}>{d.avg.toFixed(1)}</span>
      </div>
    </li>
  );
}

// "overall 7.3 → 6.7 (-0.6), eNPS 0 → -33. Biggest moves: …"
function sinceText(insights: Insights) {
  const p = insights.previous;
  if (!p) return '';
  const totals: string[] = [];
  if (p.avgChange !== null) totals.push(`overall ${p.avg} → ${insights.avg} (${signed(p.avgChange)})`);
  if (p.enpsChange !== null && insights.enps) totals.push(`eNPS ${signed(p.enps ?? 0)} → ${signed(insights.enps.score)}`);
  const compared = insights.drivers.some(d => d.change !== null);
  const moves = insights.changes.length
    ? `Biggest moves: ${insights.changes.slice(0, 3).map(c => `${c.driver} ${c.previous} → ${c.current}`).join(', ')}.`
    : compared ? 'No area moved by half a point or more.' : 'The two surveys have no areas in common to compare.';
  return [totals.length ? `${totals.join(', ')}.` : '', moves].filter(Boolean).join(' ');
}

// Computed instantly from the answers: where to act first, what to protect, what changed
export function InsightsPanel({ insights }: { insights: Insights }) {
  const { focus, strengths, notes, burnoutRisk, polarized, previous } = insights;
  const hasContent = focus.length || strengths.length || notes.length || burnoutRisk || polarized.length || previous;
  if (!hasContent) return null;

  return (
    <div className="bg-white rounded-xl border p-5 mb-5" data-tour="results-insights">
      <div className="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
        <p className="text-sm font-semibold text-gray-800">Key insights</p>
        <p className="text-xs text-gray-400">
          {insights.impactAvailable ? 'Ranked by score and impact on engagement' : 'Ranked by score'}
        </p>
      </div>

      {notes.map(note => (
        <p key={note} className="text-xs rounded-lg px-3 py-2 mb-2" style={{ background: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A' }}>{note}</p>
      ))}

      {burnoutRisk && (
        <div className="rounded-lg px-3 py-2.5 mb-3" style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}>
          <p className="text-sm font-semibold" style={{ color: '#B91C1C' }}>Burnout risk</p>
          <p className="text-xs mt-0.5" style={{ color: '#7F1D1D' }}>
            High demands ({burnoutRisk.highDemands.join(', ')}) combined with low support ({burnoutRisk.lowResources.join(', ')}).
            Support from managers and peers is what keeps heavy workloads from turning into exhaustion.
          </p>
        </div>
      )}

      <div className="grid gap-x-8 gap-y-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        {focus.length > 0 && (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: '#DC2626' }}>Focus first</p>
            <ul className="divide-y divide-gray-100">{focus.map(d => <DriverRow key={d.driver} d={d} tone="focus" />)}</ul>
          </div>
        )}
        {strengths.length > 0 && (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: '#059669' }}>Strengths to protect</p>
            <ul className="divide-y divide-gray-100">{strengths.map(d => <DriverRow key={d.driver} d={d} tone="strength" />)}</ul>
          </div>
        )}
      </div>

      {polarized.length > 0 && (
        <p className="text-xs text-gray-600 mt-3">
          <span className="font-semibold text-gray-800">Split opinions: </span>
          {polarized.map(p => `${p.driver} (${p.favorable}% favorable vs ${p.unfavorable}% unfavorable)`).join('; ')}.
          {' '}Experiences differ a lot between people here, so look at it team by team.
        </p>
      )}

      {previous && (
        <div className="mt-3 pt-3 border-t border-gray-100">
          <p className="text-xs text-gray-500">
            <span className="font-semibold text-gray-800">Since “{previous.title}”: </span>
            {sinceText(insights)}
          </p>
        </div>
      )}
    </div>
  );
}

// Exact computed figures shown next to the AI text, so the model never has to quote numbers
function AreaFacts({ d, tone }: { d?: DriverInsight; tone: 'focus' | 'strength' }) {
  if (!d) return null;
  return (
    <span className="flex items-center gap-2 shrink-0">
      <Change value={d.change} />
      <ImpactBadge label={d.impactLabel} />
      <span className="text-xs text-gray-400 whitespace-nowrap">{tone === 'focus' ? `${d.unfavorable}% unfavorable` : `${d.favorable}% favorable`}</span>
      <span className="text-sm font-bold tabular-nums" style={{ color: d.avg >= 8 ? '#059669' : d.avg >= 5 ? '#B45309' : '#DC2626' }}>{d.avg.toFixed(1)}</span>
    </span>
  );
}

// The AI-written summary, shown piece by piece while it streams
export function AISummaryCard({ summary, writing, focusCount, drivers = [], lowSample = false }: { summary: AISummary; writing: boolean; focusCount: number; drivers?: DriverInsight[]; lowSample?: boolean }) {
  const pending = writing ? Math.max(0, focusCount - summary.focus.length) : 0;
  const factsFor = (area: string) => drivers.find(d => d.driver === area);
  return (
    <div className="mb-5 bg-indigo-50 border border-indigo-100 rounded-lg p-4">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-xs font-semibold text-indigo-400 uppercase tracking-wide">✦ AI summary</p>
        {lowSample && (
          <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: '#FEF3C7', color: '#92400E' }} title="Fewer than 5 responses: treat this summary as indicative">
            Indicative
          </span>
        )}
      </div>
      {summary.headline
        ? <p className="text-sm font-semibold text-gray-800 mb-3">{summary.headline}</p>
        : writing && <div className="h-4 rounded bg-indigo-100 animate-pulse mb-3" style={{ width: '70%' }} />}

      <div className="space-y-2">
        {summary.focus.map(f => (
          <div key={f.area} className="bg-white rounded-lg border border-indigo-100 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-sm font-semibold text-gray-800">{f.area}</p>
              <AreaFacts d={factsFor(f.area)} tone="focus" />
            </div>
            {f.why && <p className="text-sm text-gray-600 mt-0.5">{f.why}</p>}
            {f.action && <p className="text-sm mt-1.5" style={{ color: '#4338CA' }}><span className="font-semibold">Next step: </span>{f.action}</p>}
          </div>
        ))}
        {Array.from({ length: pending }).map((_, i) => (
          <div key={`pending-${i}`} className="bg-white rounded-lg border border-indigo-100 px-3 py-3">
            <div className="h-3 rounded bg-indigo-100 animate-pulse mb-2" style={{ width: '30%' }} />
            <div className="h-3 rounded bg-gray-100 animate-pulse" style={{ width: '85%' }} />
          </div>
        ))}
      </div>

      {summary.strength && (
        <div className="mt-3 flex items-start justify-between gap-3 flex-wrap">
          <p className="text-sm text-gray-600 min-w-0 flex-1">
            <span className="font-semibold" style={{ color: '#059669' }}>Protect {summary.strength.area}: </span>{summary.strength.why}
          </p>
          <AreaFacts d={factsFor(summary.strength.area)} tone="strength" />
        </div>
      )}
    </div>
  );
}

// Turns raw survey answers into the facts HR needs: eNPS, favorability, which areas to focus on
// (Workday Peakon-style "priority = score gap × impact on engagement"), changes since the last
// survey, split opinions, burnout risk (job demands-resources model) and comments with sentiment.
// Everything here is plain arithmetic, so it is instant and exact; the AI only narrates it.

const NPS_MARKER = 'recommend this company as a place to work';
// Outcome questions: what engagement *is* (recommend / stay), as opposed to what drives it
const OUTCOME_SUBS = new Set(['Engagement', 'Loyalty']);
// Job demands-resources model: demands drain energy (burnout), resources drive engagement.
// Items are worded positively ("My workload is manageable"), so a low score means a high demand.
const DEMAND_SUBS = new Set(['Workload', 'Role-related stress', 'Balance']);
const RESOURCE_SUBS = new Set(['Management Support', 'Caring', 'Autonomy', 'Openness', 'Recognition', 'Peer Relationships', 'Social Wellbeing']);

// Results are only shown once this many people have answered, so an answer can't be traced to its
// author in a small group. Fixed on purpose: employees are told this number before they answer.
const MIN_RESPONSES = 5;
const MIN_IMPACT_RESPONSES = 10; // below this a correlation is noise
const MIN_IMPACT_WEIGHT = 0.2;
const LOW_SAMPLE = 5;
const LOW_PARTICIPATION = 30; // %
const CHANGE_THRESHOLD = 0.5; // points on the 1-10 scale
const ENPS_CHANGE_THRESHOLD = 10;
const LOW_SCORE = 6;
const TARGET_SCORE = 7; // where "favorable" starts

const round1 = n => Math.round(n * 10) / 10;
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (count, total) => (total ? Math.round((count / total) * 100) : 0);

function scoreOf(answers, index) {
  const n = Number(answers?.[`answer_${index}`]);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? n : null;
}

// 1-3 unfavorable, 4-6 neutral, 7-10 favorable (Peakon's buckets on Koryo's 1-10 scale)
function bucket(score) {
  if (score >= 7) return 'favorable';
  if (score <= 3) return 'unfavorable';
  return 'neutral';
}

function pearson(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

function impactLabel(r) {
  if (r === null) return null;
  if (r >= 0.5) return 'high';
  if (r >= 0.3) return 'medium';
  return 'low';
}

const isNpsQuestion = q => (q?.text || '').toLowerCase().includes(NPS_MARKER);
const isOutcome = q => isNpsQuestion(q) || (q?.category === 'Engagement' && OUTCOME_SUBS.has(q?.sub));

// Same rounding as the Results page so both show the same number
function computeEnps(responses, index) {
  const scores = responses.map(r => scoreOf(r.answers, index)).filter(s => s !== null);
  if (!scores.length) return null;
  const promoters = scores.filter(s => s >= 9).length;
  const detractors = scores.filter(s => s <= 6).length;
  const passives = scores.length - promoters - detractors;
  return {
    score: pct(promoters, scores.length) - pct(detractors, scores.length),
    promoters: pct(promoters, scores.length),
    passives: pct(passives, scores.length),
    detractors: pct(detractors, scores.length),
    n: scores.length,
  };
}

// Per-driver figures (a driver = one subcategory) plus overall average and eNPS
function summarize(questions, responses) {
  const groups = new Map();
  const allScores = [];
  questions.forEach((q, index) => {
    if (!q || q.type === 'predefined') return; // multiple-choice (polls), not a 1-10 score
    const scores = responses.map(r => scoreOf(r.answers, index)).filter(s => s !== null);
    allScores.push(...scores);
    if (isOutcome(q)) return;
    const category = q.category || 'Other';
    const sub = q.sub || 'Other';
    const key = `${category}::${sub}`;
    if (!groups.has(key)) groups.set(key, { key, category, sub, indices: [] });
    groups.get(key).indices.push(index);
  });

  const drivers = [...groups.values()].map(g => {
    const scores = responses.flatMap(r => g.indices.map(i => scoreOf(r.answers, i)).filter(s => s !== null));
    if (!scores.length) return null;
    const counts = { favorable: 0, neutral: 0, unfavorable: 0 };
    scores.forEach(s => { counts[bucket(s)]++; });
    // Per person (their average on this area), so split opinions count people, not answers
    const people = responses.map(r => mean(g.indices.map(i => scoreOf(r.answers, i)).filter(s => s !== null))).filter(m => m !== null);
    return {
      key: g.key,
      category: g.category,
      sub: g.sub,
      driver: g.sub,
      questionIndices: g.indices,
      avg: round1(mean(scores)),
      favorable: pct(counts.favorable, scores.length),
      neutral: pct(counts.neutral, scores.length),
      unfavorable: pct(counts.unfavorable, scores.length),
      answers: scores.length,
      people: people.length,
      peopleFavorable: pct(people.filter(m => m >= 7).length, people.length),
      peopleUnfavorable: pct(people.filter(m => m <= 3).length, people.length),
    };
  }).filter(Boolean);

  // The same subcategory name can exist in two categories (e.g. "Custom"): make labels unique,
  // since the AI schema, the UI and comments all refer to areas by label
  const nameCount = drivers.reduce((m, d) => m.set(d.sub, (m.get(d.sub) || 0) + 1), new Map());
  drivers.forEach(d => { if (nameCount.get(d.sub) > 1) d.driver = `${d.sub} (${d.category})`; });

  const npsIndex = questions.findIndex(isNpsQuestion);
  return {
    drivers,
    avg: allScores.length ? round1(mean(allScores)) : null,
    favorable: pct(allScores.filter(s => s >= 7).length, allScores.length),
    enps: npsIndex >= 0 ? computeEnps(responses, npsIndex) : null,
  };
}

// How strongly each driver moves with engagement across respondents (Pearson r)
function driverImpact(questions, responses, drivers) {
  if (!drivers.length) return { available: false, reason: 'no-drivers' };
  const outcomeIdx = questions.map((q, i) => (isOutcome(q) ? i : -1)).filter(i => i >= 0);
  if (!outcomeIdx.length) return { available: false, reason: 'no-outcome' };
  const outcomeOf = r => mean(outcomeIdx.map(i => scoreOf(r.answers, i)).filter(s => s !== null));
  const impacts = {};
  let enough = false;
  for (const d of drivers) {
    const xs = [], ys = [];
    for (const r of responses) {
      const x = mean(d.questionIndices.map(i => scoreOf(r.answers, i)).filter(s => s !== null));
      const y = outcomeOf(r);
      if (x !== null && y !== null) { xs.push(x); ys.push(y); }
    }
    if (xs.length >= MIN_IMPACT_RESPONSES) {
      enough = true;
      const r = pearson(xs, ys);
      impacts[d.key] = r === null ? null : Math.round(r * 100) / 100;
    }
  }
  return enough ? { available: true, impacts } : { available: false, reason: 'too-few-responses' };
}

// Comments carry the score the same person gave that question, which is a more reliable
// sentiment signal than guessing from the words (Peakon does the same).
function commentsWithSentiment(questions, responses, comments, labelByKey) {
  const byUser = new Map(responses.filter(r => r.user_id).map(r => [r.user_id, r]));
  return comments
    .filter(c => c && c.text && String(c.text).trim())
    .map(c => {
      const q = questions[c.questionIndex];
      if (!q) return null;
      const response = c.answers ? { answers: c.answers } : byUser.get(c.userId);
      const score = response ? scoreOf(response.answers, c.questionIndex) : null;
      const sentiment = score === null ? 'unknown' : score >= 7 ? 'positive' : score <= 3 ? 'negative' : 'mixed';
      const category = q.category || 'Other';
      const sub = q.sub || 'Other';
      return { questionIndex: c.questionIndex, driver: labelByKey.get(`${category}::${sub}`) || sub, category, text: String(c.text).trim(), score, sentiment };
    })
    .filter(Boolean);
}

function computeInsights({ questions = [], responses = [], comments = [], sentTo = 0, previous = null }) {
  const respondents = responses.length;
  const current = summarize(questions, responses);
  const impact = driverImpact(questions, responses, current.drivers);

  // Priority = gap × how much the area moves engagement. Peakon measures the gap against an
  // external benchmark; without one, the gap is to whichever is higher of the survey's own
  // average and the favorable line (7), so a single weak area still shows up.
  // The weight has a floor so a very low score still surfaces when its correlation is noisy.
  const baseline = mean(current.drivers.map(d => d.avg));
  const target = baseline === null ? TARGET_SCORE : Math.max(baseline, TARGET_SCORE);
  const drivers = current.drivers.map(d => {
    const r = impact.available ? impact.impacts[d.key] ?? null : null;
    const gap = target - d.avg;
    const weight = !impact.available ? 1 : r === null ? MIN_IMPACT_WEIGHT : Math.max(r, MIN_IMPACT_WEIGHT);
    return { ...d, impact: r, impactLabel: impactLabel(r), gap: round1(gap), priority: Math.round(gap * weight * 100) / 100 };
  });

  // Changes since the previous survey, matched by category + subcategory
  let changes = [];
  let previousSummary = null;
  if (previous && previous.responses?.length) {
    const prev = summarize(previous.questions || [], previous.responses);
    const prevByKey = new Map(prev.drivers.map(d => [d.key, d]));
    drivers.forEach(d => {
      const p = prevByKey.get(d.key);
      d.change = p ? round1(d.avg - p.avg) : null;
    });
    changes = drivers
      .filter(d => d.change !== null && Math.abs(d.change) >= CHANGE_THRESHOLD)
      .map(d => ({ driver: d.driver, category: d.category, previous: round1(d.avg - d.change), current: d.avg, delta: d.change }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    previousSummary = {
      title: previous.title,
      date: previous.date || null,
      avg: prev.avg,
      enps: prev.enps ? prev.enps.score : null,
      avgChange: prev.avg !== null && current.avg !== null ? round1(current.avg - prev.avg) : null,
      enpsChange: prev.enps && current.enps ? current.enps.score - prev.enps.score : null,
    };
  } else {
    drivers.forEach(d => { d.change = null; });
  }

  const byPriority = [...drivers].sort((a, b) => b.priority - a.priority);
  const focus = byPriority.filter(d => d.gap > 0 && (d.avg < 7.5 || d.favorable < 70)).slice(0, 3);
  const strengths = [...drivers]
    .filter(d => d.avg >= baseline && d.avg >= TARGET_SCORE && d.favorable >= 60)
    .sort((a, b) => a.priority - b.priority)
    .slice(0, 2);

  const polarized = drivers
    .filter(d => d.people >= 4 && d.peopleFavorable >= 25 && d.peopleUnfavorable >= 25)
    .map(d => ({ driver: d.driver, category: d.category, favorable: d.peopleFavorable, unfavorable: d.peopleUnfavorable }));

  const highDemands = drivers.filter(d => DEMAND_SUBS.has(d.sub) && d.avg < LOW_SCORE).map(d => d.driver);
  const lowResources = drivers.filter(d => RESOURCE_SUBS.has(d.sub) && d.avg < LOW_SCORE).map(d => d.driver);
  const burnoutRisk = highDemands.length && lowResources.length ? { highDemands, lowResources } : null;

  const responseRate = sentTo ? pct(respondents, sentTo) : null;
  const notes = [];
  if (respondents > 0 && respondents < LOW_SAMPLE) {
    notes.push(`Only ${respondents} response${respondents === 1 ? '' : 's'}: treat these results as indicative.`);
  }
  if (responseRate !== null && responseRate < LOW_PARTICIPATION && sentTo >= LOW_SAMPLE) {
    notes.push(`Low participation (${responseRate}%): results may not represent the whole team.`);
  }
  if (!impact.available && respondents > 0) {
    const reasons = {
      'no-drivers': 'Add questions about specific areas (such as workload or recognition) to see what drives this score.',
      'no-outcome': 'Add the question "How likely is it that you would recommend this company as a place to work?" to see which areas drive engagement.',
      'too-few-responses': `Impact on engagement needs at least ${MIN_IMPACT_RESPONSES} responses, so focus areas are ranked by score only.`,
    };
    notes.push(reasons[impact.reason]);
  }

  const strip = d => ({
    driver: d.driver, category: d.category, avg: d.avg, favorable: d.favorable, unfavorable: d.unfavorable,
    impact: d.impact, impactLabel: d.impactLabel, change: d.change,
  });

  return {
    respondents,
    lowSample: respondents > 0 && respondents < LOW_SAMPLE,
    sentTo,
    responseRate,
    avg: current.avg,
    favorable: current.favorable,
    enps: current.enps,
    impactAvailable: impact.available,
    drivers: drivers.map(strip),
    focus: focus.map(strip),
    strengths: strengths.map(strip),
    changes,
    previous: previousSummary,
    polarized,
    burnoutRisk,
    notes,
    comments: commentsWithSentiment(questions, responses, comments, new Map(drivers.map(d => [d.key, d.driver]))),
  };
}

// Changes between two consecutive surveys, in the shape the Results page's trend card expects
function trendAlerts(latest, previous) {
  const alerts = [];
  const severity = (delta, threshold) => (delta > 0 ? 'positive' : delta <= -2 * threshold ? 'high' : 'medium');
  if (previous.avgChange !== null && Math.abs(previous.avgChange) >= CHANGE_THRESHOLD) {
    alerts.push({ category: 'Overall score', previous: previous.avg, current: latest.avg, delta: previous.avgChange, severity: severity(previous.avgChange, CHANGE_THRESHOLD) });
  }
  if (previous.enpsChange !== null && Math.abs(previous.enpsChange) >= ENPS_CHANGE_THRESHOLD) {
    alerts.push({ category: 'eNPS', previous: previous.enps, current: latest.enps.score, delta: previous.enpsChange, severity: severity(previous.enpsChange, ENPS_CHANGE_THRESHOLD) });
  }
  latest.changes.forEach(c => {
    alerts.push({ category: c.driver, previous: c.previous, current: c.current, delta: c.delta, severity: severity(c.delta, CHANGE_THRESHOLD) });
  });
  return alerts;
}

module.exports = { computeInsights, trendAlerts, pearson, computeEnps, MIN_IMPACT_RESPONSES, MIN_RESPONSES };

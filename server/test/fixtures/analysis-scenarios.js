// Synthetic survey results for tests and for evaluating the AI summary (scripts/eval-analysis.js).
// Scores are generated deterministically so runs are comparable.

const Q = {
  recommend: { text: 'How likely is it that you would recommend this company as a place to work?', category: 'Engagement', sub: 'Engagement' },
  stay: { text: 'How likely is it that you would stay with us if offered the same job elsewhere?', category: 'Engagement', sub: 'Loyalty' },
  workload: { text: 'My workload is manageable.', category: 'Engagement', sub: 'Workload' },
  manager: { text: 'My manager communicates openly and honestly with me.', category: 'Engagement', sub: 'Management Support' },
  recognition: { text: "I know the company will recognize me for the impact I've made.", category: 'Engagement', sub: 'Recognition' },
  growth: { text: "I feel that I'm growing professionally.", category: 'Engagement', sub: 'Growth' },
  learning: { text: 'My job enables me to learn and develop new skills.', category: 'Engagement', sub: 'Learning' },
  peers: { text: 'In my team, people help each other to get the job done.', category: 'Engagement', sub: 'Peer Relationships' },
  balance: { text: 'I am satisfied with the balance between my private and work life.', category: 'Health & Wellbeing', sub: 'Balance' },
  equality: { text: 'People from all backgrounds are treated fairly.', category: 'Diversity & Inclusion', sub: 'Equality' },
  belonging: { text: 'I feel a sense of belonging here.', category: 'Diversity & Inclusion', sub: 'Belonging' },
  mission: { text: 'I understand how my work contributes to the success of the company.', category: 'Engagement', sub: 'Mission' },
};

// Small deterministic PRNG so the "random" spread is the same on every run
function rng(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const clamp = n => Math.max(1, Math.min(10, Math.round(n)));

// Each respondent gets a personal "mood"; a question's score = its mean + mood × sensitivity + noise.
// Sensitivity is how much the question moves with overall engagement (what driver impact detects).
function generate({ seed, respondents, spec }) {
  const rand = rng(seed);
  const questions = spec.map(s => s.q);
  const responses = [];
  for (let i = 0; i < respondents; i++) {
    const mood = (rand() - 0.5) * 4;
    const answers = {};
    spec.forEach((s, idx) => {
      const noise = (rand() - 0.5) * 2 * (s.noise ?? 1);
      answers[`answer_${idx}`] = String(clamp(s.mean + mood * (s.sens ?? 0.5) + noise));
    });
    responses.push({ user_id: `U${seed}_${i}`, answers });
  }
  return { questions, responses };
}

function comment(data, idx, sub, text) {
  const qIndex = data.questions.findIndex(q => q.sub === sub);
  return { questionIndex: qIndex, userId: data.responses[idx].user_id, text };
}

function burnoutTeam() {
  const data = generate({
    seed: 7, respondents: 14, spec: [
      { q: Q.recommend, mean: 6, sens: 1 },
      { q: Q.workload, mean: 3.6, sens: 0.9 },
      { q: Q.manager, mean: 5, sens: 0.8 },
      { q: Q.recognition, mean: 6.2, sens: 0.3 },
      { q: Q.peers, mean: 8.6, sens: 0.2, noise: 0.6 },
      { q: Q.balance, mean: 4.2, sens: 0.6 },
      { q: Q.mission, mean: 7.8, sens: 0.2 },
    ],
  });
  return {
    name: 'burnout-team',
    title: 'Q3 Pulse — Operations',
    ...data,
    sentTo: 20,
    comments: [
      comment(data, 0, 'Workload', 'We have been doing overtime every week since the new client started.'),
      comment(data, 1, 'Workload', 'Too many parallel projects and no time to finish anything properly.'),
      comment(data, 2, 'Management Support', 'My manager is never available when we need decisions.'),
      comment(data, 3, 'Peer Relationships', 'The team is great, we cover for each other.'),
      comment(data, 4, 'Balance', 'I answer messages at night and on weekends.'),
    ],
    previous: null,
  };
}

function growthIssue() {
  const spec = (growthMean, learningMean) => [
    { q: Q.recommend, mean: 7.8, sens: 1 },
    { q: Q.stay, mean: 7, sens: 1 },
    { q: Q.growth, mean: growthMean, sens: 0.9 },
    { q: Q.learning, mean: learningMean, sens: 0.8 },
    { q: Q.manager, mean: 8.2, sens: 0.3 },
    { q: Q.workload, mean: 7.4, sens: 0.2 },
    { q: Q.peers, mean: 8.4, sens: 0.2 },
    { q: Q.mission, mean: 8.1, sens: 0.3 },
  ];
  const now = generate({ seed: 11, respondents: 18, spec: spec(4.8, 5.4) });
  const before = generate({ seed: 12, respondents: 16, spec: spec(6.6, 6.5) });
  return {
    name: 'growth-issue',
    title: 'Engagement survey — Spring',
    ...now,
    sentTo: 22,
    comments: [
      comment(now, 0, 'Growth', 'There is no clear career path for engineers here.'),
      comment(now, 1, 'Growth', 'Promotions seem random, nobody explains the criteria.'),
      comment(now, 2, 'Learning', 'The training budget was cut this year.'),
      comment(now, 3, 'Management Support', 'My manager gives me useful feedback every week.'),
    ],
    previous: { title: 'Engagement survey — Autumn', date: '2026-04-01T09:00:00Z', ...before },
  };
}

function tinySample() {
  const data = {
    questions: [Q.recommend, Q.workload, Q.recognition],
    responses: [
      { user_id: 'T1', answers: { answer_0: '6', answer_1: '5', answer_2: '7' } },
    ],
  };
  return { name: 'tiny-sample', title: 'HR Q1', ...data, sentTo: 2, comments: [], previous: null };
}

function polarizedInclusion() {
  const data = generate({
    seed: 21, respondents: 12, spec: [
      { q: Q.recommend, mean: 7.2, sens: 1 },
      { q: Q.equality, mean: 5.5, sens: 0.4, noise: 4.5 },
      { q: Q.belonging, mean: 6.8, sens: 0.9 },
      { q: Q.peers, mean: 8, sens: 0.3 },
      { q: Q.recognition, mean: 7.4, sens: 0.4 },
    ],
  });
  return {
    name: 'polarized-inclusion',
    title: 'Inclusion check-in',
    ...data,
    sentTo: 15,
    comments: [
      comment(data, 0, 'Equality', 'Some teams get all the interesting projects, always the same people.'),
      comment(data, 5, 'Equality', 'I have always been treated fairly here.'),
    ],
    previous: null,
  };
}

module.exports = { Q, generate, scenarios: () => [burnoutTeam(), growthIssue(), tinySample(), polarizedInclusion()] };

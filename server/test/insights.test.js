const test = require('node:test');
const assert = require('node:assert/strict');
const { computeInsights, trendAlerts, pearson, computeEnps } = require('../insights');
const { Q, scenarios } = require('./fixtures/analysis-scenarios');

const byName = Object.fromEntries(scenarios().map(s => [s.name, s]));
const insightsOf = s => computeInsights({ questions: s.questions, responses: s.responses, comments: s.comments, sentTo: s.sentTo, previous: s.previous });
const resp = (id, scores) => ({ user_id: id, answers: Object.fromEntries(scores.map((v, i) => [`answer_${i}`, String(v)])) });

test('pearson correlation', () => {
  assert.equal(pearson([1, 2, 3], [2, 4, 6]), 1);
  assert.equal(pearson([1, 2, 3], [6, 4, 2]), -1);
  assert.equal(pearson([1, 1, 1], [1, 2, 3]), null); // no variance
});

test('eNPS: promoters 9-10 minus detractors 1-6', () => {
  const responses = [10, 9, 8, 7, 6, 3].map((s, i) => resp(`u${i}`, [s]));
  assert.deepEqual(computeEnps(responses, 0), { score: 0, promoters: 33, passives: 33, detractors: 33, n: 6 });
});

test('drivers get average and favorability; outcome questions are not drivers', () => {
  const questions = [Q.recommend, Q.workload];
  const responses = [resp('a', [9, 2]), resp('b', [8, 5]), resp('c', [10, 8]), resp('d', [7, 9])];
  const ins = computeInsights({ questions, responses, sentTo: 4 });
  assert.equal(ins.drivers.length, 1);
  assert.deepEqual(
    { driver: ins.drivers[0].driver, avg: ins.drivers[0].avg, favorable: ins.drivers[0].favorable, unfavorable: ins.drivers[0].unfavorable },
    { driver: 'Workload', avg: 6, favorable: 50, unfavorable: 25 },
  );
  assert.equal(ins.enps.score, 50); // 9 and 10 are promoters (50%), 7 and 8 passives, no detractors
});

test('burnout team: workload is the top focus area, with high impact and a burnout warning', () => {
  const ins = insightsOf(byName['burnout-team']);
  assert.equal(ins.impactAvailable, true);
  assert.equal(ins.focus[0].driver, 'Workload');
  assert.equal(ins.focus[0].impactLabel, 'high');
  assert.ok(ins.strengths.some(s => s.driver === 'Peer Relationships'));
  assert.deepEqual(ins.burnoutRisk.highDemands.sort(), ['Balance', 'Workload']);
  assert.ok(ins.burnoutRisk.lowResources.includes('Management Support'));
  assert.equal(ins.notes.length, 0);
});

test('comments get their sentiment from the score the same person gave', () => {
  const ins = insightsOf(byName['burnout-team']);
  const peers = ins.comments.find(c => c.driver === 'Peer Relationships');
  const workload = ins.comments.find(c => c.driver === 'Workload');
  assert.equal(peers.sentiment, 'positive');
  assert.notEqual(workload.sentiment, 'positive');
  // email comments carry their own answers
  const questions = [Q.workload];
  const viaAnswers = computeInsights({ questions, responses: [resp('x', [2])], comments: [{ questionIndex: 0, answers: { answer_0: '2' }, text: 'Too much' }] });
  assert.equal(viaAnswers.comments[0].sentiment, 'negative');
});

test('growth issue: changes since the previous survey are detected and become trend alerts', () => {
  const ins = insightsOf(byName['growth-issue']);
  assert.equal(ins.focus[0].driver, 'Growth');
  const growth = ins.changes.find(c => c.driver === 'Growth');
  assert.ok(growth.delta <= -1, `growth delta ${growth.delta}`);
  assert.equal(ins.previous.title, 'Engagement survey — Autumn');
  const alerts = trendAlerts(ins, ins.previous);
  const growthAlert = alerts.find(a => a.category === 'Growth');
  assert.equal(growthAlert.severity, 'high');
});

test('tiny sample: no impact, a small-sample note, nothing invented', () => {
  const ins = insightsOf(byName['tiny-sample']);
  assert.equal(ins.respondents, 1);
  assert.equal(ins.lowSample, true);
  assert.equal(ins.impactAvailable, false);
  assert.ok(ins.notes.some(n => n.startsWith('Only 1 response')));
  assert.ok(ins.notes.some(n => n.includes('at least 10 responses')));
  assert.equal(ins.previous, null);
});

test('polarized: split opinions are flagged', () => {
  const ins = insightsOf(byName['polarized-inclusion']);
  assert.ok(ins.polarized.some(p => p.driver === 'Equality'), JSON.stringify(ins.polarized));
  // lowest score stays the top focus even though its correlation with engagement is noisy
  assert.equal(ins.focus[0].driver, 'Equality');
});

test('a single weak area is still a focus area (gap is measured to at least the favorable line)', () => {
  const questions = [Q.recommend, Q.recognition];
  const ins = computeInsights({ questions, responses: [resp('a', [9, 1]), resp('b', [8, 2])], sentTo: 2 });
  assert.equal(ins.focus.length, 1);
  assert.equal(ins.focus[0].driver, 'Recognition');
  // and a single strong area is a strength
  const strong = computeInsights({ questions, responses: [resp('a', [9, 9]), resp('b', [8, 8])], sentTo: 2 });
  assert.equal(strong.focus.length, 0);
  assert.equal(strong.strengths[0].driver, 'Recognition');
});

test('without an outcome question, the note explains how to get driver impact', () => {
  const ins = computeInsights({ questions: [Q.workload, Q.peers], responses: [resp('a', [3, 9]), resp('b', [4, 8])], sentTo: 10 });
  assert.equal(ins.enps, null);
  assert.ok(ins.notes.some(n => n.includes('recommend this company as a place to work')));
  assert.ok(ins.notes.some(n => n.startsWith('Low participation (20%)')));
  assert.equal(ins.focus[0].driver, 'Workload');
});

test('eNPS-only pulse: no areas, eNPS kept, a note on how to see drivers', () => {
  const ins = computeInsights({ questions: [Q.recommend], responses: [resp('a', [9]), resp('b', [6]), resp('c', [10])], sentTo: 3 });
  assert.equal(ins.drivers.length, 0);
  assert.equal(ins.enps.score, 34); // 67% promoters - 33% detractors
  assert.ok(ins.notes.some(n => n.startsWith('Add questions about specific areas')));
  assert.ok(!ins.notes.some(n => n.includes('at least 10 responses')));
});

test('same subcategory name in two categories gets unique labels everywhere', () => {
  const customA = { text: 'Custom one', category: 'Engagement', sub: 'Custom' };
  const customB = { text: 'Custom two', category: 'Health & Wellbeing', sub: 'Custom' };
  const ins = computeInsights({
    questions: [customA, customB],
    responses: [resp('a', [2, 3]), resp('b', [3, 4])],
    comments: [{ questionIndex: 1, userId: 'a', text: 'Too tired' }],
    sentTo: 2,
  });
  assert.deepEqual(ins.drivers.map(d => d.driver).sort(), ['Custom (Engagement)', 'Custom (Health & Wellbeing)']);
  assert.equal(ins.comments[0].driver, 'Custom (Health & Wellbeing)');
});

test('split opinions count people, not answers', () => {
  const twoQ = [{ text: 'A1', category: 'Engagement', sub: 'Autonomy' }, { text: 'A2', category: 'Engagement', sub: 'Autonomy' }];
  // 2 people, 4 answers: not enough people to call it split
  const two = computeInsights({ questions: twoQ, responses: [resp('a', [9, 9]), resp('b', [2, 2])] });
  assert.equal(two.polarized.length, 0);
  const four = computeInsights({ questions: twoQ, responses: [resp('a', [9, 9]), resp('b', [2, 2]), resp('c', [8, 9]), resp('d', [1, 3])] });
  assert.deepEqual(four.polarized.map(p => [p.driver, p.favorable, p.unfavorable]), [['Autonomy', 50, 50]]);
});

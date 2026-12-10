const test = require('node:test');
const assert = require('node:assert/strict');
const { computeInsights } = require('../insights');
const { buildAnalysisPrompt, analysisSchema, pickComments, extractHeadline, finalizeSummary, focusAreas, MAX_COMMENTS } = require('../analysis-prompt');
const { scenarios } = require('./fixtures/analysis-scenarios');

const byName = Object.fromEntries(scenarios().map(s => [s.name, s]));
const insightsOf = s => computeInsights({ questions: s.questions, responses: s.responses, comments: s.comments, sentTo: s.sentTo, previous: s.previous });

test('prompt carries the computed facts, not raw answers', () => {
  const ins = insightsOf(byName['burnout-team']);
  const prompt = buildAnalysisPrompt('Q3 Pulse — Operations', ins);
  assert.match(prompt, /eNPS: -57/);
  assert.match(prompt, /1\. Workload \(Engagement\): 3\.3\/10, \d+% favorable, \d+% unfavorable, impact high/);
  assert.match(prompt, /Burnout risk: high demands \(Workload, Balance\) combined with low support \(Management Support\)/);
  assert.match(prompt, /\[Workload, \d+\/10\] "We have been doing overtime/);
  assert.ok(prompt.startsWith('You are an experienced people-analytics consultant'), 'fixed instructions first for cache reuse');
});

test('prompt mentions the previous survey and notes when they apply', () => {
  const growth = buildAnalysisPrompt('Spring', insightsOf(byName['growth-issue']));
  assert.match(growth, /Since the previous survey "Engagement survey — Autumn": overall 7\.3 -> 6\.7 \(-0\.6\), eNPS 0 -> -33/);
  assert.match(growth, /change since last survey -2\.3/);
  const tiny = buildAnalysisPrompt('HR Q1', insightsOf(byName['tiny-sample']));
  assert.match(tiny, /Notes: Only 1 response/);
  assert.doesNotMatch(tiny, /Since the previous survey/);
});

test('without enough answers for impact, the prompt forbids claiming an area drives engagement', () => {
  const tiny = buildAnalysisPrompt('HR Q1', insightsOf(byName['tiny-sample']));
  assert.match(tiny, /never say an area affects or impacts engagement/);
  assert.doesNotMatch(tiny, /moves engagement strongly/);
  const burnout = buildAnalysisPrompt('Q3', insightsOf(byName['burnout-team']));
  assert.match(burnout, /how strongly it moves engagement/);
  assert.doesNotMatch(burnout, /never say an area affects/);
});

test('schema limits areas to the computed focus areas and strengths', () => {
  const ins = insightsOf(byName['burnout-team']);
  const schema = analysisSchema(ins);
  assert.deepEqual(schema.properties.focus.items.properties.area.enum, ['Workload', 'Balance']);
  assert.equal(schema.properties.focus.maxItems, 2);
  assert.deepEqual(schema.properties.strength.properties.area.enum, ['Peer Relationships', 'Mission']);
  assert.deepEqual(schema.required, ['headline', 'focus', 'strength']);
});

test('schema without strengths drops the strength field', () => {
  const ins = { ...insightsOf(byName['tiny-sample']), strengths: [] };
  const schema = analysisSchema(ins);
  assert.equal(schema.properties.strength, undefined);
  assert.deepEqual(schema.required, ['headline', 'focus']);
});

test('comments: focus areas first, most negative first, capped and truncated', () => {
  const ins = insightsOf(byName['burnout-team']);
  const long = 'x'.repeat(400);
  ins.comments = [
    ...ins.comments,
    ...Array.from({ length: 10 }, () => ({ driver: 'Workload', category: 'Engagement', text: long, score: 2, sentiment: 'negative' })),
  ];
  const picked = pickComments(ins);
  assert.equal(picked.length, MAX_COMMENTS);
  assert.equal(picked[0].sentiment, 'negative');
  assert.ok(picked.every(c => c.text.length <= 160));
  assert.ok(picked.some(c => c.driver === 'Peer Relationships'), 'keeps one positive strength comment');
});

test('headline is extracted as soon as its string closes', () => {
  assert.equal(extractHeadline('{"headline": "Workload is hurt'), null);
  assert.equal(extractHeadline('{"headline": "Workload \\"crisis\\" hurts eNPS", "fo'), 'Workload "crisis" hurts eNPS');
});

test('finalizeSummary parses JSON, de-duplicates areas and falls back to streamed parts', () => {
  const full = JSON.stringify({
    headline: ' Main point ',
    focus: [{ area: 'Workload', why: 'a', action: 'b' }, { area: 'Workload', why: 'dup', action: 'dup' }],
    strength: { area: 'Peers', why: 'c' },
  });
  assert.deepEqual(finalizeSummary(full), {
    headline: 'Main point',
    focus: [{ area: 'Workload', why: 'a', action: 'b' }],
    strength: { area: 'Peers', why: 'c' },
  });
  const cut = finalizeSummary('{"headline": "Hi", "focus": [{"area": "X", "why": "y", "action": "z"}, {"ar', {
    headline: 'Hi', focus: [{ area: 'X', why: 'y', action: 'z' }],
  });
  assert.deepEqual(cut, { headline: 'Hi', focus: [{ area: 'X', why: 'y', action: 'z' }], strength: null });
});

test('eNPS-only survey: schema asks for a headline only', () => {
  const ins = computeInsights({
    questions: [{ text: 'How likely is it that you would recommend this company as a place to work?', category: 'Engagement', sub: 'Engagement' }],
    responses: [{ user_id: 'a', answers: { answer_0: '9' } }, { user_id: 'b', answers: { answer_0: '4' } }],
    sentTo: 2,
  });
  const schema = analysisSchema(ins);
  assert.deepEqual(schema.required, ['headline']);
  assert.equal(schema.properties.focus, undefined);
  assert.match(buildAnalysisPrompt('Pulse', ins), /write only the headline/);
});

test('when nothing is weak, the fallback area is never the strength', () => {
  const q = { text: "I know the company will recognize me for the impact I've made.", category: 'Engagement', sub: 'Recognition' };
  const ins = computeInsights({ questions: [q], responses: [{ user_id: 'a', answers: { answer_0: '9' } }, { user_id: 'b', answers: { answer_0: '8' } }] });
  assert.equal(ins.strengths[0].driver, 'Recognition');
  assert.equal(focusAreas(ins).length, 0);
  assert.equal(analysisSchema(ins).properties.focus, undefined);
});

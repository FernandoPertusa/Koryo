'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { sampleSurveys } = require('../sample-data');
const { computeInsights } = require('../insights');

describe('sample surveys', () => {
  const [before, now] = sampleSurveys();

  it('have a whole score from 1 to 10 for every question', () => {
    for (const survey of [before, now]) {
      for (const { answers } of survey.responses) {
        survey.questions.forEach((_, i) => assert.match(answers[`answer_${i}`], /^([1-9]|10)$/));
      }
    }
  });

  it('fill every part of the results: focus, strengths, impact and changes', () => {
    const insights = computeInsights({
      questions: now.questions, responses: now.responses, comments: [], sentTo: now.recipients.length,
      previous: { title: before.title, date: null, questions: before.questions, responses: before.responses },
    });
    assert.equal(insights.focus[0].driver, 'Workload');
    assert.ok(insights.strengths.some(s => s.driver === 'Peer Relationships'));
    assert.equal(insights.impactAvailable, true);
    assert.ok(insights.changes.some(c => c.driver === 'Workload' && c.delta < 0));
    assert.ok(insights.changes.some(c => c.delta > 0));
  });
});

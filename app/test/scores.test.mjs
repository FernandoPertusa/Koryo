import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { overallScore, roundScore } from '../app/lib/scores.ts';
import { computeInsights } from '../../server/insights.js';

// One person's answers, in question order
const person = (...scores) => ({
  answers: Object.fromEntries(scores.map((score, i) => [`answer_${i}`, String(score)])),
});

const questions = ['a', 'b', 'c', 'd', 'e'].map(text => ({ text, category: 'Engagement', sub: text }));

describe('overallScore', () => {
  it('counts every answer the same, however many questions its category has', () => {
    // Three Engagement questions at 8 and one Wellbeing question at 4. Averaging the two
    // categories first would give 6.
    assert.equal(overallScore(questions, [person(8, 8, 8, 4), person(8, 8, 8, 4)]), 7);
  });

  it('shows the same number as the insights when the average falls on a half', () => {
    // 147 / 20 = 7.35
    const responses = [person(7, 7, 7, 7, 7), person(7, 7, 7, 7, 7), person(8, 8, 8, 8, 7), person(8, 8, 8, 7, 7)];
    const insights = computeInsights({ questions, responses, sentTo: 4, comments: [], previous: null });

    assert.equal(overallScore(questions, responses), 7.4);
    assert.equal(insights.avg, 7.4);
  });

  it('ignores answers that are not a score', () => {
    assert.equal(overallScore(questions, [{ answers: { answer_0: '9', answer_1: '', answer_2: 'n/a', answer_3: '11', comment_4: '2' } }]), 9);
  });

  it('ignores answers to questions the survey does not have', () => {
    assert.equal(overallScore(questions, [{ answers: { answer_0: '8', answer_100: '1' } }]), 8);
  });

  it('ignores multiple-choice questions, like the insights', () => {
    const withChoice = [questions[0], { text: 'Days in the office?', type: 'predefined', options: ['1', '2'] }];
    assert.equal(overallScore(withChoice, [person(8, 2)]), 8);
  });

  it('is null when nobody has answered', () => {
    assert.equal(overallScore(questions, []), null);
    assert.equal(overallScore(questions, [{ answers: {} }]), null);
  });
});

describe('roundScore', () => {
  it('rounds an exact half up, which toFixed does not', () => {
    assert.equal(roundScore(7.35), 7.4);
    assert.equal(roundScore(7.34), 7.3);
  });
});

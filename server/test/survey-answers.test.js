const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { cleanAnswers, missingAnswers } = require('../survey-answers');

const engagement = { survey_type: 'engagement', questions: [{ text: 'A' }, { text: 'B' }] };
const poll = {
  survey_type: 'polls',
  questions: [{ text: 'Where?', type: 'predefined', options: ['Rome', 'Oslo'] }, { text: 'Why?', type: 'free' }],
};

describe('cleanAnswers', () => {
  it('keeps what the survey form sends', () => {
    const scores = { answer_0: '1', answer_1: '10', comment_1: 'Great team' };
    assert.deepEqual(cleanAnswers(engagement, scores), scores);
    const choices = { answer_0: 'Oslo', answer_1: 'Fjords' };
    assert.deepEqual(cleanAnswers(poll, choices), choices);
  });

  it('refuses anything that is not a set of answers', () => {
    for (const bad of [null, undefined, 'x', 7, ['8', '9']]) assert.equal(cleanAnswers(engagement, bad), null);
  });

  it('drops answers to questions the survey does not have', () => {
    assert.deepEqual(cleanAnswers(engagement, { answer_0: '8', answer_2: '1', comment_9: 'hi', extra: 'x' }), { answer_0: '8' });
  });

  it('drops scores that are not a whole number from 1 to 10', () => {
    for (const bad of ['0', '11', '7.5', '-3', '1e1', ' 8', '', 'abc', null, true, { a: 1 }, ['8']]) {
      assert.deepEqual(cleanAnswers(engagement, { answer_0: bad }), {}, JSON.stringify(bad));
    }
  });

  it('stores a numeric score as text, like the form', () => {
    assert.deepEqual(cleanAnswers(engagement, { answer_0: 8 }), { answer_0: '8' });
  });

  it('drops poll answers that are not one of the options, and free text that is not text', () => {
    assert.deepEqual(cleanAnswers(poll, { answer_0: 'Paris', answer_1: { a: 1 } }), {});
  });

  it('drops comments that are empty or not text', () => {
    assert.deepEqual(cleanAnswers(engagement, { comment_0: '', comment_1: { a: 1 } }), {});
  });
});

describe('missingAnswers', () => {
  it('counts the questions without an answer', () => {
    assert.equal(missingAnswers(engagement, { answer_0: '8', answer_1: '9' }), 0);
    assert.equal(missingAnswers(engagement, { answer_1: '9', comment_0: 'x' }), 1);
    assert.equal(missingAnswers(engagement, {}), 2);
  });
});

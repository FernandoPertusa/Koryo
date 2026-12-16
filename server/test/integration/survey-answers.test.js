'use strict';

// What the public survey links accept, from the request to the stored row and the Results API
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, startServer, signup, addResponses } = require('./helpers');

describe('answers sent through an email link', { skip: SKIP }, () => {
  let server, admin;
  before(async () => {
    server = await startServer();
    admin = await signup(server);
  });
  after(() => server?.stop());

  // A survey with two questions, sent to one person who has a personal link
  async function survey() {
    const { rows: [{ id }] } = await server.db.query(
      `INSERT INTO surveys (title, questions, survey_type, workspace_id) VALUES ('Pulse', $1, 'engagement', $2) RETURNING id`,
      [JSON.stringify([{ text: 'A', category: 'Engagement', sub: 'X' }, { text: 'B', category: 'Wellbeing', sub: 'Y' }]), admin.workspaceId]);
    const { rows: [send] } = await server.db.query(
      'INSERT INTO survey_sends (survey_id, user_ids, workspace_id) VALUES ($1, $2, $3) RETURNING id', [id, [admin.user.id], admin.workspaceId]);
    const { rows: [{ token }] } = await server.db.query(
      'INSERT INTO email_survey_tokens (survey_id, send_id, user_id) VALUES ($1, $2, $3) RETURNING token', [id, send.id, admin.user.id]);
    const stored = async () => (await server.db.query('SELECT answers, completed FROM responses WHERE survey_id = $1', [id])).rows;
    return { id, sendId: send.id, stored, link: `/api/survey/token/${token}` };
  }

  it('refuses unusable answers, stores nothing and leaves the link working', async () => {
    const { id, stored, link } = await survey();
    for (const answers of [null, undefined, [], 'x', {}, { answer_0: '8' }, { answer_0: '8', answer_1: '99' }]) {
      const res = await server.request('POST', `${link}/submit`, { body: { answers } });
      assert.equal(res.status, 400, JSON.stringify(answers));
      assert.ok(res.body.error);
    }
    assert.deepEqual(await stored(), []);

    const ok = await server.request('POST', `${link}/submit`, { body: { answers: { answer_0: '8', answer_1: '6', comment_1: 'Busy month' } } });
    assert.equal(ok.status, 200);
    await addResponses(server, id, 4);
    const results = await server.request('GET', `/api/surveys/${id}/results`, { token: admin.token });
    assert.deepEqual(results.body.responses[0], { answers: { answer_0: '8', answer_1: '6', comment_1: 'Busy month' } });
    assert.deepEqual(results.body.comments, { 1: ['Busy month'] });
  });

  it('does not store answers to questions the survey does not have', async () => {
    const { stored, link } = await survey();
    const res = await server.request('POST', `${link}/submit`, { body: { answers: { answer_0: '8', answer_1: '6', answer_100: '1' } } });
    assert.equal(res.status, 200);
    assert.deepEqual(await stored(), [{ answers: { answer_0: '8', answer_1: '6' }, completed: true }]);
  });

  it('saves a half-finished survey, keeping only the valid answers', async () => {
    const { stored, link } = await survey();
    assert.equal((await server.request('PUT', `${link}/partial`, { body: { answers: null } })).status, 400);
    assert.deepEqual(await stored(), []);

    const res = await server.request('PUT', `${link}/partial`, { body: { answers: { answer_0: '8', answer_1: 'x', answer_100: '1' } } });
    assert.equal(res.status, 200);
    assert.deepEqual(await stored(), [{ answers: { answer_0: '8' }, completed: false }]);
    const reopened = await server.request('GET', link);
    assert.deepEqual(reopened.body.partial_answers, { answer_0: '8' });
  });

  it('never replaces submitted answers with a half-finished save from another link', async () => {
    const { id, sendId, stored, link } = await survey();
    const { rows: [{ token }] } = await server.db.query(
      'INSERT INTO email_survey_tokens (survey_id, send_id, user_id) VALUES ($1, $2, $3) RETURNING token', [id, sendId, admin.user.id]);
    const answers = { answer_0: '8', answer_1: '6' };
    assert.equal((await server.request('POST', `${link}/submit`, { body: { answers } })).status, 200);

    const res = await server.request('PUT', `/api/survey/token/${token}/partial`, { body: { answers: { answer_0: '1' } } });
    assert.equal(res.status, 200);
    assert.equal(res.body.saved, false);
    assert.deepEqual(await stored(), [{ answers, completed: true }]);
  });

  it('does not save a half-finished survey after the deadline', async () => {
    const { sendId, stored, link } = await survey();
    await server.db.query("UPDATE survey_sends SET deadline = NOW() - INTERVAL '1 minute' WHERE id = $1", [sendId]);
    const res = await server.request('PUT', `${link}/partial`, { body: { answers: { answer_0: '8' } } });
    assert.equal(res.status, 410);
    assert.deepEqual(await stored(), []);
  });

  it('stores a comment with characters Postgres cannot hold, without them', async () => {
    const { stored, link } = await survey();
    const res = await server.request('POST', `${link}/submit`, {
      body: { answers: { answer_0: '8', answer_1: '6', comment_0: 'a\u0000b 🎉', comment_1: '\u0000' } },
    });
    assert.equal(res.status, 200);
    assert.deepEqual((await stored())[0].answers, { answer_0: '8', answer_1: '6', comment_0: 'ab 🎉' });
    const other = await survey();
    const broken = await server.request('POST', `${other.link}/submit`, { body: { answers: { answer_0: '8', answer_1: '6', comment_0: 'x\ud800' } } });
    assert.equal(broken.status, 200);
  });

  it('answers a request without a body with a 400', async () => {
    const { link } = await survey();
    assert.equal((await server.request('POST', `${link}/submit`)).status, 400);
    assert.equal((await server.request('PUT', `${link}/partial`)).status, 400);
  });
});

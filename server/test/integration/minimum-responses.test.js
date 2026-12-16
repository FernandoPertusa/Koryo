'use strict';

// Results stay hidden until enough people have answered, on every endpoint that could show them
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, startServer, signup } = require('./helpers');
const { MIN_RESPONSES } = require('../../insights');

describe('minimum number of responses', { skip: SKIP }, () => {
  let server, admin;
  before(async () => {
    server = await startServer();
    admin = await signup(server);
  });
  after(() => server?.stop());

  const get = path => server.request('GET', path, { token: admin.token });

  async function respond(id, from, to, { score = '8', completed = true } = {}) {
    for (let i = from; i < to; i += 1) {
      await server.db.query(
        'INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id) VALUES ($1, $2, $3, $4, $5)',
        [id, `person_${i}`, JSON.stringify({ answer_0: score, comment_0: `secret ${i}` }), completed, admin.workspaceId]);
    }
  }
  async function survey({ type = 'engagement', sentAt = '2026-01-01', responses, score }) {
    const { rows: [{ id }] } = await server.db.query(
      'INSERT INTO surveys (title, questions, survey_type, workspace_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [`Sent ${sentAt}`, JSON.stringify([{ text: 'My workload is manageable', category: 'Wellbeing', sub: 'Workload' }]), type, admin.workspaceId]);
    await server.db.query('INSERT INTO survey_sends (survey_id, user_ids, workspace_id, sent_at) VALUES ($1, $2, $3, $4)',
      [id, Array.from({ length: 8 }, (_, i) => `person_${i}`), admin.workspaceId, sentAt]);
    await respond(id, 0, responses, { score });
    return id;
  }

  it('needs five', () => assert.equal(MIN_RESPONSES, 5));

  for (const type of ['engagement', 'polls']) {
    it(`sends only the participation of a survey below the minimum (${type})`, async () => {
      const id = await survey({ type, responses: MIN_RESPONSES - 1 });
      // Neither unfinished answers nor the comments of people who never submitted count
      await respond(id, 6, 8, { completed: false });
      await server.db.query(
        "INSERT INTO response_comments (survey_id, user_id, question_index, comment, workspace_id) VALUES ($1, 'person_7', 0, 'secret from Slack', $2)",
        [id, admin.workspaceId]);

      const res = await get(`/api/surveys/${id}/results`);
      assert.equal(res.status, 200);
      assert.equal(res.body.withheld, true);
      assert.equal(res.body.responded, MIN_RESPONSES - 1);
      assert.equal(res.body.sent_to, 8);
      assert.deepEqual(res.body.responses, []);
      assert.deepEqual(res.body.comments, {});
      assert.ok(!JSON.stringify(res.body).includes('secret'));

      await respond(id, 4, 5);
      const shown = await get(`/api/surveys/${id}/results`);
      assert.equal(shown.body.withheld, false);
      assert.equal(shown.body.responses.length, MIN_RESPONSES);
      assert.equal(shown.body.comments[0].length, MIN_RESPONSES + 1);
    });
  }

  it('gives no insights or AI summary below the minimum', async () => {
    const id = await survey({ responses: MIN_RESPONSES - 1 });
    const insights = await get(`/api/surveys/${id}/insights`);
    assert.equal(insights.status, 422);
    assert.deepEqual(Object.keys(insights.body), ['error']);
    const summary = await server.request('POST', '/api/analyze', { token: admin.token, body: { surveyId: id } });
    assert.equal(summary.status, 422);
    assert.deepEqual(summary.body, insights.body);

    await respond(id, 4, 5);
    const shown = await get(`/api/surveys/${id}/insights`);
    assert.equal(shown.status, 200);
    assert.equal(shown.body.respondents, MIN_RESPONSES);
  });

  it('never compares with a survey below the minimum', async () => {
    await survey({ sentAt: '2026-03-01', responses: 5, score: '4' });
    await survey({ sentAt: '2026-03-02', responses: 4, score: '1' });
    const latest = await survey({ sentAt: '2026-03-03', responses: 5, score: '9' });
    await survey({ sentAt: '2026-03-04', responses: 4, score: '2' });

    const insights = await get(`/api/surveys/${latest}/insights`);
    assert.equal(insights.body.previous.title, 'Sent 2026-03-01');
    const trends = await get('/api/ai/trends');
    assert.equal(trends.body.latestSurvey, 'Sent 2026-03-03');
    assert.equal(trends.body.previousSurvey, 'Sent 2026-03-01');
  });
});

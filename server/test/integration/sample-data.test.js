'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { SKIP, TEST_JWT_SECRET, startServer, signup, addResponses } = require('./helpers');

describe('sample data', { skip: SKIP }, () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server?.stop());

  const as = admin => (method, path, body) => server.request(method, path, { token: admin.token, body });
  const count = async (table, where = 'true') => (await server.db.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;

  it('shows complete results without creating any user, and can be removed', async () => {
    const admin = await signup(server);
    const call = as(admin);
    const users = await count('users');
    const added = await call('POST', '/api/sample-data');
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(await count('users'), users);

    const { body: { surveys } } = await call('GET', '/api/surveys/with-stats');
    assert.equal(surveys.length, 2);
    assert.ok(surveys.every(s => s.is_sample && s.title.startsWith('Sample: ') && s.response_count === 12));
    assert.equal(surveys[0].id, added.body.latest_id); // newest first
    const results = await call('GET', `/api/surveys/${surveys[0].id}/results`);
    assert.equal(results.body.withheld, false);
    assert.equal(results.body.sent_to, 14);
    assert.ok(Object.keys(results.body.comments).length > 0);
    const insights = await call('GET', `/api/surveys/${surveys[0].id}/insights`);
    assert.equal(insights.body.previous.title, surveys[1].title);
    assert.equal((await call('GET', '/api/ai/trends')).body.latestSurvey, surveys[0].title);

    assert.equal((await call('DELETE', '/api/sample-data')).status, 200);
    assert.equal((await call('GET', '/api/surveys')).body.surveys.length, 0);
    for (const table of ['responses', 'survey_sends']) assert.equal(await count(table, `workspace_id = '${admin.workspaceId}'`), 0);
  });

  it('adds it once, even when asked twice at the same time', async () => {
    const call = as(await signup(server));
    const [a, b] = await Promise.all([call('POST', '/api/sample-data'), call('POST', '/api/sample-data')]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(a.body.latest_id, b.body.latest_id);
    assert.equal((await call('GET', '/api/surveys')).body.surveys.length, 2);
  });

  it('removes only the sample surveys of that company', async () => {
    const admin = await signup(server);
    const other = await signup(server);
    const real = await as(admin)('POST', '/api/surveys', { title: 'Real', questions: [{ text: 'Q' }] });
    await as(admin)('POST', '/api/sample-data');
    await as(other)('POST', '/api/sample-data');
    await as(admin)('DELETE', '/api/sample-data');
    assert.deepEqual((await as(admin)('GET', '/api/surveys')).body.surveys.map(s => s.id), [real.body.id]);
    assert.equal((await as(other)('GET', '/api/surveys')).body.surveys.length, 2);
  });

  it('never compares a real survey with a sample one', async () => {
    const admin = await signup(server);
    const call = as(admin);
    await call('POST', '/api/sample-data');
    const { body: { id } } = await call('POST', '/api/surveys', { title: 'Real', questions: [{ text: 'My workload is manageable.', category: 'Engagement', sub: 'Workload' }] });
    await server.db.query('INSERT INTO survey_sends (survey_id, user_ids, workspace_id) VALUES ($1, $2, $3)', [id, [admin.user.id], admin.workspaceId]);
    await addResponses(server, id, 5, { answer_0: '8' });
    assert.equal((await call('GET', `/api/surveys/${id}/insights`)).body.previous, null);
    assert.match((await call('GET', '/api/ai/trends')).body.latestSurvey, /^Sample/); // one real survey can't show a trend yet
  });

  it('cannot be sent, scheduled or reminded, but a copy is a normal survey', async () => {
    const admin = await signup(server);
    const call = as(admin);
    const { body: { latest_id: id } } = await call('POST', '/api/sample-data');
    const body = { user_ids: [admin.user.id], scheduled_at: '2030-01-01T10:00:00Z' };
    assert.equal((await call('POST', `/api/surveys/${id}/send`, body)).status, 400);
    assert.equal((await call('POST', `/api/surveys/${id}/schedule`, body)).status, 400);
    assert.equal((await call('POST', `/api/surveys/${id}/remind`, { message: 'Hi' })).status, 400);
    assert.equal((await call('POST', `/api/surveys/${id}/clone`, { title: 'Mine' })).body.survey.is_sample, false);
  });

  it('is for HR admins only', async () => {
    const admin = await signup(server);
    await server.db.query(
      "INSERT INTO users (id, name, email, app_role, workspace_id) VALUES ('u_polls', 'P', 'polls@example.test', 'polls_creator', $1)", [admin.workspaceId]);
    const token = jwt.sign({ id: 'u_polls' }, TEST_JWT_SECRET, { expiresIn: '1h' });
    assert.equal((await server.request('POST', '/api/sample-data', { token })).status, 403);
    assert.equal((await server.request('DELETE', '/api/sample-data', { token })).status, 403);
  });
});

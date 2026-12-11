'use strict';

// Two companies on the same server must never see or change each other's data.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, startServer, signup } = require('./helpers');

describe('tenant isolation', { skip: SKIP }, () => {
  let server, a, b, surveyId;

  before(async () => {
    server = await startServer();
    a = await signup(server, { company: 'Company A' });
    b = await signup(server, { company: 'Company B' });
    const created = await server.request('POST', '/api/surveys', {
      token: a.token,
      body: { title: 'A only', questions: [{ text: 'How are you?', category: 'Wellbeing' }], survey_type: 'engagement' },
    });
    assert.equal(created.status, 200);
    surveyId = created.body.id;
  });
  after(async () => { await server?.stop(); });

  it('lists only the caller’s own surveys', async () => {
    const mine = await server.request('GET', '/api/surveys', { token: a.token });
    const theirs = await server.request('GET', '/api/surveys', { token: b.token });
    assert.ok(mine.body.surveys.some(s => s.id === surveyId));
    assert.ok(!theirs.body.surveys.some(s => s.id === surveyId));
  });

  it('hides another company’s results', async () => {
    const res = await server.request('GET', `/api/surveys/${surveyId}/results`, { token: b.token });
    assert.equal(res.status, 404);
  });

  it('cannot delete another company’s survey', async () => {
    const res = await server.request('DELETE', `/api/surveys/${surveyId}`, { token: b.token });
    assert.equal(res.status, 404);
    const { rows } = await server.db.query('SELECT 1 FROM surveys WHERE id = $1', [surveyId]);
    assert.equal(rows.length, 1);
  });

  it('cannot edit another company’s users', async () => {
    const res = await server.request('PUT', `/api/users/${a.user.id}`, {
      token: b.token,
      body: { role: 'Changed by B' },
    });
    assert.equal(res.status, 200); // the update is scoped to B's workspace, so it matches nothing
    const { rows } = await server.db.query('SELECT role FROM users WHERE id = $1', [a.user.id]);
    assert.equal(rows[0].role, null);
  });

  it('lists only the caller’s own users', async () => {
    const res = await server.request('GET', '/api/users', { token: b.token });
    assert.equal(res.status, 200);
    assert.ok(!res.body.users.some(u => u.id === a.user.id));
  });
});

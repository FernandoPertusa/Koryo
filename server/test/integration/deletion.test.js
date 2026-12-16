'use strict';

// Deleting a person or a company removes their answers, however they were sent
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { SKIP, TEST_JWT_SECRET, startServer, signup } = require('./helpers');

describe('deleting data', { skip: SKIP }, () => {
  let server;
  before(async () => { server = await startServer({ env: { SUPER_ADMIN_USER_IDS: 'u_root' } }); });
  after(() => server?.stop());

  // A company with a survey answered by email (stored without a company id) and from Slack
  async function company() {
    const admin = await signup(server);
    const { rows: [{ id }] } = await server.db.query(
      "INSERT INTO surveys (title, questions, survey_type, workspace_id) VALUES ('Pulse', '[]', 'engagement', $1) RETURNING id", [admin.workspaceId]);
    const people = { email: `by_email_${id}`, slack: `by_slack_${id}` };
    for (const user of Object.values(people)) {
      await server.db.query(
        'INSERT INTO users (id, name, email, app_role, workspace_id) VALUES ($1, $1, $2, $3, $4)', [user, `${user}@example.test`, 'end_user', admin.workspaceId]);
    }
    await server.db.query('INSERT INTO responses (survey_id, user_id, completed) VALUES ($1, $2, true)', [id, people.email]);
    await server.db.query('INSERT INTO responses (survey_id, user_id, completed, workspace_id) VALUES ($1, $2, true, $3)', [id, people.slack, admin.workspaceId]);
    await server.db.query("INSERT INTO response_comments (survey_id, user_id, question_index, comment, workspace_id) VALUES ($1, $2, 0, 'Hi', $3)", [id, people.slack, admin.workspaceId]);
    const left = async table => (await server.db.query(`SELECT user_id FROM ${table} WHERE survey_id = $1`, [id])).rows.map(r => r.user_id);
    return { admin, people, left };
  }

  it('removes the answers and comments of a deleted person, and nobody else\'s', async () => {
    const { admin, people, left } = await company();
    const other = await company();
    const remove = id => server.request('DELETE', `/api/users/${id}`, { token: admin.token });
    assert.equal((await remove(people.email)).status, 200);
    assert.deepEqual(await left('responses'), [people.slack]);
    assert.equal((await remove(people.slack)).status, 200);
    assert.deepEqual(await left('responses'), []);
    assert.deepEqual(await left('response_comments'), []);
    assert.equal((await other.left('responses')).length, 2);
  });

  it('removes every answer of a deleted company, and nobody else\'s', async () => {
    const root = await signup(server);
    await server.db.query("INSERT INTO users (id, name, email, app_role, workspace_id) VALUES ('u_root', 'Root', 'root@example.test', 'hr_admin', $1)", [root.workspaceId]);
    const token = jwt.sign({ id: 'u_root', sa: 'u_root' }, TEST_JWT_SECRET, { expiresIn: '1h' });
    const { admin, left } = await company();
    const other = await company();
    const res = await server.request('DELETE', `/api/super-admin/workspaces/${admin.workspaceId}`, { token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(await left('responses'), []);
    assert.deepEqual(await left('response_comments'), []);
    assert.equal((await other.left('responses')).length, 2);
  });
});

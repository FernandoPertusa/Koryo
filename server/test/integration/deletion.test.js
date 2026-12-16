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
    const everyone = Object.values(people);
    await server.db.query('INSERT INTO survey_sends (survey_id, user_ids, workspace_id) VALUES ($1, $2, $3)', [id, everyone, admin.workspaceId]);
    await server.db.query("INSERT INTO groups (name, member_ids, workspace_id) VALUES ('All', $1, $2)", [everyone, admin.workspaceId]);
    await server.db.query('UPDATE surveys SET scheduled_user_ids = $1 WHERE id = $2', [everyone, id]);
    const listed = async () => (await server.db.query(
      `SELECT user_ids, member_ids, scheduled_user_ids FROM surveys s
       JOIN survey_sends ss ON ss.survey_id = s.id JOIN groups g ON g.workspace_id = s.workspace_id WHERE s.id = $1`, [id])).rows[0];
    const left = async table => (await server.db.query(`SELECT user_id FROM ${table} WHERE survey_id = $1`, [id])).rows.map(r => r.user_id);
    return { admin, people, left, listed };
  }

  it('removes the answers and comments of a deleted person, and nobody else\'s', async () => {
    const { admin, people, left, listed } = await company();
    const other = await company();
    const remove = id => server.request('DELETE', `/api/users/${id}`, { token: admin.token });
    assert.equal((await remove(people.email)).status, 200);
    assert.deepEqual(await left('responses'), [people.slack]);
    assert.deepEqual(await listed(), { user_ids: [people.slack], member_ids: [people.slack], scheduled_user_ids: [people.slack] });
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

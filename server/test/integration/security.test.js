'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { SKIP, startServer, signup, addResponses } = require('./helpers');

const SUPER_ADMIN_ID = 'u_super_admin_test';

// Adds a web user straight to the database, the way Slack installs and imports create them
async function insertUser(server, { id, email, password, role = 'hr_admin', workspaceId }) {
  const hash = password === null ? null : await bcrypt.hash(password, 4);
  await server.db.query(
    `INSERT INTO users (id, email, name, password_hash, app_role, workspace_id, slack_workspace_id)
     VALUES ($1, $2, $3, $4, $5, $6, $6)`,
    [id, email, `Name of ${id}`, hash, role, workspaceId]
  );
}

const login = (server, body, headers) => server.request('POST', '/api/auth/login', { body, headers });

describe('security', { skip: SKIP }, () => {
  let server;
  before(async () => { server = await startServer({ env: { SUPER_ADMIN_USER_IDS: SUPER_ADMIN_ID } }); });
  after(async () => { await server?.stop(); });

  it('refuses a password equal to the email and clears it', async () => {
    const { workspaceId } = await signup(server);
    await insertUser(server, { id: 'u_placeholder', email: 'installer@example.test', password: 'installer@example.test', workspaceId });

    const res = await login(server, { email: 'installer@example.test', password: 'installer@example.test' });
    assert.equal(res.status, 401);
    const { rows } = await server.db.query('SELECT password_hash FROM users WHERE id = $1', ['u_placeholder']);
    assert.equal(rows[0].password_hash, null);
  });

  it('keeps deactivated accounts from signing in', async () => {
    const { workspaceId } = await signup(server);
    await insertUser(server, { id: 'u_left', email: 'left@example.test', password: 'still-valid-1', workspaceId });
    await server.db.query('UPDATE users SET active = false WHERE id = $1', ['u_left']);
    assert.equal((await login(server, { email: 'left@example.test', password: 'still-valid-1' })).status, 401);
  });

  it('does not accept the email as a new password', async () => {
    const res = await server.request('POST', '/api/auth/signup', {
      body: { company_name: 'Lazy Co', name: 'Lazy', email: 'lazy@example.test', password: 'lazy@example.test' },
    });
    assert.equal(res.status, 400);
  });

  it('grants nothing to someone who signs up with an admin-looking email', async () => {
    const impostor = await signup(server, { email: 'owner@example.test' });
    const res = await server.request('GET', '/api/super-admin/workspaces', { token: impostor.token });
    assert.equal(res.status, 403);
  });

  it('lets the configured super admin in, also after creating access to another workspace', async () => {
    const home = await signup(server, { company: 'Home Co' });
    const other = await signup(server, { company: 'Other Co' });
    await insertUser(server, { id: SUPER_ADMIN_ID, email: 'root@example.test', password: 'root-password-1', workspaceId: home.workspaceId });

    const session = await login(server, { email: 'root@example.test', password: 'root-password-1' });
    assert.equal(session.status, 200);
    assert.equal(session.body.user.is_super_admin, true);
    const list = await server.request('GET', '/api/super-admin/workspaces', { token: session.body.token });
    assert.equal(list.status, 200);

    const access = await server.request('POST', '/api/super-admin/create-access', {
      token: session.body.token,
      body: { slack_team_id: other.workspaceId },
    });
    assert.equal(access.status, 200);
    assert.equal(access.body.user.is_super_admin, true);
    const me = await server.request('GET', '/api/auth/me', { token: access.body.token });
    assert.equal(me.body.user.is_super_admin, true);
    assert.equal((await server.request('GET', '/api/super-admin/workspaces', { token: access.body.token })).status, 200);
  });

  it('does not report a super admin session for a token issued before the claim existed', async () => {
    // The super admin's row exists since the previous test; this token predates the `sa` claim
    const oldToken = jwt.sign({ id: SUPER_ADMIN_ID }, 'integration-test-jwt-secret', { expiresIn: '1h' });
    const me = await server.request('GET', '/api/auth/me', { token: oldToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.is_super_admin, false);
  });

  it('ignores a super admin claim the server did not issue to a configured id', async () => {
    const someone = await signup(server);
    const forged = jwt.sign({ id: someone.user.id, sa: someone.user.id }, 'integration-test-jwt-secret', { expiresIn: '1h' });
    assert.equal((await server.request('GET', '/api/super-admin/workspaces', { token: forged })).status, 403);
  });

  it('rate limits sign-in attempts per client', async () => {
    const attempt = ip => login(server, { email: 'nobody@example.test', password: 'wrong-password' }, { 'X-Forwarded-For': ip });
    for (let i = 0; i < 20; i++) assert.equal((await attempt('203.0.113.7')).status, 401);
    assert.equal((await attempt('203.0.113.7')).status, 429);
    assert.equal((await attempt('198.51.100.9')).status, 401); // another client behind the proxy
  });

  it('applies role changes and removals to existing sessions at once', async () => {
    const admin = await signup(server);
    await server.db.query("UPDATE users SET app_role = 'end_user' WHERE id = $1", [admin.user.id]);
    assert.equal((await server.request('GET', '/api/users', { token: admin.token })).status, 403);

    await server.db.query('DELETE FROM users WHERE id = $1', [admin.user.id]);
    assert.equal((await server.request('GET', '/api/auth/me', { token: admin.token })).status, 401);
  });

  it('signs in to the account whose password matches when an email is in two companies', async () => {
    const first = await signup(server, { company: 'First Co', email: 'shared@example.test', password: 'first-password' });
    const second = await signup(server, { company: 'Second Co', email: 'shared@example.test', password: 'second-password' });
    const res = await login(server, { email: 'shared@example.test', password: 'second-password' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.id, second.user.id);
    assert.notEqual(res.body.user.id, first.user.id);
  });

  it('explains instead of failing when changing a password that was never set', async () => {
    const { workspaceId } = await signup(server);
    await insertUser(server, { id: 'u_no_password', email: 'pending@example.test', password: null, workspaceId });
    const token = jwt.sign({ id: 'u_no_password' }, 'integration-test-jwt-secret', { expiresIn: '1h' });
    const res = await server.request('PUT', '/api/auth/password', {
      token,
      body: { current_password: 'anything', new_password: 'a-new-password' },
    });
    assert.equal(res.status, 400);
  });

  it('returns survey answers without saying who gave them', async () => {
    const admin = await signup(server);
    const created = await server.request('POST', '/api/surveys', {
      token: admin.token,
      body: { title: 'Pulse', questions: [{ text: 'Q1', category: 'Wellbeing' }] },
    });
    await server.db.query(
      `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id) VALUES ($1, $2, $3, true, $4)`,
      [created.body.id, admin.user.id, JSON.stringify({ answer_0: '8' }), admin.workspaceId]
    );
    await addResponses(server, created.body.id, 4, { answer_0: '8' });
    const res = await server.request('GET', `/api/surveys/${created.body.id}/results`, { token: admin.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.responses, Array(5).fill({ answers: { answer_0: '8' } }));
  });
});

describe('startup', { skip: SKIP }, () => {
  it('refuses to start without JWT_SECRET', async () => {
    await assert.rejects(startServer({ env: { JWT_SECRET: '' } }), /JWT_SECRET/);
  });
});

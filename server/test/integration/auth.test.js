'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { SKIP, startServer, signup } = require('./helpers');

describe('auth', { skip: SKIP }, () => {
  let server;
  before(async () => { server = await startServer(); });
  after(async () => { await server?.stop(); });

  it('signs a company up and logs its admin in', async () => {
    const admin = await signup(server, { company: 'Login Co' });
    assert.equal(admin.user.app_role, 'hr_admin');

    const login = await server.request('POST', '/api/auth/login', {
      body: { email: admin.email, password: admin.password },
    });
    assert.equal(login.status, 200);
    assert.ok(login.body.token);

    const me = await server.request('GET', '/api/auth/me', { token: login.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, admin.email);
  });

  it('rejects a wrong password', async () => {
    const admin = await signup(server);
    const login = await server.request('POST', '/api/auth/login', {
      body: { email: admin.email, password: 'not-the-password' },
    });
    assert.equal(login.status, 401);
  });

  it('keeps end users out of the web app', async () => {
    const admin = await signup(server);
    const hash = await bcrypt.hash('end-user-pass', 4);
    await server.db.query(
      `INSERT INTO users (id, email, name, password_hash, app_role, workspace_id, slack_workspace_id)
       VALUES ('u_end_user_1', 'member@example.test', 'Member', $1, 'end_user', $2, $2)`,
      [hash, admin.workspaceId]
    );
    const login = await server.request('POST', '/api/auth/login', {
      body: { email: 'member@example.test', password: 'end-user-pass' },
    });
    assert.equal(login.status, 403);
  });

  it('refuses requests without a valid token', async () => {
    assert.equal((await server.request('GET', '/api/users')).status, 401);
    assert.equal((await server.request('GET', '/api/users', { token: 'not-a-jwt' })).status, 401);
  });
});

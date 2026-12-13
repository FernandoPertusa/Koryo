'use strict';

// "Connect Slack" from a company that already exists: only the admin who started it can finish it
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { SKIP, TEST_JWT_SECRET, startServer, startFakeSlack, signup } = require('./helpers');

const SUPER_ADMIN = 'u_super';

describe('connecting Slack to an existing company', { skip: SKIP }, () => {
  let server, slack, team = 0;

  before(async () => {
    slack = await startFakeSlack({
      'oauth.v2.access': () => ({
        ok: true, access_token: 'xoxb-test-token', team: { id: `T_TEAM${team}`, name: 'Slack Team' }, authed_user: { id: `U_SLACK${team}` },
      }),
    });
    server = await startServer({ env: { SLACK_API_URL: slack.url, SUPER_ADMIN_USER_IDS: SUPER_ADMIN } });
  });
  beforeEach(() => { team += 1; slack.calls.length = 0; });
  after(async () => {
    await server?.stop();
    await slack?.close();
  });

  const start = async admin => {
    const { body } = await server.request('GET', '/api/slack/attach-url', { token: admin.token });
    return new URL(body.url).searchParams.get('state');
  };
  const finish = (state, token) => server.request('POST', '/api/slack/attach', { token, body: { code: 'test-code', state } });
  const workspaceOf = async email => (await server.db.query('SELECT slack_workspace_id AS id FROM users WHERE email = $1', [email])).rows[0].id;

  it('sends the browser back to the page without connecting anything or giving out a session', async () => {
    const admin = await signup(server);
    const state = await start(admin);
    const res = await fetch(`${server.url}/api/slack/oauth/callback?code=test-code&state=${state}`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    const location = new URL(res.headers.get('location'));
    assert.equal(location.origin + location.pathname, 'http://localhost:3000/slack-connected');
    assert.deepEqual(Object.fromEntries(location.searchParams), { code: 'test-code', state });
    assert.deepEqual(slack.calls, []);
    assert.equal(await workspaceOf(admin.email), admin.workspaceId);
  });

  it('connects the company and returns a session that works, for the admin who started it', async () => {
    const admin = await signup(server, { company: 'Old Name' });
    await server.request('POST', '/api/groups', { token: admin.token, body: { name: 'Design', member_ids: [admin.user.id] } });
    const res = await finish(await start(admin), admin.token);
    assert.equal(res.status, 200, server.logs.slice(-3).join(''));
    assert.equal(res.body.team.name, 'Slack Team');
    assert.equal(res.body.previousCompanyName, 'Old Name');
    assert.equal(await workspaceOf(admin.email), `T_TEAM${team}`);
    const { rows } = await server.db.query('SELECT name, member_ids FROM groups WHERE workspace_id = $1', [`T_TEAM${team}`]);
    assert.deepEqual(rows, [{ name: 'Design', member_ids: [`U_SLACK${team}`] }]);
    const me = await server.request('GET', '/api/auth/me', { token: res.body.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, admin.email);
  });

  it('changes nothing when it fails halfway, and works on the next try', async () => {
    const admin = await signup(server);
    await server.master.query(`
      CREATE FUNCTION refuse() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'master is down'; END $$ LANGUAGE plpgsql;
      CREATE TRIGGER refuse BEFORE UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION refuse();`);
    try {
      assert.equal((await finish(await start(admin), admin.token)).status, 500);
    } finally {
      await server.master.query('DROP TRIGGER refuse ON workspaces; DROP FUNCTION refuse();');
    }
    assert.equal((await server.request('GET', '/api/workspace/trial', { token: admin.token })).status, 200);
    assert.equal((await finish(await start(admin), admin.token)).status, 200);
  });

  it('keeps super admin access in the new session', async () => {
    const admin = await signup(server);
    const token = jwt.sign({ id: admin.user.id, sa: SUPER_ADMIN }, TEST_JWT_SECRET, { expiresIn: '1h' });
    const res = await finish(await start({ token }), token);
    assert.equal(res.status, 200);
    assert.equal(res.body.user.is_super_admin, true);
    assert.equal((await server.request('GET', '/api/super-admin/workspaces', { token: res.body.token })).status, 200);
  });

  it('refuses someone else\'s connection, with or without a session of their own', async () => {
    const attacker = await signup(server);
    const victim = await signup(server);
    const state = await start(attacker);
    assert.equal((await finish(state, victim.token)).status, 403);
    assert.equal((await finish(state)).status, 401);
    assert.deepEqual(slack.calls, []); // the Slack code is never spent
    assert.equal(await workspaceOf(attacker.email), attacker.workspaceId);
    assert.equal(await workspaceOf(victim.email), victim.workspaceId);
  });

  it('refuses a made-up or missing state, and a session used as one', async () => {
    const admin = await signup(server);
    for (const state of ['made-up', undefined, admin.token]) {
      const res = await finish(state, admin.token);
      assert.equal(res.status, 400, String(state));
      assert.ok(res.body.error);
    }
    assert.deepEqual(slack.calls, []);
  });

  it('does not finish a connection through the older JSON endpoint', async () => {
    const admin = await signup(server);
    const res = await server.request('GET', `/api/slack/oauth?code=test-code&state=${await start(admin)}`);
    assert.equal(res.status, 400);
    assert.equal(res.body.token, undefined);
    assert.equal(await workspaceOf(admin.email), admin.workspaceId);
  });

  it('sends a cancelled connection back to the Users page', async () => {
    const admin = await signup(server);
    const res = await fetch(`${server.url}/api/slack/oauth/callback?error=access_denied&state=${await start(admin)}`, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), 'http://localhost:3000/users?slack_error=oauth_failed');
  });
});

'use strict';

// Slack install, events, comments, polls and member sync, against a fake Slack Web API
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { SKIP, TEST_JWT_SECRET, startServer, startFakeSlack, slackSignature, eventually, addResponses } = require('./helpers');

const TEAM = { id: 'T_TEST', name: 'Test Team' };
const member = id => ({ id, team_id: TEAM.id, real_name: `Member ${id}`, profile: { email: `${id.toLowerCase()}@example.test` } });

describe('Slack flows', { skip: SKIP }, () => {
  let server, slack, adminToken;

  before(async () => {
    slack = await startFakeSlack({
      'oauth.v2.access': () => ({ ok: true, access_token: 'xoxb-test-token', team: TEAM, authed_user: { id: 'U_INSTALLER' } }),
      'users.info': () => ({ ok: true, user: { id: 'U_INSTALLER', real_name: 'Ina Staller', profile: { email: 'installer@example.test' } } }),
      'users.list': params => (params.cursor === 'page-2'
        ? { ok: true, members: [member('U_B'), { id: 'B_BOT', is_bot: true }, { id: 'U_GONE', deleted: true }], response_metadata: { next_cursor: '' } }
        : { ok: true, members: [member('U_INSTALLER'), member('U_A')], response_metadata: { next_cursor: 'page-2' } }),
    });
    server = await startServer({ env: { SLACK_API_URL: slack.url } });
  });
  after(async () => {
    await server?.stop();
    await slack?.close();
  });

  // Posts an interactivity payload the way Slack does: form-encoded and signed
  async function postInteraction(payload) {
    const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();
    const res = await fetch(`${server.url}/api/slack/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...slackSignature(body) },
      body,
    });
    assert.equal(res.status, 200);
  }
  const viewSubmission = (userId, view) => ({
    type: 'view_submission', team: { id: TEAM.id }, user: { id: userId, team_id: TEAM.id },
    api_app_id: 'A_TEST', token: 'legacy', trigger_id: 'trigger',
    view: { id: 'V_TEST', type: 'modal', private_metadata: '', ...view },
  });

  it('asks Slack only for the scopes it uses, none of which read messages', async () => {
    const { status, body } = await server.request('GET', '/api/slack/install-url');
    assert.equal(status, 200);
    const url = new URL(body.url);
    assert.deepEqual(url.searchParams.get('scope').split(','), ['chat:write', 'users:read', 'users:read.email']);
    assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:3000/api/slack/oauth/callback');
  });

  it('answers health checks with and without the /api prefix', async () => {
    assert.equal((await server.request('GET', '/health')).status, 200);
    assert.equal((await server.request('GET', '/api/health')).status, 200);
  });

  it('installs from the Slack redirect under /api without giving the installer a password', async () => {
    const res = await fetch(`${server.url}/api/slack/oauth/callback?code=test-code`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'http://localhost:3000/install-success?team=Test%20Team');

    const { rows } = await server.db.query('SELECT app_role, password_hash FROM users WHERE id = $1', ['U_INSTALLER']);
    assert.equal(rows[0].app_role, 'hr_admin');
    assert.equal(rows[0].password_hash, null);
    const setup = await server.db.query('SELECT 1 FROM password_reset_tokens WHERE user_id = $1', ['U_INSTALLER']);
    assert.equal(setup.rows.length, 1); // the setup email's link (the email itself can't be sent here)

    adminToken = jwt.sign({ id: 'U_INSTALLER' }, TEST_JWT_SECRET, { expiresIn: '1h' });
  });

  it('also finishes the install when the proxy strips /api (Tailscale Funnel)', async () => {
    const res = await fetch(`${server.url}/slack/oauth/callback?code=test-code`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'http://localhost:3000/install-success?team=Test%20Team&reinstall=1');
  });

  it('sends a cancelled install back to the login page', async () => {
    const res = await fetch(`${server.url}/api/slack/oauth/callback?error=access_denied`, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), 'http://localhost:3000/login?error=slack_oauth_failed');
  });

  it('answers Slack at /api/slack/events and rejects unsigned calls', async () => {
    const body = JSON.stringify({ type: 'url_verification', challenge: 'challenge-123', token: 'legacy' });
    const signed = await fetch(`${server.url}/api/slack/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...slackSignature(body) }, body,
    });
    assert.equal(signed.status, 200);
    assert.equal((await signed.json()).challenge, 'challenge-123');

    const unsigned = await fetch(`${server.url}/api/slack/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    });
    assert.equal(unsigned.status, 401);
  });

  it('saves a comment sent from Slack and updates it when edited', async () => {
    const survey = await server.request('POST', '/api/surveys', {
      token: adminToken,
      body: { title: 'Pulse', questions: [{ text: 'How is your workload?', category: 'Wellbeing' }] },
    });
    assert.equal(survey.status, 200);
    const comment = async () => (await server.db.query(
      'SELECT comment FROM response_comments WHERE survey_id = $1 AND user_id = $2', [survey.body.id, 'U_A']
    )).rows;
    const sendComment = text => postInteraction(viewSubmission('U_A', {
      callback_id: `comment_modal_${survey.body.id}_0`,
      state: { values: { comment_block: { comment_input: { type: 'plain_text_input', value: text } } } },
    }));

    await sendComment('Busy month');
    await eventually(async () => (await comment())[0]?.comment === 'Busy month');
    await sendComment('Busy month, but fine');
    await eventually(async () => (await comment())[0]?.comment === 'Busy month, but fine');
    assert.equal((await comment()).length, 1);
  });

  it('counts a poll answer from Slack in the results', async () => {
    const poll = await server.request('POST', '/api/surveys', {
      token: adminToken,
      body: { title: 'Lunch', questions: [{ text: 'Pizza or sushi?', type: 'choice', options: ['Pizza', 'Sushi'] }], survey_type: 'polls' },
    });
    await addResponses(server, poll.body.id, 4, { answer_0: 'Pizza' });
    await postInteraction(viewSubmission('U_A', {
      callback_id: `poll_modal_${poll.body.id}`,
      state: { values: { q0: { poll_answer_0: { type: 'static_select', selected_option: { value: 'Sushi' } } } } },
    }));
    const results = await eventually(async () => {
      const res = await server.request('GET', `/api/surveys/${poll.body.id}/results`, { token: adminToken });
      return res.body.responses?.length === 5 && res.body;
    });
    assert.equal(results.responses.filter(r => r.answers.answer_0 === 'Sushi').length, 1);
  });

  it('keeps submitted answers when the survey is opened again and left half-way', async () => {
    const questions = Array.from({ length: 6 }, (_, i) => ({ text: `Question ${i}`, category: 'Wellbeing' }));
    const { body: { id } } = await server.request('POST', '/api/surveys', { token: adminToken, body: { title: 'Long pulse', questions } });
    const submitted = { answer_0: '8', answer_5: '9' };
    const stored = async () => (await server.db.query('SELECT answers, completed FROM responses WHERE survey_id = $1', [id])).rows;
    await postInteraction(viewSubmission('U_A', {
      callback_id: `survey_confirm_${id}`,
      private_metadata: JSON.stringify({ surveyId: id, answers: submitted, workspaceId: TEAM.id }),
      state: { values: {} },
    }));
    await eventually(async () => (await stored())[0]?.completed);

    const reopened = {
      callback_id: `survey_modal_${id}`, state: { values: {} },
      private_metadata: JSON.stringify({ page: 0, surveyId: id, totalPages: 2, answers: { answer_0: '1' } }),
    };
    // Next page answers once the save is done
    await postInteraction(viewSubmission('U_A', reopened));
    assert.deepEqual(await stored(), [{ answers: submitted, completed: true }]);

    // Closing is acknowledged before saving. A second person's close marks when the first is done
    const close = userId => postInteraction({ ...viewSubmission(userId, reopened), type: 'view_closed', is_cleared: false });
    await close('U_A');
    await close('U_B');
    const rows = await eventually(async () => { const r = await stored(); return r.length === 2 && r; });
    assert.deepEqual(rows.find(r => r.completed), { answers: submitted, completed: true });
    assert.deepEqual(rows.find(r => !r.completed), { answers: { answer_0: '1' }, completed: false });
  });

  it('syncs every page of Slack members, without passwords', async () => {
    const res = await server.request('GET', '/api/users/sync', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.body.synced, 3);
    assert.equal(slack.calls.filter(c => c.method === 'users.list').length, 2);

    const { rows } = await server.db.query(
      "SELECT id, password_hash FROM users WHERE workspace_id = $1 AND is_slack_member ORDER BY id", [TEAM.id]
    );
    assert.deepEqual(rows.map(r => r.id), ['U_A', 'U_B', 'U_INSTALLER']);
    assert.ok(rows.every(r => r.password_hash === null));
  });

  it('says what to do when Slack rejects the sync', async () => {
    slack.fail('users.list', 'token_revoked');
    const res = await server.request('GET', '/api/users/sync', { token: adminToken });
    slack.fail('users.list', null);
    assert.equal(res.status, 502);
    assert.match(res.body.error, /connect Slack again/i);
    assert.match(res.body.error, /token_revoked/);
  });
});

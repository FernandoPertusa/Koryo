'use strict';

// Survey delivery and reminders over Slack, against a fake Slack Web API
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { SKIP, TEST_JWT_SECRET, startServer, startFakeSlack } = require('./helpers');

const TEAM = { id: 'T_DELIVERY', name: 'Delivery Team' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

describe('survey delivery', { skip: SKIP }, () => {
  let server, slack, token, surveyId;
  let inFlight = 0;
  let maxInFlight = 0;
  const recipients = [...Array.from({ length: 11 }, (_, i) => `U_${i + 1}`), 'U_CLOSED'];

  before(async () => {
    slack = await startFakeSlack({
      'oauth.v2.access': () => ({ ok: true, access_token: 'xoxb-delivery', team: TEAM, authed_user: { id: 'U_ADMIN' } }),
      'users.info': () => ({ ok: true, user: { id: 'U_ADMIN', real_name: 'Admin', profile: { email: 'admin@example.test' } } }),
      'chat.postMessage': async params => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await sleep(100);
        inFlight--;
        if (params.channel === 'U_CLOSED') return { ok: false, error: 'channel_not_found' };
        return { ok: true, ts: `${Date.now()}.000100`, channel: `D_${params.channel}` };
      },
    });
    server = await startServer({ env: { SLACK_API_URL: slack.url } });
    const install = await fetch(`${server.url}/api/slack/oauth/callback?code=delivery`, { redirect: 'manual' });
    assert.equal(install.status, 302);
    token = jwt.sign({ id: 'U_ADMIN' }, TEST_JWT_SECRET, { expiresIn: '1h' });

    for (const id of recipients) {
      await server.db.query(
        `INSERT INTO users (id, name, email, app_role, workspace_id, slack_workspace_id, is_slack_member)
         VALUES ($1, $1, NULL, 'end_user', $2, $2, true)`,
        [id, TEAM.id]
      );
    }
    const survey = await server.request('POST', '/api/surveys', {
      token, body: { title: 'Weekly pulse', questions: [{ text: 'How was your week?', category: 'Wellbeing' }] },
    });
    surveyId = survey.body.id;
  });
  after(async () => {
    await server?.stop();
    await slack?.close();
  });

  it('sends Slack DMs a few at a time and skips people it cannot reach', async () => {
    const res = await server.request('POST', `/api/surveys/${surveyId}/send`, { token, body: { user_ids: recipients } });
    assert.equal(res.status, 200);
    assert.equal(res.body.slack, 11);
    assert.ok(maxInFlight > 1 && maxInFlight <= 5, `expected 2-5 messages in flight, saw ${maxInFlight}`);

    const { rows } = await server.db.query('SELECT message_timestamps FROM survey_sends WHERE survey_id = $1', [surveyId]);
    assert.equal(rows[0].message_timestamps.length, 11);
  });

  it('reminds everyone it can, even when one DM fails', async () => {
    const res = await server.request('POST', `/api/surveys/${surveyId}/remind`, { token, body: { message: 'A minute of your time?' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.reminded, 11);
  });
});

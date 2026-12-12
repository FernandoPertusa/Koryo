'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, startServer, signup } = require('./helpers');

describe('startup', { skip: SKIP }, () => {
  it('exits instead of hanging when the database is unreachable', async () => {
    await assert.rejects(
      startServer({ env: { DATABASE_URL: 'postgres://postgres:nothing@127.0.0.1:9/none' } }),
      /exited with code 1/
    );
  });

  it('runs one-time data fixes once, so people who join later keep the product tour', async () => {
    const server = await startServer();
    try {
      await signup(server, { company: 'Joined before a restart' });
      await server.restart();
      await signup(server, { company: 'Joined after a restart' });
      await server.restart();

      const tours = await server.db.query("SELECT count(*)::int AS n FROM user_preferences WHERE key = 'tour_completed'");
      assert.equal(tours.rows[0].n, 0);
      const ran = await server.db.query('SELECT name FROM schema_migrations ORDER BY name');
      assert.deepEqual(ran.rows.map(r => r.name), [
      '2026-12-complete-slack-poll-answers', '2026-12-hash-reset-tokens', '2026-12-mark-pre-tour-users', '2026-12-remove-slackbot',
    ]);

      const { rows } = await server.db.query('SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()');
      const names = rows.map(r => r.indexname);
      for (const index of ['users_lower_email_idx', 'survey_sends_survey_sent_idx', 'response_comments_survey_user_question_key']) {
        assert.ok(names.includes(index), `missing index ${index}`);
      }
    } finally {
      await server.stop();
    }
  });
});

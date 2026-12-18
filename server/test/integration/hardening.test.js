'use strict';

// What outsiders can learn or do with errors, reset links and uploaded files
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const XLSX = require('xlsx');
const { SKIP, startServer, startFakeSmtp, signup } = require('./helpers');

const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

describe('error messages', { skip: SKIP }, () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server?.stop());

  it('keeps internal errors in the log and out of the response', async () => {
    const { token } = await signup(server);
    const res = await server.request('PUT', '/api/groups/not-a-number', { token, body: { name: 'x', member_ids: [] } });
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { error: 'Something went wrong on our side. Please try again.' });
    const logs = server.logs.join('');
    assert.match(logs, /PUT \/api\/groups\/:id/);
    assert.match(logs, /invalid input syntax for type integer/);
  });

  it('answers a malformed body with plain JSON, without a stack trace', async () => {
    const res = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":',
    });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Invalid request' });
  });

  it('treats a survey link with an unreadable code as an invalid link', async () => {
    for (const [method, path] of [['GET', '/api/survey/token/nope'], ['POST', '/api/survey/token/nope/submit']]) {
      const res = await server.request(method, path, method === 'POST' ? { body: { answers: {} } } : {});
      assert.equal(res.status, 404, `${method} ${path}`);
    }
  });
});

describe('password reset links', { skip: SKIP }, () => {
  let server, smtp;
  before(async () => {
    smtp = await startFakeSmtp();
    // Login and sender differ, as with a sending service like Resend
    server = await startServer({ env: { ...smtp.env, SMTP_USER: 'resend', SMTP_FROM: 'info@example.test' } });
  });
  after(async () => {
    await server?.stop();
    await smtp?.close();
  });

  const reset = (token, new_password) => server.request('POST', '/api/auth/reset-password', { body: { token, new_password } });

  it('stores only a hash of the emailed code, which works once', async () => {
    const { email, user } = await signup(server);
    const sent = await server.request('POST', '/api/auth/forgot-password', { body: { email } });
    assert.equal(sent.status, 200);
    const code = smtp.emails.at(-1).match(/reset-password\?token=([0-9a-f]{64})/)[1];
    assert.match(smtp.emails.at(-1), /^From: "?Koryo"? <info@example\.test>$/m);

    const { rows } = await server.db.query('SELECT token FROM password_reset_tokens WHERE user_id = $1', [user.id]);
    assert.deepEqual(rows, [{ token: sha256(code) }]);

    // What a leaked database or backup holds is useless as a code
    assert.equal((await reset(rows[0].token, 'brand-new-pass-1')).status, 400);
    assert.equal((await reset(code, 'brand-new-pass-1')).status, 200);
    assert.equal((await reset(code, 'brand-new-pass-2')).status, 400);
    const login = await server.request('POST', '/api/auth/login', { body: { email, password: 'brand-new-pass-1' } });
    assert.equal(login.status, 200);
  });

  it('tells the admin when the mail server rejects an address', async () => {
    const { token } = await signup(server);
    const created = await server.request('POST', '/api/users', { token, body: { email: 'rejected@example.test', app_role: 'hr_admin' } });
    assert.equal(created.status, 200);
    const res = await server.request('POST', `/api/users/${created.body.user.id}/send-setup-email`, { token });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /rejected this email address/);
  });

  it('keeps links sent before the change working', async () => {
    const { user } = await signup(server);
    const code = crypto.randomBytes(32).toString('hex');
    await server.db.query("INSERT INTO password_reset_tokens (token, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 hour')", [code, user.id]);
    await server.db.query("DELETE FROM schema_migrations WHERE name = '2026-12-hash-reset-tokens'");
    // Codes the first test already stored hashed would be hashed twice by re-running the migration
    await server.db.query('DELETE FROM password_reset_tokens WHERE user_id <> $1', [user.id]);
    await server.restart();
    assert.equal((await reset(code, 'brand-new-pass-3')).status, 200);
  });
});

describe('user import', { skip: SKIP }, () => {
  let server, admin;
  before(async () => {
    server = await startServer();
    admin = await signup(server);
  });
  after(() => server?.stop());

  async function upload(contents) {
    const form = new FormData();
    form.append('file', new Blob([contents]), 'users.xlsx');
    const res = await fetch(`${server.url}/api/users/import`, {
      method: 'POST', headers: { Authorization: `Bearer ${admin.token}` }, body: form,
    });
    return { status: res.status, body: await res.json() };
  }
  const workbook = rows => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Users');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  };

  it('imports people, with their dates, from an Excel file', async () => {
    const res = await upload(workbook([
      { Name: 'Nora New', Email: 'Nora@example.test', 'Job Role': 'Designer', 'Start Date': '2026-03-09', Access: 'End User' },
      { Name: 'No Email' },
    ]));
    assert.equal(res.status, 200);
    assert.equal(res.body.created, 1);
    assert.equal(res.body.skipped, 1);
    const { rows } = await server.db.query(
      "SELECT name, role, app_role, join_date::text AS join_date FROM users WHERE email = 'nora@example.test' AND workspace_id = $1", [admin.workspaceId]
    );
    assert.deepEqual(rows, [{ name: 'Nora New', role: 'Designer', app_role: 'end_user', join_date: '2026-03-09' }]);
  });

  it('imports the rest when a row has a mistyped date', async () => {
    const res = await upload(workbook([
      { Name: 'Typo', Email: 'typo@example.test', 'Start Date': '12/31/20260' },
      { Name: 'Fine', Email: 'fine@example.test', 'Start Date': '2026-01-02' },
    ]));
    assert.equal(res.status, 200);
    assert.equal(res.body.created, 2);
    assert.deepEqual(res.body.errors, ['typo@example.test: start date not understood, left out']);
  });

  it('re-imports its own template without changes', async () => {
    const res = await fetch(`${server.url}/api/users/template`, { headers: { Authorization: `Bearer ${admin.token}` } });
    assert.equal(res.status, 200);
    const again = await upload(Buffer.from(await res.arrayBuffer()));
    assert.equal(again.status, 200);
    assert.equal(again.body.created, 0);
    assert.equal(again.body.updated, 4);
  });

  it('explains a file it cannot read and one that is too big', async () => {
    const broken = await upload(Buffer.concat([Buffer.from('PK\x03\x04'), crypto.randomBytes(200)]));
    assert.equal(broken.status, 400);
    assert.match(broken.body.error, /could not be read/);
    const big = await upload(Buffer.alloc(5 * 1024 * 1024 + 1));
    assert.equal(big.status, 413);
    assert.match(big.body.error, /5 MB/);
  });
});

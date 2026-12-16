// Runs the real server (index.js) as a child process against a pair of throwaway databases, so
// tests can exercise it end to end over HTTP.
//
// TEST_DATABASE_URL must point at a disposable Postgres (a CI service container or a temporary
// local container) as a user allowed to CREATE DATABASE. Every server gets its own fresh client
// and master databases, dropped again when it stops. Never point it at a database with real
// data. Without TEST_DATABASE_URL the integration tests are skipped.
'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const TEST_JWT_SECRET = 'integration-test-jwt-secret';
const TEST_SIGNING_SECRET = 'integration-test-signing-secret';
const SKIP = ADMIN_URL ? false : 'TEST_DATABASE_URL is not set';

function databaseUrl(name) {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

async function withAdmin(fn) {
  const client = new Client({ connectionString: ADMIN_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The server only starts listening once its startup migrations are done, so a healthy
// /health also means the schema is in place.
async function waitUntilHealthy(url, child, logs, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited with code ${child.exitCode} during startup:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await sleep(100);
  }
  throw new Error(`Server was not healthy after ${timeoutMs} ms:\n${logs.join('')}`);
}

// Starts the server on a free port with fresh databases. `env` adds to or overrides the
// test environment. Returns helpers to call the API and to query its databases directly.
async function startServer({ env = {} } = {}) {
  const suffix = crypto.randomBytes(4).toString('hex');
  const clientDb = `koryo_it_${suffix}`;
  const masterDb = `koryo_it_${suffix}_master`;
  await withAdmin(async admin => {
    await admin.query(`CREATE DATABASE ${clientDb}`);
    await admin.query(`CREATE DATABASE ${masterDb}`);
  });

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const logs = [];
  const serverEnv = {
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    PORT: String(port),
    DATABASE_URL: databaseUrl(clientDb),
    MASTER_DATABASE_URL: databaseUrl(masterDb),
    DATABASE_SSL: 'false',
    JWT_SECRET: TEST_JWT_SECRET,
    SLACK_SIGNING_SECRET: TEST_SIGNING_SECRET,
    SLACK_CLIENT_ID: 'test-client-id',
    SLACK_CLIENT_SECRET: 'test-client-secret',
    STRIPE_SECRET_KEY: 'sk_test_integration',
    APP_URL: 'http://localhost:3000',
    // Nothing listens on port 9: email and AI calls fail at once instead of leaving the machine
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '9',
    SMTP_SECURE: 'false',
    SMTP_USER: 'koryo@example.test',
    OLLAMA_URL: 'http://127.0.0.1:9/api/generate',
    ...env,
  };
  let child;
  const launch = () => {
    child = spawn(process.execPath, [path.join(__dirname, '..', '..', 'index.js')], {
      // A neutral working directory keeps dotenv from loading a developer's real server/.env
      cwd: os.tmpdir(),
      env: serverEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', chunk => logs.push(chunk.toString()));
    child.stderr.on('data', chunk => logs.push(chunk.toString()));
  };
  const kill = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    await exited;
  };
  launch();

  const db = new Client({ connectionString: databaseUrl(clientDb) });
  const master = new Client({ connectionString: databaseUrl(masterDb) });

  async function stop() {
    await kill();
    await db.end().catch(() => {});
    await master.end().catch(() => {});
    await withAdmin(async admin => {
      await admin.query(`DROP DATABASE IF EXISTS ${clientDb} WITH (FORCE)`);
      await admin.query(`DROP DATABASE IF EXISTS ${masterDb} WITH (FORCE)`);
    });
  }

  try {
    await waitUntilHealthy(url, child, logs);
    await db.connect();
    await master.connect();
  } catch (error) {
    await stop();
    throw error;
  }

  // Calls the API; JSON in, JSON (or text) out.
  async function request(method, pathname, { token, body, headers = {} } = {}) {
    const res = await fetch(url + pathname, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }

  // Stops the server and starts it again on the same databases, as a deploy or crash would
  async function restart() {
    await kill();
    launch();
    await waitUntilHealthy(url, child, logs);
  }

  return { url, db, master, logs, request, restart, stop };
}

// Creates a company through the public signup and returns its admin's session.
async function signup(server, { company = 'Acme', name = 'Ada Admin', email, password = 'correct-horse-1' } = {}) {
  const address = email || `admin-${crypto.randomBytes(4).toString('hex')}@example.test`;
  // Each signup comes from its own client address behind the (trusted, loopback) proxy, so
  // tests can create more companies than one address is allowed to
  const clientIp = `198.18.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  const res = await server.request('POST', '/api/auth/signup', {
    body: { company_name: company, name, email: address, password },
    headers: { 'X-Forwarded-For': clientIp },
  });
  if (res.status !== 200) throw new Error(`Signup failed (${res.status}): ${JSON.stringify(res.body)}`);
  const { rows } = await server.db.query('SELECT workspace_id FROM users WHERE id = $1', [res.body.user.id]);
  return { token: res.body.token, user: res.body.user, email: address, password, workspaceId: rows[0].workspace_id };
}

// Completes a survey for `count` made-up people, for tests that need results to be shown
async function addResponses(server, surveyId, count, answers = {}) {
  for (let i = 0; i < count; i += 1) {
    await server.db.query('INSERT INTO responses (survey_id, user_id, answers, completed) VALUES ($1, $2, $3, true)',
      [surveyId, `filler_${i}`, JSON.stringify(answers)]);
  }
}

// A stand-in for Slack's Web API. `handlers` maps a method name ('users.list') to a function of
// the call's params that returns the reply; other methods reply { ok: true }. Every call is
// recorded in `calls`. Pass `url` to the server as SLACK_API_URL.
async function startFakeSlack(handlers = {}) {
  const calls = [];
  const failures = {};
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake-slack');
    const method = url.pathname.replace(/^\//, '');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const params = Object.fromEntries(url.searchParams);
    if (raw) {
      const isJson = (req.headers['content-type'] || '').includes('application/json');
      Object.assign(params, isJson ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)));
    }
    calls.push({ method, params });
    const reply = failures[method] ? { ok: false, error: failures[method] }
      : handlers[method] ? await handlers[method](params) : { ok: true };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    calls,
    // Makes a method answer with this Slack error until called again with null
    fail: (method, error) => { failures[method] = error; },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }),
  };
}

// A stand-in for the SMTP server. It accepts every email except to rejected@… . `env` points the server at it and
// `emails` holds the raw messages, with quoted-printable line wraps undone.
async function startFakeSmtp() {
  const emails = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = '';
    let message = null; // the lines of the email being received, once DATA starts
    socket.write('220 fake\r\n');
    socket.on('data', chunk => {
      buffer += chunk;
      for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (message) {
          if (line !== '.') { message.push(line); continue; }
          emails.push(message.join('\n').replace(/=\n/g, '').replace(/=3D/g, '='));
          message = null;
          socket.write('250 ok\r\n');
        } else if (/^EHLO/i.test(line)) socket.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
        else if (/^RCPT TO:<rejected@/i.test(line)) socket.write('550 no such user\r\n');
        else if (/^DATA/i.test(line)) { message = []; socket.write('354 go\r\n'); }
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    emails,
    env: { SMTP_PORT: String(server.address().port), SMTP_PASSWORD: 'unused' },
    close: () => new Promise(resolve => { for (const s of sockets) s.destroy(); server.close(resolve); }),
  };
}

// Headers that make a request body look like it came from Slack (signed with the test secret)
function slackSignature(body) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = 'v0=' + crypto.createHmac('sha256', TEST_SIGNING_SECRET).update(`v0:${timestamp}:${body}`).digest('hex');
  return { 'X-Slack-Request-Timestamp': timestamp, 'X-Slack-Signature': signature };
}

// Waits until `check` returns something truthy (e.g. a row a background handler writes)
async function eventually(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Condition not met in time');
    await sleep(50);
  }
}

module.exports = { SKIP, TEST_JWT_SECRET, startServer, signup, addResponses, startFakeSlack, startFakeSmtp, slackSignature, eventually };

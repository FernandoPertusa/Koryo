require('dotenv').config();

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const masterPool = require('./db-master');
const { validTimeZone, formatDeadline } = require('./deadline');
const {
  CATEGORY_LIST, categorizeSchema, suggestSchema, normalizeClassification, createArrayItemExtractor, readOllamaStream,
} = require('./ai-helpers');
const { computeInsights, trendAlerts, MIN_RESPONSES } = require('./insights');
const { sampleSurveys } = require('./sample-data');
const { escapeHtml } = require('./email-html');
const { cleanAnswers, missingAnswers } = require('./survey-answers');
const { mapWithConcurrency } = require('./concurrency');
const { buildAnalysisPrompt, analysisSchema, extractHeadline, finalizeSummary } = require('./analysis-prompt');
const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

// JWT_SECRET signs every session and derives the bot-token encryption key, so there is no safe
// default: refuse to start without it rather than fall back to a value anyone can read here.
if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable must be set');
}
const JWT_SECRET = process.env.JWT_SECRET;

// Encryption key derived from JWT_SECRET — no extra env var needed
const ENCRYPTION_KEY = crypto.scryptSync(JWT_SECRET, 'koryo-enc-salt-v1', 32);

function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return iv.toString('hex') + ':' + encrypted.toString('hex');
}

function decrypt(text) {
  try {
    const [ivHex, encHex] = text.split(':');
    if (!ivHex || !encHex) return text; // not encrypted (legacy), return as-is
    const decipher = crypto.createDecipheriv('aes-256-cbc', ENCRYPTION_KEY, Buffer.from(ivHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return text; // fallback for unencrypted legacy tokens
  }
}

// Slack's Web API. Overridable so the integration tests can point the server at a fake Slack.
const SLACK_API_URL = process.env.SLACK_API_URL || 'https://slack.com/api/';

// Bot token cache for setInterval (avoids master DB lookup on every tick)
const botTokenCache = new Map();
async function getBotToken(workspaceId) {
  if (!workspaceId) return process.env.SLACK_BOT_TOKEN;
  if (botTokenCache.has(workspaceId)) return botTokenCache.get(workspaceId);
  try {
    const res = await masterPool.query(
      'SELECT bot_token FROM workspaces WHERE slack_team_id = $1', [workspaceId]
    );
    const token = res.rows[0] ? decrypt(res.rows[0].bot_token) : process.env.SLACK_BOT_TOKEN;
    botTokenCache.set(workspaceId, token);
    setTimeout(() => botTokenCache.delete(workspaceId), 300_000); // cache 5 min
    return token;
  } catch {
    return process.env.SLACK_BOT_TOKEN;
  }
}

// Pooled: a survey send reuses a few open SMTP connections instead of a new TLS handshake per email
const mailer = nodemailer.createTransport({
  pool: true,
  maxConnections: 3,
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 465,
  secure: process.env.SMTP_SECURE !== 'false',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
});

// Local AI (Ollama) — replaces the old Anthropic-hosted calls. OLLAMA_URL can point
// at a container on this same box, or at someone else's AI gateway endpoint instead.
// The model runs on CPU, so loading it takes ~15 s: keep it in memory a while after each use.
const AI_URL = process.env.OLLAMA_URL || 'http://ollama:11434/api/generate';
const AI_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:7b-instruct';
const AI_FAST_MODEL = process.env.OLLAMA_FAST_MODEL || AI_MODEL; // short classification tasks
const AI_KEEP_ALIVE = process.env.OLLAMA_KEEP_ALIVE || '30m';

function aiHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.AI_GATEWAY_KEY) headers['X-Gateway-Key'] = process.env.AI_GATEWAY_KEY;
  return headers;
}

// `format` is 'json' or a JSON schema. With `onText`, the answer is streamed: onText gets each
// piece as the model writes it. `signal` aborts the request (and with it the generation).
async function callLocalAI(prompt, { json = false, format, maxTokens = 500, model = AI_MODEL, onText, signal } = {}) {
  const fmt = format || (json ? 'json' : undefined);
  const resp = await fetch(AI_URL, {
    method: 'POST',
    headers: aiHeaders(),
    signal,
    body: JSON.stringify({
      model,
      prompt,
      stream: !!onText,
      keep_alive: AI_KEEP_ALIVE,
      ...(fmt ? { format: fmt } : {}),
      options: { temperature: 0.3, num_predict: maxTokens },
    }),
  });
  if (!resp.ok) throw new Error(`Local AI backend error: ${resp.status} ${await resp.text()}`);
  if (onText) return readOllamaStream(resp.body, onText);
  const data = await resp.json();
  return data.response;
}

// Loads the model into memory without generating anything, so the user's first request
// doesn't pay the load time. Fire and forget.
function warmUpLocalAI(model = AI_MODEL) {
  fetch(AI_URL, { method: 'POST', headers: aiHeaders(), body: JSON.stringify({ model, keep_alive: AI_KEEP_ALIVE }) })
    .then(r => r.text())
    .catch(e => console.warn('AI warm-up failed:', e.message));
}

// Streams events to the browser as NDJSON, one JSON object per line, each sent right away.
function startNdjson(res) {
  res.status(200);
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  return event => res.write(JSON.stringify(event) + '\n');
}

const wantsStream = req => (req.headers.accept || '').includes('application/x-ndjson');

// Aborts when the browser goes away, so a closed tab doesn't keep the CPU busy generating
function abortOnDisconnect(res) {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  return controller.signal;
}

function safeParseJSON(str, fallback = {}) {
  if (!str) return fallback;
  if (typeof str === 'object') return str; // pg auto-parses JSONB columns to objects
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

// Super admins are named by user id in SUPER_ADMIN_USER_IDS (comma-separated), never by email:
// self-signup doesn't verify that an address belongs to whoever signs up with it.
const SUPER_ADMIN_USER_IDS = new Set(
  (process.env.SUPER_ADMIN_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean)
);
const ownSuperAdminId = user => (SUPER_ADMIN_USER_IDS.has(user.id) ? user.id : undefined);

// `superAdminId` marks a super admin's session. It stays the super admin's own user id when they
// switch into an account in another workspace, so removing them from the env var revokes it.
function createToken(user, superAdminId = ownSuperAdminId(user)) {
  return jwt.sign(
    {
      id: user.id, email: user.email, app_role: user.app_role, slack_team_id: user.slack_workspace_id,
      ...(superAdminId ? { sa: superAdminId } : {}),
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// What the frontend is told about the signed-in user
function publicUser(user, superAdminId = ownSuperAdminId(user)) {
  return { id: user.id, name: user.name, email: user.email, app_role: user.app_role, is_super_admin: !!superAdminId };
}

const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// Returns why a new password is not acceptable, or null when it is
function passwordProblem(password, email) {
  if (typeof password !== 'string' || password.length < 6) return 'Password must be at least 6 characters';
  if (email && sameText(password, email)) return 'Password cannot be your email address';
  return null;
}

// The token says who is calling. Whether that account still exists, its role and its workspace
// come from the database on every request, so a demoted or removed user loses access at once
// instead of when the token expires.
async function requireAuth(req, res, next) {
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  let claims;
  try {
    claims = jwt.verify(auth.slice(7), JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  // Other tokens signed with the same secret (e.g. the Slack attach state) are not sessions
  if (!claims.id || claims.purpose) return res.status(401).json({ error: 'Invalid or expired token' });
  try {
    const { rows } = await pool.query(
      'SELECT id, name, email, app_role, slack_workspace_id, active FROM users WHERE id = $1',
      [claims.id]
    );
    const user = rows[0];
    if (!user || user.active === false) return res.status(401).json({ error: 'Invalid or expired token' });
    req.user = { id: user.id, name: user.name, email: user.email, app_role: user.app_role, slack_team_id: user.slack_workspace_id };
    req.workspaceId = user.slack_workspace_id || null;
    req.superAdminId = typeof claims.sa === 'string' && SUPER_ADMIN_USER_IDS.has(claims.sa) ? claims.sa : undefined;
    next();
  } catch (error) {
    console.error('Session lookup failed:', error.message);
    res.status(500).json({ error: 'Could not verify your session' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.app_role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

function requireSuperAdmin(req, res, next) {
  if (!req.superAdminId) return res.status(403).json({ error: 'Forbidden' });
  next();
}



const { App, ExpressReceiver } = require('@slack/bolt');
const pool = require('./db');

// Where emails and redirects point. No hosted default: links in emails carry sign-in codes
const APP_URL = process.env.APP_URL || 'http://localhost:3000';

// Password links: the email carries the code and the database only its hash, so reading the
// database or a backup doesn't let anyone use a pending link
const hashResetCode = code => crypto.createHash('sha256').update(String(code)).digest('hex');
async function createPasswordLink(userId, hours) {
  const code = crypto.randomBytes(32).toString('hex');
  await pool.query(
    'INSERT INTO password_reset_tokens (token, user_id, expires_at) VALUES ($1, $2, $3)',
    [hashResetCode(code), userId, new Date(Date.now() + hours * 60 * 60 * 1000)]
  );
  return `${APP_URL}/reset-password?token=${code}`;
}

// Slack posts events and interactivity to /api/slack/events when the API shares a host with the
// frontend under /api (the tunnel's nginx edge keeps that prefix; Tailscale Funnel strips it).
const receiver = new ExpressReceiver({
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  endpoints: { events: '/slack/events', eventsUnderApi: '/api/slack/events' },
});

// The API is reached only through reverse proxies on private addresses (Tailscale Serve/Funnel
// via the Docker bridge, or the tunnel's nginx edge). Trust X-Forwarded-For hops added by
// loopback and private addresses only: req.ip is then the first public address in the chain, the
// real client, and a client can't choose its own rate-limit key by sending the header itself.
receiver.app.set('trust proxy', 'loopback, linklocal, uniquelocal');

// Simple in-memory fixed-window rate limiter, keyed by IP. Good enough for a single-instance
// deployment; resets on restart and isn't shared across replicas.
const rateLimitWindows = [];
function rateLimit({ windowMs, max, message = 'Too many requests, please try again shortly' }) {
  const hits = new Map();
  rateLimitWindows.push({ hits, windowMs });
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const hit = hits.get(key);
    if (!hit || now - hit.windowStart > windowMs) {
      hits.set(key, { count: 1, windowStart: now });
    } else {
      hit.count++;
      if (hit.count > max) return res.status(429).json({ error: message });
    }
    next();
  };
}

// Forget finished windows, so the maps don't keep every address ever seen
setInterval(() => {
  const now = Date.now();
  for (const { hits, windowMs } of rateLimitWindows) {
    for (const [key, hit] of hits) if (now - hit.windowStart > windowMs) hits.delete(key);
  }
}, 60_000).unref();

// Against password guessing, account probing and reset-email spam
const loginRateLimit = rateLimit({ windowMs: 15 * 60_000, max: 20, message: 'Too many sign-in attempts, please try again in a few minutes' });
const lookupEmailRateLimit = rateLimit({ windowMs: 15 * 60_000, max: 30 });
const forgotPasswordRateLimit = rateLimit({ windowMs: 60 * 60_000, max: 5, message: 'Too many reset requests, please try again later' });
const resetPasswordRateLimit = rateLimit({ windowMs: 15 * 60_000, max: 20 });

receiver.app.use(require('express').json());

// Logs the real error and answers with a generic one: messages can carry SQL, hosts or emails
function serverError(res, error) {
  console.error(`${res.req.method} ${res.req.route?.path || res.req.path} failed:`, error);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
}

receiver.app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, ngrok-skip-browser-warning, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// Tailscale Serve/Funnel's path-mounted proxy (used to share one host:443 between this API and
// the frontend) strips the /api prefix it mounts on before forwarding. Every real route here is
// under /api except /health, so put it back when it's missing.
receiver.app.use((req, res, next) => {
  if (req.url !== '/health' && !req.url.startsWith('/api/')) {
    req.url = '/api' + req.url;
  }
  next();
});

// Also under /api, for proxies that keep the prefix (koryo-edge)
receiver.app.get(['/health', '/api/health'], (req, res) => {
  res.json({ status: 'ok' });
});

// Public: get workspace display name by ID (used by login page to show workspace context)
receiver.app.get('/api/workspace/info', async (req, res) => {
  try {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'id required' });
    const result = await masterPool.query(
      'SELECT team_name FROM workspaces WHERE slack_team_id = $1', [id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Workspace not found' });
    res.json({ team_name: result.rows[0].team_name });
  } catch (e) {
    serverError(res, e);
  }
});

// Auth: look up workspaces for a given email (step 1 of email-first login)
receiver.app.post('/api/auth/lookup-email', lookupEmailRateLimit, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });
    const result = await pool.query(
      `SELECT DISTINCT workspace_id FROM users
       WHERE LOWER(email) = LOWER($1) AND app_role != 'end_user' AND workspace_id IS NOT NULL AND active IS NOT FALSE`,
      [email.trim()]
    );
    if (result.rows.length === 0) return res.json({ workspaces: [] });
    const workspaceIds = result.rows.map(r => r.workspace_id);
    const masterResult = await masterPool.query(
      `SELECT slack_team_id AS id, team_name AS name FROM workspaces WHERE slack_team_id = ANY($1)`,
      [workspaceIds]
    );
    const masterMap = new Map(masterResult.rows.map(r => [r.id, r.name]));
    const workspaces = workspaceIds.map(id => ({ id, name: masterMap.get(id) || id }));
    res.json({ workspaces });
  } catch (e) {
    serverError(res, e);
  }
});

// Auth: login
receiver.app.post('/api/auth/login', loginRateLimit, async (req, res) => {
  try {
    const { email, password, workspace_id } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    // One address can have an account in several companies. Without a workspace, sign in to the
    // oldest one whose password matches instead of to whichever row comes first.
    // Deactivated accounts (people who left the Slack workspace) can't sign in
    const { rows: accounts } = workspace_id
      ? await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND workspace_id = $2 AND active IS NOT FALSE LIMIT 1', [email, workspace_id])
      : await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND active IS NOT FALSE ORDER BY created_at LIMIT 5', [email]);
    if (accounts.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
    const webAccounts = accounts.filter(u => u.app_role !== 'end_user');
    if (webAccounts.length === 0) return res.status(403).json({ error: 'No access to the web app' });
    const withPassword = webAccounts.filter(u => u.password_hash);
    if (withPassword.length === 0) return res.status(401).json({ error: 'Please check your email to set your password first.' });
    for (const user of withPassword) {
      if (!(await bcrypt.compare(password, user.password_hash))) continue;
      // Older Slack installs set the member's email as a placeholder password, which anyone who
      // knows the address could use. Refuse it and make the owner choose a real one.
      if (sameText(password, user.email)) {
        await pool.query('UPDATE users SET password_hash = NULL, needs_setup = true WHERE id = $1', [user.id]);
        return res.status(401).json({ error: 'Please set a new password with "Forgot password" first.' });
      }
      return res.json({ token: createToken(user), user: publicUser(user) });
    }
    res.status(401).json({ error: 'Invalid credentials' });
  } catch (error) {
    serverError(res, error);
  }
});

// Auth: get current user
receiver.app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT id, name, email, app_role FROM users WHERE id = $1', [req.user.id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'User not found' });
    // Only the session's own claim counts: an old token without it is not a super admin session
    res.json({ user: publicUser(result.rows[0], req.superAdminId ?? null) });
  } catch (error) {
    serverError(res, error);
  }
});

// Auth: change password (requires current password)
receiver.app.put('/api/auth/password', requireAuth, async (req, res) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) return res.status(400).json({ error: 'Both fields are required' });
    const result = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: 'User not found' });
    const problem = passwordProblem(new_password, user.email);
    if (problem) return res.status(400).json({ error: problem });
    if (!user.password_hash) return res.status(400).json({ error: 'Set your password from the email link first' });
    const valid = await bcrypt.compare(current_password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
    const hash = await bcrypt.hash(new_password, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user.id]);
    res.json({ updated: true });
  } catch (error) {
    serverError(res, error);
  }
});

// Auth: forgot password — send reset email
receiver.app.post('/api/auth/forgot-password', forgotPasswordRateLimit, async (req, res) => {
  try {
    const { email, workspace_id } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const result = workspace_id
      ? await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND workspace_id = $2 LIMIT 1', [email, workspace_id])
      : await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
    // Always return success to avoid email enumeration
    if (!result.rows[0]) return res.json({ sent: true });
    const user = result.rows[0];
    const resetLink = await createPasswordLink(user.id, 24);
    await mailer.sendMail({
      from: `"Koryo" <${process.env.SMTP_USER}>`,
      to: user.email,
      subject: 'Reset your Koryo password',
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#f9f9fb;border-radius:12px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="display:inline-block;background:#111827;border-radius:10px;padding:10px 14px;">
              <span style="color:#818CF8;font-size:1.1rem;font-weight:700;letter-spacing:-0.3px;">koryo</span>
            </div>
          </div>
          <h2 style="color:#111827;font-size:1.1rem;margin-bottom:8px;">Reset your password</h2>
          <p style="color:#6B7280;font-size:0.9rem;line-height:1.6;margin-bottom:24px;">
            Hi ${escapeHtml(user.name)},<br/>Click the button below to reset your password. This link expires in <strong>24 hours</strong>.
          </p>
          <a href="${resetLink}" style="display:block;text-align:center;background:#4F46E5;color:white;padding:12px 24px;border-radius:10px;text-decoration:none;font-weight:600;font-size:0.9rem;margin-bottom:24px;">
            Reset password
          </a>
          <p style="color:#9CA3AF;font-size:0.75rem;text-align:center;">
            If you didn't request this, you can safely ignore this email.
          </p>
        </div>
      `,
    });
    res.json({ sent: true });
  } catch (error) {
    serverError(res, error);
  }
});

// Auth: reset password with token
receiver.app.post('/api/auth/reset-password', resetPasswordRateLimit, async (req, res) => {
  try {
    const { token, new_password } = req.body;
    if (!token || !new_password) return res.status(400).json({ error: 'Token and new password are required' });
    const result = await pool.query(
      'SELECT * FROM password_reset_tokens WHERE token = $1 AND used = false AND expires_at > NOW()',
      [hashResetCode(token)]
    );
    if (!result.rows[0]) return res.status(400).json({ error: 'Invalid or expired reset link' });
    const { user_id } = result.rows[0];
    const userResult = await pool.query('SELECT * FROM users WHERE id = $1', [user_id]);
    const user = userResult.rows[0];
    const problem = passwordProblem(new_password, user?.email);
    if (problem) return res.status(400).json({ error: problem });
    const hash = await bcrypt.hash(new_password, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user_id]);
    await pool.query('UPDATE password_reset_tokens SET used = true WHERE id = $1', [result.rows[0].id]);
    // Return a JWT so the client can auto-login to the correct workspace
    res.json({ reset: true, token: user ? createToken(user) : null, user: user ? publicUser(user) : null });
  } catch (error) {
    serverError(res, error);
  }
});

// A handful of self-signups per IP per hour is plenty for real use and blocks a quick script
// from mass-creating companies on a publicly reachable instance.
const signupRateLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, message: 'Too many signups from this address, please try again later' });

// Auth: public self-service signup — creates a new workspace and its first
// hr_admin in one step, with full permanent access (no Slack, no billing).
receiver.app.post('/api/auth/signup', signupRateLimit, async (req, res) => {
  try {
    const { company_name, name, email, password } = req.body;
    if (!company_name?.trim() || !name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({ error: 'company_name, name, email and password are required' });
    }
    const problem = passwordProblem(password, email);
    if (problem) return res.status(400).json({ error: problem });

    const slug = company_name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'co';
    const slack_team_id = `ws_${slug}_${crypto.randomBytes(3).toString('hex')}`;

    await masterPool.query(
      `INSERT INTO workspaces (slack_team_id, team_name, bot_token, plan, plan_tier, trial_ends_at, created_at)
       VALUES ($1, $2, '', 'active', 'ai', NULL, NOW())`,
      [slack_team_id, company_name.trim()]
    );

    const userId = 'u_' + crypto.randomBytes(8).toString('hex');
    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, app_role, workspace_id, slack_workspace_id, active, created_at)
       VALUES ($1, $2, $3, $4, 'hr_admin', $5, $5, true, NOW())`,
      [userId, email.trim(), name.trim(), passwordHash, slack_team_id]
    );

    const userResult = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
    const user = userResult.rows[0];
    res.json({ token: createToken(user), user: publicUser(user) });
  } catch (error) {
    serverError(res, error);
  }
});

// ─── Multi-tenant: provision a new workspace ────────────────────────────────
async function provisionWorkspace({ teamId, teamName, botToken }) {
  const existing = await masterPool.query(
    'SELECT 1 FROM workspaces WHERE slack_team_id = $1',
    [teamId]
  );
  const isReinstall = existing.rowCount > 0;
  await masterPool.query(`
    INSERT INTO workspaces (slack_team_id, team_name, bot_token, plan, trial_ends_at)
    VALUES ($1, $2, $3, 'trial', NOW() + INTERVAL '14 days')
    ON CONFLICT (slack_team_id) DO UPDATE SET
      team_name = EXCLUDED.team_name,
      bot_token  = EXCLUDED.bot_token
  `, [teamId, teamName, encrypt(botToken)]);
  botTokenCache.delete(teamId); // invalidate cache after token change
  return { isReinstall };
}

// Attaches a real Slack workspace to an existing, manually-created company: migrates every
// workspace-scoped row from the synthetic signup id to the real Slack team id, then points
// the workspace record at Slack. Used by the "Connect Slack" flow for self-signup companies.
async function attachSlackToWorkspace({ attachWorkspaceId, teamId, teamName, botToken, actingUserId, authedSlackUserId }) {
  const alreadyConnected = await masterPool.query(
    'SELECT slack_team_id, team_name FROM workspaces WHERE slack_team_id = $1',
    [teamId]
  );
  if (alreadyConnected.rows[0] && alreadyConnected.rows[0].slack_team_id !== attachWorkspaceId) {
    return { error: `This Slack workspace is already connected to another Koryo company (${alreadyConnected.rows[0].team_name}).` };
  }
  const target = await masterPool.query(
    'SELECT team_name, bot_token FROM workspaces WHERE slack_team_id = $1',
    [attachWorkspaceId]
  );
  if (!target.rows[0]) return { error: 'Your company could not be found. Please log in again.' };
  if (target.rows[0].bot_token) return { error: 'Your company is already connected to Slack.' };
  const previousCompanyName = target.rows[0].team_name;

  let rekeyedUserId = actingUserId;

  // Migrate every workspace-scoped client table in one transaction — all or nothing.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const workspaceScopedTables = [
      'users', 'surveys', 'survey_sends', 'responses', 'response_comments',
      'groups', 'custom_fields', 'user_preferences',
    ];
    for (const t of workspaceScopedTables) {
      await client.query(`UPDATE ${t} SET workspace_id = $1 WHERE workspace_id = $2`, [teamId, attachWorkspaceId]);
    }
    await client.query('UPDATE users SET slack_workspace_id = $1 WHERE slack_workspace_id = $2', [teamId, attachWorkspaceId]);

    // Re-key the connecting admin's row to their real Slack user id, so a later Slack sync
    // recognizes them as the same person instead of inserting a duplicate row for them.
    if (authedSlackUserId && actingUserId && authedSlackUserId !== actingUserId) {
      const existingSlackRow = await client.query('SELECT id FROM users WHERE id = $1', [authedSlackUserId]);
      if (existingSlackRow.rows.length === 0) {
        const userIdRefTables = ['responses', 'response_comments', 'email_survey_tokens', 'password_reset_tokens', 'user_preferences'];
        for (const t of userIdRefTables) {
          await client.query(`UPDATE ${t} SET user_id = $1 WHERE user_id = $2`, [authedSlackUserId, actingUserId]);
        }
        await client.query(
          'UPDATE survey_sends SET user_ids = array_replace(user_ids, $2, $1) WHERE $2 = ANY(user_ids)',
          [authedSlackUserId, actingUserId]
        );
        await client.query(
          'UPDATE groups SET member_ids = array_replace(member_ids, $2, $1) WHERE $2 = ANY(member_ids)',
          [authedSlackUserId, actingUserId]
        );
        await client.query('UPDATE users SET id = $1, is_slack_member = true WHERE id = $2', [authedSlackUserId, actingUserId]);
        rekeyedUserId = authedSlackUserId;
      }
    }

    // Point the workspace record, in the other database, at the real Slack team id. Last step
    // before the commit: if it fails, nothing has changed and the admin can simply try again.
    await masterPool.query(
      'UPDATE workspaces SET slack_team_id = $1, bot_token = $2 WHERE slack_team_id = $3',
      [teamId, encrypt(botToken), attachWorkspaceId]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  botTokenCache.delete(attachWorkspaceId);
  botTokenCache.delete(teamId);

  return { previousCompanyName, rekeyedUserId };
}

// Trades the one-time code from Slack's redirect for the workspace's bot token
async function exchangeSlackCode(code) {
  const params = new URLSearchParams({
    client_id:     process.env.SLACK_CLIENT_ID,
    client_secret: process.env.SLACK_CLIENT_SECRET,
    code,
    redirect_uri: `${APP_URL}/api/slack/oauth/callback`,
  });

  const slackRes = await fetch(`${SLACK_API_URL}oauth.v2.access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await slackRes.json();
  if (!data.ok) console.error('Slack OAuth error:', data.error);
  return data;
}

// Installs Koryo for a new workspace. Returns { status, body }.
async function completeSlackInstall({ code, state }) {
  if (!code) return { status: 400, body: { error: 'Missing code' } };
  // A state means "Connect Slack" from an existing company, which needs POST /api/slack/attach
  if (state) return { status: 400, body: { error: 'Please connect Slack from the Users page.' } };

  const data = await exchangeSlackCode(code);
  if (!data.ok) return { status: 400, body: { error: data.error } };

  const teamId   = data.team.id;
  const teamName = data.team.name;
  const botToken = data.access_token;

  // Register workspace in master DB
  const { isReinstall } = await provisionWorkspace({ teamId, teamName, botToken });

  // Ensure workspace_id column exists (idempotent — already done at startup for existing DBs)
  const tables = ['surveys', 'survey_sends', 'responses', 'response_comments', 'groups'];
  for (const t of tables) {
    await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);
  }
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);

  // Find or create the installer as hr_admin and send setup email
  if (data.authed_user?.id) {
    const userId = data.authed_user.id;
    try {
      const userRes = await fetch(`${SLACK_API_URL}users.info?user=${encodeURIComponent(userId)}`, {
        headers: { Authorization: `Bearer ${botToken}` },
      });
      const userInfo = await userRes.json();
      if (userInfo.ok) {
        const u = userInfo.user;
        const email = u.profile?.email || null;
        // No password until the installer sets one from the setup email below. An end user
        // promoted by installing also drops any old password: it may be a placeholder.
        await pool.query(`
          INSERT INTO users (id, slack_workspace_id, name, email, password_hash, app_role, workspace_id, is_slack_member)
          VALUES ($1, $2, $3, $4, NULL, 'hr_admin', $5, true)
          ON CONFLICT (id) DO UPDATE SET
            name            = EXCLUDED.name,
            workspace_id    = EXCLUDED.workspace_id,
            is_slack_member = true,
            password_hash   = CASE WHEN users.app_role = 'end_user' THEN NULL ELSE users.password_hash END,
            app_role        = CASE WHEN users.app_role = 'end_user' THEN 'hr_admin' ELSE users.app_role END
        `, [userId, teamId, u.real_name, email, teamId]);

        // Send setup email with 72h token so the installer can set their password
        if (email) {
          const setupLink = await createPasswordLink(userId, 72);
          await mailer.sendMail({
            from: `"Koryo" <${process.env.SMTP_USER}>`,
            to: email,
            subject: 'Welcome to Koryo — set your password',
            html: `
              <!DOCTYPE html>
              <html>
              <body style="margin:0;padding:0;background:#eeecfb;">
              <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:480px;margin:0 auto;padding:40px 16px;">
                <div style="text-align:center;margin-bottom:28px;">
                  <div style="display:inline-block;background:#111827;border-radius:12px;padding:10px 18px;">
                    <span style="color:#818CF8;font-size:1.15rem;font-weight:700;letter-spacing:-0.5px;">koryo</span>
                  </div>
                </div>
                <div style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(79,70,229,0.10);">
                  <div style="height:4px;background:linear-gradient(90deg,#818CF8,#4F46E5);"></div>
                  <div style="padding:36px 32px 32px;">
                    <h1 style="color:#111827;font-size:1.25rem;font-weight:700;margin:0 0 12px;">Welcome, ${escapeHtml(u.real_name)}! 🎉</h1>
                    <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 8px;">
                      Koryo has been successfully installed in <strong>${escapeHtml(teamName)}</strong>.
                    </p>
                    <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 24px;">
                      Click the button below to set your password and access the dashboard. This link expires in <strong>72 hours</strong>.
                    </p>
                    <a href="${setupLink}" style="display:block;text-align:center;background:linear-gradient(135deg,#6366F1,#4F46E5);color:white;padding:14px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.95rem;">
                      Set my password
                    </a>
                    <p style="color:#9CA3AF;font-size:0.72rem;text-align:center;margin-top:20px;">
                      If you didn't install Koryo, you can safely ignore this email.
                    </p>
                  </div>
                </div>
                <p style="text-align:center;color:#A5B4FC;font-size:0.7rem;margin-top:20px;">
                  Sent by <a href="${APP_URL}" style="color:#A5B4FC;text-decoration:none;font-weight:600;">Koryo</a> &nbsp;&#183;&nbsp; Employee Experience
                </p>
              </div>
              </body>
              </html>
            `,
          });
          console.log(`Setup email sent to ${email} for workspace ${teamName}`);
        } else {
          console.warn(`Installer ${userId} has no email — skipping setup email`);
        }
      }
    } catch (e) {
      console.error('Could not fetch installer user info or send setup email:', e.message);
    }
  }

  return { status: 200, body: { success: true, isReinstall, team: { id: teamId, name: teamName } } };
}

// JSON form, used by the Next.js callback route when it reaches this API directly
receiver.app.get('/api/slack/oauth', async (req, res) => {
  try {
    const { status, body } = await completeSlackInstall(req.query);
    res.status(status).json(body);
  } catch (error) {
    serverError(res, error);
  }
});

// Slack's OAuth redirect target. When /api/* is routed to this server (Tailscale Funnel, the
// Cloudflare Tunnel edge) the Next.js route of the same path never sees the request, so this
// does the same: finish the install and send the browser on to the matching page. Connecting an
// existing company is not finished here, because nothing in this request says who is asking: the
// page does it through POST /api/slack/attach, with the admin's session.
receiver.app.get('/api/slack/oauth/callback', async (req, res) => {
  const { code, error, state } = req.query;
  const appUrl = APP_URL;
  // A state means "Connect Slack" from an existing company: failures go back to the Users page
  const isAttach = !!state;
  const oauthFailed = () => res.redirect(isAttach ? `${appUrl}/users?slack_error=oauth_failed` : `${appUrl}/login?error=slack_oauth_failed`);
  if (error || !code) return oauthFailed();
  if (isAttach) return res.redirect(`${appUrl}/slack-connected?${new URLSearchParams({ code, state })}`);
  try {
    const { status, body } = await completeSlackInstall({ code });
    if (status !== 200 || !body.success) {
      console.error('OAuth provision failed:', body.error);
      return res.redirect(`${appUrl}/login?error=slack_provision_failed`);
    }
    res.redirect(`${appUrl}/install-success?team=${encodeURIComponent(body.team?.name || '')}${body.isReinstall ? '&reinstall=1' : ''}`);
  } catch (e) {
    console.error('OAuth callback error:', e);
    oauthFailed();
  }
});

// Survey answers arrive as button and modal interactions, so Koryo needs no scope that reads messages
const SLACK_SCOPES = 'chat:write,users:read,users:read.email';

// "Add to Slack" install URL helper
receiver.app.get('/api/slack/install-url', (req, res) => {
  const url = `https://slack.com/oauth/v2/authorize?client_id=${process.env.SLACK_CLIENT_ID}&scope=${SLACK_SCOPES}&redirect_uri=${encodeURIComponent(`${APP_URL}/api/slack/oauth/callback`)}`;
  res.json({ url });
});

// "Connect Slack" URL for an existing (e.g. self-signup) company — same install flow, but the
// state param says which company to connect and who started it (see POST /api/slack/attach).
receiver.app.get('/api/slack/attach-url', requireAuth, requireRole('hr_admin'), (req, res) => {
  const state = jwt.sign(
    { purpose: 'slack_attach', attachWorkspaceId: req.workspaceId, userId: req.user.id },
    JWT_SECRET,
    { expiresIn: '10m' }
  );
  const url = `https://slack.com/oauth/v2/authorize?client_id=${process.env.SLACK_CLIENT_ID}&scope=${SLACK_SCOPES}&redirect_uri=${encodeURIComponent(`${APP_URL}/api/slack/oauth/callback`)}&state=${encodeURIComponent(state)}`;
  res.json({ url });
});

// Finishes "Connect Slack". Only the admin who started it may: otherwise someone could send their
// own link to another admin, who would connect their Slack to a stranger's company. Connecting
// gives the admin their Slack user id, so the answer carries a new session for it.
receiver.app.post('/api/slack/attach', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const { code, state } = req.body || {};
    let started = null;
    try {
      started = jwt.verify(state, JWT_SECRET);
    } catch { /* reported below */ }
    if (!code || started?.purpose !== 'slack_attach') {
      return res.status(400).json({ error: 'This Slack connection link has expired. Please try connecting again.' });
    }
    if (started.userId !== req.user.id || started.attachWorkspaceId !== req.workspaceId) {
      return res.status(403).json({ error: 'This Slack connection was started from another account. Please try connecting again from the Users page.' });
    }

    const data = await exchangeSlackCode(code);
    if (!data.ok) return res.status(400).json({ error: 'Slack did not accept the connection. Please try connecting again.' });

    const result = await attachSlackToWorkspace({
      attachWorkspaceId: req.workspaceId, teamId: data.team.id, teamName: data.team.name, botToken: data.access_token,
      actingUserId: req.user.id, authedSlackUserId: data.authed_user?.id,
    });
    if (result.error) return res.status(409).json({ error: result.error });

    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [result.rekeyedUserId]);
    if (!rows[0]) return res.status(404).json({ error: 'Your account could not be found after connecting. Please log in again.' });
    res.json({
      team: { id: data.team.id, name: data.team.name },
      previousCompanyName: result.previousCompanyName,
      token: createToken(rows[0], req.superAdminId),
      user: publicUser(rows[0], req.superAdminId),
    });
  } catch (error) {
    serverError(res, error);
  }
});

// Rename the current workspace — used after connecting Slack, to optionally adopt the Slack team's name
receiver.app.patch('/api/workspace/rename', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const { team_name } = req.body;
    if (!team_name?.trim()) return res.status(400).json({ error: 'team_name is required' });
    await masterPool.query('UPDATE workspaces SET team_name = $1 WHERE slack_team_id = $2', [team_name.trim(), req.workspaceId]);
    res.json({ team_name: team_name.trim() });
  } catch (error) {
    serverError(res, error);
  }
});

// ─── Super Admin ────────────────────────────────────────────────────────────

// GET /api/super-admin/workspaces — list all workspaces with user counts
receiver.app.get('/api/super-admin/workspaces', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const workspaces = await masterPool.query('SELECT id, slack_team_id, team_name, plan, trial_ends_at, plan_tier, stripe_customer_id, created_at FROM workspaces ORDER BY created_at DESC');
    const userCounts = await pool.query(`
      SELECT workspace_id,
             COUNT(*) AS user_count,
             COUNT(*) FILTER (WHERE active = true) AS active_count
      FROM users GROUP BY workspace_id
    `);
    const userMap = {};
    for (const r of userCounts.rows) { userMap[r.workspace_id] = r; }
    // Check which workspaces the super admin has an account in
    const myAccounts = await pool.query(
      'SELECT workspace_id FROM users WHERE LOWER(email) = LOWER($1)',
      [req.user.email]
    );
    const myWorkspaces = new Set(myAccounts.rows.map(r => r.workspace_id));
    const result = workspaces.rows.map(w => ({
      ...w,
      user_count: parseInt(userMap[w.slack_team_id]?.user_count || '0'),
      active_users: parseInt(userMap[w.slack_team_id]?.active_count || '0'),
      can_switch: myWorkspaces.has(w.slack_team_id),
    }));
    res.json({ workspaces: result });
  } catch (e) {
    serverError(res, e);
  }
});

// POST /api/super-admin/switch — get a JWT token scoped to another workspace
receiver.app.post('/api/super-admin/switch', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { slack_team_id } = req.body;
    if (!slack_team_id) return res.status(400).json({ error: 'slack_team_id required' });
    const result = await pool.query(
      'SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND workspace_id = $2 LIMIT 1',
      [req.user.email, slack_team_id]
    );
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: 'No account found in this workspace' });
    res.json({ token: createToken(user, req.superAdminId), user: publicUser(user, req.superAdminId) });
  } catch (e) {
    serverError(res, e);
  }
});

// POST /api/super-admin/workspaces — manually create a workspace (no Slack OAuth)
receiver.app.post('/api/super-admin/workspaces', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { team_name, slack_team_id: rawId, plan_tier = 'standard', invite_email, invite_name } = req.body;
    if (!team_name) return res.status(400).json({ error: 'team_name required' });

    // Auto-generate workspace ID if not provided (max ~20 chars even on old DBs)
    const slack_team_id = rawId?.trim() ||
      'ws_' + team_name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) + '_' + crypto.randomBytes(3).toString('hex');

    const existing = await masterPool.query('SELECT id FROM workspaces WHERE slack_team_id = $1', [slack_team_id]);
    if (existing.rows.length > 0) return res.status(409).json({ error: 'A workspace with this ID already exists' });

    const trial_ends = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const result = await masterPool.query(
      `INSERT INTO workspaces (slack_team_id, team_name, bot_token, plan, trial_ends_at, plan_tier, created_at)
       VALUES ($1, $2, '', 'trial', $3, $4, NOW())
       RETURNING id, slack_team_id, team_name, plan, trial_ends_at, plan_tier, created_at`,
      [slack_team_id, team_name, trial_ends, plan_tier]
    );
    const workspace = result.rows[0];

    // Create invited HR Admin user and send setup email
    if (invite_email) {
      try {
        const userId = 'u_' + crypto.randomBytes(8).toString('hex');
        const name = invite_name?.trim() || invite_email.split('@')[0];
        await pool.query(
          `INSERT INTO users (id, email, name, app_role, workspace_id, slack_workspace_id, active, needs_setup, created_at)
           VALUES ($1, $2, $3, 'hr_admin', $4, $4, true, true, NOW())
           ON CONFLICT DO NOTHING`,
          [userId, invite_email, name, slack_team_id]
        );
        const userRes = await pool.query(
          'SELECT id, name, email, app_role FROM users WHERE LOWER(email) = LOWER($1) AND workspace_id = $2 LIMIT 1',
          [invite_email, slack_team_id]
        );
        const u = userRes.rows[0];
        if (u) {
          const setupLink = await createPasswordLink(u.id, 72);
          await mailer.sendMail({
            from: `"Koryo" <${process.env.SMTP_USER}>`,
            to: u.email,
            subject: 'Welcome to Koryo — set your password',
            html: `
              <!DOCTYPE html>
              <html>
              <body style="margin:0;padding:0;background:#eeecfb;">
              <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:480px;margin:0 auto;padding:40px 16px;">
                <div style="text-align:center;margin-bottom:28px;">
                  <div style="display:inline-block;background:#111827;border-radius:12px;padding:10px 18px;">
                    <span style="color:#818CF8;font-size:1.15rem;font-weight:700;letter-spacing:-0.5px;">koryo</span>
                  </div>
                </div>
                <div style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(79,70,229,0.10);">
                  <div style="height:4px;background:linear-gradient(90deg,#818CF8,#4F46E5);"></div>
                  <div style="padding:36px 32px 32px;">
                    <h1 style="color:#111827;font-size:1.25rem;font-weight:700;margin:0 0 12px;">Welcome to Koryo, ${escapeHtml(u.name)}!</h1>
                    <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 8px;">
                      You've been invited to manage the <strong>${escapeHtml(workspace.team_name)}</strong> workspace as <strong>HR Admin</strong>.
                    </p>
                    <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 24px;">
                      Click the button below to set your password and access the Koryo dashboard. This link expires in <strong>72 hours</strong>.
                    </p>
                    <a href="${setupLink}" style="display:block;text-align:center;background:linear-gradient(135deg,#6366F1,#4F46E5);color:white;padding:14px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.95rem;">
                      Set my password
                    </a>
                    <p style="color:#9CA3AF;font-size:0.72rem;text-align:center;margin-top:20px;">
                      If you didn't expect this invitation, you can safely ignore this email.
                    </p>
                  </div>
                </div>
                <p style="text-align:center;color:#A5B4FC;font-size:0.7rem;margin-top:20px;">
                  Sent by <a href="${APP_URL}" style="color:#A5B4FC;text-decoration:none;font-weight:600;">Koryo</a> &nbsp;&#183;&nbsp; Employee Experience
                </p>
              </div>
              </body>
              </html>
            `,
          });
          // Mark needs_setup as false — email already sent, no pending badge needed
          await pool.query('UPDATE users SET needs_setup = false WHERE id = $1', [u.id]);
          console.log(`Invite email sent to ${u.email} for workspace ${workspace.team_name}`);
        }
      } catch (emailErr) {
        console.error('Failed to send invite email:', emailErr.message);
        // Don't fail the whole request — workspace was created successfully
      }
    }

    res.json({ workspace: { ...workspace, user_count: 0, active_users: 0, can_switch: false } });
  } catch (e) {
    serverError(res, e);
  }
});

// POST /api/super-admin/create-access — create super admin user in a workspace and switch to it
receiver.app.post('/api/super-admin/create-access', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { slack_team_id } = req.body;
    if (!slack_team_id) return res.status(400).json({ error: 'slack_team_id required' });

    const ws = await masterPool.query('SELECT team_name FROM workspaces WHERE slack_team_id = $1', [slack_team_id]);
    if (!ws.rows[0]) return res.status(404).json({ error: 'Workspace not found' });

    const userId = 'sa_' + crypto.randomBytes(6).toString('hex');
    await pool.query(
      `INSERT INTO users (id, email, name, app_role, workspace_id, slack_workspace_id, active, created_at)
       VALUES ($1, $2, $3, 'hr_admin', $4, $4, true, NOW())
       ON CONFLICT DO NOTHING`,
      [userId, req.user.email, req.user.name, slack_team_id]
    );

    const userRes = await pool.query(
      'SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND workspace_id = $2 LIMIT 1',
      [req.user.email, slack_team_id]
    );
    const user = userRes.rows[0];
    if (!user) return res.status(500).json({ error: 'Failed to create user' });

    res.json({ token: createToken(user, req.superAdminId), user: publicUser(user, req.superAdminId) });
  } catch (e) {
    serverError(res, e);
  }
});

// PUT /api/super-admin/workspaces/:slack_team_id/plan — change workspace plan
receiver.app.put('/api/super-admin/workspaces/:slack_team_id/plan', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { slack_team_id } = req.params;
    const { plan_option } = req.body; // 'trial_standard' | 'active_standard' | 'active_ai'
    const planMap = {
      trial_standard: { plan: 'trial',  plan_tier: 'standard' },
      active_standard: { plan: 'active', plan_tier: 'standard' },
      active_ai:       { plan: 'active', plan_tier: 'ai' },
    };
    const mapped = planMap[plan_option];
    if (!mapped) return res.status(400).json({ error: 'Invalid plan_option' });
    await masterPool.query(
      'UPDATE workspaces SET plan = $1, plan_tier = $2 WHERE slack_team_id = $3',
      [mapped.plan, mapped.plan_tier, slack_team_id]
    );
    res.json({ updated: true, ...mapped });
  } catch (e) {
    serverError(res, e);
  }
});

// DELETE /api/super-admin/workspaces/:slack_team_id — delete workspace and all its data
receiver.app.delete('/api/super-admin/workspaces/:slack_team_id', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { slack_team_id } = req.params;
    const ws = await masterPool.query('SELECT id FROM workspaces WHERE slack_team_id = $1', [slack_team_id]);
    if (!ws.rows[0]) return res.status(404).json({ error: 'Workspace not found' });

    // Get all user IDs to clean password_reset_tokens (linked by user_id not workspace_id)
    const userIds = await pool.query('SELECT id FROM users WHERE workspace_id = $1', [slack_team_id]);
    if (userIds.rows.length > 0) {
      const ids = userIds.rows.map(r => r.id);
      await pool.query('DELETE FROM password_reset_tokens WHERE user_id = ANY($1)', [ids]);
    }

    // Delete all workspace data in order (respect FK dependencies where they exist)
    const wid = slack_team_id;
    await pool.query('DELETE FROM response_comments  WHERE workspace_id = $1 OR survey_id IN (SELECT id FROM surveys WHERE workspace_id = $1)', [wid]);
    await pool.query('DELETE FROM email_survey_tokens WHERE survey_id IN (SELECT id FROM surveys WHERE workspace_id = $1)', [wid]);
    // Answers sent through an email link don't carry the company's id, so also by survey
    await pool.query('DELETE FROM responses           WHERE workspace_id = $1 OR survey_id IN (SELECT id FROM surveys WHERE workspace_id = $1)', [wid]);
    await pool.query('DELETE FROM survey_sends        WHERE workspace_id = $1', [wid]);
    await pool.query('DELETE FROM surveys             WHERE workspace_id = $1', [wid]);
    await pool.query('DELETE FROM user_preferences    WHERE workspace_id = $1', [wid]);
    await pool.query('DELETE FROM groups              WHERE workspace_id = $1', [wid]);
    await pool.query('DELETE FROM custom_fields       WHERE workspace_id = $1', [wid]);
    await pool.query('DELETE FROM users               WHERE workspace_id = $1', [wid]);

    // Delete from master DB
    await masterPool.query('DELETE FROM workspaces WHERE slack_team_id = $1', [slack_team_id]);

    res.json({ deleted: true });
  } catch (e) {
    serverError(res, e);
  }
});

// ────────────────────────────────────────────────────────────────────────────

receiver.app.get('/api/users/sync', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });

    const botToken = await getBotToken(workspaceId);
    // Slack returns members a page at a time: read them all before deactivating anyone missing
    const members = [];
    for await (const page of app.client.paginate('users.list', { token: botToken, limit: 200 })) {
      members.push(...(page.members || []));
    }
    // Exclude bots, deleted accounts, and Slackbot
    const users = members.filter(u => !u.is_bot && !u.deleted && u.id !== 'USLACKBOT' && u.name !== 'slackbot');

    // Get current active Slack-synced user IDs in this workspace
    const existingResult = await pool.query(
      'SELECT id FROM users WHERE workspace_id = $1 AND is_slack_member = true AND (active IS NULL OR active = true)',
      [workspaceId]
    );
    const existingIds = new Set(existingResult.rows.map(r => r.id));
    const activeSlackIds = new Set(users.map(u => u.id));
    const newCount = users.filter(u => !existingIds.has(u.id)).length;

    if (users.length > 0) {
      // Members get no password: one is set from a setup email if they're given web access
      const userData = users.map(user => [user.id, user.team_id, user.real_name, user.profile?.email || null, user.team_id]);

      // Batch INSERT/UPDATE in chunks of 1000
      const CHUNK_SIZE = 1000;
      for (let i = 0; i < userData.length; i += CHUNK_SIZE) {
        const chunk = userData.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map((_, j) => {
          const base = j * 5;
          return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, true)`;
        }).join(', ');
        await pool.query(
          `INSERT INTO users (id, slack_workspace_id, name, email, workspace_id, is_slack_member)
           VALUES ${placeholders}
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
             workspace_id = EXCLUDED.workspace_id,
             active = true,
             is_slack_member = true`,
          chunk.flat()
        );
      }
    }

    // Soft-delete users who are no longer in the Slack workspace
    const deactivatedResult = await pool.query(
      `UPDATE users SET active = false
       WHERE workspace_id = $1
         AND is_slack_member = true
         AND (active IS NULL OR active = true)
         AND id != ALL($2::text[])
       RETURNING id`,
      [workspaceId, [...activeSlackIds]]
    );
    const deactivatedCount = deactivatedResult.rowCount ?? 0;

    res.json({ synced: users.length, new: newCount, deactivated: deactivatedCount });
  } catch (error) {
    // Slack's own refusals (revoked token, missing scope…) are something the admin can act on
    if (error.data?.error) {
      console.error('User sync refused by Slack:', error.data.error);
      return res.status(502).json({ error: `Slack refused the sync (${error.data.error}). Try to connect Slack again.` });
    }
    serverError(res, error);
  }
});

receiver.app.get('/api/users', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await pool.query(
      `SELECT id,
              CASE WHEN is_slack_member THEN id ELSE NULL END AS slack_user_id,
              slack_workspace_id, name, email, role, join_date, app_role, survey_channel, custom_data, needs_setup
       FROM users WHERE workspace_id = $1 AND (active IS NULL OR active = true) ORDER BY name`,
      [workspaceId]
    );
    res.json({ users: result.rows });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.get('/api/surveys', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { search } = req.query;
    let query, params;
    if (search) {
      query = `
        SELECT s.*,
          (SELECT COUNT(*)::int FROM survey_sends WHERE survey_id = s.id) AS send_count,
          ls.deadline AS last_deadline,
          ls.reminder_enabled AS last_reminder_enabled,
          ls.sent_at AS last_sent_at,
          ls.user_ids AS last_user_ids
        FROM surveys s
        LEFT JOIN LATERAL (
          SELECT deadline, reminder_enabled, sent_at, user_ids
          FROM survey_sends WHERE survey_id = s.id ORDER BY sent_at DESC LIMIT 1
        ) ls ON true
        WHERE s.workspace_id = $1 AND (LOWER(s.title) LIKE $2 OR s.id::text = $2)
        ORDER BY s.created_at DESC
      `;
      params = [workspaceId, `%${search.toLowerCase()}%`];
    } else {
      query = `
        SELECT s.*,
          (SELECT COUNT(*)::int FROM survey_sends WHERE survey_id = s.id) AS send_count,
          ls.deadline AS last_deadline,
          ls.reminder_enabled AS last_reminder_enabled,
          ls.sent_at AS last_sent_at,
          ls.user_ids AS last_user_ids
        FROM surveys s
        LEFT JOIN LATERAL (
          SELECT deadline, reminder_enabled, sent_at, user_ids
          FROM survey_sends WHERE survey_id = s.id ORDER BY sent_at DESC LIMIT 1
        ) ls ON true
        WHERE s.workspace_id = $1
        ORDER BY s.created_at DESC
      `;
      params = [workspaceId];
    }
    const result = await pool.query(query, params);
    res.json({ surveys: result.rows });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.get('/api/surveys/with-stats', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await pool.query(`
      SELECT s.*,
        ls.sent_at AS last_sent_at,
        COALESCE(array_length(ls.user_ids, 1), 0) AS last_sent_to,
        COALESCE(r.response_count, 0) AS response_count
      FROM surveys s
      LEFT JOIN LATERAL (
        SELECT sent_at, user_ids FROM survey_sends
        WHERE survey_id = s.id ORDER BY sent_at DESC LIMIT 1
      ) ls ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(DISTINCT user_id)::int AS response_count
        FROM responses WHERE survey_id = s.id AND completed = true
      ) r ON true
      WHERE s.workspace_id = $1
      ORDER BY s.created_at DESC
    `, [workspaceId]);
    res.json({ surveys: result.rows });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/surveys', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { title, questions, survey_type } = req.body;
    const result = await pool.query(
      'INSERT INTO surveys (title, questions, survey_type, workspace_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [title, JSON.stringify(questions), survey_type || 'engagement', workspaceId]
    );
    res.json({ id: result.rows[0].id });
  } catch (error) {
    serverError(res, error);
  }
});

// --- Sample data: two made-up surveys so someone trying Koryo alone can see the results pages ---

const SAMPLE_NOT_SENT = 'This is sample data. Clone the survey to send it.';

receiver.app.post('/api/sample-data', requireAuth, requireRole('hr_admin'), async (req, res) => {
  if (!req.workspaceId) return res.status(400).json({ error: 'Please log in again' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One request at a time per company, so a double click can't add it twice
    await client.query("SELECT pg_advisory_xact_lock(hashtext('sample-data'), hashtext($1))", [req.workspaceId]);
    const existing = await client.query(
      'SELECT id FROM surveys WHERE workspace_id = $1 AND is_sample ORDER BY created_at DESC LIMIT 1', [req.workspaceId]);
    let latestId = existing.rows[0]?.id;
    if (!latestId) {
      for (const survey of sampleSurveys()) {
        const sentAt = new Date(Date.now() - survey.daysAgo * 24 * 60 * 60 * 1000);
        const deadline = new Date(sentAt.getTime() + 3 * 24 * 60 * 60 * 1000); // closed, so nothing offers to remind anyone
        const { rows } = await client.query(
          `INSERT INTO surveys (title, questions, survey_type, workspace_id, created_at, is_sample)
           VALUES ($1, $2, 'engagement', $3, $4, true) RETURNING id`,
          [survey.title, JSON.stringify(survey.questions), req.workspaceId, sentAt]);
        latestId = rows[0].id;
        await client.query(
          'INSERT INTO survey_sends (survey_id, user_ids, sent_at, deadline, workspace_id) VALUES ($1, $2, $3, $4, $5)',
          [latestId, survey.recipients, sentAt, deadline, req.workspaceId]);
        await client.query(
          `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id)
           SELECT $1, r->>'userId', r->'answers', true, $2 FROM jsonb_array_elements($3::jsonb) r`,
          [latestId, req.workspaceId, JSON.stringify(survey.responses)]);
      }
    }
    await client.query('COMMIT');
    res.json({ latest_id: latestId });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, error);
  } finally {
    client.release();
  }
});

receiver.app.delete('/api/sample-data', requireAuth, requireRole('hr_admin'), async (req, res) => {
  if (!req.workspaceId) return res.status(400).json({ error: 'Please log in again' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id FROM surveys WHERE workspace_id = $1 AND is_sample FOR UPDATE', [req.workspaceId]);
    const ids = rows.map(r => r.id);
    await client.query('DELETE FROM response_comments WHERE survey_id = ANY($1)', [ids]);
    await client.query('DELETE FROM responses WHERE survey_id = ANY($1)', [ids]);
    await client.query('DELETE FROM survey_sends WHERE survey_id = ANY($1)', [ids]);
    await client.query('DELETE FROM surveys WHERE id = ANY($1)', [ids]);
    await client.query('COMMIT');
    res.json({ deleted: ids.length });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, error);
  } finally {
    client.release();
  }
});

// Sends a survey to each user over their channel (Slack DM, or an email link when the
// workspace has no Slack bot) and records the send. Shared by immediate and scheduled sends.
async function deliverSurvey(survey, workspaceId, requestedUserIds, deadline, reminder_enabled, timeZone) {
  const id = survey.id;

  // Fetch channel preference for each user; only users of this workspace can receive it
  const usersResult = await pool.query(
    'SELECT id, name, email, survey_channel FROM users WHERE id = ANY($1) AND workspace_id = $2',
    [requestedUserIds, workspaceId]
  );
  const userMap = {};
  for (const u of usersResult.rows) userMap[u.id] = u;
  const user_ids = requestedUserIds.filter(uid => userMap[uid]);

  // Insert send record first so it's captured even if some messages fail
  const sendRecord = await pool.query(
    'INSERT INTO survey_sends (survey_id, user_ids, deadline, message_timestamps, reminder_enabled, workspace_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [id, user_ids, deadline || null, JSON.stringify([]), reminder_enabled || false, workspaceId]
  );
  const sendId = sendRecord.rows[0].id;

  // Fetch bot token first — if none, route all users to email regardless of preference
  const botToken = await getBotToken(workspaceId);
  const hasSlackBot = !!botToken;

  const slackUsers = hasSlackBot
    ? user_ids.filter(uid => (userMap[uid]?.survey_channel || 'slack') === 'slack')
    : [];
  const emailUsers = hasSlackBot
    ? user_ids.filter(uid => userMap[uid]?.survey_channel === 'email')
    : user_ids; // no Slack bot → everyone gets email

  // --- Slack delivery: a few DMs at a time (the Slack client waits out rate limits itself) ---
  const blocks = buildSurveyBlocks(survey, id);
  const delivered = await mapWithConcurrency(slackUsers, 5, async userId => {
    try {
      const msg = await app.client.chat.postMessage({
        token: botToken,
        channel: userId,
        text: survey.title,
        blocks,
      });
      return { userId, ts: msg.ts, channel: msg.channel };
    } catch (e) {
      console.error(`Failed to send survey to ${userId}: ${e.message}`);
      return null;
    }
  });
  const messageTimestamps = delivered.filter(Boolean);

  // Update record with actual message timestamps
  await pool.query(
    'UPDATE survey_sends SET message_timestamps = $1 WHERE id = $2',
    [JSON.stringify(messageTimestamps), sendId]
  );

  // --- Email delivery: one personal link per person, created in one query, then sent over the
  // SMTP pool a few at a time ---
  let emailsSent = 0;
  let emailWarnings = [];
  const appUrl = APP_URL;
  const emailRecipients = [];
  for (const userId of emailUsers) {
    if (userMap[userId]?.email) emailRecipients.push(userId);
    else emailWarnings.push(`${userMap[userId]?.name || userId}: no email address`);
  }
  const tokenRows = emailRecipients.length === 0 ? [] : (await pool.query(
    `INSERT INTO email_survey_tokens (survey_id, send_id, user_id)
     SELECT $1, $2, unnest($3::text[]) RETURNING token, user_id`,
    [id, sendId, emailRecipients]
  )).rows;
  await mapWithConcurrency(tokenRows, 3, async ({ token, user_id: userId }) => {
    const user = userMap[userId];
    const surveyLink = `${appUrl}/survey/${token}`;

    try {
      await mailer.sendMail({
        from: `"Koryo" <${process.env.SMTP_USER}>`,
        to: user.email,
        subject: `💜 ${survey.title} — share your feedback`,
        html: `
          <!DOCTYPE html>
          <html>
          <body style="margin:0;padding:0;background:#eeecfb;">
          <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:520px;margin:0 auto;padding:40px 16px;">
            <!-- Logo -->
            <div style="text-align:center;margin-bottom:32px;">
              <div style="display:inline-block;background:#111827;border-radius:12px;padding:10px 18px;">
                <span style="color:#818CF8;font-size:1.15rem;font-weight:700;letter-spacing:-0.5px;">koryo</span>
              </div>
            </div>

            <!-- Card -->
            <div style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(79,70,229,0.10);">
              <!-- Top accent bar -->
              <div style="height:4px;background:linear-gradient(90deg,#818CF8,#4F46E5);"></div>

              <div style="padding:36px 32px 32px;">
                <p style="color:#818CF8;font-size:0.78rem;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 10px;">New survey for you</p>
                <h1 style="color:#111827;font-size:1.3rem;font-weight:700;margin:0 0 16px;line-height:1.3;">${escapeHtml(survey.title)}</h1>

                <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 8px;">
                  Hi <strong>${escapeHtml(user.name)}</strong>,
                </p>
                <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 24px;">
                  Your opinion matters to us. This survey only takes a moment — and your feedback makes a real difference.
                  ${deadline ? `<br/><span style="color:#4F46E5;font-weight:600;">Deadline: ${formatDeadline(deadline, timeZone)}</span>` : ''}
                </p>

                <a href="${surveyLink}" style="display:block;text-align:center;background:linear-gradient(135deg,#6366F1,#4F46E5);color:white;padding:15px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.95rem;letter-spacing:0.01em;">
                  <img src="${appUrl}/icons/icons8-editar-archivo-16.png" width="21" height="21" style="vertical-align:middle;margin-right:8px;" alt="" /><span style="vertical-align:middle;">Answer survey</span>
                </a>

                <div style="margin-top:28px;padding-top:20px;border-top:1px solid #F3F4F6;display:flex;align-items:center;gap:8px;">
                  <img src="${appUrl}/icons/icons8-bloquear-24.png" width="16" height="16" style="flex-shrink:0;" alt="" />
                  <p style="color:#9CA3AF;font-size:0.75rem;margin:0;line-height:1.5;">
                    This link is personal and single-use. Do not share it with others. Your name is never shown with your answers, and results only appear once ${MIN_RESPONSES} people have answered.
                  </p>
                </div>
              </div>
            </div>

            <p style="text-align:center;color:#A5B4FC;font-size:0.7rem;margin-top:24px;">
              Sent by <a href="${APP_URL}" style="color:#A5B4FC;text-decoration:none;font-weight:600;">Koryo</a> &nbsp;&#183;&nbsp; Employee Experience &nbsp;&#183;&nbsp; <a href="${APP_URL}/privacy" style="color:#A5B4FC;">Privacy</a>
            </p>
          </div>
          </body>
          </html>
        `,
      });
      emailsSent++;
    } catch (e) {
      console.error(`Failed to send email to ${user.email}: ${e.message}`);
      emailWarnings.push(`${user.name}: email delivery failed`);
    }
  });

  return { slack: messageTimestamps.length, email: emailsSent, warnings: emailWarnings };
}

receiver.app.post('/api/surveys/:id/send', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { id } = req.params;
    const { user_ids, deadline, reminder_enabled, time_zone } = req.body;
    if (!Array.isArray(user_ids) || user_ids.length === 0) return res.status(400).json({ error: 'Select at least one recipient' });
    if (deadline && isNaN(new Date(deadline).getTime())) return res.status(400).json({ error: 'Invalid deadline' });
    const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
    if (surveyResult.rows.length === 0) {
      return res.status(404).json({ error: 'Survey not found' });
    }
    if (surveyResult.rows[0].is_sample) return res.status(400).json({ error: SAMPLE_NOT_SENT });
    const { slack, email, warnings } = await deliverSurvey(
      surveyResult.rows[0], workspaceId, user_ids, deadline, reminder_enabled, validTimeZone(time_zone)
    );
    res.json({ sent: slack + email, slack, email, warnings });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.get('/api/surveys/:id/results', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { id } = req.params;
    const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
    if (surveyResult.rows.length === 0) {
      return res.status(404).json({ error: 'Survey not found' });
    }
    const survey = surveyResult.rows[0];
    const responsesResult = await pool.query(
      'SELECT answers, user_id FROM responses WHERE survey_id = $1 AND completed = true',
      [id]
    );
    const sendsResult = await pool.query(
      'SELECT user_ids, sent_at FROM survey_sends WHERE survey_id = $1 ORDER BY sent_at DESC',
      [id]
    );
    const allSentIds = [...new Set(sendsResult.rows.flatMap(r => r.user_ids))];
    const lastSentAt = sendsResult.rows[0]?.sent_at || null;
    // Usuarios únicos que han respondido (no número de respuestas)
    const uniqueResponders = [...new Set(responsesResult.rows.map(r => r.user_id))];
    const participation = {
      title: survey.title,
      questions: survey.questions,
      sent_to: allSentIds.length,
      responded: uniqueResponders.length,
      last_sent_at: lastSentAt,
    };
    // In a small group an answer is easy to trace, so none of it leaves the server
    if (uniqueResponders.length < MIN_RESPONSES) {
      return res.json({ ...participation, withheld: true, responses: [], comments: {} });
    }

    const commentsResult = await pool.query(
      `SELECT question_index, array_agg(comment) as comments
       FROM response_comments
       WHERE survey_id = $1
       GROUP BY question_index`,
      [id]
    );
    const commentsByQuestion = {};
    // Comments from Slack surveys (response_comments table)
    commentsResult.rows.forEach(r => {
      commentsByQuestion[r.question_index] = r.comments.filter(Boolean);
    });
    // Comments from email surveys (stored as comment_N keys inside answers JSONB)
    responsesResult.rows.forEach(r => {
      if (!r.answers) return;
      Object.entries(r.answers).forEach(([key, val]) => {
        if (!key.startsWith('comment_') || !val) return;
        const idx = parseInt(key.replace('comment_', ''));
        if (isNaN(idx)) return;
        if (!commentsByQuestion[idx]) commentsByQuestion[idx] = [];
        commentsByQuestion[idx].push(String(val));
      });
    });

    res.json({
      ...participation,
      withheld: false,
      // Answers only, never who gave them
      responses: responsesResult.rows.map(r => ({ answers: r.answers })),
      comments: commentsByQuestion,
    });
  } catch (error) {
    serverError(res, error);
  }
});

// --- Survey insights: eNPS, focus areas, strengths, changes since the previous survey.
// Pure arithmetic (insights.js), so they are instant and available without the AI.

async function loadSurveyData(surveyId) {
  const [responses, sends, slackComments] = await Promise.all([
    pool.query('SELECT answers, user_id FROM responses WHERE survey_id = $1 AND completed = true', [surveyId]),
    pool.query('SELECT user_ids, sent_at FROM survey_sends WHERE survey_id = $1', [surveyId]),
    pool.query('SELECT user_id, question_index, comment FROM response_comments WHERE survey_id = $1', [surveyId]),
  ]);
  const comments = slackComments.rows
    .filter(c => c.comment)
    .map(c => ({ questionIndex: c.question_index, userId: c.user_id, text: c.comment }));
  // Email surveys keep comments next to the answers, as comment_N
  responses.rows.forEach(r => {
    Object.entries(r.answers || {}).forEach(([key, val]) => {
      const idx = key.startsWith('comment_') ? parseInt(key.slice('comment_'.length), 10) : NaN;
      if (!Number.isNaN(idx) && val) comments.push({ questionIndex: idx, answers: r.answers, text: String(val) });
    });
  });
  const sentTo = new Set(sends.rows.flatMap(s => s.user_ids || [])).size;
  const lastSentAt = sends.rows.reduce((max, s) => (!max || s.sent_at > max ? s.sent_at : max), null);
  return { responses: responses.rows, comments, sentTo, lastSentAt };
}

// Engagement surveys of a workspace that were sent and have enough answers to show, newest first.
// Either the real ones or the sample ones: the two are never compared
async function answeredSurveysBefore(workspaceId, { before = null, excludeId = null, limit = 1, sample = false } = {}) {
  const { rows } = await pool.query(
    `SELECT s.id, s.title, s.questions, MAX(ss.sent_at) AS last_sent_at
     FROM surveys s JOIN survey_sends ss ON ss.survey_id = s.id
     WHERE s.workspace_id = $1
       AND COALESCE(s.survey_type, 'engagement') <> 'polls'
       AND s.is_sample = $6
       AND ($2::int IS NULL OR s.id <> $2::int)
       AND (SELECT COUNT(DISTINCT r.user_id) FROM responses r WHERE r.survey_id = s.id AND r.completed = true) >= $5
     GROUP BY s.id
     HAVING $3::timestamptz IS NULL OR MAX(ss.sent_at) < $3::timestamptz
     ORDER BY last_sent_at DESC, s.id DESC
     LIMIT $4`,
    [workspaceId, excludeId, before, limit, MIN_RESPONSES, sample]
  );
  return rows;
}

const TOO_FEW_RESPONSES = `Results appear once at least ${MIN_RESPONSES} people have answered.`;

// null when the survey doesn't exist; { withheld: true } when too few people have answered
async function loadSurveyInsights(surveyId, workspaceId) {
  const { rows } = await pool.query('SELECT id, title, questions, is_sample FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
  const survey = rows[0];
  if (!survey) return null;
  const data = await loadSurveyData(survey.id);
  if (new Set(data.responses.map(r => r.user_id)).size < MIN_RESPONSES) return { withheld: true };
  let previous = null;
  if (data.lastSentAt) {
    const [prev] = await answeredSurveysBefore(workspaceId, { before: data.lastSentAt, excludeId: survey.id, sample: survey.is_sample });
    if (prev) {
      const prevData = await loadSurveyData(prev.id);
      previous = { title: prev.title, date: prev.last_sent_at, questions: prev.questions || [], responses: prevData.responses };
    }
  }
  const insights = computeInsights({
    questions: survey.questions || [],
    responses: data.responses,
    comments: data.comments,
    sentTo: data.sentTo,
    previous,
  });
  return { survey, insights };
}

receiver.app.get('/api/surveys/:id/insights', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    if (!req.workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const surveyId = parseInt(req.params.id, 10);
    if (!Number.isInteger(surveyId)) return res.status(400).json({ error: 'Invalid survey id' });
    const loaded = await loadSurveyInsights(surveyId, req.workspaceId);
    if (!loaded) return res.status(404).json({ error: 'Survey not found' });
    if (loaded.withheld) return res.status(422).json({ error: TOO_FEW_RESPONSES });
    const { comments, ...insights } = loaded.insights; // comments already come with /results
    res.json(insights);
  } catch (error) {
    console.error('Insights error:', error);
    res.status(500).json({ error: 'Could not compute insights' });
  }
});

// Changes between the two most recent answered engagement surveys (no AI needed)
receiver.app.get('/api/ai/trends', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    if (!req.workspaceId) return res.status(400).json({ error: 'Please log in again' });
    let latestTwo = await answeredSurveysBefore(req.workspaceId, { limit: 2 });
    if (latestTwo.length < 2) {
      const samples = await answeredSurveysBefore(req.workspaceId, { limit: 2, sample: true });
      if (samples.length === 2) latestTwo = samples;
    }
    if (latestTwo.length < 2) {
      return res.json({ message: `You need two surveys with at least ${MIN_RESPONSES} responses each to compare`, surveysFound: latestTwo.length });
    }
    const { insights, survey } = await loadSurveyInsights(latestTwo[0].id, req.workspaceId);
    if (!insights?.previous) {
      return res.json({ message: `You need two surveys with at least ${MIN_RESPONSES} responses each to compare`, surveysFound: 1 });
    }
    res.json({
      latestSurvey: survey.title,
      previousSurvey: insights.previous.title,
      alerts: trendAlerts(insights, insights.previous),
    });
  } catch (error) {
    console.error('Trends error:', error);
    res.status(500).json({ error: 'Could not compare surveys' });
  }
});

function buildSurveyBlocks(survey, surveyId) {
  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*${survey.title}*\nYour opinion matters. Tap the button below to answer — it only takes a moment.`,
      },
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Your name is never shown with your answers. Results only appear once ${MIN_RESPONSES} people have answered.` }],
    },
    { type: 'divider' },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: { type: 'plain_text', text: '📝 Answer survey' },
          style: 'primary',
          action_id: 'open_survey_modal',
          value: `${surveyId}`,
        },
      ],
    },
  ];
}

const QUESTIONS_PER_PAGE = 5;

function buildPageBlocks(survey, surveyId, page, totalPages, savedAnswers, userComments) {
  const start = page * QUESTIONS_PER_PAGE;
  const end = Math.min(start + QUESTIONS_PER_PAGE, survey.questions.length);
  const blocks = [];

  if (totalPages > 1) {
    const filled = Math.round((page / totalPages) * 10);
    const bar = '▓'.repeat(filled) + '░'.repeat(10 - filled);
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `${bar}  *Step ${page + 1} of ${totalPages}* · Questions ${start + 1}–${end} of ${survey.questions.length}` }],
    });
    blocks.push({ type: 'divider' });
  }

  survey.questions.slice(start, end).forEach((q, pi) => {
    const i = start + pi;
    const savedAnswer = savedAnswers[`answer_${i}`];
    const hasComment = !!userComments[i];

    blocks.push({
      type: 'input',
      block_id: `answer_block_${i}`,
      label: { type: 'plain_text', text: `${i + 1}. ${q.text}`, emoji: false },
      element: {
        type: 'static_select',
        action_id: `answer_${i}`,
        placeholder: { type: 'plain_text', text: 'Select a score' },
        options: [1,2,3,4,5,6,7,8,9,10].map(n => ({ text: { type: 'plain_text', text: `${n}` }, value: `${n}` })),
        ...(savedAnswer ? { initial_option: { text: { type: 'plain_text', text: savedAnswer }, value: savedAnswer } } : {}),
      },
    });

    blocks.push({
      type: 'actions',
      block_id: `comment_actions_${i}`,
      elements: hasComment ? [
        { type: 'button', action_id: `add_comment_${i}`, text: { type: 'plain_text', text: '✏️ Modify comment' }, value: `${surveyId}` },
        { type: 'button', action_id: `delete_comment_inline_${surveyId}_${i}`, text: { type: 'plain_text', text: '🗑️ Delete comment' }, style: 'danger', value: `${surveyId}` },
      ] : [
        { type: 'button', action_id: `add_comment_${i}`, text: { type: 'plain_text', text: '💬 Add comment' }, value: `${surveyId}` },
      ],
    });
  });

  if (page > 0) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'actions',
      block_id: 'nav_back',
      elements: [{ type: 'button', action_id: `prev_page_${surveyId}`, text: { type: 'plain_text', text: '← Back' }, value: `${page}` }],
    });
  }

  return blocks;
}

function buildPollBlocks(survey, surveyId) {
  return survey.questions.map((q, i) => {
    if (q.type === 'predefined' && q.options && q.options.length > 0) {
      return {
        type: 'input',
        block_id: `poll_block_${i}`,
        label: { type: 'plain_text', text: `${i + 1}. ${q.text}`, emoji: false },
        element: {
          type: 'static_select',
          action_id: `poll_answer_${i}`,
          placeholder: { type: 'plain_text', text: 'Select an option' },
          options: q.options.map(opt => ({
            text: { type: 'plain_text', text: opt },
            value: opt,
          })),
        },
        optional: true,
      };
    }
    return {
      type: 'input',
      block_id: `poll_block_${i}`,
      label: { type: 'plain_text', text: `${i + 1}. ${q.text}`, emoji: false },
      element: {
        type: 'plain_text_input',
        action_id: `poll_answer_${i}`,
        placeholder: { type: 'plain_text', text: 'Your answer...' },
        multiline: false,
      },
      optional: true,
    };
  });
}

function readStateAnswers(stateValues) {
  const answers = {};
  for (const blockValues of Object.values(stateValues || {})) {
    for (const [actionId, actionValue] of Object.entries(blockValues)) {
      if (actionId.startsWith('answer_')) {
        const selected = actionValue?.selected_option?.value;
        if (selected) answers[actionId] = selected;
      }
    }
  }
  return answers;
}

const app = new App({
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  clientOptions: { slackApiUrl: SLACK_API_URL },
  authorize: async ({ teamId }) => {
    try {
      const res = await masterPool.query(
        'SELECT bot_token FROM workspaces WHERE slack_team_id = $1', [teamId]
      );
      if (res.rows[0]) return { botToken: decrypt(res.rows[0].bot_token) };
    } catch { /* table may not exist on first boot */ }
    return { botToken: process.env.SLACK_BOT_TOKEN };
  },
  receiver,
});

app.action(/answer_\d+/, async ({ ack }) => {
  await ack();
});

app.action('open_survey_modal', async ({ ack, body, action, client }) => {
  await ack();
  const surveyId = action.value;
  const userId = body.user.id;
  const workspaceId = body.team?.id;
  const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
  if (surveyResult.rows.length === 0) return;
  const survey = surveyResult.rows[0];

  if (survey.survey_type === 'polls') {
    const blocks = buildPollBlocks(survey, surveyId);
    await client.views.open({
      trigger_id: body.trigger_id,
      view: {
        type: 'modal',
        callback_id: `poll_modal_${surveyId}`,
        title: { type: 'plain_text', text: survey.title.slice(0, 24) },
        submit: { type: 'plain_text', text: 'Submit' },
        close: { type: 'plain_text', text: 'Cancel' },
        blocks,
      },
    });
    return;
  }

  const commentsResult = await pool.query(
    'SELECT question_index FROM response_comments WHERE survey_id = $1 AND user_id = $2',
    [surveyId, userId]
  );
  const userComments = {};
  commentsResult.rows.forEach(r => { userComments[r.question_index] = true; });

  // Load any previously saved partial answers so the user doesn't lose progress
  const prevResponse = await pool.query(
    'SELECT answers FROM responses WHERE survey_id = $1 AND user_id = $2 AND completed = false',
    [surveyId, userId]
  );
  const savedAnswers = prevResponse.rows.length > 0 ? safeParseJSON(prevResponse.rows[0].answers) : {};

  const totalPages = Math.ceil(survey.questions.length / QUESTIONS_PER_PAGE);
  const isLastPage = totalPages <= 1;
  const blocks = buildPageBlocks(survey, surveyId, 0, totalPages, savedAnswers, userComments);
  const privateMeta = JSON.stringify({ page: 0, surveyId, totalPages, answers: savedAnswers, userComments });

  await client.views.open({
    trigger_id: body.trigger_id,
    view: {
      type: 'modal',
      callback_id: `survey_modal_${surveyId}`,
      notify_on_close: true,
      title: { type: 'plain_text', text: survey.title.slice(0, 24) },
      submit: { type: 'plain_text', text: isLastPage ? '📩 Submit' : 'Next →' },
      close: { type: 'plain_text', text: 'Cancel' },
      private_metadata: privateMeta,
      blocks,
    },
  });
});

app.view({ callback_id: /^survey_modal_/, type: 'view_closed' }, async ({ ack, view, body }) => {
  await ack();

  const meta = safeParseJSON(view.private_metadata);
  const { surveyId, answers: savedAnswers = {} } = meta;
  const userId = body.user.id;
  const workspaceId = body.team?.id;

  // Merge saved answers (from private_metadata) with any current-page state values
  const currentAnswers = { ...savedAnswers, ...readStateAnswers(view.state?.values) };

  if (Object.keys(currentAnswers).length === 0) return;

  await pool.query(
    `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id)
     VALUES ($1, $2, $3, false, $4)
     ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers
     WHERE responses.completed IS NOT TRUE`,
    [surveyId, userId, JSON.stringify(currentAnswers), workspaceId]
  );
});

app.action(/^prev_page_/, async ({ action, ack, body, client }) => {
  await ack();
  const surveyId = action.action_id.replace('prev_page_', '');
  const workspaceId = body.team?.id;
  const meta = safeParseJSON(body.view.private_metadata);
  const { page, totalPages, answers: savedAnswers, userComments } = meta;
  const prevPage = page - 1;

  const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
  const survey = surveyResult.rows[0];
  const blocks = buildPageBlocks(survey, surveyId, prevPage, totalPages, savedAnswers, userComments || {});
  const newMeta = JSON.stringify({ page: prevPage, surveyId, totalPages, answers: savedAnswers, userComments: userComments || {} });

  await client.views.update({
    view_id: body.view.id,
    view: {
      type: 'modal',
      callback_id: `survey_modal_${surveyId}`,
      notify_on_close: true,
      title: { type: 'plain_text', text: survey.title.slice(0, 24) },
      submit: { type: 'plain_text', text: prevPage + 1 >= totalPages ? '📩 Submit' : 'Next →' },
      close: { type: 'plain_text', text: 'Cancel' },
      private_metadata: newMeta,
      blocks,
    },
  });
});

app.action(/^delete_comment_inline_/, async ({ action, ack, body, client }) => {
  await ack();
  const parts = action.action_id.replace('delete_comment_inline_', '').split('_');
  const surveyId = parts[0];
  const questionIndex = parseInt(parts[1]);
  const userId = body.user.id;
  const workspaceId = body.team?.id;

  await pool.query(
    'DELETE FROM response_comments WHERE survey_id = $1 AND user_id = $2 AND question_index = $3 AND workspace_id = $4',
    [surveyId, userId, questionIndex, workspaceId]
  );

  const meta = safeParseJSON(body.view.private_metadata);
  const { page, totalPages, answers: savedAnswers } = meta;
  const currentAnswers = { ...savedAnswers, ...readStateAnswers(body.view.state?.values) };

  const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
  const survey = surveyResult.rows[0];
  const commentsResult = await pool.query(
    'SELECT question_index FROM response_comments WHERE survey_id = $1 AND user_id = $2',
    [surveyId, userId]
  );
  const userComments = {};
  commentsResult.rows.forEach(r => { userComments[r.question_index] = true; });

  const blocks = buildPageBlocks(survey, surveyId, page, totalPages, currentAnswers, userComments);
  const newMeta = JSON.stringify({ page, surveyId, totalPages, answers: currentAnswers, userComments });

  await client.views.update({
    view_id: body.view.id,
    view: {
      type: 'modal',
      callback_id: `survey_modal_${surveyId}`,
      notify_on_close: true,
      title: { type: 'plain_text', text: survey.title.slice(0, 24) },
      submit: { type: 'plain_text', text: page + 1 >= totalPages ? '📩 Submit' : 'Next →' },
      close: { type: 'plain_text', text: 'Cancel' },
      private_metadata: newMeta,
      blocks,
    },
  });
});

app.action(/^add_comment_/, async ({ action, ack, body, client }) => {
  await ack();
  const questionIndex = parseInt(action.action_id.replace('add_comment_', ''));
  const surveyId = action.value;
  const userId = body.user.id;
  const workspaceId = body.team?.id;

  const existing = await pool.query(
    'SELECT comment FROM response_comments WHERE survey_id = $1 AND user_id = $2 AND question_index = $3 AND workspace_id = $4',
    [surveyId, userId, questionIndex, workspaceId]
  );
  const currentComment = existing.rows[0]?.comment || '';
  const hasComment = !!existing.rows[0];

  const surveyMeta = safeParseJSON(body.view.private_metadata);
  const currentAnswers = { ...(surveyMeta.answers || {}), ...readStateAnswers(body.view.state?.values) };
  const commentMeta = JSON.stringify({
    surveyViewId: body.view.id,
    surveyId,
    questionIndex,
    surveyMeta: { ...surveyMeta, answers: currentAnswers },
  });

  const blocks = [
    {
      type: 'input',
      block_id: 'comment_block',
      label: { type: 'plain_text', text: 'Your comment (shown without your name)' },
      element: {
        type: 'plain_text_input',
        action_id: 'comment_input',
        multiline: true,
        initial_value: currentComment,
        placeholder: { type: 'plain_text', text: 'Share more context about your answer...' },
      },
    },
  ];

  if (hasComment) {
    blocks.push({
      type: 'actions',
      block_id: 'delete_block',
      elements: [{
        type: 'button',
        action_id: `delete_comment_${surveyId}_${questionIndex}`,
        text: { type: 'plain_text', text: '🗑️ Delete comment' },
        style: 'danger',
        value: 'delete',
      }],
    });
  }

  await client.views.push({
    trigger_id: body.trigger_id,
    view: {
      type: 'modal',
      callback_id: `comment_modal_${surveyId}_${questionIndex}`,
      title: { type: 'plain_text', text: '💬 Comment' },
      submit: { type: 'plain_text', text: 'Save' },
      close: { type: 'plain_text', text: 'Cancel' },
      private_metadata: commentMeta,
      blocks,
    },
  });
});

app.view(/^comment_modal_/, async ({ ack, view, body, client }) => {
  await ack();
  const parts = view.callback_id.replace('comment_modal_', '').split('_');
  const surveyId = parts[0];
  const questionIndex = parseInt(parts[1]);
  const userId = body.user.id;
  const workspaceId = body.team?.id;
  const commentText = view.state.values.comment_block.comment_input.value;

  await pool.query(
    `INSERT INTO response_comments (survey_id, user_id, question_index, comment, workspace_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (survey_id, user_id, question_index)
     DO UPDATE SET comment = $4`,
    [surveyId, userId, questionIndex, commentText, workspaceId]
  );

  try {
    const meta = safeParseJSON(view.private_metadata);
    const { surveyViewId, surveyMeta } = meta;
    if (surveyViewId && surveyMeta) {
      const { page, totalPages, answers: savedAnswers } = surveyMeta;
      const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
      const survey = surveyResult.rows[0];
      const commentsResult = await pool.query(
        'SELECT question_index FROM response_comments WHERE survey_id = $1 AND user_id = $2 AND workspace_id = $3',
        [surveyId, userId, workspaceId]
      );
      const userComments = {};
      commentsResult.rows.forEach(r => { userComments[r.question_index] = true; });
      const blocks = buildPageBlocks(survey, surveyId, page, totalPages, savedAnswers, userComments);
      const newMeta = JSON.stringify({ page, surveyId, totalPages, answers: savedAnswers, userComments });
      await client.views.update({
        view_id: surveyViewId,
        view: {
          type: 'modal',
          callback_id: `survey_modal_${surveyId}`,
          notify_on_close: true,
          title: { type: 'plain_text', text: survey.title.slice(0, 24) },
          submit: { type: 'plain_text', text: page + 1 >= totalPages ? '📩 Submit' : 'Next →' },
          close: { type: 'plain_text', text: 'Cancel' },
          private_metadata: newMeta,
          blocks,
        },
      });
    }
  } catch (e) {
    console.log('Could not update survey modal after comment save:', e.message);
  }
});

app.action(/^delete_comment_/, async ({ action, ack, body, client }) => {
  await ack();
  const parts = action.action_id.replace('delete_comment_', '').split('_');
  const surveyId = parts[0];
  const questionIndex = parseInt(parts[1]);
  const userId = body.user.id;
  const workspaceId = body.team?.id;

  await pool.query(
    'DELETE FROM response_comments WHERE survey_id = $1 AND user_id = $2 AND question_index = $3 AND workspace_id = $4',
    [surveyId, userId, questionIndex, workspaceId]
  );

  await client.views.update({
    view_id: body.view.id,
    view: {
      type: 'modal',
      title: { type: 'plain_text', text: '💬 Comment' },
      close: { type: 'plain_text', text: 'Close' },
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '✅ Comment deleted.' } }],
    },
  });

  try {
    const meta = safeParseJSON(body.view.private_metadata);
    const { surveyViewId, surveyMeta } = meta;
    if (surveyViewId && surveyMeta) {
      const { page, totalPages, answers: savedAnswers } = surveyMeta;
      const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
      const survey = surveyResult.rows[0];
      const commentsResult = await pool.query(
        'SELECT question_index FROM response_comments WHERE survey_id = $1 AND user_id = $2 AND workspace_id = $3',
        [surveyId, userId, workspaceId]
      );
      const userComments = {};
      commentsResult.rows.forEach(r => { userComments[r.question_index] = true; });
      const blocks = buildPageBlocks(survey, surveyId, page, totalPages, savedAnswers, userComments);
      const newMeta = JSON.stringify({ page, surveyId, totalPages, answers: savedAnswers, userComments });
      await client.views.update({
        view_id: surveyViewId,
        view: {
          type: 'modal',
          callback_id: `survey_modal_${surveyId}`,
          notify_on_close: true,
          title: { type: 'plain_text', text: survey.title.slice(0, 24) },
          submit: { type: 'plain_text', text: page + 1 >= totalPages ? '📩 Submit' : 'Next →' },
          close: { type: 'plain_text', text: 'Cancel' },
          private_metadata: newMeta,
          blocks,
        },
      });
    }
  } catch (e) {
    console.log('Could not update survey modal after comment delete:', e.message);
  }
});

app.view(/^poll_modal_/, async ({ ack, view, body, client }) => {
  await ack();
  const surveyId = view.callback_id.replace('poll_modal_', '');
  const userId = body.user.id;
  const workspaceId = body.team?.id;

  const answers = {};
  for (const [, blockValues] of Object.entries(view.state.values)) {
    for (const [actionId, actionValue] of Object.entries(blockValues)) {
      const match = actionId.match(/^poll_answer_(\d+)$/);
      if (match) {
        // static_select stores value in selected_option.value, plain_text_input in value
        answers[`answer_${match[1]}`] = actionValue?.selected_option?.value || actionValue?.value || '';
      }
    }
  }

  await pool.query(
    `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id) VALUES ($1, $2, $3, true, $4) ON CONFLICT DO NOTHING`,
    [surveyId, userId, JSON.stringify(answers), workspaceId]
  );

  try {
    const sends = await pool.query(
      'SELECT message_timestamps FROM survey_sends WHERE survey_id = $1 ORDER BY sent_at DESC LIMIT 1',
      [surveyId]
    );
    const timestamps = sends.rows[0]?.message_timestamps || [];
    const entry = timestamps.find(t => t.userId === userId);
    if (entry) {
      await client.chat.delete({ channel: entry.channel, ts: entry.ts });
    }
  } catch (e) {
    console.log('Could not delete original poll message:', e.message);
  }

  await client.chat.postMessage({
    channel: userId,
    text: 'Thank you for your response! Your answers have been recorded.',
  });
});

app.view(/^survey_modal_/, async ({ ack, view, body, client }) => {
  const meta = safeParseJSON(view.private_metadata);
  const { page = 0, totalPages = 1, answers: savedAnswers = {}, userComments = {} } = meta;
  const surveyId = view.callback_id.replace('survey_modal_', '');
  const userId = body.user.id;
  const workspaceId = body.team?.id;

  const currentAnswers = { ...savedAnswers, ...readStateAnswers(view.state.values) };
  const nextPage = page + 1;

  if (nextPage < totalPages) {
    const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
    const survey = surveyResult.rows[0];
    const blocks = buildPageBlocks(survey, surveyId, nextPage, totalPages, currentAnswers, userComments);
    const newMeta = JSON.stringify({ page: nextPage, surveyId, totalPages, answers: currentAnswers, userComments });

    // Save partial answers so they're not lost if the user closes the modal
    await pool.query(
      `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id)
       VALUES ($1, $2, $3, false, $4)
       ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers
       WHERE responses.completed IS NOT TRUE`,
      [surveyId, userId, JSON.stringify(currentAnswers), workspaceId]
    );

    await ack({
      response_action: 'update',
      view: {
        type: 'modal',
        callback_id: `survey_modal_${surveyId}`,
        notify_on_close: true,
        title: { type: 'plain_text', text: survey.title.slice(0, 24) },
        submit: { type: 'plain_text', text: nextPage + 1 >= totalPages ? '📩 Submit' : 'Next →' },
        close: { type: 'plain_text', text: 'Cancel' },
        private_metadata: newMeta,
        blocks,
      },
    });
    return;
  }

  // Last page — push confirmation modal before saving
  const surveyResult2 = await pool.query('SELECT title FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
  const surveyTitle = surveyResult2.rows[0]?.title || 'Survey';
  const answeredCount = Object.keys(currentAnswers).filter(k => k.startsWith('answer_')).length;

  await ack({
    response_action: 'push',
    view: {
      type: 'modal',
      callback_id: `survey_confirm_${surveyId}`,
      title: { type: 'plain_text', text: 'Submit answers?' },
      submit: { type: 'plain_text', text: '📩 Confirm & submit' },
      close: { type: 'plain_text', text: '← Back' },
      private_metadata: JSON.stringify({ surveyId, answers: currentAnswers, workspaceId }),
      blocks: [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${surveyTitle}*\n\nYou've answered *${answeredCount} question${answeredCount !== 1 ? 's' : ''}*. Once submitted, your responses cannot be edited.\n\nReady to submit?`,
          },
        },
      ],
    },
  });
});

// Confirmation modal submit — saves answers and sends thank-you
app.view(/^survey_confirm_/, async ({ ack, view, body, client }) => {
  await ack();

  const meta = safeParseJSON(view.private_metadata);
  const { surveyId, answers: currentAnswers, workspaceId: metaWorkspaceId } = meta;
  const userId = body.user.id;
  const workspaceId = metaWorkspaceId || body.team?.id;

  await pool.query(
    `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id)
     VALUES ($1, $2, $3, true, $4)
     ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers, completed = true`,
    [surveyId, userId, JSON.stringify(currentAnswers), workspaceId]
  );

  // Delete original DM
  try {
    const sends = await pool.query(
      'SELECT message_timestamps FROM survey_sends WHERE survey_id = $1 ORDER BY sent_at DESC LIMIT 1',
      [surveyId]
    );
    const timestamps = sends.rows[0]?.message_timestamps || [];
    const entry = timestamps.find(t => t.userId === userId);
    if (entry) {
      await client.chat.delete({ channel: entry.channel, ts: entry.ts });
    }
  } catch (e) {
    console.log('Could not delete original message:', e.message);
  }

  await client.chat.postMessage({
    channel: userId,
    text: 'Thank you for your feedback! 🎉 Your answers have been recorded.',
  });

  console.log(`Survey ${surveyId} completed`);
});

receiver.app.get("/api/groups", requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await pool.query("SELECT * FROM groups WHERE workspace_id = $1 ORDER BY name", [workspaceId]);
    res.json({ groups: result.rows });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post("/api/groups", requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { name, member_ids } = req.body;
    const result = await pool.query(
      "INSERT INTO groups (name, member_ids, workspace_id) VALUES ($1, $2, $3) RETURNING *",
      [name, member_ids, workspaceId]
    );
    res.json(result.rows[0]);
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.delete('/api/surveys/:id', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  const client = await pool.connect();
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const surveyId = req.params.id;
    const check = await client.query('SELECT id FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
    if (check.rows.length === 0) return res.status(404).json({ error: 'Survey not found' });
    await client.query('BEGIN');
    await client.query('DELETE FROM response_comments WHERE survey_id = $1', [surveyId]);
    await client.query('DELETE FROM responses WHERE survey_id = $1', [surveyId]);
    await client.query('DELETE FROM email_survey_tokens WHERE survey_id = $1', [surveyId]).catch(() => {});
    await client.query('DELETE FROM survey_sends WHERE survey_id = $1', [surveyId]);
    await client.query('DELETE FROM surveys WHERE id = $1 AND workspace_id = $2', [surveyId, workspaceId]);
    await client.query('COMMIT');
    res.json({ deleted: true });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, error);
  } finally {
    client.release();
  }
});

receiver.app.delete("/api/groups/:id", requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    await pool.query("DELETE FROM groups WHERE id = $1 AND workspace_id = $2", [req.params.id, workspaceId]);
    res.json({ deleted: true });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.put('/api/users/:id', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { id } = req.params;
    const { join_date, role, custom_data } = req.body;
    await pool.query(
      'UPDATE users SET join_date = $1, role = $2, custom_data = COALESCE($3, custom_data) WHERE id = $4 AND workspace_id = $5',
      [join_date || null, role || null, custom_data ? JSON.stringify(custom_data) : null, id, workspaceId]
    );
    res.json({ updated: true });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.put('/api/users/:id/app-role', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { app_role } = req.body;
    const valid = ['hr_admin', 'polls_creator', 'end_user'];
    if (!valid.includes(app_role)) return res.status(400).json({ error: 'Invalid role' });

    const prevResult = await pool.query('SELECT app_role FROM users WHERE id = $1 AND workspace_id = $2', [req.params.id, workspaceId]);
    if (!prevResult.rows[0]) return res.status(404).json({ error: 'User not found' });
    const prevRole = prevResult.rows[0].app_role;

    const elevated = ['hr_admin', 'polls_creator'];
    const isUpgrade   = prevRole === 'end_user' && elevated.includes(app_role);
    const isDowngrade = elevated.includes(prevRole) && app_role === 'end_user';

    let needsSetup = undefined;
    let clearPassword = false;
    if (isUpgrade)   { needsSetup = true;  clearPassword = true; }
    if (isDowngrade) { needsSetup = false; clearPassword = true; }

    await pool.query(
      `UPDATE users SET
         app_role     = $1,
         needs_setup  = COALESCE($2, needs_setup),
         password_hash = CASE WHEN $3 THEN NULL ELSE password_hash END
       WHERE id = $4 AND workspace_id = $5`,
      [app_role, needsSetup ?? null, clearPassword, req.params.id, workspaceId]
    );

    res.json({ updated: true, needsSetup: needsSetup ?? null });
  } catch (error) {
    serverError(res, error);
  }
});

// ── Send setup email to a dashboard user ─────────────────────────────────────
receiver.app.post('/api/users/:id/send-setup-email', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });

    const userResult = await pool.query(
      'SELECT id, name, email, app_role FROM users WHERE id = $1 AND workspace_id = $2',
      [req.params.id, workspaceId]
    );
    if (!userResult.rows[0]) return res.status(404).json({ error: 'User not found' });
    const u = userResult.rows[0];

    if (!u.email) return res.status(400).json({ error: 'User has no email address' });
    if (u.app_role === 'end_user') return res.status(400).json({ error: 'User does not have dashboard access' });

    // Invalidate any previous unused tokens for this user
    await pool.query('UPDATE password_reset_tokens SET used = true WHERE user_id = $1 AND used = false', [u.id]);

    const setupLink = await createPasswordLink(u.id, 72);
    const roleLabel = u.app_role === 'hr_admin' ? 'HR Admin' : 'Polls Creator';

    await mailer.sendMail({
      from: `"Koryo" <${process.env.SMTP_USER}>`,
      to: u.email,
      subject: 'Welcome to Koryo — set your password',
      html: `
        <!DOCTYPE html>
        <html>
        <body style="margin:0;padding:0;background:#eeecfb;">
        <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:480px;margin:0 auto;padding:40px 16px;">
          <div style="text-align:center;margin-bottom:28px;">
            <div style="display:inline-block;background:#111827;border-radius:12px;padding:10px 18px;">
              <span style="color:#818CF8;font-size:1.15rem;font-weight:700;letter-spacing:-0.5px;">koryo</span>
            </div>
          </div>
          <div style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(79,70,229,0.10);">
            <div style="height:4px;background:linear-gradient(90deg,#818CF8,#4F46E5);"></div>
            <div style="padding:36px 32px 32px;">
              <h1 style="color:#111827;font-size:1.25rem;font-weight:700;margin:0 0 12px;">You've been invited, ${escapeHtml(u.name)}!</h1>
              <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 8px;">
                Your access level has been updated to <strong>${roleLabel}</strong>.
              </p>
              <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 24px;">
                Click the button below to set your password and access the Koryo dashboard. This link expires in <strong>72 hours</strong>.
              </p>
              <a href="${setupLink}" style="display:block;text-align:center;background:linear-gradient(135deg,#6366F1,#4F46E5);color:white;padding:14px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.95rem;">
                Set my password
              </a>
              <p style="color:#9CA3AF;font-size:0.72rem;text-align:center;margin-top:20px;">
                If you didn't expect this invitation, you can safely ignore this email.
              </p>
            </div>
          </div>
          <p style="text-align:center;color:#A5B4FC;font-size:0.7rem;margin-top:20px;">
            Sent by <a href="${APP_URL}" style="color:#A5B4FC;text-decoration:none;font-weight:600;">Koryo</a> &nbsp;&#183;&nbsp; Employee Experience
          </p>
        </div>
        </body>
        </html>
      `,
    });

    // Mark setup as done
    await pool.query('UPDATE users SET needs_setup = false WHERE id = $1 AND workspace_id = $2', [u.id, workspaceId]);

    console.log(`Setup email sent to ${u.email} (${u.id})`);
    res.json({ sent: true });
  } catch (error) {
    if (error.code === 'EENVELOPE') {
      console.error('Setup email address rejected:', error.message);
      return res.status(400).json({ error: 'The mail server rejected this email address. Check it and try again.' });
    }
    serverError(res, error);
  }
});

receiver.app.put('/api/users/:id/survey-channel', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { survey_channel } = req.body;
    if (!['slack', 'email'].includes(survey_channel)) return res.status(400).json({ error: 'Invalid channel' });
    await pool.query('UPDATE users SET survey_channel = $1 WHERE id = $2 AND workspace_id = $3', [survey_channel, req.params.id, workspaceId]);
    res.json({ updated: true });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.delete('/api/users/:id', requireAuth, requireRole('hr_admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const userId = req.params.id;
    await client.query('BEGIN');
    // Verify user belongs to this workspace inside the transaction
    const check = await client.query('SELECT id FROM users WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [userId, workspaceId]);
    if (check.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    // Remove FK-dependent rows scoped to this user
    // By survey, because answers sent through an email link don't carry the company's id
    for (const table of ['responses', 'response_comments']) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1 AND survey_id IN (SELECT id FROM surveys WHERE workspace_id = $2)`, [userId, workspaceId]);
    }
    await client.query('DELETE FROM user_preferences WHERE user_id = $1 AND workspace_id = $2', [userId, workspaceId]);
    await client.query('UPDATE groups SET member_ids = array_remove(member_ids, $1) WHERE workspace_id = $2 AND $1 = ANY(member_ids)', [userId, workspaceId]);
    await client.query('UPDATE surveys SET scheduled_user_ids = array_remove(scheduled_user_ids, $1) WHERE workspace_id = $2 AND $1 = ANY(scheduled_user_ids)', [userId, workspaceId]);
    await client.query('UPDATE survey_sends SET user_ids = array_remove(user_ids, $1) WHERE workspace_id = $2 AND $1 = ANY(user_ids)', [userId, workspaceId]);
    await client.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM email_survey_tokens WHERE user_id = $1', [userId]).catch(() => {});
    await client.query('DELETE FROM users WHERE id = $1 AND workspace_id = $2', [userId, workspaceId]);
    await client.query('COMMIT');
    res.json({ deleted: true });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    serverError(res, error);
  } finally {
    client.release();
  }
});

// ─── User Preferences ─────────────────────────────────────────────────────────

receiver.app.get('/api/preferences/:key', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT value FROM user_preferences WHERE user_id = $1 AND workspace_id = $2 AND key = $3',
      [req.user.id, req.workspaceId, req.params.key]
    );
    res.json({ value: result.rows[0]?.value ?? null });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.put('/api/preferences/:key', requireAuth, async (req, res) => {
  try {
    const { value } = req.body;
    if (value === undefined) return res.status(400).json({ error: 'value is required' });
    await pool.query(
      `INSERT INTO user_preferences (user_id, workspace_id, key, value, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, workspace_id, key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [req.user.id, req.workspaceId, req.params.key, JSON.stringify(value)]
    );
    res.json({ saved: true });
  } catch (error) {
    serverError(res, error);
  }
});

// ─── Custom Fields ────────────────────────────────────────────────────────────

receiver.app.get('/api/custom-fields', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM custom_fields WHERE workspace_id = $1 ORDER BY created_at ASC',
      [req.workspaceId]
    );
    res.json({ fields: result.rows });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/custom-fields', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const { label } = req.body;
    if (!label?.trim()) return res.status(400).json({ error: 'Label is required' });
    const count = await pool.query(
      'SELECT COUNT(*) FROM custom_fields WHERE workspace_id = $1', [req.workspaceId]
    );
    if (parseInt(count.rows[0].count) >= 3) {
      return res.status(400).json({ error: 'Maximum 3 custom fields allowed' });
    }
    // Generate a stable key: cf_1, cf_2, cf_3
    const existing = await pool.query(
      'SELECT field_key FROM custom_fields WHERE workspace_id = $1', [req.workspaceId]
    );
    const usedKeys = existing.rows.map(r => r.field_key);
    const key = ['cf_1', 'cf_2', 'cf_3'].find(k => !usedKeys.includes(k));
    const result = await pool.query(
      'INSERT INTO custom_fields (workspace_id, field_key, field_label) VALUES ($1, $2, $3) RETURNING *',
      [req.workspaceId, key, label.trim()]
    );
    res.json({ field: result.rows[0] });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.delete('/api/custom-fields/:id', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM custom_fields WHERE id = $1 AND workspace_id = $2',
      [req.params.id, req.workspaceId]
    );
    res.json({ deleted: true });
  } catch (error) {
    serverError(res, error);
  }
});

// ─── User Import / Export Template ───────────────────────────────────────────

const XLSX = require('xlsx');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

receiver.app.get('/api/users/template', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const [usersResult, fieldsResult] = await Promise.all([
      pool.query('SELECT * FROM users WHERE workspace_id = $1 ORDER BY name ASC', [req.workspaceId]),
      pool.query('SELECT * FROM custom_fields WHERE workspace_id = $1 ORDER BY created_at ASC', [req.workspaceId]),
    ]);
    const users = usersResult.rows;
    const customFields = fieldsResult.rows;

    const headers = ['Name', 'Email', 'Job Role', 'Start Date', 'Access', 'Survey Channel', ...customFields.map(f => f.field_label)];
    const APP_ROLE_LABELS = { hr_admin: 'HR Admin', polls_creator: 'Polls Creator', end_user: 'End User' };
    const rows = users.map(u => {
      const base = [
        u.name || '',
        u.email || '',
        u.role || '',
        u.join_date ? new Date(u.join_date).toISOString().split('T')[0] : '',
        APP_ROLE_LABELS[u.app_role || 'end_user'] || 'End User',
        u.survey_channel || 'slack',
      ];
      const custom = customFields.map(f => (u.custom_data || {})[f.field_key] || '');
      return [...base, ...custom];
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    // Style header row width
    ws['!cols'] = headers.map((h, i) => ({ wch: i === 0 ? 25 : i === 1 ? 30 : 18 }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Users');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="koryo_users_template.xlsx"');
    res.send(buf);
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/users', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { email, app_role, name, role, join_date } = req.body;
    if (!email?.trim()) return res.status(400).json({ error: 'Email is required' });
    if (!['hr_admin', 'polls_creator', 'end_user'].includes(app_role)) return res.status(400).json({ error: 'Valid access level is required' });
    const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1 AND workspace_id = $2', [email.trim().toLowerCase(), workspaceId]);
    if (existing.rows.length > 0) return res.status(400).json({ error: 'A user with this email already exists' });
    const userId = 'usr_' + crypto.randomBytes(8).toString('hex');
    const needsSetup = ['hr_admin', 'polls_creator'].includes(app_role);
    const result = await pool.query(
      `INSERT INTO users (id, workspace_id, slack_workspace_id, name, email, role, join_date, app_role, survey_channel, needs_setup)
       VALUES ($1, $2, $2, $3, $4, $5, $6, $7, 'email', $8) RETURNING *`,
      [userId, workspaceId, name?.trim() || email.trim(), email.trim().toLowerCase(), role?.trim() || null, join_date || null, app_role, needsSetup]
    );
    res.json({ user: result.rows[0] });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/users/import', requireAuth, requireRole('hr_admin'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const workspaceId = req.workspaceId;
    const customFields = (await pool.query(
      'SELECT * FROM custom_fields WHERE workspace_id = $1 ORDER BY created_at ASC', [workspaceId]
    )).rows;

    let rows;
    try {
      const wb = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    } catch (error) {
      console.error('Import: unreadable file:', error.message);
      return res.status(400).json({ error: 'The file could not be read. Upload an Excel file (.xlsx or .xls).' });
    }

    if (!rows.length) return res.status(400).json({ error: 'File is empty' });

    // Build header → field_key map for custom fields
    const labelToKey = {};
    customFields.forEach(f => { labelToKey[f.field_label.toLowerCase()] = f.field_key; });

    const APP_ROLE_MAP = {
      'hr admin': 'hr_admin', 'hr_admin': 'hr_admin',
      'polls creator': 'polls_creator', 'polls_creator': 'polls_creator',
      'end user': 'end_user', 'end_user': 'end_user',
    };

    let created = 0, updated = 0, skipped = 0;
    const errors = [];

    for (const row of rows) {
      const email = (row['Email'] || row['email'] || '').toString().trim().toLowerCase();
      if (!email) { skipped++; errors.push(`Row skipped: no email`); continue; }

      const name = (row['Name'] || row['name'] || '').toString().trim();
      const jobRole = (row['Job Role'] || row['job role'] || row['role'] || '').toString().trim();
      const startDateRaw = row['Start Date'] || row['start date'] || '';
      let startDate = null;
      if (startDateRaw) {
        const d = startDateRaw instanceof Date ? startDateRaw : new Date(startDateRaw);
        // A mistyped year (20260) is a valid JavaScript date but not one Postgres accepts
        if (!isNaN(d) && d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100) startDate = d.toISOString().split('T')[0];
        else errors.push(`${email}: start date not understood, left out`);
      }
      const accessRaw = (row['Access'] || row['access'] || '').toString().trim().toLowerCase();
      const appRole = APP_ROLE_MAP[accessRaw] || null;
      const channelRaw = (row['Survey Channel'] || row['survey channel'] || '').toString().trim().toLowerCase();
      const surveyChannel = ['slack', 'email'].includes(channelRaw) ? channelRaw : null;

      // Build custom_data patch
      const customPatch = {};
      customFields.forEach(f => {
        const val = (row[f.field_label] || row[f.field_label.toLowerCase()] || '').toString().trim();
        if (val) customPatch[f.field_key] = val;
      });

      // Find existing user
      const existing = await pool.query(
        'SELECT * FROM users WHERE LOWER(email) = $1 AND workspace_id = $2',
        [email, workspaceId]
      );

      if (existing.rows.length > 0) {
        // Update
        const u = existing.rows[0];
        const newCustomData = { ...(u.custom_data || {}), ...customPatch };
        await pool.query(
          `UPDATE users SET
            name = COALESCE(NULLIF($1, ''), name),
            role = COALESCE(NULLIF($2, ''), role),
            join_date = COALESCE($3, join_date),
            app_role = COALESCE($4, app_role),
            survey_channel = COALESCE($5, survey_channel),
            custom_data = $6
          WHERE id = $7 AND workspace_id = $8`,
          [name || null, jobRole || null, startDate, appRole, surveyChannel, JSON.stringify(newCustomData), u.id, workspaceId]
        );
        updated++;
      } else {
        // Create new user
        if (!email) { skipped++; errors.push(`Row skipped: no email for new user`); continue; }
        const newUserId = 'usr_' + crypto.randomBytes(8).toString('hex');
        const newCustomData = customPatch;
        await pool.query(
          `INSERT INTO users (id, workspace_id, slack_workspace_id, name, email, role, join_date, app_role, survey_channel, custom_data)
           VALUES ($1, $2, $2, $3, $4, $5, $6, $7, 'email', $8)`,
          [newUserId, workspaceId, name || email, email, jobRole || null, startDate, appRole || 'end_user', JSON.stringify(newCustomData)]
        );
        created++;
      }
    }

    res.json({ created, updated, skipped, errors });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.put('/api/groups/:id', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { name, member_ids } = req.body;
    const result = await pool.query(
      'UPDATE groups SET name = $1, member_ids = $2 WHERE id = $3 AND workspace_id = $4 RETURNING *',
      [name, member_ids, req.params.id, workspaceId]
    );
    res.json(result.rows[0]);
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.get('/api/surveys/:id/sends', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await pool.query(
      'SELECT * FROM survey_sends WHERE survey_id = $1 AND workspace_id = $2 ORDER BY sent_at DESC',
      [req.params.id, workspaceId]
    );
    res.json({ sends: result.rows });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.get('/api/workspace/trial', requireAuth, async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await masterPool.query(
      'SELECT plan, plan_tier, trial_ends_at, bot_token, team_name FROM workspaces WHERE slack_team_id = $1',
      [workspaceId]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Workspace not found' });
    const ws = result.rows[0];
    const now = new Date();
    const trialEndsAt = ws.trial_ends_at ? new Date(ws.trial_ends_at) : null;
    const isOnTrial = ws.plan === 'trial';
    const expired = isOnTrial && trialEndsAt ? trialEndsAt < now : false;
    const daysLeft = isOnTrial && trialEndsAt && !expired
      ? Math.ceil((trialEndsAt - now) / (1000 * 60 * 60 * 24))
      : null;
    // plan_tier column holds 'ai' for AI-enabled workspaces; fall back to parsing plan string
    const planTier = ws.plan_tier || (ws.plan?.includes('ai') ? 'ai' : 'standard');
    const hasSlack = !!(ws.bot_token && ws.bot_token.length > 0);
    res.json({ plan: ws.plan || 'trial', planTier, daysLeft, expired, hasSlack, teamName: ws.team_name || null });
  } catch (error) {
    serverError(res, error);
  }
});

// ── Stripe: checkout session ─────────────────────────────────────────────────
receiver.app.post('/api/stripe/checkout', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    const { tier = 'standard' } = req.body; // 'standard' | 'ai'
    const priceId = tier === 'ai' ? process.env.STRIPE_AI_PRICE_ID : process.env.STRIPE_STANDARD_PRICE_ID;
    if (!priceId) return res.status(500).json({ error: 'Price not configured' });

    const [wsResult, userCountResult] = await Promise.all([
      masterPool.query('SELECT stripe_customer_id, team_name FROM workspaces WHERE slack_team_id = $1', [workspaceId]),
      pool.query('SELECT COUNT(*) FROM users WHERE workspace_id = $1 AND (active IS NULL OR active = true)', [workspaceId]),
    ]);
    if (!wsResult.rows[0]) return res.status(404).json({ error: 'Workspace not found' });
    const ws = wsResult.rows[0];
    const userCount = Math.max(1, parseInt(userCountResult.rows[0].count, 10));

    // Find or create Stripe customer
    let customerId = ws.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        name: ws.team_name || workspaceId,
        metadata: { slack_team_id: workspaceId },
      });
      customerId = customer.id;
      await masterPool.query(
        'UPDATE workspaces SET stripe_customer_id = $1 WHERE slack_team_id = $2',
        [customerId, workspaceId]
      );
    }

    const appUrl = APP_URL;
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      payment_method_types: ['card'],
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: userCount }],
      success_url: `${appUrl}/settings?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url:  `${appUrl}/settings?checkout=cancelled`,
      metadata: { slack_team_id: workspaceId, tier },
    });

    res.json({ url: session.url });
  } catch (error) {
    serverError(res, error);
  }
});

// ── Stripe: verify checkout session and activate plan ─────────────────────────
// Called from frontend on return from Stripe — retrieves session directly from
// Stripe API so no raw body / webhook signature needed.
receiver.app.get('/api/stripe/verify', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    const { session_id } = req.query;
    if (!session_id) return res.status(400).json({ error: 'Missing session_id' });

    const session = await stripe.checkout.sessions.retrieve(session_id);
    if (session.payment_status !== 'paid' || session.status !== 'complete') {
      return res.status(400).json({ error: 'Payment not completed' });
    }

    // Verify this session belongs to this workspace
    const teamId = session.metadata?.slack_team_id;
    if (teamId && teamId !== workspaceId) {
      return res.status(403).json({ error: 'Session does not belong to this workspace' });
    }

    const tier = session.metadata?.tier || 'standard';
    await masterPool.query(
      `UPDATE workspaces SET plan = 'active', plan_tier = $1, stripe_customer_id = $2 WHERE slack_team_id = $3`,
      [tier, session.customer, workspaceId]
    );
    console.log(`Workspace ${workspaceId} activated (${tier}) via session verify`);

    res.json({ plan: 'active', planTier: tier });
  } catch (error) {
    serverError(res, error);
  }
});

// ── Stripe: billing portal ────────────────────────────────────────────────────
receiver.app.post('/api/stripe/portal', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    const wsResult = await masterPool.query(
      'SELECT stripe_customer_id FROM workspaces WHERE slack_team_id = $1',
      [workspaceId]
    );
    const customerId = wsResult.rows[0]?.stripe_customer_id;
    if (!customerId) return res.status(400).json({ error: 'No billing account found. Please upgrade first.' });

    const appUrl = APP_URL;
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${appUrl}/settings`,
    });

    res.json({ url: session.url });
  } catch (error) {
    serverError(res, error);
  }
});

// ── Stripe: webhook ───────────────────────────────────────────────────────────
// Bolt's Express pre-parses the body so raw body signature verification is not
// possible here. Instead we retrieve the event directly from Stripe by its ID,
// which is equally secure (attacker cannot forge a Stripe event ID).
receiver.app.post('/api/stripe/webhook', async (req, res) => {
  try {
    const eventId = req.body?.id;
    if (!eventId || !String(eventId).startsWith('evt_')) {
      return res.status(400).json({ error: 'Invalid event' });
    }
    const event = await stripe.events.retrieve(eventId);
    const obj = event.data.object;

    if (event.type === 'checkout.session.completed') {
      const teamId = obj.metadata?.slack_team_id;
      const tier   = obj.metadata?.tier || 'standard';
      if (teamId) {
        await masterPool.query(
          `UPDATE workspaces SET plan = 'active', plan_tier = $1, stripe_customer_id = $2 WHERE slack_team_id = $3`,
          [tier, obj.customer, teamId]
        );
        console.log(`Webhook: workspace ${teamId} upgraded to ${tier}`);
      }
    } else if (event.type === 'customer.subscription.updated') {
      const customerId = obj.customer;
      const status = obj.status;
      const priceId = obj.items?.data?.[0]?.price?.id;
      const tier = priceId === process.env.STRIPE_AI_PRICE_ID ? 'ai' : 'standard';
      const plan = status === 'active' ? 'active' : status === 'past_due' ? 'past_due' : 'cancelled';
      await masterPool.query(
        `UPDATE workspaces SET plan = $1, plan_tier = $2 WHERE stripe_customer_id = $3`,
        [plan, tier, customerId]
      );
      console.log(`Webhook: customer ${customerId} → plan=${plan}, tier=${tier}`);
    } else if (event.type === 'customer.subscription.deleted') {
      const customerId = obj.customer;
      await masterPool.query(
        `UPDATE workspaces SET plan = 'cancelled', plan_tier = NULL WHERE stripe_customer_id = $1`,
        [customerId]
      );
      console.log(`Webhook: subscription cancelled for ${customerId}`);
    }
  } catch (err) {
    console.error('Stripe webhook error:', err.message);
  }
  res.json({ received: true });
});

// These run against a local, CPU-bound model shared by the whole instance — a per-IP cap keeps
// one user from starving everyone else, not just abuse from the outside.
const aiFeatureRateLimit = rateLimit({ windowMs: 60_000, max: 10 });
// Warm-ups only load the model (no generation) and fire on page views, so they get their own budget
const aiWarmupRateLimit = rateLimit({ windowMs: 60_000, max: 30 });

const SUGGESTED_QUESTION_COUNT = 3;

// Pages call this when the user is about to need the AI, so the model is loaded by the time they click
receiver.app.post('/api/ai/warmup', requireAuth, requireRole('hr_admin', 'polls_creator'), aiWarmupRateLimit, (req, res) => {
  warmUpLocalAI(req.body?.task === 'categorize' ? AI_FAST_MODEL : AI_MODEL);
  res.status(202).json({ warming: true });
});

// With "Accept: application/x-ndjson" the questions are streamed one per line as the model writes
// them ({type:'question'} … then {type:'done'} or {type:'error'}); otherwise one JSON reply at the end.
receiver.app.post('/api/ai/suggest-questions', requireAuth, requireRole('hr_admin', 'polls_creator'), aiFeatureRateLimit, async (req, res) => {
  const { topic, existingQuestions = [] } = req.body;
  if (!topic?.trim()) return res.status(400).json({ error: 'topic is required' });

  const existingText = existingQuestions.length > 0
    ? `\n\nAlready included questions (do NOT repeat these):\n${existingQuestions.map(q => `- ${q}`).join('\n')}`
    : '';

  const prompt = `You are an HR survey expert. Suggest ${SUGGESTED_QUESTION_COUNT} employee survey questions for the topic: "${topic}".${existingText}

Each question should be measurable on a 1-10 scale (e.g. "On a scale of 1-10, how satisfied are you with...").
Assign each question to a category and subcategory from this list:
${CATEGORY_LIST}

Respond ONLY with valid JSON, no markdown, no explanation:
{"questions": [{"text": "question text", "category": "category name", "sub": "subcategory name"}]}`;

  const toQuestion = q => {
    const { category, subcategory } = normalizeClassification(q.category, q.sub);
    return { text: String(q.text || '').trim(), category, sub: subcategory };
  };
  const options = { format: suggestSchema(SUGGESTED_QUESTION_COUNT), maxTokens: 400 };

  if (!wantsStream(req)) {
    try {
      const raw = await callLocalAI(prompt, options);
      let result;
      try { result = JSON.parse(raw); } catch {
        console.error('suggest-questions: invalid JSON from AI:', raw);
        return res.status(500).json({ error: 'Failed to parse AI response' });
      }
      return res.json({ questions: (result.questions || []).map(toQuestion).filter(q => q.text) });
    } catch (error) {
      return serverError(res, error);
    }
  }

  const send = startNdjson(res);
  const extract = createArrayItemExtractor();
  let count = 0;
  try {
    await callLocalAI(prompt, {
      ...options,
      signal: abortOnDisconnect(res),
      onText: piece => {
        for (const item of extract(piece)) {
          const question = toQuestion(item);
          if (question.text) { count++; send({ type: 'question', question }); }
        }
      },
    });
    send(count ? { type: 'done' } : { type: 'error', error: 'The AI did not return any questions' });
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.error('suggest-questions error:', error);
      send({ type: 'error', error: 'AI request failed' });
    }
  }
  res.end();
});

// With "Accept: application/x-ndjson" the text is streamed as it is written ({type:'text'} pieces,
// then {type:'done'} or {type:'error'}); otherwise one JSON reply at the end.
// The AI summary narrates the computed insights (headline, focus areas with an action each,
// a strength to protect). Streams the headline and each focus area as soon as they are written.
const ANALYSIS_MAX_TOKENS = 450;

receiver.app.post('/api/analyze', requireAuth, requireRole('hr_admin', 'polls_creator'), aiFeatureRateLimit, async (req, res) => {
  if (!req.workspaceId) return res.status(400).json({ error: 'Please log in again' });
  const surveyId = parseInt(req.body?.surveyId, 10);
  if (!Number.isInteger(surveyId)) return res.status(400).json({ error: 'surveyId is required' });
  // Listen for a disconnect from the start, so a user who leaves while the insights load
  // doesn't leave the model writing for nobody
  const signal = abortOnDisconnect(res);

  let loaded;
  try {
    loaded = await loadSurveyInsights(surveyId, req.workspaceId);
  } catch (error) {
    console.error('AI analysis: insights failed:', error);
    return res.status(500).json({ error: 'Could not compute insights' });
  }
  if (!loaded) return res.status(404).json({ error: 'Survey not found' });
  if (loaded.withheld) return res.status(422).json({ error: TOO_FEW_RESPONSES });
  const { survey, insights } = loaded;
  // eNPS-only pulses have no areas but still get a headline
  if (!insights.drivers.length && !insights.enps) return res.status(422).json({ error: 'There are no scored answers to analyze yet' });
  if (signal.aborted) return;

  const prompt = buildAnalysisPrompt(survey.title, insights);
  const format = analysisSchema(insights);
  const isEmpty = summary => !summary.headline && !summary.focus.length;

  if (!wantsStream(req)) {
    try {
      const summary = finalizeSummary(await callLocalAI(prompt, { format, maxTokens: ANALYSIS_MAX_TOKENS, signal }));
      if (isEmpty(summary)) return res.status(502).json({ error: 'The AI did not return a summary' });
      const { comments, ...rest } = insights; // comments carry each person's score: keep them server-side
      return res.json({ summary, insights: rest });
    } catch (error) {
      if (error.name === 'AbortError') return;
      return serverError(res, error);
    }
  }

  const send = startNdjson(res);
  send({ type: 'start', focusCount: format.properties.focus ? format.properties.focus.maxItems : 0 });
  const streamed = { headline: null, focus: [] };
  const extract = createArrayItemExtractor();
  let soFar = '';
  try {
    const text = await callLocalAI(prompt, {
      format,
      maxTokens: ANALYSIS_MAX_TOKENS,
      signal,
      onText: piece => {
        soFar += piece;
        if (streamed.headline === null) {
          const headline = extractHeadline(soFar);
          if (headline !== null) { streamed.headline = headline; send({ type: 'headline', text: headline }); }
        }
        for (const item of extract(piece)) {
          if (!item?.area || streamed.focus.some(f => f.area === item.area)) continue;
          streamed.focus.push(item);
          send({ type: 'focus', item: { area: item.area, why: String(item.why || ''), action: String(item.action || '') } });
        }
      },
    });
    const summary = finalizeSummary(text, streamed);
    send(isEmpty(summary) ? { type: 'error', error: 'The AI did not return a summary' } : { type: 'done', summary });
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.error('AI analysis error:', error);
      send({ type: 'error', error: 'AI request failed' });
    }
  }
  res.end();
});

receiver.app.post('/api/categorize-question', requireAuth, requireRole('hr_admin', 'polls_creator'), aiFeatureRateLimit, async (req, res) => {
  try {
    const { question } = req.body;
    if (!question?.trim()) return res.status(400).json({ error: 'question is required' });
    const prompt = `You are an HR survey expert. Given this employee survey question, classify it into one of these categories and subcategories.

Categories and subcategories:
${CATEGORY_LIST}

Question: "${question}"

Respond ONLY with valid JSON, no markdown, no explanation:
{"category": "category name", "subcategory": "subcategory name"}`;

    const text = (await callLocalAI(prompt, { format: categorizeSchema, maxTokens: 100, model: AI_FAST_MODEL })).trim();
    let result;
    try {
      result = JSON.parse(text);
    } catch {
      console.error('Categorize: invalid JSON from AI:', text);
      return res.status(500).json({ error: 'Failed to parse AI response' });
    }
    res.json(normalizeClassification(result.category, result.subcategory));
  } catch (error) {
    serverError(res, error);
  }
});

// --- AI gateway: lets other Koryo deployments use this box's local model instead of
// running their own. Guarded by a shared key (AI_GATEWAY_KEY) and a basic per-IP rate
// limit, since this route is reachable from the public internet, not just the tailnet.
const aiGatewayRateLimit = rateLimit({ windowMs: 60_000, max: 20, message: 'rate limit exceeded, try again shortly' });

receiver.app.post('/api/ai-gateway/generate', aiGatewayRateLimit, async (req, res) => {
  if (!process.env.AI_GATEWAY_KEY || req.headers['x-gateway-key'] !== process.env.AI_GATEWAY_KEY) {
    return res.status(401).json({ error: 'invalid or missing gateway key' });
  }

  try {
    const { prompt, json, maxTokens } = req.body;
    if (!prompt?.trim()) return res.status(400).json({ error: 'prompt is required' });
    const response = await callLocalAI(prompt, {
      json: !!json,
      maxTokens: Math.min(Number(maxTokens) || 500, 1000),
    });
    res.json({ response });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/surveys/:id/clone', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const original = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [req.params.id, workspaceId]);
    if (original.rows.length === 0) return res.status(404).json({ error: 'Survey not found' });
    const s = original.rows[0];
    const clone = await pool.query(
      'INSERT INTO surveys (title, questions, survey_type, workspace_id) VALUES ($1, $2, $3, $4) RETURNING *',
      [req.body.title || `Copy of ${s.title}`, JSON.stringify(s.questions), s.survey_type || 'engagement', workspaceId]
    );
    res.json({ survey: clone.rows[0] });
  } catch (error) {
    serverError(res, error);
  }
});
// Shared function: processes all expired deadlines, deletes Slack messages for non-responders.
async function processExpiredDeadlines() {
  const now = new Date();
  const expired = await pool.query(
    `SELECT * FROM survey_sends
     WHERE deadline IS NOT NULL
     AND deadline < $1
     AND message_timestamps IS NOT NULL`,
    [now]
  );

  if (expired.rows.length === 0) return { processed: 0, deleted: 0 };

  // Batch fetch all responses for expired surveys — eliminates N+1 per user
  const expiredSurveyIds = [...new Set(expired.rows.map(s => s.survey_id))];
  const allResponded = await pool.query(
    'SELECT DISTINCT survey_id, user_id FROM responses WHERE survey_id = ANY($1) AND completed = true',
    [expiredSurveyIds]
  );
  const respondedMap = new Map();
  for (const r of allResponded.rows) {
    if (!respondedMap.has(r.survey_id)) respondedMap.set(r.survey_id, new Set());
    respondedMap.get(r.survey_id).add(r.user_id);
  }

  let deleted = 0;
  for (const send of expired.rows) {
    const timestamps = send.message_timestamps || [];
    const respondedUsers = respondedMap.get(send.survey_id) || new Set();
    const botToken = await getBotToken(send.workspace_id);
    for (const { userId, ts, channel } of timestamps) {
      if (!respondedUsers.has(userId)) {
        try {
          await app.client.chat.delete({ token: botToken, channel, ts });
          deleted++;
        } catch (e) {
          console.log(`Could not delete message for ${userId}: ${e.message}`);
        }
      }
    }
    // Clear timestamps so we don't process this send again
    await pool.query('UPDATE survey_sends SET message_timestamps = NULL WHERE id = $1', [send.id]);
  }
  return { processed: expired.rows.length, deleted };
}

receiver.app.post('/api/surveys/process-deadlines', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const result = await processExpiredDeadlines();
    res.json(result);
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.delete('/api/surveys/:id/schedule', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    await pool.query(
      'UPDATE surveys SET scheduled_at = NULL, scheduled_user_ids = NULL, scheduled_deadline = NULL WHERE id = $1 AND workspace_id = $2',
      [req.params.id, workspaceId]
    );
    res.json({ cancelled: true });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/surveys/:id/schedule', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { scheduled_at, user_ids, deadline, reminder_enabled, time_zone } = req.body;
    if (!scheduled_at || isNaN(new Date(scheduled_at).getTime())) return res.status(400).json({ error: 'Pick a date and time' });
    if (deadline && isNaN(new Date(deadline).getTime())) return res.status(400).json({ error: 'Invalid deadline' });
    if (!Array.isArray(user_ids) || user_ids.length === 0) return res.status(400).json({ error: 'Select at least one recipient' });
    const sample = await pool.query('SELECT 1 FROM surveys WHERE id = $1 AND workspace_id = $2 AND is_sample', [req.params.id, workspaceId]);
    if (sample.rows.length > 0) return res.status(400).json({ error: SAMPLE_NOT_SENT });
    const result = await pool.query(
      `UPDATE surveys SET scheduled_at = $1, scheduled_user_ids = $2, scheduled_deadline = $3,
         scheduled_reminder_enabled = $4, scheduled_time_zone = $5
       WHERE id = $6 AND workspace_id = $7`,
      [scheduled_at, user_ids, deadline || null, !!reminder_enabled, validTimeZone(time_zone), req.params.id, workspaceId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Survey not found' });
    res.json({ scheduled: true });
  } catch (error) {
    serverError(res, error);
  }
});

setInterval(async () => {
  // --- Process scheduled surveys ---
  try {
    const now = new Date();
    const scheduled = await pool.query(
      `SELECT * FROM surveys
       WHERE scheduled_at IS NOT NULL
       AND scheduled_at <= $1
       AND scheduled_user_ids IS NOT NULL`,
      [now]
    );
    for (const survey of scheduled.rows) {
      try {
        // Claim the schedule BEFORE sending so a later tick can't send it twice. The claim
        // re-checks it is still due and returns the schedule as it is now, so a survey that
        // was rescheduled or cancelled since the SELECT above is left alone.
        // At most once: if delivery then fails, the schedule is gone and only logged.
        const claimed = await pool.query(
          `WITH due AS (
             SELECT id, scheduled_user_ids, scheduled_deadline, scheduled_reminder_enabled, scheduled_time_zone
             FROM surveys
             WHERE id = $1 AND scheduled_at IS NOT NULL AND scheduled_at <= NOW() AND scheduled_user_ids IS NOT NULL
             FOR UPDATE
           )
           UPDATE surveys s SET scheduled_at = NULL, scheduled_user_ids = NULL, scheduled_deadline = NULL,
             scheduled_reminder_enabled = false, scheduled_time_zone = NULL
           FROM due WHERE s.id = due.id
           RETURNING due.scheduled_user_ids, due.scheduled_deadline, due.scheduled_reminder_enabled, due.scheduled_time_zone`,
          [survey.id]
        );
        if (claimed.rows.length === 0) continue;
        const schedule = claimed.rows[0];

        const { slack, email, warnings } = await deliverSurvey(
          survey, survey.workspace_id, schedule.scheduled_user_ids, schedule.scheduled_deadline,
          schedule.scheduled_reminder_enabled, schedule.scheduled_time_zone
        );
        console.log(`Scheduled survey ${survey.id} sent to ${slack + email}/${schedule.scheduled_user_ids.length} users`);
        if (warnings.length) console.warn(`Scheduled survey ${survey.id} warnings: ${warnings.join('; ')}`);
      } catch (e) {
        console.error(`Error sending scheduled survey ${survey.id}:`, e.message);
      }
    }
  } catch (e) {
    console.error('Scheduled survey error:', e.message);
  }

  // --- Process expired deadlines (shared with /api/surveys/process-deadlines) ---
  try {
    const { processed, deleted } = await processExpiredDeadlines();
    if (processed > 0) console.log(`Deadline check: ${processed} expired sends processed, ${deleted} messages deleted`);
  } catch (e) {
    console.error('Deadline check error:', e.message);
  }

  // --- Send 24h reminders ---
  try {
    const now = new Date();
    const reminders = await pool.query(
      `SELECT ss.*, s.title, s.questions
       FROM survey_sends ss
       JOIN surveys s ON s.id = ss.survey_id
       WHERE ss.reminder_enabled = true
       AND (ss.deadline IS NULL OR ss.deadline > $1)`,
      [now]
    );

    if (reminders.rows.length === 0) return;

    // Batch fetch responses for all reminder surveys — eliminates N+1
    const surveyIds = [...new Set(reminders.rows.map(r => r.survey_id))];
    const allResponded = await pool.query(
      'SELECT DISTINCT survey_id, user_id FROM responses WHERE survey_id = ANY($1) AND completed = true',
      [surveyIds]
    );
    const respondedMap = new Map();
    for (const r of allResponded.rows) {
      if (!respondedMap.has(r.survey_id)) respondedMap.set(r.survey_id, new Set());
      respondedMap.get(r.survey_id).add(r.user_id);
    }

    for (const send of reminders.rows) {
      const respondedIds = respondedMap.get(send.survey_id) || new Set();
      const pending = send.user_ids.filter(uid => !respondedIds.has(uid));

      const lastReminder = send.last_reminder_at ? new Date(send.last_reminder_at) : new Date(send.sent_at);
      const hoursSince = (now - lastReminder) / (1000 * 60 * 60);
      if (hoursSince < 24) continue;

      const reminderBotToken = await getBotToken(send.workspace_id);
      for (const uid of pending) {
        let text = `Reminder: you haven't completed *"${send.title}"* yet.\nShare your feedback — it only takes a moment.`;
        if (send.deadline) {
          // Slack renders this token in each reader's own time zone
          const unix = Math.floor(new Date(send.deadline).getTime() / 1000);
          text += `\nDeadline: <!date^${unix}^{date_short_pretty} at {time}|${formatDeadline(send.deadline)}>.`;
        }
        try {
          await app.client.chat.postMessage({ token: reminderBotToken, channel: uid, text });
        } catch (e) {
          console.log(`Could not send reminder to ${uid}: ${e.message}`);
        }
      }
      await pool.query('UPDATE survey_sends SET last_reminder_at = $1 WHERE id = $2', [now, send.id]);
    }
  } catch (e) {
    console.error('Reminder error:', e.message);
  }
}, 60 * 1000); // every minute

receiver.app.post('/api/surveys/:id/remind', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { message } = req.body;
    const { id } = req.params;

    const sample = await pool.query('SELECT 1 FROM surveys WHERE id = $1 AND workspace_id = $2 AND is_sample', [id, workspaceId]);
    if (sample.rows.length > 0) return res.status(400).json({ error: SAMPLE_NOT_SENT });

    const sends = await pool.query(
      'SELECT user_ids FROM survey_sends WHERE survey_id = $1 AND workspace_id = $2',
      [id, workspaceId]
    );
    const responded = await pool.query(
      'SELECT DISTINCT user_id FROM responses WHERE survey_id = $1 AND completed = true',
      [id]
    );
    const respondedIds = new Set(responded.rows.map(r => r.user_id));
    const allSent = [...new Set(sends.rows.flatMap(r => r.user_ids))];
    const pending = allSent.filter(uid => !respondedIds.has(uid));

    const botToken = await getBotToken(workspaceId);
    const sent = await mapWithConcurrency(pending, 5, async uid => {
      try {
        await app.client.chat.postMessage({ token: botToken, channel: uid, text: message });
        return true;
      } catch (e) {
        console.log(`Could not send reminder to ${uid}: ${e.message}`);
        return false;
      }
    });
    res.json({ reminded: sent.filter(Boolean).length });
  } catch (error) {
    serverError(res, error);
  }
});
// Survey links carry a UUID; anything else can't be one of ours
receiver.app.param('token', (req, res, next, token) => {
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) return next();
  res.status(404).json({ error: 'Invalid link' });
});

// Public: get survey data for email token (no auth required)
receiver.app.get('/api/survey/token/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const tokenResult = await pool.query(
      'SELECT * FROM email_survey_tokens WHERE token = $1',
      [token]
    );
    if (tokenResult.rows.length === 0) return res.status(404).json({ error: 'Invalid link' });
    const record = tokenResult.rows[0];
    if (record.submitted_at) return res.status(410).json({ error: 'Already submitted' });

    const surveyResult = await pool.query('SELECT id, title, questions, survey_type FROM surveys WHERE id = $1', [record.survey_id]);
    if (surveyResult.rows.length === 0) return res.status(404).json({ error: 'Survey not found' });
    const survey = surveyResult.rows[0];

    const [sendResult, partialResult] = await Promise.all([
      pool.query('SELECT deadline FROM survey_sends WHERE id = $1', [record.send_id]),
      pool.query('SELECT answers FROM responses WHERE survey_id = $1 AND user_id = $2 AND completed = false', [record.survey_id, record.user_id]),
    ]);
    const deadline = sendResult.rows[0]?.deadline || null;
    if (deadline && new Date(deadline) < new Date()) return res.status(410).json({ error: 'Survey closed' });
    const partialAnswers = partialResult.rows[0]?.answers || null;

    res.json({ survey: { id: survey.id, title: survey.title, questions: survey.questions, survey_type: survey.survey_type }, deadline, partial_answers: partialAnswers });
  } catch (error) {
    serverError(res, error);
  }
});

async function surveyForAnswers(surveyId) {
  const { rows } = await pool.query('SELECT questions, survey_type FROM surveys WHERE id = $1', [surveyId]);
  return rows[0] || null;
}

// Public: save partial survey answers (no auth required). Submitted answers are never replaced.
receiver.app.put('/api/survey/token/:token/partial', async (req, res) => {
  try {
    const { token } = req.params;
    const tokenResult = await pool.query('SELECT * FROM email_survey_tokens WHERE token = $1', [token]);
    if (tokenResult.rows.length === 0) return res.status(404).json({ error: 'Invalid link' });
    const record = tokenResult.rows[0];
    if (record.submitted_at) return res.status(410).json({ error: 'Already submitted' });
    const sendResult = await pool.query('SELECT deadline FROM survey_sends WHERE id = $1', [record.send_id]);
    const deadline = sendResult.rows[0]?.deadline || null;
    if (deadline && new Date(deadline) < new Date()) return res.status(410).json({ error: 'Survey closed' });
    const survey = await surveyForAnswers(record.survey_id);
    if (!survey) return res.status(404).json({ error: 'Survey not found' });
    const answers = cleanAnswers(survey, req.body?.answers);
    if (!answers) return res.status(400).json({ error: 'Invalid answers' });
    const { rowCount } = await pool.query(
      `INSERT INTO responses (survey_id, user_id, answers, completed)
       VALUES ($1, $2, $3, false)
       ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers
       WHERE responses.completed IS NOT TRUE`,
      [record.survey_id, record.user_id, JSON.stringify(answers)]
    );
    res.json({ saved: rowCount > 0 });
  } catch (error) {
    serverError(res, error);
  }
});

// Public: submit survey answers via email token (no auth required)
receiver.app.post('/api/survey/token/:token/submit', async (req, res) => {
  try {
    const { token } = req.params;

    const tokenResult = await pool.query(
      'SELECT * FROM email_survey_tokens WHERE token = $1',
      [token]
    );
    if (tokenResult.rows.length === 0) return res.status(404).json({ error: 'Invalid link' });
    const record = tokenResult.rows[0];
    if (record.submitted_at) return res.status(410).json({ error: 'Already submitted' });

    const sendResult = await pool.query('SELECT deadline FROM survey_sends WHERE id = $1', [record.send_id]);
    const deadline = sendResult.rows[0]?.deadline || null;
    if (deadline && new Date(deadline) < new Date()) return res.status(410).json({ error: 'Survey closed' });

    const survey = await surveyForAnswers(record.survey_id);
    if (!survey) return res.status(404).json({ error: 'Survey not found' });
    const answers = cleanAnswers(survey, req.body?.answers);
    if (!answers || missingAnswers(survey, answers) > 0) {
      return res.status(400).json({ error: 'Some answers are missing or not valid. Please check them and try again.' });
    }

    // Save response (avoid ON CONFLICT to not depend on unique constraint existence)
    const existing = await pool.query(
      'SELECT id FROM responses WHERE survey_id = $1 AND user_id = $2',
      [record.survey_id, record.user_id]
    );
    if (existing.rows.length > 0) {
      await pool.query(
        'UPDATE responses SET answers = $1, completed = true WHERE survey_id = $2 AND user_id = $3',
        [JSON.stringify(answers), record.survey_id, record.user_id]
      );
    } else {
      await pool.query(
        'INSERT INTO responses (survey_id, user_id, answers, completed) VALUES ($1, $2, $3, true)',
        [record.survey_id, record.user_id, JSON.stringify(answers)]
      );
    }

    // Mark token as used
    await pool.query(
      'UPDATE email_survey_tokens SET submitted_at = NOW() WHERE token = $1',
      [token]
    );

    res.json({ submitted: true });
  } catch (error) {
    serverError(res, error);
  }
});

receiver.app.post('/api/surveys/:id/close', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { id } = req.params;
    const now = new Date();

    // Find sends that are still open (no deadline, or deadline in the future)
    const toClose = await pool.query(
      `SELECT id, message_timestamps FROM survey_sends
       WHERE survey_id = $1 AND workspace_id = $2 AND (deadline IS NULL OR deadline > $3)`,
      [id, workspaceId, now]
    );

    if (toClose.rows.length === 0) {
      return res.status(400).json({ error: 'No open sends to close' });
    }

    // Set deadline = now so scheduler and reminders treat it as expired
    await pool.query(
      `UPDATE survey_sends SET deadline = $1 WHERE survey_id = $2 AND workspace_id = $3 AND (deadline IS NULL OR deadline > $1)`,
      [now, id, workspaceId]
    );

    // Immediately delete Slack messages for non-responders
    const responded = await pool.query(
      'SELECT DISTINCT user_id FROM responses WHERE survey_id = $1',
      [id]
    );
    const respondedIds = new Set(responded.rows.map(r => r.user_id));

    const botToken = await getBotToken(workspaceId);
    let deleted = 0;
    for (const send of toClose.rows) {
      const timestamps = send.message_timestamps || [];
      for (const { userId, ts, channel } of timestamps) {
        if (!respondedIds.has(userId)) {
          try {
            await app.client.chat.delete({ token: botToken, channel, ts });
            deleted++;
          } catch (e) {
            console.log(`Could not delete message for ${userId}: ${e.message}`);
          }
        }
      }
      await pool.query('UPDATE survey_sends SET message_timestamps = NULL WHERE id = $1', [send.id]);
    }

    res.json({ closed: true, closedSends: toClose.rows.length, deletedMessages: deleted });
  } catch (error) {
    serverError(res, error);
  }
});

// Errors raised before a route runs (body parsing, uploads) or that it didn't catch
receiver.app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'The file is too big (5 MB at most)' });
  const status = error.status || error.statusCode;
  if (error.name === 'MulterError' || (status >= 400 && status < 500)) return res.status(status || 400).json({ error: 'Invalid request' });
  serverError(res, error);
});

(async () => {
  try {
    // ── Master DB: workspace registry ───────────────────────────────────────
    await masterPool.query(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id               SERIAL PRIMARY KEY,
        slack_team_id    VARCHAR(20) UNIQUE NOT NULL,
        team_name        TEXT,
        bot_token        TEXT NOT NULL,
        plan             VARCHAR(20) DEFAULT 'trial',
        trial_ends_at    TIMESTAMPTZ,
        created_at       TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await masterPool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS plan_tier VARCHAR(20)`);
    await masterPool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT`);

    // ── Client DB: core tables (idempotent — safe on fresh or existing DB) ─────
    // All CREATE TABLEs run first so later ALTER/INSERT statements always find their table,
    // whether this runs against a brand-new database or an already-migrated one.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS surveys (
        id           SERIAL PRIMARY KEY,
        title        TEXT NOT NULL,
        questions    JSONB NOT NULL DEFAULT '[]',
        survey_type  VARCHAR(20) DEFAULT 'engagement',
        workspace_id VARCHAR(20),
        created_at   TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id                  TEXT PRIMARY KEY,
        slack_workspace_id  VARCHAR(20),
        name                TEXT,
        email               TEXT,
        password_hash       TEXT,
        app_role            VARCHAR(20) DEFAULT 'end_user',
        role                TEXT,
        join_date           DATE,
        survey_channel      VARCHAR(10) DEFAULT 'slack',
        workspace_id        VARCHAR(20),
        custom_data         JSONB DEFAULT '{}',
        active              BOOLEAN DEFAULT true,
        created_at          TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS survey_sends (
        id                  SERIAL PRIMARY KEY,
        survey_id           INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        user_ids            TEXT[] DEFAULT '{}',
        message_timestamps  JSONB,
        deadline            TIMESTAMPTZ,
        reminder_enabled    BOOLEAN DEFAULT false,
        sent_at             TIMESTAMPTZ DEFAULT NOW(),
        workspace_id        VARCHAR(20)
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS email_survey_tokens (
        token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        send_id INTEGER NOT NULL REFERENCES survey_sends(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        submitted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS custom_fields (
        id           SERIAL PRIMARY KEY,
        workspace_id VARCHAR(20) NOT NULL,
        field_key    VARCHAR(10) NOT NULL,
        field_label  TEXT NOT NULL,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (workspace_id, field_key)
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id         SERIAL PRIMARY KEY,
        token      TEXT UNIQUE NOT NULL,
        user_id    TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used       BOOLEAN DEFAULT false,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS responses (
        id           SERIAL PRIMARY KEY,
        survey_id    INTEGER NOT NULL,
        user_id      TEXT NOT NULL,
        answers      JSONB NOT NULL DEFAULT '{}',
        completed    BOOLEAN DEFAULT false,
        workspace_id VARCHAR(20),
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (survey_id, user_id)
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS response_comments (
        id             SERIAL PRIMARY KEY,
        survey_id      INTEGER NOT NULL,
        user_id        TEXT NOT NULL,
        question_index INTEGER NOT NULL,
        comment        TEXT,
        workspace_id   VARCHAR(20),
        created_at     TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS groups (
        id           SERIAL PRIMARY KEY,
        name         TEXT NOT NULL,
        member_ids   TEXT[] DEFAULT '{}',
        workspace_id VARCHAR(20),
        created_at   TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_preferences (
        user_id     TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        key         TEXT NOT NULL,
        value       JSONB NOT NULL DEFAULT '{}',
        updated_at  TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (user_id, workspace_id, key)
      )
    `);

    // Slack comments are saved with ON CONFLICT on this key, which needs a unique index. Old
    // duplicates would block it: keep booting and say so rather than delete anyone's comments.
    await pool.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS response_comments_survey_user_question_key ON response_comments (survey_id, user_id, question_index)'
    ).catch(e => console.error('Could not add the unique index on response_comments:', e.message));

    // ── Client DB: workspace_id isolation columns ────────────────────────────
    const clientTables = ['surveys', 'survey_sends', 'responses', 'response_comments', 'groups'];
    for (const t of clientTables) {
      await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);
    }
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);

    // ── Email survey columns/tables ──────────────────────────────────────────
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS survey_channel VARCHAR(10) DEFAULT 'slack'`);

    // ── Scheduled sends + reminders ──────────────────────────────────────────
    await pool.query(`ALTER TABLE surveys ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ`);
    await pool.query(`ALTER TABLE surveys ADD COLUMN IF NOT EXISTS scheduled_user_ids TEXT[]`);
    await pool.query(`ALTER TABLE surveys ADD COLUMN IF NOT EXISTS scheduled_deadline TIMESTAMPTZ`);
    await pool.query(`ALTER TABLE surveys ADD COLUMN IF NOT EXISTS scheduled_reminder_enabled BOOLEAN DEFAULT false`);
    await pool.query(`ALTER TABLE surveys ADD COLUMN IF NOT EXISTS scheduled_time_zone TEXT`);
    await pool.query(`ALTER TABLE surveys ADD COLUMN IF NOT EXISTS is_sample BOOLEAN NOT NULL DEFAULT false`);
    await pool.query(`ALTER TABLE survey_sends ADD COLUMN IF NOT EXISTS last_reminder_at TIMESTAMPTZ`);

    // ── Custom fields + import ───────────────────────────────────────────────
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_data JSONB DEFAULT '{}'`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN DEFAULT true`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS needs_setup BOOLEAN DEFAULT false`);

    // Distinguishes real Slack-synced members from users created manually (signup, invite, CSV import)
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_slack_member BOOLEAN DEFAULT false`);

    // Widen workspace ID columns to VARCHAR(50) to support auto-generated IDs
    await pool.query(`ALTER TABLE users ALTER COLUMN workspace_id TYPE VARCHAR(50)`);
    await pool.query(`ALTER TABLE users ALTER COLUMN slack_workspace_id TYPE VARCHAR(50)`);
    const wideTables = ['surveys', 'survey_sends', 'responses', 'response_comments', 'groups', 'custom_fields', 'user_preferences', 'email_survey_tokens'];
    for (const t of wideTables) {
      await pool.query(`ALTER TABLE ${t} ALTER COLUMN workspace_id TYPE VARCHAR(50)`).catch(() => {});
    }
    await masterPool.query(`ALTER TABLE workspaces ALTER COLUMN slack_team_id TYPE VARCHAR(50)`).catch(() => {});

    // Lookup indexes for the per-workspace lists, sign-in by email and the per-minute jobs
    const indexes = [
      'CREATE INDEX IF NOT EXISTS users_workspace_id_idx ON users (workspace_id)',
      'CREATE INDEX IF NOT EXISTS users_lower_email_idx ON users (LOWER(email))',
      'CREATE INDEX IF NOT EXISTS surveys_workspace_created_idx ON surveys (workspace_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS surveys_scheduled_at_idx ON surveys (scheduled_at) WHERE scheduled_at IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS survey_sends_survey_sent_idx ON survey_sends (survey_id, sent_at DESC)',
      'CREATE INDEX IF NOT EXISTS survey_sends_open_deadline_idx ON survey_sends (deadline) WHERE message_timestamps IS NOT NULL',
      'CREATE INDEX IF NOT EXISTS survey_sends_reminders_idx ON survey_sends (deadline) WHERE reminder_enabled',
      'CREATE INDEX IF NOT EXISTS email_survey_tokens_survey_id_idx ON email_survey_tokens (survey_id)',
      'CREATE INDEX IF NOT EXISTS email_survey_tokens_send_id_idx ON email_survey_tokens (send_id)',
    ];
    for (const sql of indexes) await pool.query(sql);

    // ── One-time data fixes: recorded in schema_migrations so they never run twice ──
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name   TEXT PRIMARY KEY,
        ran_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    // Users who existed before the product tour shipped had already seen the product. Running
    // this at every boot (as it used to) took the tour away from everyone who joined since.
    await runOnce('2026-12-mark-pre-tour-users', `
      INSERT INTO user_preferences (user_id, workspace_id, key, value, updated_at)
      SELECT id, workspace_id, 'tour_completed', 'true'::jsonb, NOW()
      FROM users
      WHERE (active IS NULL OR active = true) AND workspace_id IS NOT NULL
      ON CONFLICT (user_id, workspace_id, key) DO NOTHING
    `);
    // Slack poll answers used to be saved as not completed, so results never counted them.
    // Email-link answers have no workspace_id and are left alone.
    await runOnce('2026-12-complete-slack-poll-answers', `
      UPDATE responses r SET completed = true FROM surveys s
      WHERE s.id = r.survey_id AND s.survey_type = 'polls' AND NOT r.completed AND r.workspace_id IS NOT NULL
    `);
    // Password codes used to be stored as they were emailed; links already sent keep working
    await runOnce('2026-12-hash-reset-tokens', `
      UPDATE password_reset_tokens SET token = encode(sha256(convert_to(token, 'UTF8')), 'hex')
    `);
    // Slackbot rows from before the users sync filtered it out
    await runOnce('2026-12-remove-slackbot', `DELETE FROM users WHERE LOWER(name) = 'slackbot' OR id = 'USLACKBOT'`);

    const port = process.env.PORT || 3001;
    await app.start(port);
    console.log(`Koryo API listening on port ${port}`);
  } catch (error) {
    // Exit, so Docker restarts the container instead of leaving a process that never listens
    console.error('Startup failed:', error);
    process.exit(1);
  }
})();

// Runs `sql` once per database: the migration's name is claimed in the same transaction
async function runOnce(name, sql) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      'INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING name', [name]
    );
    if (claimed.rowCount > 0) await client.query(sql);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

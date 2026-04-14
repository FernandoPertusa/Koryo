require('dotenv').config();

const Anthropic = require('@anthropic-ai/sdk');
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const masterPool = require('./db-master');

// Encryption key derived from JWT_SECRET — no extra env var needed
const ENCRYPTION_KEY = crypto.scryptSync(
  process.env.JWT_SECRET || 'koryo-dev-secret',
  'koryo-enc-salt-v1',
  32
);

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

const mailer = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
});

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET environment variable must be set in production');
}
const JWT_SECRET = process.env.JWT_SECRET || 'koryo-dev-secret-change-in-production';

function safeParseJSON(str, fallback = {}) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

function createToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, app_role: user.app_role, slack_team_id: user.slack_workspace_id },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function requireAuth(req, res, next) {
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(auth.slice(7), JWT_SECRET);
    req.workspaceId = req.user.slack_team_id || null;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.app_role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

async function requireAITier(req, res, next) {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(403).json({ error: 'AI features require Standard + AI plan', upgrade: true });
    const result = await masterPool.query(
      'SELECT plan, plan_tier FROM workspaces WHERE slack_team_id = $1',
      [workspaceId]
    );
    const ws = result.rows[0];
    // Allow AI features on trial or active+ai
    if (!ws) return res.status(403).json({ error: 'Workspace not found', upgrade: true });
    const isAI = ws.plan_tier === 'ai';
    const isTrial = ws.plan === 'trial';
    if (!isAI && !isTrial) return res.status(403).json({ error: 'AI features require Standard + AI plan', upgrade: true });
    next();
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}



const { App, ExpressReceiver } = require('@slack/bolt');
const pool = require('./db');

const receiver = new ExpressReceiver({
  signingSecret: process.env.SLACK_SIGNING_SECRET,
});

receiver.app.use(require('express').json());

receiver.app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', process.env.ALLOWED_ORIGIN || '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, ngrok-skip-browser-warning, Authorization');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

receiver.app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Auth: login
receiver.app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    if (user.app_role === 'end_user') return res.status(403).json({ error: 'No access to the web app' });
    // If no password_hash yet, initialize from email
    if (!user.password_hash) {
      const hash = await bcrypt.hash(user.email, 10);
      await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user.id]);
      user.password_hash = hash;
    }
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
    const token = createToken(user);
    res.json({ token, user: { id: user.id, name: user.name, email: user.email, app_role: user.app_role } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

// Auth: get current user
receiver.app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT id, name, email, app_role FROM users WHERE id = $1', [req.user.id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'User not found' });
    res.json({ user: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Auth: change password (requires current password)
receiver.app.put('/api/auth/password', requireAuth, async (req, res) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password) return res.status(400).json({ error: 'Both fields are required' });
    if (new_password.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
    const result = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: 'User not found' });
    const valid = await bcrypt.compare(current_password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
    const hash = await bcrypt.hash(new_password, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user.id]);
    res.json({ updated: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Auth: forgot password — send reset email
receiver.app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });
    const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    // Always return success to avoid email enumeration
    if (!result.rows[0]) return res.json({ sent: true });
    const user = result.rows[0];
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    await pool.query(
      'INSERT INTO password_reset_tokens (token, user_id, expires_at) VALUES ($1, $2, $3)',
      [token, user.id, expiresAt]
    );
    const appUrl = process.env.APP_URL || 'https://koryo.vercel.app';
    const resetLink = `${appUrl}/reset-password?token=${token}`;
    await mailer.sendMail({
      from: `"Koryo" <${process.env.GMAIL_USER}>`,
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
            Hi ${user.name},<br/>Click the button below to reset your password. This link expires in <strong>30 minutes</strong>.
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
    console.error('Forgot password error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Auth: reset password with token
receiver.app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { token, new_password } = req.body;
    if (!token || !new_password) return res.status(400).json({ error: 'Token and new password are required' });
    if (new_password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const result = await pool.query(
      'SELECT * FROM password_reset_tokens WHERE token = $1 AND used = false AND expires_at > NOW()',
      [token]
    );
    if (!result.rows[0]) return res.status(400).json({ error: 'Invalid or expired reset link' });
    const { user_id } = result.rows[0];
    const hash = await bcrypt.hash(new_password, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user_id]);
    await pool.query('UPDATE password_reset_tokens SET used = true WHERE token = $1', [token]);
    res.json({ reset: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─── Multi-tenant: provision a new workspace ────────────────────────────────
async function provisionWorkspace({ teamId, teamName, botToken }) {
  await masterPool.query(`
    INSERT INTO workspaces (slack_team_id, team_name, bot_token, plan, trial_ends_at)
    VALUES ($1, $2, $3, 'trial', NOW() + INTERVAL '14 days')
    ON CONFLICT (slack_team_id) DO UPDATE SET
      team_name = EXCLUDED.team_name,
      bot_token  = EXCLUDED.bot_token
  `, [teamId, teamName, encrypt(botToken)]);
  botTokenCache.delete(teamId); // invalidate cache after token change
}

// OAuth install callback — called by Next.js /api/slack/oauth/callback
receiver.app.get('/api/slack/oauth', async (req, res) => {
  try {
    const { code } = req.query;
    if (!code) return res.status(400).json({ error: 'Missing code' });

    const params = new URLSearchParams({
      client_id:     process.env.SLACK_CLIENT_ID,
      client_secret: process.env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: `${process.env.APP_URL}/api/slack/oauth/callback`,
    });

    const slackRes = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const data = await slackRes.json();

    if (!data.ok) {
      console.error('Slack OAuth error:', data.error);
      return res.status(400).json({ error: data.error });
    }

    const teamId   = data.team.id;
    const teamName = data.team.name;
    const botToken = data.access_token;

    // Register workspace in master DB
    await provisionWorkspace({ teamId, teamName, botToken });

    // Ensure workspace_id column exists (idempotent — already done at startup for existing DBs)
    const tables = ['surveys', 'survey_sends', 'responses', 'response_comments', 'groups'];
    for (const t of tables) {
      await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);
    }
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);

    // Find or create the installer as hr_admin
    if (data.authed_user?.id) {
      const userId = data.authed_user.id;
      try {
        const userRes = await fetch(`https://slack.com/api/users.info?user=${userId}`, {
          headers: { Authorization: `Bearer ${botToken}` },
        });
        const userInfo = await userRes.json();
        if (userInfo.ok) {
          const u = userInfo.user;
          const email = u.profile?.email || null;

          // Insert without password — user will set it via welcome email
          await pool.query(`
            INSERT INTO users (id, slack_workspace_id, name, email, password_hash, app_role, workspace_id)
            VALUES ($1, $2, $3, $4, NULL, 'hr_admin', $5)
            ON CONFLICT (id) DO UPDATE SET
              name         = EXCLUDED.name,
              workspace_id = EXCLUDED.workspace_id,
              app_role     = CASE WHEN users.app_role = 'end_user' THEN 'hr_admin' ELSE users.app_role END
          `, [userId, teamId, u.real_name, email, teamId]);

          // Send welcome email with set-password link if we have an email
          if (email) {
            const resetToken = crypto.randomBytes(32).toString('hex');
            const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000); // 72 hours
            await pool.query(
              'INSERT INTO password_reset_tokens (token, user_id, expires_at) VALUES ($1, $2, $3)',
              [resetToken, userId, expiresAt]
            );
            const appUrl = process.env.APP_URL || 'https://koryo-blush.vercel.app';
            const setPasswordLink = `${appUrl}/reset-password?token=${resetToken}`;
            await mailer.sendMail({
              from: `"Koryo" <${process.env.GMAIL_USER}>`,
              to: email,
              subject: `Welcome to Koryo — set your password to get started`,
              html: `
                <!DOCTYPE html>
                <html>
                <body style="margin:0;padding:0;background:#eeecfb;">
                <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:520px;margin:0 auto;padding:40px 16px;">
                  <div style="text-align:center;margin-bottom:32px;">
                    <div style="display:inline-block;background:#111827;border-radius:12px;padding:10px 18px;">
                      <span style="color:#818CF8;font-size:1.15rem;font-weight:700;letter-spacing:-0.5px;">koryo</span>
                    </div>
                  </div>
                  <div style="background:white;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(79,70,229,0.10);">
                    <div style="height:4px;background:linear-gradient(90deg,#818CF8,#4F46E5);"></div>
                    <div style="padding:36px 32px 32px;">
                      <p style="color:#818CF8;font-size:0.78rem;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;margin:0 0 10px;">Your account is ready</p>
                      <h1 style="color:#111827;font-size:1.3rem;font-weight:700;margin:0 0 16px;line-height:1.3;">Welcome to Koryo, ${u.real_name}!</h1>
                      <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 24px;">
                        Koryo has been installed in your Slack workspace <strong>${teamName}</strong>.<br/>
                        Set your password to access the dashboard and start sending surveys.
                      </p>
                      <a href="${setPasswordLink}" style="display:block;text-align:center;background:linear-gradient(135deg,#6366F1,#4F46E5);color:white;padding:15px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.95rem;">
                        Set my password
                      </a>
                      <p style="color:#9CA3AF;font-size:0.75rem;text-align:center;margin-top:20px;">
                        This link expires in 72 hours. If you didn't install Koryo, you can ignore this email.
                      </p>
                    </div>
                  </div>
                  <p style="text-align:center;color:#A5B4FC;font-size:0.7rem;margin-top:24px;">
                    Sent by Koryo · Employee Experience
                  </p>
                </div>
                </body>
                </html>
              `,
            });
            console.log(`Welcome email sent to ${email} for workspace ${teamName}`);
          }
        }
      } catch (e) {
        console.error('Could not fetch installer user info:', e.message);
      }
    }

    res.json({ success: true, team: { id: teamId, name: teamName } });
  } catch (error) {
    console.error('OAuth provision error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Trial status for current workspace
receiver.app.get('/api/workspace/trial', requireAuth, async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.json({ plan: 'unknown', daysLeft: null, planTier: null });
    const result = await masterPool.query(
      'SELECT plan, plan_tier, trial_ends_at FROM workspaces WHERE slack_team_id = $1',
      [workspaceId]
    );
    if (!result.rows[0]) return res.json({ plan: 'unknown', daysLeft: null, planTier: null });
    const { plan, plan_tier, trial_ends_at } = result.rows[0];
    const daysLeft = trial_ends_at
      ? Math.max(0, Math.ceil((new Date(trial_ends_at) - new Date()) / (1000 * 60 * 60 * 24)))
      : null;
    const expired = daysLeft !== null && daysLeft <= 0;
    res.json({ plan, planTier: plan_tier || 'standard', daysLeft, expired, trial_ends_at });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// "Add to Slack" install URL helper
receiver.app.get('/api/slack/install-url', (req, res) => {
  const scopes = [
    'chat:write', 'users:read', 'users:read.email',
    'im:history', 'mpim:history',
  ].join(',');
  const url = `https://slack.com/oauth/v2/authorize?client_id=${process.env.SLACK_CLIENT_ID}&scope=${scopes}&redirect_uri=${encodeURIComponent(`${process.env.APP_URL}/api/slack/oauth/callback`)}`;
  res.json({ url });
});

receiver.app.get('/api/users/sync', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });

    const botToken = await getBotToken(workspaceId);
    const result = await app.client.users.list({ token: botToken });
    const users = result.members.filter(u => !u.is_bot && !u.deleted);

    if (users.length === 0) return res.json({ synced: 0 });

    // Build user data with initial password hashes
    const userData = [];
    for (const user of users) {
      const email = user.profile?.email || null;
      const hash = email ? await bcrypt.hash(email, 10) : null;
      userData.push([user.id, user.team_id, user.real_name, email, hash, user.team_id]);
    }

    // Batch INSERT in chunks of 1000 to stay within PostgreSQL parameter limits
    const CHUNK_SIZE = 1000;
    for (let i = 0; i < userData.length; i += CHUNK_SIZE) {
      const chunk = userData.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map((_, j) => {
        const base = j * 6;
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
      }).join(', ');
      await pool.query(
        `INSERT INTO users (id, slack_workspace_id, name, email, password_hash, workspace_id)
         VALUES ${placeholders}
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
           workspace_id = EXCLUDED.workspace_id,
           password_hash = COALESCE(users.password_hash, EXCLUDED.password_hash)`,
        chunk.flat()
      );
    }

    res.json({ synced: users.length });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.get('/api/users', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await pool.query(
      'SELECT id, slack_workspace_id, name, email, role, join_date, app_role, survey_channel FROM users WHERE workspace_id = $1 ORDER BY name',
      [workspaceId]
    );
    res.json({ users: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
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
          ls.user_ids AS last_user_ids,
          COALESCE(array_length(ls.user_ids, 1), 0) AS last_sent_to,
          COALESCE(rc.response_count, 0) AS response_count
        FROM surveys s
        LEFT JOIN LATERAL (
          SELECT deadline, reminder_enabled, sent_at, user_ids
          FROM survey_sends WHERE survey_id = s.id ORDER BY sent_at DESC LIMIT 1
        ) ls ON true
        LEFT JOIN LATERAL (
          SELECT COUNT(DISTINCT user_id)::int AS response_count
          FROM responses WHERE survey_id = s.id AND completed = true
        ) rc ON true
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
          ls.user_ids AS last_user_ids,
          COALESCE(array_length(ls.user_ids, 1), 0) AS last_sent_to,
          COALESCE(rc.response_count, 0) AS response_count
        FROM surveys s
        LEFT JOIN LATERAL (
          SELECT deadline, reminder_enabled, sent_at, user_ids
          FROM survey_sends WHERE survey_id = s.id ORDER BY sent_at DESC LIMIT 1
        ) ls ON true
        LEFT JOIN LATERAL (
          SELECT COUNT(DISTINCT user_id)::int AS response_count
          FROM responses WHERE survey_id = s.id AND completed = true
        ) rc ON true
        WHERE s.workspace_id = $1
        ORDER BY s.created_at DESC
      `;
      params = [workspaceId];
    }
    const result = await pool.query(query, params);
    res.json({ surveys: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/surveys/:id/send', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { id } = req.params;
    const { user_ids, deadline, reminder_enabled } = req.body;
    const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
    if (surveyResult.rows.length === 0) {
      return res.status(404).json({ error: 'Survey not found' });
    }
    const survey = surveyResult.rows[0];

    // Insert send record first so it's captured even if some messages fail
    const sendRecord = await pool.query(
      'INSERT INTO survey_sends (survey_id, user_ids, deadline, message_timestamps, reminder_enabled, workspace_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [id, user_ids, deadline || null, JSON.stringify([]), reminder_enabled || false, workspaceId]
    );
    const sendId = sendRecord.rows[0].id;

    // Fetch channel preference for each user
    const usersResult = await pool.query(
      'SELECT id, name, email, survey_channel FROM users WHERE id = ANY($1)',
      [user_ids]
    );
    const userMap = {};
    for (const u of usersResult.rows) userMap[u.id] = u;

    const slackUsers = user_ids.filter(uid => (userMap[uid]?.survey_channel || 'slack') === 'slack');
    const emailUsers = user_ids.filter(uid => userMap[uid]?.survey_channel === 'email');

    // --- Slack delivery ---
    const botToken = await getBotToken(workspaceId);
    const messageTimestamps = [];
    for (const userId of slackUsers) {
      const blocks = buildSurveyBlocks(survey, id);
      try {
        const msg = await app.client.chat.postMessage({
          token: botToken,
          channel: userId,
          text: survey.title,
          blocks,
        });
        messageTimestamps.push({ userId, ts: msg.ts, channel: msg.channel });
      } catch (e) {
        console.error(`Failed to send survey to ${userId}: ${e.message}`);
      }
    }

    // Update record with actual message timestamps
    await pool.query(
      'UPDATE survey_sends SET message_timestamps = $1 WHERE id = $2',
      [JSON.stringify(messageTimestamps), sendId]
    );

    // --- Email delivery ---
    let emailsSent = 0;
    let emailWarnings = [];
    const appUrl = process.env.APP_URL || 'https://koryo-phi.vercel.app';
    for (const userId of emailUsers) {
      const user = userMap[userId];
      if (!user?.email) {
        emailWarnings.push(`${user?.name || userId}: no email address`);
        continue;
      }
      // Create a unique token for this user+send
      const tokenResult = await pool.query(
        'INSERT INTO email_survey_tokens (survey_id, send_id, user_id) VALUES ($1, $2, $3) RETURNING token',
        [id, sendId, userId]
      );
      const token = tokenResult.rows[0].token;
      const surveyLink = `${appUrl}/survey/${token}`;

      try {
        await mailer.sendMail({
          from: `"Koryo" <${process.env.GMAIL_USER}>`,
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
                  <h1 style="color:#111827;font-size:1.3rem;font-weight:700;margin:0 0 16px;line-height:1.3;">${survey.title}</h1>

                  <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 8px;">
                    Hi <strong>${user.name}</strong>,
                  </p>
                  <p style="color:#6B7280;font-size:0.9rem;line-height:1.7;margin:0 0 24px;">
                    Your opinion matters to us. This survey only takes a moment — and your feedback makes a real difference.
                    ${deadline ? `<br/><span style="color:#4F46E5;font-weight:600;">Deadline: ${new Date(deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>` : ''}
                  </p>

                  <a href="${surveyLink}" style="display:block;text-align:center;background:linear-gradient(135deg,#6366F1,#4F46E5);color:white;padding:15px 24px;border-radius:10px;text-decoration:none;font-weight:700;font-size:0.95rem;letter-spacing:0.01em;">
                    📝 &nbsp;Answer survey
                  </a>

                  <div style="margin-top:28px;padding-top:20px;border-top:1px solid #F3F4F6;display:flex;align-items:center;gap:8px;">
                    <div style="width:28px;height:28px;background:#F5F3FF;border-radius:50%;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                      <span style="font-size:13px;">🔒</span>
                    </div>
                    <p style="color:#9CA3AF;font-size:0.75rem;margin:0;line-height:1.5;">
                      This link is personal and single-use. Do not share it with others. Your responses are confidential.
                    </p>
                  </div>
                </div>
              </div>

              <p style="text-align:center;color:#A5B4FC;font-size:0.7rem;margin-top:24px;">
                Sent by Koryo · Employee Experience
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
    }

    res.json({ sent: messageTimestamps.length + emailsSent, slack: messageTimestamps.length, email: emailsSent, warnings: emailWarnings });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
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
      'SELECT answers, user_id, comments FROM responses WHERE survey_id = $1 AND completed = true',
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

    const commentsResult = await pool.query(
      `SELECT question_index, array_agg(comment) as comments
       FROM response_comments
       WHERE survey_id = $1
       GROUP BY question_index`,
      [id]
    );
    const commentsByQuestion = {};
    commentsResult.rows.forEach(r => {
      commentsByQuestion[r.question_index] = r.comments;
    });

    res.json({
      title: survey.title,
      questions: survey.questions,
      responses: responsesResult.rows,
      sent_to: allSentIds.length,
      responded: uniqueResponders.length,
      last_sent_at: lastSentAt,
      comments: commentsByQuestion,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

// ─── PDF export ───────────────────────────────────────────────────────────────
receiver.app.get('/api/surveys/:id/pdf', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const PDFDocument = require('pdfkit');
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { id } = req.params;

    const surveyResult = await pool.query('SELECT * FROM surveys WHERE id = $1 AND workspace_id = $2', [id, workspaceId]);
    if (surveyResult.rows.length === 0) return res.status(404).json({ error: 'Survey not found' });
    const survey = surveyResult.rows[0];

    const responsesResult = await pool.query(
      'SELECT answers FROM responses WHERE survey_id = $1 AND completed = true', [id]
    );
    const sendsResult = await pool.query(
      'SELECT user_ids, sent_at FROM survey_sends WHERE survey_id = $1 ORDER BY sent_at DESC LIMIT 1', [id]
    );
    const commentsResult = await pool.query(
      `SELECT question_index, array_agg(comment ORDER BY question_index) as comments
       FROM response_comments WHERE survey_id = $1 GROUP BY question_index ORDER BY question_index`, [id]
    );

    const responses = responsesResult.rows;
    const sentTo = sendsResult.rows[0]?.user_ids?.length || 0;
    const sentAt = sendsResult.rows[0]?.sent_at
      ? new Date(sendsResult.rows[0].sent_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
      : '—';
    const responseRate = sentTo > 0 ? Math.round((responses.length / sentTo) * 100) : 0;
    const commentsByQ = {};
    commentsResult.rows.forEach(r => { commentsByQ[r.question_index] = r.comments.filter(Boolean); });

    function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

    const questions = survey.questions || [];
    const categoryMap = {};
    questions.forEach((q, i) => {
      const cat = q.category || 'Other';
      const sub = q.sub || 'General';
      const scores = responses.map(r => Number((r.answers || {})[`answer_${i}`])).filter(v => v > 0);
      if (!categoryMap[cat]) categoryMap[cat] = {};
      if (!categoryMap[cat][sub]) categoryMap[cat][sub] = [];
      categoryMap[cat][sub].push({ text: q.text, scores, index: i });
    });

    const sortedCategories = Object.entries(categoryMap).sort((a, b) => {
      const avgA = avg(Object.values(a[1]).flatMap(qs => qs.flatMap(q => q.scores)));
      const avgB = avg(Object.values(b[1]).flatMap(qs => qs.flatMap(q => q.scores)));
      return avgA - avgB;
    });

    const globalAvg = avg(questions.flatMap((_, i) =>
      responses.map(r => Number((r.answers || {})[`answer_${i}`])).filter(v => v > 0)
    ));

    function scoreColor(s) {
      if (s >= 8) return [16, 185, 129];
      if (s >= 6) return [245, 158, 11];
      return [239, 68, 68];
    }

    // ── Filename ─────────────────────────────────────────────────────────────
    const dateStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-');
    const safeTitle = survey.title.replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    const filename = `Koryo_${safeTitle}_${dateStr}.pdf`;

    // ── Build PDF ─────────────────────────────────────────────────────────────
    // bufferPages: true lets us add footers with total page count after all content is drawn
    const doc = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    doc.pipe(res);

    const W = 495; // 595 - 2*50
    const INDIGO = [79, 70, 229];
    const GRAY_DARK = [31, 41, 55];
    const GRAY_MED = [107, 114, 128];
    const GRAY_LIGHT = [243, 244, 246];
    const genDate = new Date().toLocaleDateString('en-GB');

    // nextPage just adds a page; footers are drawn all at once at the end
    function nextPage() {
      doc.addPage();
    }

    // ── PAGE 1: HEADER ────────────────────────────────────────────────────────
    doc.rect(0, 0, 595, 130).fill([248, 247, 255]);
    doc.rect(0, 0, 4, 130).fill(INDIGO);
    doc.fillColor(INDIGO).fontSize(9).font('Helvetica-Bold')
      .text('KORYO · SURVEY RESULTS', 50, 30, { characterSpacing: 1.5, lineBreak: false });
    doc.fillColor(GRAY_DARK).fontSize(20).font('Helvetica-Bold')
      .text(survey.title, 50, 50, { width: W - 80, lineBreak: false });
    doc.fillColor(GRAY_MED).fontSize(9).font('Helvetica')
      .text(`Sent ${sentAt}`, 50, 95, { lineBreak: false });

    // Score circle
    const cx = 530, cy = 65, r = 30;
    const [cr, cg, cb] = scoreColor(globalAvg);
    doc.circle(cx, cy, r).lineWidth(3).strokeColor([cr, cg, cb]).stroke();
    doc.fillColor(GRAY_DARK).fontSize(18).font('Helvetica-Bold')
      .text(globalAvg > 0 ? globalAvg.toFixed(1) : '—', cx - 20, cy - 12, { width: 40, align: 'center', lineBreak: false });
    doc.fillColor(GRAY_MED).fontSize(7).font('Helvetica')
      .text('/ 10', cx - 20, cy + 10, { width: 40, align: 'center', lineBreak: false });

    // ── STATS ROW ─────────────────────────────────────────────────────────────
    let y = 148;
    const statBoxW = (W - 20) / 3;
    [
      { label: 'Response rate', value: `${responseRate}%` },
      { label: 'Responded',     value: `${responses.length} / ${sentTo}` },
      { label: 'Questions',     value: `${questions.length}` },
    ].forEach((s, i) => {
      const x = 50 + i * (statBoxW + 10);
      doc.roundedRect(x, y, statBoxW, 44, 6).fill(GRAY_LIGHT);
      doc.fillColor(GRAY_MED).fontSize(7.5).font('Helvetica')
        .text(s.label.toUpperCase(), x + 10, y + 10, { characterSpacing: 0.5, lineBreak: false });
      doc.fillColor(GRAY_DARK).fontSize(16).font('Helvetica-Bold')
        .text(s.value, x + 10, y + 22, { lineBreak: false });
    });
    y += 64;

    // ── CATEGORY SCORES ───────────────────────────────────────────────────────
    doc.fillColor(GRAY_DARK).fontSize(11).font('Helvetica-Bold')
      .text('Results by category', 50, y, { lineBreak: false });
    doc.fillColor(GRAY_MED).fontSize(8).font('Helvetica')
      .text('Sorted lowest to highest · scores out of 10', 50, y + 14, { lineBreak: false });
    y += 34;

    const barMaxW = 80;

    for (const [cat, subs] of sortedCategories) {
      const allScores = Object.values(subs).flatMap(qs => qs.flatMap(q => q.scores));
      const catAvg = avg(allScores);
      const [r2, g2, b2] = scoreColor(catAvg);

      if (y > 710) { nextPage(); y = 50; }

      // Category header bar
      doc.roundedRect(50, y, W, 28, 5).fill([r2, g2, b2]);
      doc.fillColor('white').fontSize(9).font('Helvetica-Bold')
        .text(cat.toUpperCase(), 62, y + 9, { characterSpacing: 0.8, width: W - 80, lineBreak: false });
      doc.fillColor('white').fontSize(11).font('Helvetica-Bold')
        .text(catAvg > 0 ? catAvg.toFixed(1) : '—', 50, y + 7, { width: W - 10, align: 'right', lineBreak: false });
      y += 34;

      for (const [sub, qs] of Object.entries(subs)) {
        doc.fillColor(GRAY_MED).fontSize(7.5).font('Helvetica-Bold')
          .text(sub.toUpperCase(), 62, y, { characterSpacing: 0.5, lineBreak: false });
        y += 13;

        for (const q of qs) {
          if (y > 720) { nextPage(); y = 50; }
          const qAvg = avg(q.scores);
          const [qr, qg, qb] = scoreColor(qAvg);

          doc.rect(50, y, W, 22).fill([250, 250, 252]);

          // Bar track + fill
          const barX = 50 + W - barMaxW - 48;
          doc.roundedRect(barX, y + 7, barMaxW, 8, 3).fill([229, 231, 235]);
          const barW2 = qAvg > 0 ? (qAvg / 10) * barMaxW : 0;
          if (barW2 > 0) doc.roundedRect(barX, y + 7, barW2, 8, 3).fill([qr, qg, qb]);

          doc.fillColor([qr, qg, qb]).fontSize(9).font('Helvetica-Bold')
            .text(qAvg > 0 ? qAvg.toFixed(1) : '—', 50 + W - 40, y + 6, { width: 40, align: 'right', lineBreak: false });
          doc.fillColor(GRAY_DARK).fontSize(8).font('Helvetica')
            .text(q.text, 62, y + 7, { width: W - barMaxW - 70, ellipsis: true, lineBreak: false });

          y += 22;
        }
        y += 4;
      }
      y += 8;
    }

    // ── COMMENTS SECTION (only if there are any) ──────────────────────────────
    const commentEntries = questions
      .map((q, i) => ({ text: q.text, comments: commentsByQ[i] || [] }))
      .filter(e => e.comments.length > 0);

    if (commentEntries.length > 0) {
      // Start comments on a new page
      nextPage();
      y = 50;

      // Section header
      doc.rect(0, y, 595, 36).fill([248, 247, 255]);
      doc.rect(0, y, 4, 36).fill(INDIGO);
      doc.fillColor(INDIGO).fontSize(9).font('Helvetica-Bold')
        .text('EMPLOYEE COMMENTS', 50, y + 13, { characterSpacing: 1.5, lineBreak: false });
      y += 50;

      for (const entry of commentEntries) {
        if (y > 720) { nextPage(); y = 50; }

        // Question label
        doc.roundedRect(50, y, W, 24, 4).fill([238, 242, 255]);
        doc.fillColor(INDIGO).fontSize(8).font('Helvetica-Bold')
          .text(entry.text, 60, y + 8, { width: W - 20, lineBreak: false, ellipsis: true });
        y += 28;

        for (const comment of entry.comments) {
          if (y > 720) { nextPage(); y = 50; }

          // Measure comment height (approx 11px per line, ~85 chars per line at font size 8.5)
          const charsPerLine = 80;
          const lines = Math.ceil(comment.length / charsPerLine);
          const commentH = Math.max(28, lines * 13 + 14);

          doc.rect(50, y, W, commentH).fill([252, 252, 254]);
          doc.rect(50, y, 3, commentH).fill([199, 210, 254]);
          doc.fillColor(GRAY_DARK).fontSize(8.5).font('Helvetica')
            .text(comment, 62, y + 8, { width: W - 20, lineBreak: true });
          y += commentH + 4;
        }
        y += 10;
      }
    }

    // Draw footers on all pages now that we know the total count
    // y=762 keeps us safely within the content area (bottom margin boundary = 841-50=791)
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    for (let i = 0; i < totalPages; i++) {
      doc.switchToPage(range.start + i);
      doc.fillColor([209, 213, 219]).fontSize(7).font('Helvetica')
        .text(
          `Koryo · Confidential · Generated ${genDate} · Page ${i + 1} of ${totalPages}`,
          50, 762, { width: W, align: 'center', lineBreak: false }
        );
    }

    doc.end();

  } catch (error) {
    console.error('PDF error:', error);
    if (!res.headersSent) res.status(500).json({ error: error.message });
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
  // Note: pg returns JSONB columns as JS objects already — no JSON.parse needed
  const prevResponse = await pool.query(
    'SELECT answers FROM responses WHERE survey_id = $1 AND user_id = $2 AND completed = false',
    [surveyId, userId]
  );
  const savedAnswers = prevResponse.rows[0]?.answers || {};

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
     ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers`,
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
      label: { type: 'plain_text', text: 'Your comment (anonymous)' },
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
    `INSERT INTO responses (survey_id, user_id, answers, workspace_id, completed)
     VALUES ($1, $2, $3, $4, true)
     ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers, completed = true`,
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
       ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers`,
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

  await ack();

  await pool.query(
    `INSERT INTO responses (survey_id, user_id, answers, completed, workspace_id)
     VALUES ($1, $2, $3, true, $4)
     ON CONFLICT (survey_id, user_id) DO UPDATE SET answers = EXCLUDED.answers, completed = true`,
    [surveyId, userId, JSON.stringify(currentAnswers), workspaceId]
  );

  // Borrar el mensaje DM original
  try {
    const sends = await pool.query(
      'SELECT message_timestamps FROM survey_sends WHERE survey_id = $1 ORDER BY sent_at DESC LIMIT 1',
      [surveyId]
    );
    const timestamps = sends.rows[0]?.message_timestamps || [];
    const entry = timestamps.find(t => t.userId === userId);
    if (entry) {
      await client.chat.delete({
        channel: entry.channel,
        ts: entry.ts,
      });
    }
  } catch (e) {
    console.log('Could not delete original message:', e.message);
  }

  await client.chat.postMessage({
    channel: userId,
    text: 'Thank you for your feedback! 🎉 Your answers have been recorded.',
  });

  console.log(`Survey ${surveyId} completed by ${userId}: ${JSON.stringify(currentAnswers)}`);
});

receiver.app.get("/api/groups", requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const result = await pool.query("SELECT * FROM groups WHERE workspace_id = $1 ORDER BY name", [workspaceId]);
    res.json({ groups: result.rows });
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

receiver.app.delete('/api/surveys/:id', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    await pool.query('DELETE FROM surveys WHERE id = $1 AND workspace_id = $2', [req.params.id, workspaceId]);
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

receiver.app.delete("/api/groups/:id", requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    await pool.query("DELETE FROM groups WHERE id = $1 AND workspace_id = $2", [req.params.id, workspaceId]);
    res.json({ deleted: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

receiver.app.put('/api/users/:id/app-role', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { app_role } = req.body;
    const valid = ['hr_admin', 'polls_creator', 'end_user'];
    if (!valid.includes(app_role)) return res.status(400).json({ error: 'Invalid role' });
    await pool.query('UPDATE users SET app_role = $1 WHERE id = $2 AND workspace_id = $3', [app_role, req.params.id, workspaceId]);
    res.json({ updated: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    console.error('Template error:', error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/users/import', requireAuth, requireRole('hr_admin'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const workspaceId = req.workspaceId;
    const customFields = (await pool.query(
      'SELECT * FROM custom_fields WHERE workspace_id = $1 ORDER BY created_at ASC', [workspaceId]
    )).rows;

    const wb = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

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
        if (!isNaN(d)) startDate = d.toISOString().split('T')[0];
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
        const newCustomData = customPatch;
        await pool.query(
          `INSERT INTO users (workspace_id, name, email, role, join_date, app_role, survey_channel, custom_data)
           VALUES ($1, $2, $3, $4, $5, $6, 'email', $7)`,
          [workspaceId, name || email, email, jobRole || null, startDate, appRole || 'end_user', JSON.stringify(newCustomData)]
        );
        created++;
      }
    }

    res.json({ created, updated, skipped, errors });
  } catch (error) {
    console.error('Import error:', error);
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/analyze', requireAuth, requireRole('hr_admin', 'polls_creator'), requireAITier, async (req, res) => {
  try {
    const { title, questions, scores, responseRate, responded, sentTo } = req.body;

    const avgScore = Object.values(scores).length
      ? Object.values(scores).reduce((a, b) => a + parseFloat(b), 0) / Object.values(scores).length
      : 0;

    const prompt = `You are an HR analyst. Analyze this employee survey. Respond ONLY with valid JSON, no markdown, no explanation.

Survey: "${title}"
Response rate: ${responseRate}% (${responded} of ${sentTo} people responded)
Average score: ${avgScore.toFixed(1)}/10

Scores by category (out of 10):
${Object.entries(scores).map(([cat, score]) => `- ${cat}: ${score}`).join('\n')}

Lowest scoring questions:
${questions.slice(0, 3).map(q => `- ${q.text}: ${q.score}/10`).join('\n')}

Respond with this exact JSON:
{
  "bullets": ["bullet 1 (max 20 words, actionable)", "bullet 2", "bullet 3"],
  "sentiment": "positive" | "neutral" | "negative",
  "sentimentScore": <number 0-100>
}`;

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 400,
      messages: [{ role: 'user', content: prompt }],
    });

    let result;
    try {
      const clean = message.content[0].text.replace(/```json\n?|\n?```/g, '').trim();
      result = JSON.parse(clean);
    } catch {
      // fallback: treat whole text as bullets
      result = { bullets: message.content[0].text.split('\n').filter(l => l.trim()), sentiment: 'neutral', sentimentScore: 50 };
    }

    const analysis = result.bullets.map(b => `• ${b.replace(/^[•\-\*]\s*/, '')}`).join('\n');
    res.json({ analysis, sentiment: result.sentiment, sentimentScore: result.sentimentScore });
  } catch (error) {
    console.error('AI analysis error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ─── AI: suggest questions ────────────────────────────────────────────────────
receiver.app.post('/api/ai/suggest-questions', requireAuth, requireRole('hr_admin', 'polls_creator'), requireAITier, async (req, res) => {
  try {
    const { topic, existingQuestions } = req.body;
    if (!topic) return res.status(400).json({ error: 'Topic is required' });

    const prompt = `You are an HR survey expert. Suggest 5 employee survey questions for the topic: "${topic}".
${existingQuestions?.length ? `Avoid repeating these existing questions:\n${existingQuestions.map(q => `- ${q}`).join('\n')}` : ''}

Rules:
- Questions should be clear, unbiased, and use a 1-10 scale
- Focus on actionable insights
- Each question max 15 words
- Assign each question to one of these categories and subcategories:
  Engagement: Engagement, Belief, Loyalty, Accomplishment, Autonomy, Flexibility, Freedom of Opinion, Team, Growth, Learning, Management Support, Caring, Openness, Meaningful Work, Mission, Strategy, Peer Relationships, Recognition, Reward, Workload
  Diversity & Inclusion: Diversity and Inclusion, Equality, Inclusiveness, Belonging, Feeling valued, Non-discrimination, Fair opportunities
  Health & Wellbeing: Health and Wellbeing, Balance, Mental Wellbeing, Role-related stress, Taking sick days, Social Wellbeing
  Transformation & Change: Transformation and Change, Belief in Change, Communicating Change, Rationale for Change, Individual Input

Respond ONLY with valid JSON, no markdown:
{"questions": [{"text": "question text", "category": "category name", "sub": "subcategory name"}, ...]}`;

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 600,
      messages: [{ role: 'user', content: prompt }],
    });

    const clean = message.content[0].text.replace(/```json\n?|\n?```/g, '').trim();
    const result = JSON.parse(clean);
    res.json({ questions: result.questions });
  } catch (error) {
    console.error('AI suggest questions error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ─── AI: trend analysis ───────────────────────────────────────────────────────
receiver.app.get('/api/ai/trends', requireAuth, requireRole('hr_admin', 'polls_creator'), requireAITier, async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });

    // Get last 2 engagement surveys with completed responses
    const surveysResult = await pool.query(
      `SELECT DISTINCT ON (s.id) s.id, s.title, ss.sent_at
       FROM surveys s
       JOIN survey_sends ss ON ss.survey_id = s.id
       WHERE s.workspace_id = $1 AND s.survey_type = 'engagement'
       AND EXISTS (
         SELECT 1 FROM responses r
         WHERE r.survey_id = s.id AND r.completed = true AND r.workspace_id = $1
       )
       ORDER BY s.id, ss.sent_at DESC`,
      [workspaceId]
    );

    if (surveysResult.rows.length < 2) {
      return res.json({
        alerts: [],
        message: 'Need at least 2 sent engagement surveys with responses to detect trends',
        surveysFound: surveysResult.rows.length,
      });
    }

    // Sort by sent_at desc and take the two most recent
    const sorted = surveysResult.rows.sort((a, b) => new Date(b.sent_at) - new Date(a.sent_at));
    const [latest, previous] = sorted;

    // Get category scores for each survey
    async function getCategoryScores(surveyId) {
      const r = await pool.query(
        `SELECT r.answers, s.questions FROM responses r
         JOIN surveys s ON s.id = r.survey_id
         WHERE r.survey_id = $1 AND r.completed = true AND r.workspace_id = $2`,
        [surveyId, workspaceId]
      );
      if (!r.rows.length) return {};
      const questions = r.rows[0].questions || [];
      const catScores = {};
      r.rows.forEach(row => {
        Object.entries(row.answers).forEach(([key, val]) => {
          const idx = parseInt(key.replace('answer_', ''));
          const cat = questions[idx]?.category || 'Other';
          if (!catScores[cat]) catScores[cat] = [];
          catScores[cat].push(Number(val));
        });
      });
      const result = {};
      Object.entries(catScores).forEach(([cat, vals]) => {
        result[cat] = vals.reduce((a, b) => a + b, 0) / vals.length;
      });
      return result;
    }

    const [latestScores, previousScores] = await Promise.all([
      getCategoryScores(latest.id),
      getCategoryScores(previous.id),
    ]);

    const alerts = [];
    Object.entries(latestScores).forEach(([cat, score]) => {
      const prev = previousScores[cat];
      if (prev === undefined) return;
      const delta = score - prev;
      if (delta <= -1) {
        alerts.push({
          category: cat,
          current: parseFloat(score.toFixed(1)),
          previous: parseFloat(prev.toFixed(1)),
          delta: parseFloat(delta.toFixed(1)),
          severity: delta <= -2 ? 'high' : 'medium',
        });
      } else if (delta >= 1) {
        alerts.push({
          category: cat,
          current: parseFloat(score.toFixed(1)),
          previous: parseFloat(prev.toFixed(1)),
          delta: parseFloat(delta.toFixed(1)),
          severity: 'positive',
        });
      }
    });

    alerts.sort((a, b) => a.delta - b.delta);

    res.json({
      alerts,
      latestSurvey: latest.title,
      previousSurvey: previous.title,
    });
  } catch (error) {
    console.error('AI trends error:', error);
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/categorize-question', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const { question } = req.body;
    const prompt = `You are an HR survey expert. Given this employee survey question, classify it into one of these categories and subcategories.

Categories and subcategories:
- Engagement: Engagement, Belief, Loyalty, Accomplishment, Autonomy, Flexibility, Freedom of Opinion, Team, Growth, Learning, Management Support, Caring, Openness, Meaningful Work, Mission, Strategy, Peer Relationships, Recognition, Reward, Workload
- Diversity & Inclusion: Diversity and Inclusion, Equality, Inclusiveness, Belonging, Feeling valued, Non-discrimination, Fair opportunities
- Health & Wellbeing: Health and Wellbeing, Balance, Mental Wellbeing, Role-related stress, Taking sick days, Social Wellbeing
- Transformation & Change: Transformation and Change, Belief in Change, Communicating Change, Rationale for Change, Individual Input

Question: "${question}"

Respond ONLY with valid JSON, no markdown, no explanation:
{"category": "category name", "subcategory": "subcategory name"}`;

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 100,
      messages: [{ role: 'user', content: prompt }],
    });

    const text = message.content[0].text.replace(/```json\n?|\n?```/g, '').trim();
    let result;
    try {
      result = JSON.parse(text);
    } catch {
      console.error('Categorize: invalid JSON from AI:', text);
      return res.status(500).json({ error: 'Failed to parse AI response' });
    }
    res.json(result);
  } catch (error) {
    console.error('Categorize error:', error);
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

receiver.app.post('/api/surveys/:id/schedule', requireAuth, requireRole('hr_admin', 'polls_creator'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });
    const { scheduled_at, user_ids, deadline } = req.body;
    await pool.query(
      'UPDATE surveys SET scheduled_at = $1, scheduled_user_ids = $2, scheduled_deadline = $3 WHERE id = $4 AND workspace_id = $5',
      [scheduled_at, user_ids, deadline || null, req.params.id, workspaceId]
    );
    res.json({ scheduled: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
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
        // Insert send record and clear schedule BEFORE sending messages.
        // This prevents double-sends if the interval fires again before messages finish.
        const sendRecord = await pool.query(
          'INSERT INTO survey_sends (survey_id, user_ids, deadline, message_timestamps, reminder_enabled) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [survey.id, survey.scheduled_user_ids, survey.scheduled_deadline, JSON.stringify([]), survey.scheduled_reminder_enabled || false]
        );
        const sendId = sendRecord.rows[0].id;
        await pool.query(
          'UPDATE surveys SET scheduled_at = NULL, scheduled_user_ids = NULL, scheduled_deadline = NULL WHERE id = $1',
          [survey.id]
        );

        const messageTimestamps = [];
        const scheduledBotToken = await getBotToken(survey.workspace_id);
        for (const userId of survey.scheduled_user_ids) {
          const blocks = buildSurveyBlocks(survey, survey.id);
          try {
            const msg = await app.client.chat.postMessage({
              token: scheduledBotToken,
              channel: userId,
              text: survey.title,
              blocks,
            });
            messageTimestamps.push({ userId, ts: msg.ts, channel: msg.channel });
          } catch (e) {
            console.error(`Failed to send scheduled survey to ${userId}: ${e.message}`);
          }
        }
        await pool.query(
          'UPDATE survey_sends SET message_timestamps = $1 WHERE id = $2',
          [JSON.stringify(messageTimestamps), sendId]
        );
        console.log(`Scheduled survey ${survey.id} sent to ${messageTimestamps.length}/${survey.scheduled_user_ids.length} users`);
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
          const d = new Date(send.deadline).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
          text += `\nDeadline: ${d}.`;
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
    for (const uid of pending) {
      await app.client.chat.postMessage({
        token: botToken,
        channel: uid,
        text: message,
      });
    }
    res.json({ reminded: pending.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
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

    const sendResult = await pool.query('SELECT deadline FROM survey_sends WHERE id = $1', [record.send_id]);
    const deadline = sendResult.rows[0]?.deadline || null;
    if (deadline && new Date(deadline) < new Date()) return res.status(410).json({ error: 'Survey closed' });

    res.json({ survey: { id: survey.id, title: survey.title, questions: survey.questions, survey_type: survey.survey_type }, deadline });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

// Public: submit survey answers via email token (no auth required)
receiver.app.post('/api/survey/token/:token/submit', async (req, res) => {
  try {
    const { token } = req.params;
    const { answers } = req.body;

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
    console.error(error);
    res.status(500).json({ error: error.message });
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
    res.status(500).json({ error: error.message });
  }
});

// ─── Stripe: create checkout session ────────────────────────────────────────
receiver.app.post('/api/stripe/checkout', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    if (!workspaceId) return res.status(400).json({ error: 'Please log in again' });

    const tier = req.body.tier === 'ai' ? 'ai' : 'standard';
    const priceId = tier === 'ai'
      ? process.env.STRIPE_AI_PRICE_ID
      : process.env.STRIPE_STANDARD_PRICE_ID;
    if (!priceId) return res.status(500).json({ error: 'Price not configured' });

    const wsResult = await masterPool.query(
      'SELECT team_name, stripe_customer_id FROM workspaces WHERE slack_team_id = $1',
      [workspaceId]
    );
    const workspace = wsResult.rows[0];
    if (!workspace) return res.status(404).json({ error: 'Workspace not found' });

    const usersResult = await pool.query(
      'SELECT COUNT(*)::int AS count FROM users WHERE workspace_id = $1',
      [workspaceId]
    );
    const quantity = Math.max(1, usersResult.rows[0].count);

    const appUrl = process.env.APP_URL || 'https://koryo-blush.vercel.app';

    const sessionParams = {
      mode: 'subscription',
      line_items: [{ price: priceId, quantity }],
      success_url: `${appUrl}/?upgraded=1`,
      cancel_url: `${appUrl}/?upgraded=0`,
      metadata: { workspace_id: workspaceId, plan_tier: tier },
      subscription_data: { metadata: { workspace_id: workspaceId, plan_tier: tier } },
    };

    if (workspace.stripe_customer_id) {
      sessionParams.customer = workspace.stripe_customer_id;
    } else {
      sessionParams.customer_email = req.user.email || undefined;
    }

    const session = await stripe.checkout.sessions.create(sessionParams);
    res.json({ url: session.url });
  } catch (error) {
    console.error('Stripe checkout error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ─── Stripe: customer portal (manage / cancel) ───────────────────────────────
receiver.app.post('/api/stripe/portal', requireAuth, requireRole('hr_admin'), async (req, res) => {
  try {
    const workspaceId = req.workspaceId;
    const wsResult = await masterPool.query(
      'SELECT stripe_customer_id FROM workspaces WHERE slack_team_id = $1',
      [workspaceId]
    );
    const customerId = wsResult.rows[0]?.stripe_customer_id;
    if (!customerId) return res.status(400).json({ error: 'No active subscription found' });

    const appUrl = process.env.APP_URL || 'https://koryo-blush.vercel.app';
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: appUrl,
    });
    res.json({ url: session.url });
  } catch (error) {
    console.error('Stripe portal error:', error);
    res.status(500).json({ error: error.message });
  }
});

// ─── Stripe: webhook ─────────────────────────────────────────────────────────
// Must use raw body — register BEFORE express.json() parses it
receiver.router.post('/api/stripe/webhook',
  require('express').raw({ type: 'application/json' }),
  async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    } catch (err) {
      console.error('Stripe webhook signature error:', err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    try {
      if (event.type === 'checkout.session.completed') {
        const session = event.data.object;
        const workspaceId = session.metadata?.workspace_id;
        const planTier = session.metadata?.plan_tier || 'standard';
        if (workspaceId && session.customer) {
          await masterPool.query(
            `UPDATE workspaces SET plan = 'active', plan_tier = $1, stripe_customer_id = $2, trial_ends_at = NULL WHERE slack_team_id = $3`,
            [planTier, session.customer, workspaceId]
          );
          console.log(`Workspace ${workspaceId} upgraded to active plan (tier: ${planTier})`);
        }
      }

      if (event.type === 'customer.subscription.deleted') {
        const sub = event.data.object;
        const workspaceId = sub.metadata?.workspace_id;
        if (workspaceId) {
          await masterPool.query(
            `UPDATE workspaces SET plan = 'cancelled' WHERE slack_team_id = $1`,
            [workspaceId]
          );
          console.log(`Workspace ${workspaceId} subscription cancelled`);
        }
      }

      if (event.type === 'invoice.payment_failed') {
        const invoice = event.data.object;
        const customerId = invoice.customer;
        if (customerId) {
          await masterPool.query(
            `UPDATE workspaces SET plan = 'past_due' WHERE stripe_customer_id = $1`,
            [customerId]
          );
        }
      }
    } catch (err) {
      console.error('Stripe webhook processing error:', err.message);
    }

    res.json({ received: true });
  }
);

(async () => {
  try {
    // ── Master DB: workspace registry ───────────────────────────────────────
    await masterPool.query(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id                  SERIAL PRIMARY KEY,
        slack_team_id       VARCHAR(20) UNIQUE NOT NULL,
        team_name           TEXT,
        bot_token           TEXT NOT NULL,
        plan                VARCHAR(20) DEFAULT 'trial',
        trial_ends_at       TIMESTAMPTZ,
        stripe_customer_id  TEXT,
        created_at          TIMESTAMPTZ DEFAULT NOW()
      )
    `);
    await masterPool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT`);
    await masterPool.query(`ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS plan_tier VARCHAR(20) DEFAULT 'standard'`);

    // ── Client DB: workspace_id isolation columns ────────────────────────────
    const clientTables = ['surveys', 'survey_sends', 'responses', 'response_comments', 'groups'];
    for (const t of clientTables) {
      await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);
    }
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(20)`);

    // ── Email survey columns/tables ──────────────────────────────────────────
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS survey_channel VARCHAR(10) DEFAULT 'slack'`);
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

    // ── Custom fields + import ───────────────────────────────────────────────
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
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_data JSONB DEFAULT '{}'`);

    await app.start(process.env.PORT || 3001);
    console.log('⚡️ Koryo bot corriendo en el puerto 3001');
  } catch (error) {
    console.error('Error al arrancar:', error.message);
  }
})();

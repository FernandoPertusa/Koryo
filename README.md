# Koryo — Employee Pulse Surveys for Slack

Koryo is a Slack-native employee engagement platform for tech teams. HR admins create and schedule pulse surveys from a web dashboard; employees receive them as Slack DMs and respond in under 90 seconds using native Slack UI — no external links, no survey fatigue.

**Live:** [koryo-blush.vercel.app](https://koryo-blush.vercel.app)

---

## Features

### Surveys
- **Engagement surveys** — multi-page modal with 60+ questions across 4 categories (Engagement, Diversity & Inclusion, Health & Wellbeing, Transformation & Change)
- **Polls** — single-page Slack modal with custom questions, multiple choice or rating scale
- **Email delivery** — surveys can be sent via Slack DM or email
- **Scheduled sends** — pick a date and time, Koryo delivers automatically
- **24h reminders** — automatic follow-up to non-responders
- **Partial answer saving** — answers saved on each page; modal pre-fills if the user re-opens mid-survey

### Results dashboard
- Response rate, average score, and per-category breakdown
- Individual question scores with comment collection
- Score-over-time timeline (global, by category, or eNPS view)
- CSV export

### AI features _(Standard + AI plan / free trial)_
- **AI Summary** — 3-bullet executive summary of each survey result
- **Sentiment analysis** — positive / neutral / negative label with a 0–100 score
- **Trend predictions** — compares the last two surveys and surfaces significant changes by category
- **AI question suggestions** — generates 5 questions from a survey title, auto-assigns category and subcategory, inline-editable before adding

### Users & roles
- Three roles: `hr_admin`, `polls_creator`, `end_user`
- Bulk Slack user import with one click
- Manual user management and role assignment

### Billing _(Stripe)_
- 14-day free trial, no credit card required
- **Standard** — $2 / user / month
- **Standard + AI** — $3 / user / month
- Stripe Checkout + Customer Portal integrated into the Settings page
- Webhook handlers for subscription lifecycle (activate, cancel, past-due, plan upgrade)

---

## Architecture

```
Koryo/
├── app/          ← Next.js 14 frontend (admin dashboard) — deployed on Vercel
└── server/       ← Node.js backend (REST API + Slack bot) — deployed on Google Cloud Run
```

### Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 14 (App Router), TypeScript, Tailwind CSS 4, Chart.js |
| Backend | Node.js, Express, Slack Bolt SDK |
| Database (per-workspace) | PostgreSQL via Neon (`DATABASE_URL`) |
| Database (master / billing) | PostgreSQL via Neon (`MASTER_DATABASE_URL`) |
| AI | Local model via Ollama (e.g. `qwen2.5:7b-instruct`) — optionally shared with other deployments through a keyed `/api/ai-gateway/generate` endpoint |
| Payments | Stripe (Subscriptions, Checkout, Billing Portal, Webhooks) |
| Auth | JWT (7-day tokens), bcrypt password hashing |
| Encryption | AES-256-CBC for Slack OAuth tokens at rest |
| Hosting (frontend) | Vercel |
| Hosting (backend) | Google Cloud Run — europe-west1 + us-central1 |

### Multi-tenancy model

- Each Slack workspace gets its own isolated PostgreSQL database (`DATABASE_URL` per install)
- A shared **master database** (`MASTER_DATABASE_URL`) stores workspace metadata: `slack_team_id`, `bot_token` (encrypted), `plan`, `plan_tier`, `stripe_customer_id`
- All API routes are scoped to `workspace_id` derived from the JWT

### Plan gate middleware

```
requireAuth → requireRole → requireAITier (AI endpoints only)
```

`requireAITier` allows access if `plan === 'trial'` OR `plan_tier === 'ai'`. Standard paid users see locked UI with an upgrade prompt.

---

## Local Development

### Prerequisites

- Node.js 18+
- ngrok (for Slack event routing)
- A Slack App with the scopes listed below
- Two Neon PostgreSQL databases (client + master)
- Stripe account (for billing features)
- Ollama (for AI features) — `ollama pull qwen2.5:7b-instruct`, or point `OLLAMA_URL` at another Koryo deployment's AI gateway

### 1. Clone

```bash
git clone https://github.com/FernandoPertusa/Koryo.git
cd Koryo
```

### 2. Backend setup

```bash
cd server
npm install
```

Create `server/.env`:

```env
# Slack
SLACK_BOT_TOKEN=xoxb-...
SLACK_SIGNING_SECRET=...
SLACK_CLIENT_ID=...
SLACK_CLIENT_SECRET=...

# Databases
DATABASE_URL=postgresql://...         # per-workspace client DB
MASTER_DATABASE_URL=postgresql://...  # shared master DB

# Auth
JWT_SECRET=your-secret-here

# Stripe
STRIPE_SECRET_KEY=sk_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_STANDARD_PRICE_ID=price_...
STRIPE_AI_PRICE_ID=price_...

# Local AI (Ollama) — OLLAMA_URL can point at a container on this same box,
# or at another Koryo deployment's AI gateway (with AI_GATEWAY_KEY set to match)
OLLAMA_URL=http://localhost:11434/api/generate
OLLAMA_MODEL=qwen2.5:7b-instruct
AI_GATEWAY_KEY=

# Email (any standard SMTP account)
SMTP_HOST=...
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=...
SMTP_PASSWORD=...

# CORS
ALLOWED_ORIGIN=http://localhost:3000

# App
PORT=3001
```

Start the server:

```bash
node index.js
```

### 3. ngrok tunnel

```bash
ngrok http 3001
```

Update in your Slack App config:
- **OAuth Redirect URL:** `https://YOUR-NGROK-URL/slack/oauth_redirect`
- **Interactivity Request URL:** `https://YOUR-NGROK-URL/slack/events`
- **Stripe Webhook endpoint:** `https://YOUR-NGROK-URL/api/stripe/webhook`

### 4. Frontend setup

```bash
cd app
npm install
```

Create `app/.env.local`:

```env
NEXT_PUBLIC_API_URL=https://YOUR-NGROK-URL
```

Start the frontend:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

---

## Slack App scopes

| Scope | Purpose |
|---|---|
| `chat:write` | Send survey DMs |
| `users:read` | Import workspace members |
| `users:read.email` | Sync member emails |
| `im:write` | Open DM channels |
| `team:read` | Read workspace info |

---

## Database schema (client DB)

| Table | Description |
|---|---|
| `users` | Workspace members with `app_role`, `slack_user_id`, `email` |
| `surveys` | Survey definitions with `title`, `questions` (JSONB), `survey_type` |
| `survey_sends` | Send records with `sent_at`, `sent_to`, `responded` |
| `responses` | Per-user answers (`answers` JSONB), `completed` flag |
| `reminders` | Reminder tracking per survey send |

Master DB has a single `workspaces` table: `slack_team_id`, `bot_token` (encrypted), `plan`, `plan_tier`, `stripe_customer_id`, `database_url`.

---

## Deployment

### Backend — Google Cloud Run

```bash
cd server
gcloud run deploy koryo-server \
  --source . \
  --region europe-west1 \
  --project koryo-490109
```

Set all `.env` variables as Cloud Run secrets/environment variables via the GCP console. The service is deployed to both `europe-west1` and `us-central1` for redundancy. Stripe webhooks are registered for both regions.

### Frontend — Vercel

Vercel auto-deploys on push to `main`. Set `NEXT_PUBLIC_API_URL` to the Cloud Run service URL in Vercel environment variables.

---

## Key design decisions

- **Anonymous by design** — answers are stored without a user reference in the results view; completion status (responded/not) is tracked separately from answer content
- **Idempotent webhooks** — Stripe webhook handlers use `ON CONFLICT DO UPDATE` so duplicate events from both Cloud Run regions are safe
- **Encrypted bot tokens** — Slack OAuth tokens stored with AES-256-CBC encryption derived from `JWT_SECRET`; no extra key management needed
- **Trial = full AI access** — trial users get the AI tier to experience the product before committing; feature gate only activates for Standard paid users without the AI add-on

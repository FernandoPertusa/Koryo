# Koryo — Employee Pulse Surveys for Slack (or email)

Koryo is an employee engagement platform for small teams. HR admins create and schedule pulse
surveys from a web dashboard; employees receive them as Slack DMs (or email) and respond using a
short, native survey UI — no external links, no survey fatigue.

**Try the self-hosted demo:** [koryo.tail2b4d3d.ts.net](https://koryo.tail2b4d3d.ts.net) —
sign up and create your own company, no Slack required. This is a demo instance (see
[Self-hosting](#self-hosting) below) — don't put real company data in it.

## Screenshots

*Made-up company and answers.*

**Results** — where to act first, plus a short summary written by the local AI model:

![Results of a survey: response rate, overall score, the areas to focus on first, the strengths to protect, and an AI summary with a next step for each area](docs/images/results.png)

**Answering** — in a Slack form (here in Slack's Block Kit preview) or from an email link, on any
device:

<p align="center">
  <img src="docs/images/slack-survey.png" height="520" alt="Survey form in Slack: each question has a 1 to 10 score and a button to add a comment">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/images/email-survey.png" height="520" alt="The same survey opened from an email link on a phone, with two scores selected">
</p>

**Creating a survey** — pick questions from the bank, write your own or ask the AI for ideas:

![Survey form: a title, the question bank by category with some questions switched on, and a field for custom questions with an AI Suggest button](docs/images/survey-builder.png)

---

## Features

### Onboarding
- **Public self-signup** — anyone can create a company and start using Koryo immediately, no
  Slack workspace required
- **Connect Slack later** — a self-signup company can connect a real Slack workspace at any time
  from the Users page; this imports its members and enables Slack DM delivery, while keeping all
  surveys, responses and users already created
- Or install straight from Slack (`/api/slack/install-url`) if you'd rather start there
- **Privacy page** at `/privacy`: what is stored, who sees it and for how long. Set
  `NEXT_PUBLIC_CONTACT_EMAIL` so people can reach you
- **Guided product tour** — a 5-step intro on first login, plus an optional "Show me more"
  walkthrough of Users, Surveys and Results (role-aware; it opens menus and forms to show them but
  never saves or sends anything). Replay it any time from Settings → Product tour

### Surveys
- **Engagement surveys** — multi-page modal with 40 questions across 4 categories (Engagement,
  Diversity & Inclusion, Health & Wellbeing, Transformation & Change)
- **Polls** — single-page modal with custom questions, multiple choice or rating scale
- **Delivery by Slack DM or email**, per user
- **Scheduled sends** — pick a date and time, Koryo delivers automatically
- **24h reminders** — automatic follow-up to non-responders
- **Partial answer saving** — answers saved on each page; the survey pre-fills if reopened mid-way

### Results dashboard
- Hidden until at least 5 people have answered, so nobody can be singled out in a small group
- **Sample data** on request: two made-up surveys that show the page at work, for that company only and removable in one click
- Response rate, average score, and per-category breakdown
- Individual question scores with comment collection
- Score-over-time timeline (global, by category, or eNPS view)
- **Key insights** (computed instantly, no AI): areas to focus on first and strengths to protect,
  ranked like Workday Peakon's priorities (how far below the survey's average × impact on
  engagement), where impact is the correlation of each area with the "recommend this company" /
  "stay" answers (needs 10+ responses). Also flags changes since the previous survey, split
  opinions, burnout risk (high demands with low support, from the job demands-resources model)
  and small-sample or low-participation results. Logic in `server/insights.js`
- **Trends** — areas, overall score and eNPS that moved notably between the last two surveys
- CSV export

### AI features
- **AI Summary** — written from the key insights and the most relevant comments, never from raw
  averages: a headline, the top focus areas with why they matter and a next step for managers, and
  the strength to protect. The model may only name areas from the insights and does not write
  numbers (the card shows the exact computed figures next to its text). Streams piece by piece in
  ~25–50 s on CPU. `node server/scripts/eval-analysis.js [--old]` runs it on the synthetic
  scenarios in `server/test/fixtures` to check changes to the prompt
- **AI question suggestions** — generates 3 questions from a survey title, auto-assigns category
  and subcategory, inline-editable before adding. Questions are streamed: each appears as soon as
  the model has written it
- **AI categorisation** — custom questions are categorised automatically when added (or on demand
  with ✦ AI); answers are constrained to the known category/subcategory names
- Runs against a **local model via [Ollama](https://ollama.com)** — no external AI API key needed.
  On a CPU-only box the model writes ~5 tokens/s, so the app streams answers, shows progress, and
  warms the model up when a page is likely to need it (`POST /api/ai/warmup`). It stays loaded for
  `OLLAMA_KEEP_ALIVE` (default `30m`) after each use; `OLLAMA_FAST_MODEL` optionally sets a smaller
  model for categorisation. A deployment can also share its model with other Koryo deployments
  through a keyed `/api/ai-gateway/generate` endpoint instead of each one running its own.

### Users & roles
- Three roles: `hr_admin`, `polls_creator`, `end_user`
- Bulk Slack member import, with re-sync (deactivates members who left Slack)
- Manual user management, CSV import, and custom fields

### Billing (optional, hidden by default)
- Stripe Checkout + Customer Portal, 14-day trial, per-seat pricing
- Off by default (no trial banner, no Billing tab) — set `NEXT_PUBLIC_SHOW_BILLING=true` at build
  time to enable it for a deployment that actually charges for seats

---

## Architecture

```
Koryo/
├── app/            ← Next.js frontend (admin dashboard)
├── server/         ← Node.js backend (REST API + Slack bot)
└── deploy/mini/    ← Docker Compose stack for self-hosting both of the above + Postgres + Ollama
```

| Layer | Technology |
|---|---|
| Frontend | Next.js (App Router), TypeScript, Chart.js |
| Backend | Node.js, Express, Slack Bolt SDK |
| Database | PostgreSQL — one shared database for client data (`users`, `surveys`, `responses`, …), one master database for workspace/billing metadata |
| AI | Local model via Ollama (e.g. `qwen2.5:7b-instruct`), optionally shared with other deployments through a keyed AI gateway endpoint |
| Payments | Stripe (optional — see Billing above) |
| Auth | JWT (7-day tokens) checked against the database on every request, bcrypt password hashing, per-IP rate limits on sign-in and password reset |
| Encryption | AES-256-CBC for Slack bot tokens at rest, key derived from `JWT_SECRET` |

### Multi-tenancy model

- Every table that holds company data carries a `workspace_id` column; all API routes are scoped
  to the caller's workspace, read from their user row on every request
- Platform super admins (who can see and manage every company) are listed by user id in
  `SUPER_ADMIN_USER_IDS`, never recognised by email, since signup doesn't verify addresses
- A company created through self-signup gets a synthetic `workspace_id` (`ws_...`); connecting
  Slack migrates every row for that company from the synthetic id to the real Slack `team_id`, in
  one transaction, and reissues the admin's session against the new id
- A shared **master database** stores one row per company (`workspaces`): `slack_team_id` (the
  `workspace_id` used everywhere else), `team_name`, `bot_token` (encrypted, empty until Slack is
  connected), `plan` / `plan_tier`, `stripe_customer_id`

---

## Self-hosting

The supported way to run your own instance is the Docker Compose stack in
[`deploy/mini/`](deploy/mini/README.md) — Postgres, Ollama, the backend and the frontend, all on
one machine. See that README for setup, environment variables, and how to expose it beyond
`localhost` (including a public URL via Tailscale Funnel, which is how the demo above is served).

The demo uses `deploy/mini/docker-compose.funnel.yml`: Koryo joins the tailnet as a machine of its
own, so its free address is `https://<TS_HOSTNAME>.<tailnet>.ts.net`, without a port and without the
host's name. Setup steps are at the top of that file.

To serve it at your own domain instead, `deploy/mini/docker-compose.tunnel.yml` adds a
Cloudflare Tunnel (`cloudflared`): the host needs no open ports, router port-forward or fixed IP,
and Cloudflare serves the certificate. The domain must be on Cloudflare, and the tunnel needs a
single route to `http://koryo-edge:80`: a small nginx in the stack (`edge.conf`) sends
`/api` to the backend and everything else to the frontend. Setup steps are at the top of that
compose file; enable it from `.env` (see the commented block in `.env.example`).

Quick version:

```bash
git clone https://github.com/FernandoPertusa/Koryo.git
cd Koryo/deploy/mini
cp .env.example .env   # fill in values — see deploy/mini/README.md
docker compose up -d --build
docker exec koryo-ollama ollama pull qwen2.5:7b-instruct
```

### Backups

[`deploy/mini/backup/`](deploy/mini/backup) holds a nightly `pg_dumpall` of the Postgres
container (all databases plus roles) run by a systemd timer at 03:30. It keeps 14 daily and 8
Sunday dumps in `~/koryo-backups` and, if `MIRROR_DIR` is set, mirrors them there. On the mini
that is the Windows disk, so a dump survives losing the WSL disk or the Docker volume. A dump is
only kept if it is complete.

```bash
# Install (edit User= and the paths in the .service file first)
sudo install -m 644 deploy/mini/backup/koryo-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now koryo-backup.timer
sudo systemctl start koryo-backup.service          # run one now
sudo journalctl -u koryo-backup.service -n 5       # result of the last run
```

A second machine on the tailnet can keep its own copy with `pull-backups.sh`, run by launchd on
a Mac every 6 hours and at login. It never deletes a dump to match the mini, so a wiped mini
doesn't wipe the copy, and it keeps 30 daily and 26 weekly dumps in `~/KoryoBackups`:

```bash
install -m 755 deploy/mini/backup/pull-backups.sh ~/.local/bin/koryo-pull-backups.sh
sed "s#USER_HOME#$HOME#g" deploy/mini/backup/com.koryo.pull-backups.plist > ~/Library/LaunchAgents/com.koryo.pull-backups.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.koryo.pull-backups.plist
tail ~/Library/Logs/koryo-pull-backups.log           # result of each run
```

The script and the agent's paths live outside `~/Desktop` and `~/Documents`, which macOS keeps
background jobs out of.

To restore, stop the app containers and load the dump into the Postgres container. The dump drops
and recreates each database, so this replaces all current data:

```bash
docker compose stop server app umami
gunzip -c ~/koryo-backups/daily/koryo-<stamp>.sql.gz | docker exec -i koryo-postgres psql -U koryo -d postgres
docker compose start server app umami
```

---

## Developing on the code

If you want to work on the frontend or backend directly rather than running them in containers:

### Backend

```bash
cd server
npm install
```

Create `server/.env` (see [`deploy/mini/.env.example`](deploy/mini/.env.example) for the full
list of variables — `DATABASE_URL` / `MASTER_DATABASE_URL` point at any Postgres instance instead
of the Docker one). Then:

```bash
node index.js
```

Run the backend tests (Node's built-in runner, no extra dependencies) with `npm test`.

The integration tests in `server/test/integration` start the real server against throwaway
databases. They need a disposable Postgres and are skipped without one:

```bash
docker run -d --rm --name koryo-test-pg -p 55432:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/postgres npm test
```

Never point `TEST_DATABASE_URL` at a database with real data. CI (`.github/workflows/ci.yml`)
runs the same tests against a Postgres service container, plus the frontend typecheck and build.

For real Slack events while developing, tunnel the backend (e.g. `ngrok http 3001`) and point your
Slack App's **Interactivity Request URL** at the tunnel's `/api/slack/events` (`/slack/events`
also works). The **OAuth Redirect URL** is `<APP_URL>/api/slack/oauth/callback`: the backend
answers it when `/api` is routed to it, and the frontend's route of the same path otherwise.

### Frontend

```bash
cd app
npm install
```

Create `app/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:3001
```

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

---

## Slack app setup

In your app at [api.slack.com/apps](https://api.slack.com/apps), with your public address in place
of `https://your-host`:

- **OAuth & Permissions → Redirect URLs:** `https://your-host/api/slack/oauth/callback`
- **Interactivity & Shortcuts → Request URL:** `https://your-host/api/slack/events`. Slack checks
  that it answers when you save.
- **Manage Distribution → Activate Public Distribution**, to let other companies install it. This
  doesn't list the app in the Slack Marketplace and needs no review by Slack.

## Slack App scopes

| Scope | Purpose |
|---|---|
| `chat:write` | Send survey DMs |
| `users:read` | Import workspace members |
| `users:read.email` | Sync member emails |

Answers arrive as button and modal interactions, so no scope that reads messages is needed.

---

## Database schema (client DB)

| Table | Description |
|---|---|
| `users` | Workspace members — `app_role`, `is_slack_member`, `slack_workspace_id`, `email`, etc. |
| `surveys` | Survey definitions — `title`, `questions` (JSONB), `survey_type` |
| `survey_sends` | One row per send — recipients, message timestamps, deadline |
| `responses` | Per-user answers (`answers` JSONB), `completed` flag |
| `response_comments` | Free-text comments left on individual questions |
| `groups` | User groups, for sending surveys to a subset of the company |
| `custom_fields` | Company-defined extra fields on users |
| `user_preferences` | Per-user key/value settings (e.g. saved column order) |
| `email_survey_tokens` | One-time tokens for email-delivered survey links |

Master DB has a single `workspaces` table: `slack_team_id` (the id used as `workspace_id`
everywhere else), `team_name`, `bot_token` (encrypted), `plan`, `plan_tier`, `stripe_customer_id`.

---

## Alternative deployment: Cloud Run + Vercel + Neon

The backend also runs fine as a standalone Cloud Run service against a managed Postgres (e.g.
[Neon](https://neon.tech)), with the frontend on Vercel:

```bash
cd server
gcloud run deploy koryo-server --source . --region <your-region> --project <your-project>
```

Set the same environment variables `deploy/mini/.env.example` lists as Cloud Run environment
variables/secrets. On Vercel, set `NEXT_PUBLIC_API_URL` to the Cloud Run service URL and deploy the
`app/` directory.

---

## Key design decisions

- **Confidential, not anonymous** — results never say who gave an answer, and scores, comments, AI
  summaries and exports stay hidden until 5 people have answered; the server doesn't send them
  before that. The database does keep the user next to each response (to save half-finished
  surveys, avoid duplicates and remind only who hasn't answered), so whoever runs the server could
  look it up
- **Idempotent webhooks** — Stripe webhook handlers use `ON CONFLICT DO UPDATE` so duplicate
  events are safe to replay
- **Encrypted bot tokens** — Slack OAuth tokens are stored with AES-256-CBC encryption derived
  from `JWT_SECRET`, so there's no separate key to manage
- **Self-signup and Slack-first are the same workspace model** — a company's identity is just its
  `workspace_id`; connecting Slack later is a data migration, not a different code path

---

## License

MIT — see [LICENSE](LICENSE).

# Self-hosting Koryo with Docker Compose

A single-machine deployment: Postgres, a local Ollama model for AI features, the backend API
(Slack bot + REST), and the Next.js frontend, all as containers on one Docker network.

## Prerequisites

- Docker + Docker Compose
- ~6GB free disk space for the Ollama model
- (Optional) A Slack App — only needed if you want Slack DM surveys and Slack-based employee
  import. Without one, Koryo still works fully via email delivery and manual/CSV user import.
- (Optional) [Tailscale](https://tailscale.com) — the easiest way to get a stable HTTPS URL for
  this machine, privately (Tailscale Serve) or publicly (Tailscale Funnel), without opening
  ports on your router or managing TLS certificates yourself.

## Setup

```bash
git clone https://github.com/FernandoPertusa/Koryo.git
cd Koryo/deploy/mini
cp .env.example .env
```

Edit `.env`:
- `POSTGRES_PASSWORD` — anything; Postgres only runs inside this Docker network.
- `JWT_SECRET` — anything long and random (`openssl rand -hex 32`). Also used to derive the
  encryption key for Slack bot tokens at rest, so don't change it after you have real data.
- `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_APP_URL` / `APP_URL` / `ALLOWED_ORIGIN` — the URL(s) this
  deployment will actually be reached at. If you're not using Tailscale, this is
  `http://<this-machine's-IP-or-domain>:<port>`.
- `SLACK_*` — from your Slack App's "Basic Information" and "OAuth & Permissions" pages, if
  you're using Slack. Leave blank to skip Slack entirely.
- `SMTP_*` — any mailbox (Gmail with an app password, your own hosting provider, etc.). Needed
  for password-setup and password-reset emails.
- `STRIPE_*` — billing is hidden by default (no trial banner, no Billing tab). Only needed if you
  add `NEXT_PUBLIC_SHOW_BILLING: "true"` to the `app` service's build args in `docker-compose.yml`
  to re-enable it.

Then:

```bash
docker compose up -d --build
docker exec koryo-ollama ollama pull qwen2.5:7b-instruct
```

The first AI request after the model loads takes ~60-90s (loading into RAM); after that it's a
few seconds per request while the model stays warm.

Open `http://localhost:3000` (or your configured `NEXT_PUBLIC_APP_URL`) and sign up — the first
visitor to `/signup` creates their own company from scratch, no Slack required. A company created
this way can connect a real Slack workspace later from the Users page ("Connect Slack"), which
imports its members and switches survey delivery to Slack DMs for anyone who wants it.

## Exposing it beyond localhost

With Tailscale installed and logged in on this machine:

```bash
sudo tailscale serve --bg --https=9443 3000   # frontend — reachable from your tailnet
sudo tailscale serve --bg --https=10000 3001  # backend — reachable from your tailnet
```

To make either of those reachable from the public internet (e.g. to share a demo link), swap
`serve` for `funnel`:

```bash
sudo tailscale funnel --bg --https=9443 3000
```

Funnel needs to be enabled once for your Tailscale account (see the "Funnel" section of the
Tailscale admin console if the command errors asking for it). Treat a Funnel'd instance as a
public demo, not production: anyone can sign up and create a company.

## Updating

```bash
git pull
docker compose build
docker compose up -d
```

Postgres data and the pulled Ollama model persist across rebuilds (named volumes); only an
explicit `docker compose down -v` removes them.

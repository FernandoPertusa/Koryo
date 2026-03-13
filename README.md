# Koryo — Employee Experience native to Slack

Koryo is a pulse survey tool for small tech teams that works directly inside Slack. No new apps, no context switching — employees receive surveys in their DMs and respond in seconds.

## Live Demo
- **Admin Panel:** https://koryo-blush.vercel.app

## Stack
- **Slack Bot:** Slack Bolt SDK (Node.js)
- **Frontend:** Next.js + Vercel
- **Backend:** Node.js + Express
- **Database:** PostgreSQL (Neon)
- **Tunnel (dev):** ngrok

## Project Structure
```
Koryo/
├── app/          ← Next.js frontend (admin panel)
└── server/       ← Node.js backend (API + Slack bot)
```

## Local Development

### Prerequisites
- Node.js 18+
- ngrok account
- Slack App credentials
- Neon PostgreSQL database

### 1. Clone the repo
```bash
git clone https://github.com/FernandoPertusa/Koryo.git
cd Koryo
```

### 2. Set up the backend
```bash
cd server
npm install
```

Create a `.env` file inside `/server`:
```
SLACK_BOT_TOKEN=xoxb-...
SLACK_SIGNING_SECRET=...
SLACK_CLIENT_ID=...
SLACK_CLIENT_SECRET=...
DATABASE_URL=postgresql://...
PORT=3001
```

Start the server:
```bash
node index.js
```

### 3. Start ngrok
```bash
ngrok http 3001
```

Copy the ngrok URL and update:
- **Slack App → OAuth & Permissions → Redirect URL:** `https://YOUR-NGROK-URL/slack/oauth_redirect`
- **Slack App → Interactivity & Shortcuts → Request URL:** `https://YOUR-NGROK-URL/slack/events`

### 4. Set up the frontend
```bash
cd app
npm install
```

Create a `.env.local` file inside `/app`:
```
NEXT_PUBLIC_API_URL=https://YOUR-NGROK-URL
```

Start the frontend:
```bash
npm run dev
```

Open http://localhost:3000

## Key Features
- ✅ Send pulse surveys via Slack DM
- ✅ Capture responses natively in Slack (no external links)
- ✅ Real-time results dashboard
- ✅ User sync from Slack workspace
- ✅ Confirmation message after completing a survey

## Roadmap
- [ ] Deploy backend to Google Cloud Run
- [ ] Automated survey scheduling (weekly/biweekly)
- [ ] Anonymous response threshold
- [ ] Admin authentication
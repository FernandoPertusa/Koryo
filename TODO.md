# TODO

Pending work and known tech debt. Findings from the December 2026 architecture review are
listed here until a fix lands; each fix PR removes its own lines.

## Security

- 500 responses return internal error messages; CORS defaults to `*`.
- Password reset tokens are stored in plain text.

## Bugs

- The Slack OAuth callback and the Slack events URL 404 when the API is reached under `/api`
  (Tailscale Funnel today, the Cloudflare Tunnel next).
- Saving a comment from Slack fails: `response_comments` has no unique index for its `ON CONFLICT`.
- Slack poll answers are saved as not completed, so results don't show them.
- The users sync reads only the first page of Slack's `users.list`.
- A failed startup leaves a process that never listens; the pools have no error handler.
- Every boot marks all active users as having finished the product tour.

## Performance

- Survey delivery sends one message or email at a time; SMTP doesn't pool connections.
- No indexes on `workspace_id` or the other lookup columns.
- The results and surveys pages fetch every survey's full results to build the timeline and
  last-sent dates.

## Dependencies and infrastructure

- Known advisories: Next 16.1.6 (critical), Express and Slack SDK transitive deps, multer,
  nodemailer (fix needs v10), xlsx (no npm fix; SheetJS publishes fixed builds on its own CDN).
- The server image runs Node 18, which is end of life.
- No healthchecks in `deploy/mini/docker-compose.yml`; no Postgres backups.
- ESLint reports 108 errors (90 are `no-explicit-any`); CI shows lint without blocking on it.

## Architecture

- `server/index.js` is a 3,600-line monolith: split it into route, Slack, job and migration modules.
- Schema changes run as idempotent statements at every boot, with no record of what already ran.
- `users.id` is a single primary key across all tenants.
- `getBotToken` falls back to the `SLACK_BOT_TOKEN` env var when the lookup fails.
- Stripe verify accepts a checkout session without team metadata.
- `polls_creator` can view and delete engagement surveys (product decision).

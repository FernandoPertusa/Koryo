# TODO

Pending work and known tech debt. Findings from the December 2026 architecture review are
listed here until a fix lands; each fix PR removes its own lines.

## Security

- CORS defaults to `*` when `ALLOWED_ORIGIN` is unset (the mini sets it).

## Bugs

- Slack modal submissions don't check the survey deadline (expired messages are deleted, open modals aren't).
- The "Connect Slack" redirect puts the new session token in the URL (`/slack-connected?token=`).
- An installer from an old install who never set a password keeps the placeholder hash of their
  old email if Slack later changes their email; login only refuses the current address.
- Any end user who runs the public "Add to Slack" install again is promoted to `hr_admin` and
  emailed a setup link (when their Slack workspace lets members install apps).
- Area scores on Results can still differ by a tenth: the breakdown rounds with `toFixed` and the
  insights with `Math.round`, so an average of exactly 7.35 shows as 7.3 in one and 7.4 in the other.
- The AI summary's headline can say an area "dips" because its score is low even when it went up
  since the last survey (3 of 7 runs on the same sample survey). The figures next to it are right.

## Performance

- The results page fetches every answered survey's full results to draw the timeline; a
  server-side timeline endpoint (averages per survey and category) would send a few numbers instead.
- Sending to a very large audience still happens inside the HTTP request; past a few hundred
  emails it can outlast a proxy's timeout (Cloudflare: 100 s). A background job would fix that.

## Dependencies and infrastructure

- `xlsx` comes from SheetJS's CDN, so npm and Dependabot won't report new versions: check
  https://cdn.sheetjs.com now and then.
- Off-site Postgres backups are the copy pulled to Fer's Mac: everything is in one house. A cloud
  copy (encrypted) would cover fire or theft.
- A failed backup only shows in `journalctl -u koryo-backup.service` on the mini or in
  `~/Library/Logs/koryo-pull-backups.log` on the Mac; nothing alerts.
- ESLint reports 125 errors, 86 of them `no-explicit-any`; Next 16.5.1 added stricter React rules.
  CI shows lint without blocking on it.

## Architecture

- `server/index.js` is a 3,600-line monolith: split it into route, Slack, job and migration modules.
- Schema changes still run as idempotent statements at every boot; only one-time data fixes are
  recorded (`schema_migrations`). A migration tool would make changes reviewable and ordered.
- `users.id` is a single primary key across all tenants.
- `getBotToken` falls back to the `SLACK_BOT_TOKEN` env var when the lookup fails.
- Stripe verify accepts a checkout session without team metadata.
- `polls_creator` can view and delete engagement surveys (product decision).

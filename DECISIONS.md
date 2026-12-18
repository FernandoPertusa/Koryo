# Decisions

Short log of decisions and why. Newest first.

## 2026-12-18 — Emails go through a sending service, with SMTP_FROM as the sender

The mailbox host behind the demo's emails stopped answering for days, and with it password resets
and email surveys. A sending service built for app emails is more reliable than a shared hosting
mailbox, but logs in with a fixed user, not an address, so the sender is now `SMTP_FROM`. It
falls back to `SMTP_USER`, so existing setups with a plain mailbox keep working unchanged.

## 2026-12-16 — Sample data is added on request and has no users

Results stay empty until 5 people answer, so someone trying Koryo alone never saw them. An HR admin
can add two made-up surveys to their own company. Why on request: nobody should find invented
figures they didn't ask for. The people are only names on the answers, not users, so nothing can be
sent to them. Sample surveys are labelled, can't be sent, and are never compared with real ones.

## 2026-12-16 — A privacy page that describes the software, with the operator's own contact

`/privacy` says what every Koryo instance stores, who sees it and how long backups keep it. The
contact address is `NEXT_PUBLIC_CONTACT_EMAIL`, not hardcoded, because each copy has its own
operator. Emails now link to the instance that sent them.

## 2026-12-16 — Results need 5 responses, and we say "confidential", not "anonymous"

Below 5 completed responses the server only sends the participation figures: no answers, comments,
insights, AI summary or comparison with that survey. It applies to polls too. Why fixed instead of
a setting: employees read the number before they answer, and an admin who could lower it would
break that promise. What it doesn't stop: an admin comparing results before
and after one more answer arrives or one person is deleted, or filling a survey with made-up people. The texts no longer say "anonymous" because the
database keeps who gave each response.

## 2026-12-14 — Own visits are left out of analytics by IP

`UMAMI_IGNORE_IP` (Umami's `IGNORE_IP`) lists addresses whose visits are not recorded. Why by IP and
not a flag in the browser: a device on the tailnet always arrives with the same Tailscale IP, so one
setting covers every browser on it. With Tailscale off, the device counts as any other visitor.

## 2026-12-13 — The page finishes "Connect Slack", not Slack's redirect

Slack's redirect only carries a code, so it cannot say who is asking. It now leads to the page, which
finishes the connection with the admin's own session, and the server checks it is the admin who
started it. Sessions no longer travel in an address. A fresh "Add to Slack" install works as before.

## 2026-12-12 — Answers from survey links are checked on the server

Submitting needs a valid answer to every question, as the form already asked; otherwise it is refused
and the link keeps working. Half-finished saves keep the valid answers and drop the rest. Why: the
links are public, and one unusable row was enough to stop Results from opening that survey.

## 2026-12-12 — The overall score is the average of every answer

The big number on Results averaged the categories instead, so a category with one question weighed
as much as one with ten. The page now has a single function for it (`app/app/lib/scores.ts`), with
the server's rounding. Why this rule: the list, the timeline, the PDF and the insights already used it.

## 2026-12-12 — README screenshots come from a throwaway copy

They show a made-up company in a temporary local copy, not the demo. Why: the demo stays empty and
no real name or answer gets published. The AI summary in them was written by the demo's own model,
and the Slack form is Koryo's own blocks shown in Slack's Block Kit Builder.

## 2026-12-12 — Errors, password links and Excel files on a public instance

- A 500 answers with one generic message and the real error goes to the log, with its route. Errors
  the admin can act on (Slack refusing a sync, an unreadable file) keep their own message.
- Password links are stored as a SHA-256 of the emailed code. A plain hash is enough because the
  code is 32 random bytes. Why: the database is now copied to two more places every night.
- `APP_URL` has no hosted default any more. The old defaults were vercel.app names nobody here
  controls, and these emails carry codes that sign people in.
- `xlsx` is installed from SheetJS's own CDN, pinned by the lockfile's hash. Why: they stopped
  publishing to npm, and the last version there has known holes when reading crafted files.

## 2026-12-12 — Public address: Koryo as its own Tailscale machine

The demo is published at `https://koryo.tail2b4d3d.ts.net` by a Tailscale container with Funnel,
instead of a port on the host's own Tailscale name. Why: the domain at axon-apps.com depends on
someone else, and the host's name belongs to another project. It is free and leaves the host's
Tailscale alone. Both this and the Cloudflare Tunnel go through `koryo-edge`, so moving to a domain
later only changes the address in `.env` and in the Slack app.

## 2026-12-12 — Analytics on the same address, without survey pages

Umami's tracker is served under `/stats` on Koryo's address. It used to load from a private
Tailscale address, so only devices on the tailnet were counted. The dashboard stays private. Survey
pages are never recorded, because their address is the recipient's personal code and answers are
promised to be anonymous; other pages keep only `utm_*` parameters.

## 2026-12-11 — Nightly pg_dumpall from a systemd timer

Backups are a `pg_dumpall` of the Postgres container, run by a systemd timer on the host. Each
dump is kept only if gzip can read it and it is complete. Retention is 14 daily and 8 weekly
dumps, mirrored to the Windows disk. Why: the data is small (a few MB), so a logical dump is
simpler than WAL archiving and restores into any Postgres 17. A host timer keeps working when the
compose stack is rebuilt, and `Persistent=true` catches up after the mini was off. The copy outside the mini is pulled by Fer's
Mac over Tailscale (launchd, every 6 hours), with no new dependency or account. It never deletes
to mirror the mini, so a wiped or compromised mini can't erase it.

## 2026-12-11 — One-time data fixes recorded in schema_migrations

Startup still creates tables, columns and indexes with idempotent statements, but data fixes
that must run once (like marking pre-tour users as having seen the tour) are claimed by name in
`schema_migrations` inside the same transaction. Why: the tour backfill ran at every boot and
took the tour away from everyone who joined since the last restart. A failed startup now exits
with code 1 so Docker restarts it, instead of leaving a process that never listens.

## 2026-12-11 — Super admins by user id; sessions checked against the database

Super admins are listed by user id in `SUPER_ADMIN_USER_IDS` and their sessions carry that id,
also after switching into another company's account. Why: they were recognised by email, and
anyone could self-sign-up with that email. Every authenticated request now loads the user's row
(one primary-key lookup), so role changes and removals apply at once instead of after the 7-day
token expires.

## 2026-12-11 — Integration tests against throwaway databases

The integration tests start the real `server/index.js` as a child process against a fresh pair
of databases on a disposable Postgres (a CI service container, or a temporary local container),
then call it over HTTP. Why: the server is one large module whose startup also migrates the
schema, so black-box tests cover it without a refactor and without new dependencies. They are
skipped when `TEST_DATABASE_URL` is unset, so `npm test` still works without Postgres.

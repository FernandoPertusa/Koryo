# Decisions

Short log of decisions and why. Newest first.

## 2026-12-11 — Integration tests against throwaway databases

The integration tests start the real `server/index.js` as a child process against a fresh pair
of databases on a disposable Postgres (a CI service container, or a temporary local container),
then call it over HTTP. Why: the server is one large module whose startup also migrates the
schema, so black-box tests cover it without a refactor and without new dependencies. They are
skipped when `TEST_DATABASE_URL` is unset, so `npm test` still works without Postgres.

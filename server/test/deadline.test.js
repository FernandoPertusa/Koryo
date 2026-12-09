const test = require('node:test');
const assert = require('node:assert/strict');
const { validTimeZone, formatDeadline } = require('../deadline');

test('validTimeZone accepts IANA names and rejects anything else', () => {
  assert.equal(validTimeZone('Europe/Madrid'), 'Europe/Madrid');
  assert.equal(validTimeZone('UTC'), 'UTC');
  assert.equal(validTimeZone('Not/AZone'), null);
  assert.equal(validTimeZone(''), null);
  assert.equal(validTimeZone(undefined), null);
  assert.equal(validTimeZone(42), null);
  assert.equal(validTimeZone('x'.repeat(65)), null);
});

test('formatDeadline shows the time in the given zone and names it', () => {
  // 16:00 UTC is 17:00 in Madrid in winter and 18:00 in summer
  assert.equal(formatDeadline('2026-12-10T16:00:00.000Z', 'Europe/Madrid'), '10 Dec 2026, 17:00 CET');
  assert.equal(formatDeadline('2026-07-10T16:00:00.000Z', 'Europe/Madrid'), '10 Jul 2026, 18:00 CEST');
});

test('formatDeadline falls back to UTC when the zone is missing or unknown', () => {
  assert.equal(formatDeadline('2026-12-10T16:00:00.000Z'), '10 Dec 2026, 16:00 UTC');
  assert.equal(formatDeadline('2026-12-10T16:00:00.000Z', 'Not/AZone'), '10 Dec 2026, 16:00 UTC');
});

test('formatDeadline accepts Date objects as returned by pg', () => {
  assert.match(formatDeadline(new Date('2026-12-10T16:00:00.000Z'), 'America/New_York'), /^10 Dec 2026, 11:00 /);
});

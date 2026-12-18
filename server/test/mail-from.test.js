'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mailFrom } = require('../mail-from');

test('uses SMTP_FROM when set, so login and sender can differ', () => {
  assert.equal(mailFrom({ SMTP_FROM: 'info@axon-apps.com', SMTP_USER: 'resend' }), '"Koryo" <info@axon-apps.com>');
});

test('falls back to SMTP_USER for a plain mailbox', () => {
  assert.equal(mailFrom({ SMTP_USER: 'me@example.com' }), '"Koryo" <me@example.com>');
  assert.equal(mailFrom({ SMTP_FROM: '  ', SMTP_USER: 'me@example.com' }), '"Koryo" <me@example.com>');
});

test('trims stray spaces from the configured address', () => {
  assert.equal(mailFrom({ SMTP_FROM: ' info@axon-apps.com ' }), '"Koryo" <info@axon-apps.com>');
});

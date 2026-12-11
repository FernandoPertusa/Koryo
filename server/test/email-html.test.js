'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { escapeHtml } = require('../email-html');

test('escapes markup so names and titles render as text', () => {
  assert.equal(escapeHtml('<a href="https://evil.test">Click</a>'), '&lt;a href=&quot;https://evil.test&quot;&gt;Click&lt;/a&gt;');
  assert.equal(escapeHtml("Tom & Jerry's"), 'Tom &amp; Jerry&#39;s');
});

test('turns missing values into an empty string', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');
});

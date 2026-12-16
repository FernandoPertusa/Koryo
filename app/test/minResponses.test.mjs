import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MIN_RESPONSES } from '../app/lib/minResponses.ts';

it('tells people the same minimum the server enforces', () => {
  assert.equal(MIN_RESPONSES, createRequire(import.meta.url)('../../server/insights.js').MIN_RESPONSES);
});

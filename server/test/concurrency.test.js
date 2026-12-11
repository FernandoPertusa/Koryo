'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mapWithConcurrency } = require('../concurrency');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('keeps at most `limit` calls in flight and returns results in order', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const results = await mapWithConcurrency([30, 5, 20, 1, 10, 15, 2], 3, async (ms, i) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await sleep(ms);
    inFlight--;
    return i * 10;
  });
  assert.deepEqual(results, [0, 10, 20, 30, 40, 50, 60]);
  assert.equal(maxInFlight, 3);
});

test('handles empty input and limits above the item count', async () => {
  assert.deepEqual(await mapWithConcurrency([], 5, async x => x), []);
  assert.deepEqual(await mapWithConcurrency([1, 2], 10, async x => x * 2), [2, 4]);
});

test('rejects when a call throws, so callers catch per item when they want to keep going', async () => {
  await assert.rejects(mapWithConcurrency([1, 2, 3], 2, async x => {
    if (x === 2) throw new Error('boom');
    return x;
  }), /boom/);
});

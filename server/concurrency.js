'use strict';

// Calls `fn` for every item with at most `limit` calls in flight, and resolves with the results
// in the items' order. Used for sending to many people at once without flooding Slack or SMTP.
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

module.exports = { mapWithConcurrency };

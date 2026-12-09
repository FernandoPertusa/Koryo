const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CATEGORY_LIST, SUB_TO_CATEGORY, normalizeClassification, createArrayItemExtractor, readOllamaStream,
} = require('../ai-helpers');

test('CATEGORY_LIST lists every category with its subcategories', () => {
  assert.match(CATEGORY_LIST, /^- Engagement: Engagement, Belief, Loyalty,/);
  assert.match(CATEGORY_LIST, /\n- Transformation & Change: Transformation and Change, .*Individual Input$/);
  assert.equal(SUB_TO_CATEGORY['Workload'], 'Engagement');
  assert.equal(SUB_TO_CATEGORY['Balance'], 'Health & Wellbeing');
});

test('normalizeClassification trusts the subcategory and drops unknown names', () => {
  assert.deepEqual(normalizeClassification('Engagement', 'Balance'), { category: 'Health & Wellbeing', subcategory: 'Balance' });
  assert.deepEqual(normalizeClassification('Engagement', 'Workload'), { category: 'Engagement', subcategory: 'Workload' });
  assert.deepEqual(normalizeClassification('Engagement', 'Made up'), { category: 'Engagement', subcategory: '' });
  assert.deepEqual(normalizeClassification('Nope', 'Made up'), { category: '', subcategory: '' });
});

test('createArrayItemExtractor returns each array item as soon as it closes', () => {
  const feed = createArrayItemExtractor();
  const json = '{"questions": [{"text": "How {often} do you \\"rest\\"?", "sub": "Balance"}, {"text": "B]", "sub": "Team"}]}';
  const seen = [];
  // feed one character at a time, like a token stream
  for (const ch of json) {
    for (const item of feed(ch)) seen.push(item);
    if (ch === '}' && seen.length === 1) assert.equal(seen[0].text, 'How {often} do you "rest"?');
  }
  assert.deepEqual(seen, [
    { text: 'How {often} do you "rest"?', sub: 'Balance' },
    { text: 'B]', sub: 'Team' },
  ]);
});

test('createArrayItemExtractor ignores objects that are not array items', () => {
  const feed = createArrayItemExtractor();
  assert.deepEqual(feed('{"a": {"b": 1}, "c": [1, 2]}'), []);
});

test('readOllamaStream joins the pieces, even when lines are split across chunks', async () => {
  const lines = ['{"response":"• Lo","done":false}\n{"respo', 'nse":"w workload","done":false}\n', '{"response":"","done":true}'];
  async function* body() { for (const l of lines) yield Buffer.from(l); }
  const pieces = [];
  const full = await readOllamaStream(body(), p => pieces.push(p));
  assert.deepEqual(pieces, ['• Lo', 'w workload']);
  assert.equal(full, '• Low workload');
});

test('readOllamaStream also reads a single non-streamed JSON reply (AI gateway)', async () => {
  async function* body() { yield Buffer.from('{"response":"whole answer"}'); }
  assert.equal(await readOllamaStream(body(), () => {}), 'whole answer');
});

test('readOllamaStream throws on an error line', async () => {
  async function* body() { yield Buffer.from('{"error":"model not found"}\n'); }
  await assert.rejects(readOllamaStream(body(), () => {}), /model not found/);
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resultsPdf } from '../app/lib/resultsPdf.ts';

const report = ({ title = 'Pulse', category = 'Wellbeing', area = 'Workload', question = 'My workload is manageable.', comment = 'Busy month' } = {}) =>
  resultsPdf({
    title, sentDate: '08 Dec 2026', today: '13 Dec 2026', overall: 7.4, responded: 5, sentTo: 6, responseRate: 83,
    categories: [{ name: category, score: 4.8, areas: [{ name: area, questions: [{ text: question, score: 4.8, comments: [comment] }] }] }],
  });

describe('resultsPdf', () => {
  it('shows every text as written instead of running it', () => {
    const attack = `<img src=x onerror="alert('x')">`;
    for (const field of ['title', 'category', 'area', 'question', 'comment']) {
      const page = report({ [field]: attack });
      assert.ok(!page.includes('<img'), field);
      assert.ok(page.includes('&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;'), field);
    }
  });

  it('does not trust data shaped like its own markup', () => {
    // The API stores questions as JSON, so a text can arrive as an object, a list or null
    const attack = '<img src=x onerror=alert(1)>';
    for (const question of [{ markup: attack }, [{ markup: attack }], [attack]]) {
      assert.ok(!report({ question }).includes('<img'), JSON.stringify(question));
    }
    assert.doesNotThrow(() => report({ question: null }));
  });

  it('keeps an ampersand or an already escaped text as the person wrote it', () => {
    assert.ok(report({ comment: 'R&D &lt;3' }).includes('R&amp;D &amp;lt;3'));
  });

  it('builds the tables and the scores as real markup', () => {
    const page = report();
    assert.ok(!page.includes('&lt;'));
    assert.match(page, /<h1[^>]*>Pulse<\/h1>/);
    assert.match(page, />7\.4<\/div>/);
    assert.match(page, /<td[^>]*>My workload is manageable\.<div[^>]*>💬 "Busy month"<\/div><\/td>/);
    assert.match(page, /5 \/ 6 responded/);
  });
});

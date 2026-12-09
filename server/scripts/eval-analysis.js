// Compares the old AI analysis prompt with the insights-based one on the synthetic scenarios
// in test/fixtures, against a running Ollama. Prints each output and its timings.
//
//   OLLAMA_URL=http://localhost:11434/api/generate node scripts/eval-analysis.js [scenario] [--old]

const { readOllamaStream, createArrayItemExtractor } = require('../ai-helpers');
const { computeInsights } = require('../insights');
const { buildAnalysisPrompt, analysisSchema, extractHeadline, finalizeSummary } = require('../analysis-prompt');
const { scenarios } = require('../test/fixtures/analysis-scenarios');

const AI_URL = process.env.OLLAMA_URL || 'http://localhost:11434/api/generate';
const AI_MODEL = process.env.OLLAMA_MODEL || 'qwen2.5:7b-instruct';

async function generate(prompt, { format, maxTokens, onText }) {
  const resp = await fetch(AI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: AI_MODEL, prompt, stream: true, keep_alive: '30m',
      ...(format ? { format } : {}),
      options: { temperature: 0.3, num_predict: maxTokens },
    }),
  });
  if (!resp.ok) throw new Error(`Ollama ${resp.status}: ${await resp.text()}`);
  return readOllamaStream(resp.body, onText);
}

// The prompt /api/analyze used before insights.js: category averages + 3 lowest questions
function oldPrompt(s) {
  const cats = {};
  const qs = s.questions.map((q, i) => {
    const scores = s.responses.map(r => Number(r.answers[`answer_${i}`])).filter(n => n > 0);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    (cats[q.category] ||= []).push(...scores);
    return { text: q.text, score: avg.toFixed(1) };
  }).sort((a, b) => a.score - b.score);
  const responseRate = Math.round((s.responses.length / s.sentTo) * 100);
  return `You are an HR analyst. Analyze this employee survey and give exactly 3 short bullet points (max 20 words each) in English. Be direct and actionable.

Survey: "${s.title}"
Response rate: ${responseRate}% (${s.responses.length} of ${s.sentTo} people responded)

Scores by category (out of 10):
${Object.entries(cats).map(([cat, sc]) => `- ${cat}: ${(sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(1)}`).join('\n')}

Lowest scoring questions:
${qs.slice(0, 3).map(q => `- ${q.text}: ${q.score}/10`).join('\n')}

Respond with exactly 3 bullet points starting with •`;
}

async function run(s, withOld) {
  console.log(`\n=== ${s.name} ===`);
  if (withOld) {
    const t0 = Date.now();
    const text = await generate(oldPrompt(s), { maxTokens: 300, onText: () => {} });
    console.log(`--- old (${((Date.now() - t0) / 1000).toFixed(1)}s)\n${text.trim()}`);
  }
  const insights = computeInsights({ questions: s.questions, responses: s.responses, comments: s.comments, sentTo: s.sentTo, previous: s.previous });
  const prompt = buildAnalysisPrompt(s.title, insights);
  const t0 = Date.now();
  const marks = {};
  let soFar = '';
  const extract = createArrayItemExtractor();
  const text = await generate(prompt, {
    format: analysisSchema(insights),
    maxTokens: 450,
    onText: piece => {
      if (!marks.first) marks.first = Date.now() - t0;
      soFar += piece;
      if (!marks.headline && extractHeadline(soFar) !== null) marks.headline = Date.now() - t0;
      for (const item of extract(piece)) if (item.area && !marks.focus1) marks.focus1 = Date.now() - t0;
    },
  });
  const total = Date.now() - t0;
  const secs = ms => (ms ? `${(ms / 1000).toFixed(1)}s` : '-');
  console.log(`--- new (prompt ~${Math.round(prompt.length / 4)} tokens; first token ${secs(marks.first)}, headline ${secs(marks.headline)}, first focus ${secs(marks.focus1)}, done ${secs(total)})`);
  const summary = finalizeSummary(text);
  console.log(JSON.stringify(summary, null, 2));
  // The UI shows the computed numbers, so any digit the model wrote is a possible invention
  const texts = [summary.headline, ...summary.focus.flatMap(f => [f.why, f.action]), summary.strength?.why || ''];
  const withDigits = texts.filter(t => /\d/.test(t));
  console.log(withDigits.length ? `!! numbers written by the model: ${JSON.stringify(withDigits)}` : 'ok: no numbers written by the model');
}

(async () => {
  const only = process.argv.slice(2).find(a => !a.startsWith('--'));
  const withOld = process.argv.includes('--old');
  for (const s of scenarios().filter(x => !only || x.name === only)) await run(s, withOld);
})().catch(e => { console.error(e); process.exit(1); });

// A survey's overall score: the average of every 1-10 answer, rounded like server/insights.js.
// The list, the timeline, the big number and the PDF all use this one, so they always agree.
export function overallScore(responses: { answers: Record<string, unknown> }[]): number | null {
  const scores = responses
    .flatMap(r => Object.entries(r.answers))
    .filter(([key]) => key.startsWith('answer_'))
    .map(([, value]) => Number(value))
    .filter(score => score >= 1 && score <= 10);
  if (!scores.length) return null;
  const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return Math.round(average * 10) / 10;
}

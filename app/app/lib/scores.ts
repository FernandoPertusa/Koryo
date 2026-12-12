type Question = { type?: string } | null;
type Response = { answers: Record<string, unknown> | null };

/** One decimal, rounded like server/insights.js. toFixed alone turns 7.35 into 7.3. */
export const roundScore = (score: number) => Math.round(score * 10) / 10;

// A survey's overall score: the average of every 1-10 answer, with the same rules as
// server/insights.js. The list, the timeline, the big number and the PDF all use this one,
// so they always agree.
export function overallScore(questions: Question[], responses: Response[]): number | null {
  const scores = questions.flatMap((question, index) =>
    !question || question.type === 'predefined' // multiple choice, not a 1-10 score
      ? []
      : responses
          .map(r => Number(r.answers?.[`answer_${index}`]))
          .filter(score => score >= 1 && score <= 10)
  );
  if (!scores.length) return null;
  return roundScore(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

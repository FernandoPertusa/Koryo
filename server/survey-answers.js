// Survey links are public, so whatever arrives through one is checked here before it is stored.
// Same rules as the form (app/app/survey/[token]/page.tsx): every score is 1-10, a multiple-choice
// poll takes one of its options, any other poll question takes text, and comments are optional.

const isText = value => typeof value === 'string' && value !== '';

// Text without what a jsonb column refuses (NUL and broken emoji halves), or null if nothing is left
const cleanText = value => (isText(value) && value.replaceAll('\0', '').toWellFormed()) || null;

function cleanAnswer(survey, question, value) {
  if (survey.survey_type !== 'polls') {
    const score = typeof value === 'number' ? String(value) : value;
    return isText(score) && /^([1-9]|10)$/.test(score) ? score : null;
  }
  if (question?.type === 'predefined' && question.options?.length > 0) {
    return question.options.includes(value) ? value : null;
  }
  return cleanText(value);
}

/** Only the valid answers and comments for this survey, or null if `answers` is not an object. */
function cleanAnswers(survey, answers) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return null;
  const clean = {};
  (survey.questions || []).forEach((question, i) => {
    const answer = cleanAnswer(survey, question, answers[`answer_${i}`]);
    if (answer !== null) clean[`answer_${i}`] = answer;
    const comment = cleanText(answers[`comment_${i}`]);
    if (comment !== null) clean[`comment_${i}`] = comment;
  });
  return clean;
}

/** How many questions have no answer in a set returned by cleanAnswers. */
function missingAnswers(survey, clean) {
  return (survey.questions || []).filter((_, i) => !(`answer_${i}` in clean)).length;
}

module.exports = { cleanAnswers, missingAnswers };

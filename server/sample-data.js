// Two made-up surveys with answers, so someone trying Koryo alone can see what Results looks like.
// The people only exist as names on those answers: they have no user, so nothing can be sent to them.
'use strict';

// `before` and `now` are the average scores of each survey; `pull` is how strongly the answers
// follow the person's overall mood, which is what makes an area matter for engagement
const QUESTIONS = [
  { text: 'How likely is it that you would recommend this company as a place to work?', category: 'Engagement', sub: 'Engagement', before: 7.9, now: 7.3, pull: 1.2 },
  { text: 'My workload is manageable.', category: 'Engagement', sub: 'Workload', before: 6.9, now: 5.2, pull: 1.1 },
  { text: "I know the company will recognize me for the impact I've made.", category: 'Engagement', sub: 'Recognition', before: 5.8, now: 6.4, pull: 0.9 },
  { text: 'My manager cares about my well-being.', category: 'Engagement', sub: 'Caring', before: 8.0, now: 8.1, pull: 0.6 },
  { text: "I feel that I'm growing professionally.", category: 'Engagement', sub: 'Growth', before: 6.8, now: 6.9, pull: 0.8 },
  { text: 'In my team, people help each other to get the job done.', category: 'Engagement', sub: 'Peer Relationships', before: 8.6, now: 8.7, pull: 0.4 },
  { text: 'I am satisfied with the balance between my private and work life.', category: 'Health & Wellbeing', sub: 'Balance', before: 7.2, now: 6.1, pull: 0.9 },
  { text: 'I feel a sense of belonging here.', category: 'Diversity & Inclusion', sub: 'Belonging', before: 7.7, now: 7.8, pull: 0.6 },
];
const COMMENTS = [
  { person: 2, question: 1, text: 'Two people left in spring and their work was split between us.' },
  { person: 5, question: 1, text: 'Most weeks I finish on Saturday.' },
  { person: 8, question: 1, text: 'Fine for now, but the next release worries me.' },
  { person: 3, question: 2, text: 'The monthly shout-outs are a nice change.' },
  { person: 7, question: 4, text: 'I would like a budget for courses.' },
  { person: 0, question: 5, text: 'Best team I have worked with.' },
  { person: 10, question: 6, text: 'Late calls twice a week make evenings hard.' },
];
const MOODS = [1.9, 0.4, -1.6, 0.9, -0.5, -2.1, 1.3, 0.1, -0.9, 1.6, -1.2, 0.5];
const PEOPLE = 14; // two of them never answered

const personName = i => `Sample person ${i + 1}`;

function answersFor(person, when) {
  const answers = {};
  QUESTIONS.forEach((q, i) => {
    const wobble = ((person * 5 + i * 7) % 5 - 2) * 0.35;
    answers[`answer_${i}`] = String(Math.max(1, Math.min(10, Math.round(q[when] + MOODS[person] * q.pull + wobble))));
  });
  if (when === 'now') COMMENTS.filter(c => c.person === person).forEach(c => { answers[`comment_${c.question}`] = c.text; });
  return answers;
}

function sampleSurveys() {
  const questions = QUESTIONS.map(({ text, category, sub }) => ({ text, category, sub }));
  const recipients = Array.from({ length: PEOPLE }, (_, i) => personName(i));
  const responses = when => MOODS.map((_, i) => ({ userId: personName(i), answers: answersFor(i, when) }));
  return [
    { title: 'Sample: last quarter’s pulse', daysAgo: 95, questions, recipients, responses: responses('before') },
    { title: 'Sample: this quarter’s pulse', daysAgo: 5, questions, recipients, responses: responses('now') },
  ];
}

module.exports = { sampleSurveys };

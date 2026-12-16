import type { Metadata } from 'next';
import Link from 'next/link';
import { CONTACT_EMAIL } from '../lib/contact';

export const metadata: Metadata = { title: 'Privacy · Koryo' };

const SECTIONS: { title: string; points: string[] }[] = [
  {
    title: 'What is stored',
    points: [
      'Your name and email, and your password as a hash. If your company connects Slack, also your Slack user id.',
      'What your company adds about you: job title, start date, groups and any other field it creates.',
      'Surveys, who they were sent to, and the scores and comments people give.',
      'Server logs, which include IP addresses and some email addresses.',
    ],
  },
  {
    title: 'Who can see survey answers',
    points: [
      'Your company’s HR admins and survey creators see scores and comments without names, and only once 5 people have answered. They can also see how many people answered.',
      'The database keeps which user gave each response. Koryo needs it to save half-finished surveys, avoid duplicates and remind only people who haven’t answered. Koryo never shows it, but whoever runs this server could look it up.',
      'A comment can give you away by what it says. Leave out details you don’t want linked to you.',
    ],
  },
  {
    title: 'Where it goes',
    points: [
      'AI summaries and suggestions are written by an open model on the operator’s own server. Answers are not sent to an outside AI company.',
      'Emails go through an email provider, and Slack messages and forms go through Slack if your company connects it.',
      'Visits may be counted with self-hosted, cookie-free analytics: page, referring site, device type and approximate location. Survey pages are never counted.',
    ],
  },
  {
    title: 'How long it is kept',
    points: [
      'Until it is deleted. An HR admin can delete people and surveys, with their answers. Whoever runs this server can delete a whole company, and people who already left its Slack.',
      'Backups and logs keep deleted data until they are replaced by newer ones. With Koryo’s standard setup, backups last about 6 months.',
    ],
  },
];

export default function PrivacyPage() {
  return (
    <main style={{ minHeight: '100vh', background: '#F9FAFB', padding: '48px 20px', color: '#374151', lineHeight: 1.65, fontSize: '0.92rem' }}>
      <div style={{ maxWidth: '640px', margin: '0 auto' }}>
        <Link href="/login" style={{ color: '#4F46E5', fontWeight: 700, textDecoration: 'none' }}>koryo</Link>
        <h1 style={{ fontSize: '1.6rem', fontWeight: 700, color: '#111827', margin: '20px 0 8px' }}>Privacy</h1>
        <p style={{ margin: 0 }}>
          Koryo is open source, and each copy is run by whoever installed it. If you are only trying it out,
          make up the company and the people, and don’t enter real employee data.
        </p>
        {SECTIONS.map(section => (
          <section key={section.title}>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600, color: '#111827', margin: '28px 0 8px' }}>{section.title}</h2>
            <ul style={{ margin: 0, paddingLeft: '20px', listStyle: 'disc' }}>
              {section.points.map(point => <li key={point} style={{ marginBottom: '6px' }}>{point}</li>)}
            </ul>
          </section>
        ))}
        <h2 style={{ fontSize: '1.05rem', fontWeight: 600, color: '#111827', margin: '28px 0 8px' }}>See or delete your data</h2>
        <p style={{ margin: 0 }}>
          If a company sent you a survey, ask its HR team first.{' '}
          {CONTACT_EMAIL
            ? <>For anything else, or to delete a company you created, write to <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: '#4F46E5' }}>{CONTACT_EMAIL}</a>.</>
            : 'For anything else, contact whoever runs this server.'}
        </p>
      </div>
    </main>
  );
}

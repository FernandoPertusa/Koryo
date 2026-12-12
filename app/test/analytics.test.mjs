import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scrubAnalyticsEvent } from '../app/lib/analytics.ts';

const scrub = payload => scrubAnalyticsEvent('event', payload);

describe('scrubAnalyticsEvent', () => {
  it('drops survey answer pages', () => {
    assert.equal(scrub({ url: 'https://koryo.test/survey/3f1c-personal-code' }), null);
    assert.equal(scrub({ url: '/survey/3f1c-personal-code?x=1' }), null);
    assert.equal(scrub({ url: '/survey' }), null);
  });

  it('keeps the dashboard pages, including /surveys', () => {
    assert.deepEqual(scrub({ url: 'https://koryo.test/surveys', title: 'Koryo' }), {
      url: 'https://koryo.test/surveys', title: 'Koryo',
    });
  });

  it('strips tokens and anything else in the query except campaign tags', () => {
    assert.equal(scrub({ url: 'https://koryo.test/reset-password?token=secret' }).url, 'https://koryo.test/reset-password');
    assert.equal(scrub({ url: '/slack-connected?token=eyJ.a.b&team=Acme#x' }).url, '/slack-connected');
    assert.equal(scrub({ url: '/login?utm_source=linkedin&workspace=T1' }).url, '/login?utm_source=linkedin');
  });

  it('applies the same rules to the referrer', () => {
    assert.equal(scrub({ url: '/login', referrer: '/survey/3f1c' }).referrer, '');
    assert.equal(scrub({ url: '/login', referrer: '/reset-password?token=secret' }).referrer, '/reset-password');
    assert.equal(scrub({ url: '/login', referrer: 'https://www.linkedin.com/' }).referrer, 'https://www.linkedin.com/');
  });

  it('drops events whose address cannot be read', () => {
    assert.equal(scrub({ url: 'http://[' }), null);
  });
});

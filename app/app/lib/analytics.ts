// What Umami may record. Survey links carry a personal single-use code and answers are promised to
// be shown without names, so those pages are never sent. Other query strings can hold session or password
// reset tokens, so only campaign tags (utm_*) survive.

type UmamiPayload = { url?: string; referrer?: string; [key: string]: unknown };

const BASE = 'https://relative.invalid';

/** The URL without private parts, or null if the page must not be recorded at all. */
function scrubUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (/^\/survey(\/|$)/.test(url.pathname)) return null;
  for (const key of [...url.searchParams.keys()]) {
    if (!key.startsWith('utm_')) url.searchParams.delete(key);
  }
  url.hash = '';
  return url.origin === BASE ? url.pathname + url.search : url.toString();
}

/** Umami's `data-before-send` hook: returns the event to send, or null to drop it. */
export function scrubAnalyticsEvent(_type: string, payload: UmamiPayload): UmamiPayload | null {
  const url = scrubUrl(payload.url || '/');
  if (url === null) return null;
  return {
    ...payload,
    url,
    ...(payload.referrer ? { referrer: scrubUrl(payload.referrer) ?? '' } : {}),
  };
}

'use client';

import Script from 'next/script';
import { scrubAnalyticsEvent } from '../lib/analytics';

const scriptUrl = process.env.NEXT_PUBLIC_UMAMI_SCRIPT_URL;
const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID;

// Umami looks the hook up by name on window. It has to exist before the script runs, which this
// guarantees: <Script> only loads it after this module has been evaluated and hydrated.
if (typeof window !== 'undefined') {
  Object.assign(window, { koryoBeforeSend: scrubAnalyticsEvent });
}

export default function Analytics() {
  if (!scriptUrl || !websiteId) return null;
  return (
    <Script
      src={scriptUrl}
      data-website-id={websiteId}
      data-before-send="koryoBeforeSend"
    />
  );
}

// Helpers for showing survey deadlines to people in the admin's time zone.

// The IANA time zone the client sent (e.g. "Europe/Madrid"), or null when missing or unknown.
function validTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

// Deadline as text, in the given time zone (UTC when unknown), always naming the zone.
function formatDeadline(deadline, timeZone) {
  return new Date(deadline).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    timeZone: validTimeZone(timeZone) || 'UTC', timeZoneName: 'short',
  });
}

module.exports = { validTimeZone, formatDeadline };

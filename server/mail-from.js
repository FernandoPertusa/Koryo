'use strict';

// Sender for every Koryo email. SMTP_FROM lets the login differ from the address
// (services like Resend log in as "resend"); a plain mailbox just reuses SMTP_USER.
function mailFrom(env = process.env) {
  const address = (env.SMTP_FROM || '').trim() || (env.SMTP_USER || '').trim();
  return `"Koryo" <${address}>`;
}

module.exports = { mailFrom };

'use strict';

// Escapes text for HTML email bodies, so a name or title like "<a href=...>" shows as text
// instead of becoming a link or markup in someone's inbox.
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = { escapeHtml };

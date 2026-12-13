/**
 * Outbound email through Resend (RESEND_API_KEY + ALERTS_FROM_EMAIL). A no-op until configured, and never throws.
 * (User alerts on Telegram were removed with the public Telegram bot on 4 Dec 2026; alerts are web push and in-app.)
 */
const env = (name: string) => (process.env[name] || '').trim();

export const emailConfigured = () => Boolean(env('RESEND_API_KEY') && env('ALERTS_FROM_EMAIL'));

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The operator's inbox for internal notices (CONTACT_TO_EMAIL). */
export const contactInbox = () => env('CONTACT_TO_EMAIL');

/** Internal notice to the operator's inbox. A no-op without RESEND_API_KEY, ALERTS_FROM_EMAIL and CONTACT_TO_EMAIL. */
export async function sendInboxEmail(subject: string, fields: Array<[string, string]>, replyTo?: string) {
  if (!emailConfigured() || !contactInbox()) return false;
  const from = env('CONTACT_FROM_EMAIL') || env('ALERTS_FROM_EMAIL');
  const html = `<!doctype html><html><body style="margin:0;font-family:Arial,sans-serif;color:#111">
  <div style="max-width:640px;padding:20px">
    ${fields.map(([label, value]) => `<p style="margin:0 0 4px;font-size:12px;color:#666;text-transform:uppercase;letter-spacing:.05em">${escapeHtml(label)}</p>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.55;white-space:pre-wrap">${escapeHtml(value)}</p>`).join('')}
  </div></body></html>`;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from, to: [contactInbox()], subject, html,
        text: fields.map(([label, value]) => `${label}:\n${value}`).join('\n\n'),
        ...(replyTo ? { reply_to: replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

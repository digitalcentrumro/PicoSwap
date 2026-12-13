import { siteOrigins } from '../lib/site';
/**
 * Cloudflare Turnstile: an invisible bot check on public forms (contact, bug report, beta access, referral codes).
 * On only when TURNSTILE_ENABLED=true and TURNSTILE_SECRET_KEY is set. If Cloudflare can't be reached, the
 * request is allowed and the existing rate limits still apply, so an outage never locks real users out.
 */
const env = (name: string) => (process.env[name] || (import.meta.env as Record<string, string | undefined>)[name] || '').trim();

export const turnstileEnabled = () => env('TURNSTILE_ENABLED') === 'true' && Boolean(env('TURNSTILE_SECRET_KEY'));

/** Sites a solved challenge may come from. Cloudflare's test keys always answer example.com, so they skip this. */
const challengeHosts = () => {
  const hosts = new Set(['localhost', '127.0.0.1']);
  try { hosts.add(new URL(siteOrigins().swap).hostname.toLowerCase()); } catch { /* local only */ }
  return hosts;
};
const isTestSecret = (secret: string) => /^[123]x0{30,}A{2}$/.test(secret);

export async function verifyTurnstile(token: unknown, remoteIp?: string): Promise<boolean> {
  if (!turnstileEnabled()) return true;
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const form = new URLSearchParams({ secret: env('TURNSTILE_SECRET_KEY'), response: token });
  if (remoteIp && remoteIp !== 'unknown') form.set('remoteip', remoteIp);
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) { console.warn(`[turnstile] Cloudflare answered ${response.status}: request allowed (rate limits still apply)`); return true; }
    const result = await response.json() as { success?: boolean; hostname?: string };
    // A token solved on another site doesn't count here (review X10, 26 Nov).
    if (result.success && result.hostname && !isTestSecret(env('TURNSTILE_SECRET_KEY')) && !challengeHosts().has(result.hostname.toLowerCase())) return false;
    return Boolean(result.success);
  } catch {
    console.warn('[turnstile] Cloudflare unreachable: request allowed (rate limits still apply)');
    return true;
  }
}

export const TURNSTILE_ERROR = 'The bot check didn’t pass. Refresh the page and try again.';

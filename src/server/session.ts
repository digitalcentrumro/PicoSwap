import { createHash } from 'node:crypto';
import { database } from './db';
import { sharedCookieDomain } from '../lib/site';

/**
 * Set-Cookie lines for the session cookie. On the configured origin's domain (PUBLIC_SWAP_ORIGIN) and its subdomains
 * the cookie is set for that domain; a host-only copy left from before is cleared at the same time. On localhost and
 * other hosts it stays host-only. `token` empty = sign out (every copy cleared).
 */
export function sessionCookieHeaders(url: URL, token: string, maxAge: number): string[] {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const domain = sharedCookieDomain(url.hostname);
  const base = 'HttpOnly; SameSite=Strict';
  const lines: string[] = [];
  const clear = (path: string, withDomain: boolean) => lines.push(`picoswap_session=; ${base}; Path=${path}; Max-Age=0${secure}${withDomain && domain ? `; Domain=${domain}` : ''}`);
  // Clears first, then the new cookie: on the bare domain some browsers treat the host-only and the domain copy as the
  // same cookie, so a clear sent after the new cookie would remove it again.
  clear('/api/account', false);
  if (!token || domain) clear('/', false); // the host-only copy (every session before the split)
  if (!token && domain) clear('/', true);
  if (token) lines.push(`picoswap_session=${encodeURIComponent(token)}; ${base}; Path=/; Max-Age=${maxAge}${secure}${domain ? `; Domain=${domain}` : ''}`);
  return lines;
}

/** The session cookie's value. Every route reads it the same way (the last copy, as the sign-in route does), so two
 *  copies of the cookie can never make different routes act as different accounts (review A6, 26 Nov). */
export function sessionToken(request: Request) {
  return request.headers.get('cookie')?.split(';').map((part) => part.trim())
    .filter((part) => part.startsWith('picoswap_session=')).at(-1)?.slice('picoswap_session='.length) || '';
}

/**
 * The wallet signed in for this request (wallet-signature session cookie), if any (wallet model v3, 4 Dec 2026: no
 * PicoSwap accounts; a session belongs to the one wallet that signed the challenge). Routes that save things (Watchlist,
 * Tracker, push…) key them by this wallet.
 */
export async function sessionAccount(request: Request): Promise<{ address: string; namespace: string } | null> {
  const token = sessionToken(request);
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return null;
  const db = database();
  if (!db) return null;
  const { rows } = await db.query('SELECT address, namespace FROM pico_wallet_sessions WHERE token_hash=$1 AND expires_at>now()', [createHash('sha256').update(token).digest('hex')]);
  const row = rows[0];
  if (!row) return null;
  return { address: String(row.address), namespace: String(row.namespace) };
}

import { sharedCookieDomain } from './site';

/**
 * Shared settings: theme and sound. They are kept in small first-party cookies on the app's domain, so subdomains share
 * them. Browser storage keeps a copy, and its old values move into the cookie the first time they are read.
 * Local hosts get host-only cookies (both local views already share localhost:4321).
 */

/**
 * The display theme's key. "-v2" (owner, 29 Nov 2026): a one-time reset, so everyone who had picked light before starts in
 * dark again; choices made from then on are kept. The old key ("picoswap:theme" / cookie ps_theme) is cleared on load.
 */
export const THEME_KEY = 'picoswap:theme-v2';
export const OLD_THEME_KEY = 'picoswap:theme';

/** Cookies last 400 days (the most browsers allow); every change starts the count again. */
const MAX_AGE = 400 * 24 * 60 * 60;

/** The cookie name for a storage key: "picoswap:sound-muted" → "ps_sound_muted". */
export function prefCookieName(key: string): string {
  return `ps_${key.replace(/^picoswap:/, '').replace(/[^a-z0-9]+/gi, '_')}`;
}

/** A cookie's value from a Cookie header (or document.cookie), or null. */
export function readCookieValue(header: string | null | undefined, name: string): string | null {
  const part = header?.split(';').map((item) => item.trim()).find((item) => item.startsWith(`${name}=`));
  if (part == null) return null;
  try { return decodeURIComponent(part.slice(name.length + 1)); } catch { return null; }
}

function writeCookie(name: string, value: string) {
  const domain = sharedCookieDomain(window.location.hostname);
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}${domain ? `; Domain=${domain}` : ''}`;
}

/** A shared setting: the cookie first, then this site's own storage (copied into the cookie for the other site). */
export function readPref(key: string): string | null {
  if (typeof document === 'undefined') return null;
  const name = prefCookieName(key);
  const shared = readCookieValue(document.cookie, name);
  if (shared != null) return shared;
  let local: string | null = null;
  try { local = localStorage.getItem(key); } catch { /* storage blocked */ }
  if (local != null) { try { writeCookie(name, local); } catch { /* cookies blocked */ } }
  return local;
}

/** Saves a shared setting for both sites (cookie) and in this site's storage. */
export function writePref(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage blocked */ }
  try { writeCookie(prefCookieName(key), value); } catch { /* cookies blocked */ }
}

/**
 * The app's public origin and request helpers. One app on one origin: PUBLIC_SWAP_ORIGIN (no trailing slash), or the
 * local dev server when unset. Used by the middleware, the pages (canonical URLs, sitemap, sign-in messages) and the
 * browser (links).
 */
export type Site = 'swap';

export const DEFAULT_ORIGIN = 'http://localhost:4321';

function env(name: 'PUBLIC_SWAP_ORIGIN') {
  const runtime = typeof process !== 'undefined' ? process.env?.[name] : undefined;
  const built = (import.meta.env as Record<string, string | undefined>)[name];
  return (runtime || built || '').trim().replace(/\/+$/, '');
}

/** localhost, 127.0.0.1, ::1 and any *.localhost name (the dev server). */
export function isLocalHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1';
}

/** The site a host serves: always the one app. */
export function siteFromHost(_host: string): Site {
  return 'swap';
}

/** The site for a request (kept for callers that still pass one around). */
export function siteForRequest(_url: URL, _cookieHeader?: string | null): { site: Site; forced: boolean } {
  return { site: 'swap', forced: false };
}

type Place = { protocol: string; hostname: string; port: string };

/** The app's origin: on a local host the dev server itself, otherwise PUBLIC_SWAP_ORIGIN (default the dev server). */
export function siteOrigins(current?: Place | null): Record<Site, string> {
  if (current && isLocalHostname(current.hostname)) {
    const port = current.port ? `:${current.port}` : '';
    return { swap: `${current.protocol}//localhost${port}` };
  }
  return { swap: env('PUBLIC_SWAP_ORIGIN') || DEFAULT_ORIGIN };
}

/** The site that owns a path, or null when the one app serves it (always). */
export function siteForPath(_pathname: string): Site | null {
  return null;
}

// ---------- Phones ----------

/** Phone browsers, by user agent (the same test on the server and in the page). Tablets and crawlers are not phones. */
const PHONE_UA = /Mobi|iPhone|iPod|Android.+Mobile|Windows Phone/i;
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|lighthouse/i;
export function isPhoneUserAgent(userAgent: string | null | undefined): boolean {
  const ua = userAgent ?? '';
  return PHONE_UA.test(ua) && !BOT_UA.test(ua);
}

/** Server: true when this request is from a phone (the page sets <html data-one-site> from it for the phone layout). */
export function isOneSiteRequest(request: Request): boolean {
  return request.headers.get('sec-ch-ua-mobile') === '?1' && !BOT_UA.test(request.headers.get('user-agent') ?? '')
    || isPhoneUserAgent(request.headers.get('user-agent'));
}

/** Set by the page when it runs as an installed app (host-only, for the visit). */
export const INSTALLED_COOKIE = 'ps_installed';
export function isInstalledAppRequest(url: URL, cookieHeader?: string | null): boolean {
  return url.searchParams.get('src') === 'pwa' || readCookie(cookieHeader, INSTALLED_COOKIE) === '1';
}

function readCookie(header: string | null | undefined, name: string) {
  return header?.split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`)).at(-1)?.slice(name.length + 1) ?? '';
}

/** The site whose pages a request gets: always the one app. */
export function pageSiteForRequest(_url: URL, _request: Request): Site {
  return 'swap';
}

/** Browser: the page is in phone mode (set by AppLayout from the request). */
export function oneSite(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.oneSite === '1';
}

/** Browser: a link to another site rewritten as a path here. There is only one site, so never. */
export function oneSitePath(_href: string): string | null {
  return null;
}

/**
 * The Domain for the session cookie: ".example.com" when the request is on the configured origin's host or one of its
 * subdomains. Never on localhost or any other host (host-only cookies there).
 */
export function sharedCookieDomain(hostname: string): string | undefined {
  if (isLocalHostname(hostname)) return undefined;
  let base: string;
  try { base = new URL(siteOrigins().swap).hostname.toLowerCase().replace(/^www\./, ''); } catch { return undefined; }
  const host = hostname.toLowerCase();
  if (!base.includes('.') || isLocalHostname(base)) return undefined;
  return host === base || host.endsWith(`.${base}`) ? `.${base}` : undefined;
}

/** The public origin: where shared links and alerts point. */
export const swapOrigin = () => siteOrigins().swap;
/** A public link to `path`. */
export function publicUrl(path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${siteOrigins().swap}${clean}`;
}

// ---------- Browser ----------

/** This page's site: always the one app. */
export function currentSite(): Site {
  return 'swap';
}

/** A link to a path in the app. */
export function siteHref(_site: Site, path = '/'): string {
  return path;
}

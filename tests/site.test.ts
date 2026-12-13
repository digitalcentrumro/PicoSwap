import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isInstalledAppRequest, isOneSiteRequest, isPhoneUserAgent, pageSiteForRequest, publicUrl, sharedCookieDomain, siteForPath, siteForRequest, siteFromHost, siteOrigins } from '../src/lib/site';
import { sessionCookieHeaders } from '../src/server/session';

const ORIGIN = 'https://swap.example.com';

describe('one app on one origin (lib/site.ts)', () => {
  beforeEach(() => { process.env.PUBLIC_SWAP_ORIGIN = ORIGIN; });
  afterEach(() => { delete process.env.PUBLIC_SWAP_ORIGIN; });

  it('every host is the one app', () => {
    for (const host of ['swap.example.com', 'localhost:4321', 'www.swap.example.com']) expect(siteFromHost(host)).toBe('swap');
    expect(siteForRequest(new URL('http://localhost:4321/?site=terminal'))).toEqual({ site: 'swap', forced: false });
    for (const path of ['/', '/swap', '/api/stats/daily', '/docs/fees']) expect(siteForPath(path)).toBeNull();
  });

  it('uses the dev server locally, PUBLIC_SWAP_ORIGIN elsewhere, and the dev server when unset', () => {
    expect(siteOrigins(new URL('http://localhost:4321/'))).toEqual({ swap: 'http://localhost:4321' });
    expect(siteOrigins()).toEqual({ swap: ORIGIN });
    delete process.env.PUBLIC_SWAP_ORIGIN;
    expect(siteOrigins()).toEqual({ swap: 'http://localhost:4321' });
  });

  it('shares the session cookie on the configured domain only', () => {
    expect(sharedCookieDomain('swap.example.com')).toBe('.swap.example.com');
    expect(sharedCookieDomain('app.swap.example.com')).toBe('.swap.example.com');
    expect(sharedCookieDomain('localhost')).toBeUndefined();
    expect(sharedCookieDomain('evil-swap.example.com')).toBeUndefined();
    expect(sharedCookieDomain('something.up.railway.app')).toBeUndefined();
  });

  it('sets the shared cookie after clearing the old host-only copy', () => {
    const prod = sessionCookieHeaders(new URL(`${ORIGIN}/api/account/session`), 'tok', 60);
    expect(prod.at(-1)).toBe('picoswap_session=tok; HttpOnly; SameSite=Strict; Path=/; Max-Age=60; Secure; Domain=.swap.example.com');
    expect(prod.slice(0, -1).every((line) => line.includes('Max-Age=0') && !line.includes('Domain='))).toBe(true);
    const local = sessionCookieHeaders(new URL('http://localhost:4321/api/account/session'), 'tok', 60);
    expect(local.at(-1)).toBe('picoswap_session=tok; HttpOnly; SameSite=Strict; Path=/; Max-Age=60');
    expect(local.some((line) => line.includes('Domain='))).toBe(false);
  });

  it('builds public links on the configured origin', () => {
    expect(publicUrl('/picosafety?chain=1')).toBe(`${ORIGIN}/picosafety?chain=1`);
    expect(publicUrl('?ref=mila')).toBe(`${ORIGIN}/?ref=mila`);
  });

  it('detects phones (for the phone layout)', () => {
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const tablet = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
    const googlebot = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
    expect(isPhoneUserAgent(iphone)).toBe(true);
    expect(isPhoneUserAgent(tablet)).toBe(false);
    expect(isPhoneUserAgent(googlebot)).toBe(false);
    expect(isOneSiteRequest(new Request(`${ORIGIN}/`, { headers: { 'sec-ch-ua-mobile': '?1' } }))).toBe(true);
    expect(isOneSiteRequest(new Request(`${ORIGIN}/`, { headers: { 'user-agent': tablet } }))).toBe(false);
    expect(pageSiteForRequest(new URL(`${ORIGIN}/`), new Request(`${ORIGIN}/`, { headers: { 'user-agent': iphone } }))).toBe('swap');
  });

  it('knows an installed app from the start URL or the visit cookie', () => {
    expect(isInstalledAppRequest(new URL(`${ORIGIN}/?src=pwa`))).toBe(true);
    expect(isInstalledAppRequest(new URL(`${ORIGIN}/`), 'a=1; ps_installed=1')).toBe(true);
    expect(isInstalledAppRequest(new URL(`${ORIGIN}/`), 'a=1')).toBe(false);
  });
});

describe('settings both sites share (lib/shared-prefs.ts)', () => {
  it('names the cookies and reads them from a Cookie header', async () => {
    const { prefCookieName, readCookieValue } = await import('../src/lib/shared-prefs');
    expect(prefCookieName('picoswap:theme')).toBe('ps_theme');
    expect(prefCookieName('picoswap:sound-muted')).toBe('ps_sound_muted');
    expect(prefCookieName('picoswap:consent')).toBe('ps_consent');
    expect(readCookieValue('a=1; ps_theme=light; b=2', 'ps_theme')).toBe('light');
    expect(readCookieValue('ps_consent=%7B%22analytics%22%3Afalse%7D', 'ps_consent')).toBe('{"analytics":false}');
    expect(readCookieValue('ps_theme_x=light', 'ps_theme')).toBeNull();
    expect(readCookieValue(null, 'ps_theme')).toBeNull();
  });
});

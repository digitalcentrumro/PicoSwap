// @ts-check
import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';
import react from '@astrojs/react';
import node from '@astrojs/node';

// The app's public origin (PUBLIC_SWAP_ORIGIN, read from the environment or .env files at build time).
const env = loadEnv(process.env.NODE_ENV === 'development' ? 'development' : 'production', process.cwd(), '');
const publicOrigin = (process.env.PUBLIC_SWAP_ORIGIN || env.PUBLIC_SWAP_ORIGIN || '').trim();
/** @type {Array<{ hostname: string; protocol: 'http' | 'https' }>} */
const allowedDomains = [];
try {
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    allowedDomains.push({ hostname: url.hostname, protocol: url.protocol === 'http:' ? 'http' : 'https' });
  }
} catch { /* not a URL: trust no forwarded host */ }

export default defineConfig({
  output: 'server',
  // No request body over 4 MB is read at all (the default is 1 GB). The largest real ones are PostHog batches, which
  // /api/ph caps at 2 MB; JSON forms are a few KB.
  adapter: node({ mode: 'standalone', bodySizeLimit: 4 * 1024 * 1024 }),
  // Behind a TLS-terminating proxy, trusting X-Forwarded-* for our own host gives routes the real https URL and client
  // IP (per-visitor rate limits, Secure cookies). Only the configured host is trusted: trusting a whole hosting
  // provider's domain would let anyone's app there pose as this one through X-Forwarded-Host.
  security: { allowedDomains },
  integrations: [react()],
  // No Astro dev toolbar on the local dev server (it covers the bottom of the app). Dev only; production never shows it.
  devToolbar: { enabled: false },
});

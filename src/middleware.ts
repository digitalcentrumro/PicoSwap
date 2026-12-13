import { defineMiddleware } from 'astro:middleware';
import { startRewardsSyncScheduler } from './server/rewards-scheduler';
import { startTrackerScheduler } from './server/tracker-scheduler';
import { startRetentionScheduler } from './server/retention';
import { captureServerError } from './server/analytics';
import { fromTrustedEdge, sanctionedVisitor } from './server/geo';
import { startMoversScheduler } from './server/movers';
import { startOrderFillScheduler } from './server/order-fills';
import { startSwapFailureAlerts } from './server/swap-outcomes';
import { registerShutdownHandler } from './server/shutdown';
import { siteOrigins } from './lib/site';
// Registers web push as an alert channel (side effect).
import './server/push';

// On SIGTERM (every deploy): stop starting jobs, let a critical job in progress finish (up to 25 s), then exit.
if (!import.meta.env.DEV) registerShutdownHandler();
// Background jobs (ledger syncs, alerts, order fills, movers). An instance that must not run them sets
// BACKGROUND_JOBS_ENABLED=false. Unset = on.
if (process.env.BACKGROUND_JOBS_ENABLED !== 'false') {
  startRewardsSyncScheduler();
  startTrackerScheduler();
  startRetentionScheduler();
  startSwapFailureAlerts();
  startOrderFillScheduler();
  // Best / worst performers for the movers bar.
  startMoversScheduler();
}

/**
 * The full content security policy: which outside sites the page may load scripts from, talk to and frame. With
 * Privy, trades in a PicoSwap wallet sign without a window, so a script injected into the page must not be able to
 * load from or send data to anywhere else. Privy's own list (docs.privy.io, CSP guide) plus what PicoSwap uses.
 * Most APIs go through our own server (/api/relay, /api/jupiter, /api/ph, the RPC relays), so 'self'
 * covers them. Sent as Report-Only first: browsers report what it would block to /api/csp-report (server logs);
 * once those are clean, set CSP_ENFORCE=true to enforce it.
 */
/**
 * Privy's own instance on the app's domain (HttpOnly cookies on a base domain). Privy's CSP guide:
 * "If you have a base domain enabled, you must also add your domain-specific Privy instance, e.g.
 * https://privy.your-base-domain.com." Without it the browser blocked every Privy call (Google / X sign-in failed).
 */
const PRIVY_DOMAIN_INSTANCE = (() => {
  try { return `https://privy.${new URL(siteOrigins().swap).hostname.replace(/^www\./, '')}`; } catch { return 'https://auth.privy.io'; }
})();
const CSP_FRAMES = [
  PRIVY_DOMAIN_INSTANCE, 'https://auth.privy.io', 'https://verify.walletconnect.com', 'https://verify.walletconnect.org', 'https://challenges.cloudflare.com',
  // Card top-ups in Privy's funding window (Stripe, MoonPay, Coinbase) and the older Meld checkout sheet.
  'https://*.stripe.com', 'https://*.moonpay.com', 'https://pay.coinbase.com', 'https://meldcrypto.com', 'https://*.meldcrypto.com',
];
const CSP_CONNECT = [
  // Privy and the wallets people bring (WalletConnect, Coinbase Wallet).
  PRIVY_DOMAIN_INSTANCE, 'https://auth.privy.io', 'https://*.rpc.privy.systems', 'https://explorer-api.walletconnect.com', 'https://*.walletconnect.com', 'https://*.walletconnect.org',
  'wss://relay.walletconnect.com', 'wss://relay.walletconnect.org', 'wss://www.walletlink.org', 'https://challenges.cloudflare.com',
  // Trading venues the browser talks to directly.
  'https://api.relay.link', 'wss://ws.relay.link', 'https://assets.relay.link', 'https://api.cow.fi',
  // Stripe's card checkout in Privy's funding window.
  'https://api.stripe.com', 'https://*.stripe.com',
  // Live BTC price on the chart, and public RPC fallbacks for a few chains.
  'https://api.exchange.coinbase.com', 'wss://ws-feed.exchange.coinbase.com', 'https://data-api.binance.vision', 'wss://data-stream.binance.vision',
  'https://*.publicnode.com', 'https://mainnet.base.org', 'https://mainnet.optimism.io', 'https://rpc.monad.xyz', 'https://rpc.mainnet.chain.robinhood.com', 'https://rpc.elysium.kinetiq.xyz',
];
/**
 * script-src without 'unsafe-inline' (security checks, 26 Nov): Astro's island loaders are inline scripts, so each HTML
 * page gets the SHA-256 hashes of exactly the inline scripts it carries (see withPageScriptHashes). An injected script
 * has no matching hash and doesn't run. The dev server keeps 'unsafe-inline': Vite injects scripts of its own.
 */
const SCRIPT_SOURCES = "'self' 'report-sample' https://challenges.cloudflare.com https://js.stripe.com https://crypto-js.stripe.com";
const cspPolicy = (scriptHashes: string[]) => [
  "default-src 'self'",
  `script-src ${SCRIPT_SOURCES}${import.meta.env.DEV ? " 'unsafe-inline'" : scriptHashes.map((hash) => ` '${hash}'`).join('')}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  `connect-src 'self' ${CSP_CONNECT.join(' ')}${import.meta.env.DEV ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`,
  `frame-src 'self' ${CSP_FRAMES.join(' ')}`,
  `child-src 'self' ${CSP_FRAMES.join(' ')}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  'report-uri /api/csp-report',
].join('; ');
/** Clickjacking: only our own pages and the Farcaster web clients (they open mini apps in an iframe) may frame the app. */
const FRAME_ANCESTORS = "frame-ancestors 'self' https://farcaster.xyz https://*.farcaster.xyz https://warpcast.com https://*.warpcast.com";
const CSP_ENFORCED = process.env.CSP_ENFORCE === 'true';

/** The two CSP headers for a response whose inline scripts have these hashes. */
function cspHeaders(scriptHashes: string[]): Record<string, string> {
  const policy = cspPolicy(scriptHashes);
  return CSP_ENFORCED
    ? { 'Content-Security-Policy': `${policy}; ${FRAME_ANCESTORS}` }
    : { 'Content-Security-Policy': `${FRAME_ANCESTORS}; base-uri 'self'; object-src 'none'`, 'Content-Security-Policy-Report-Only': policy };
}

/** Headers for every response. frame-ancestors stops other sites from framing the swap UI (it replaces X-Frame-Options,
 *  which can't express the Farcaster allow-list; every current browser honours frame-ancestors). */
const SECURITY_HEADERS: Record<string, string> = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Camera, microphone and payment may be passed to frames we embed on purpose (only the Buy crypto checkout, which asks with
  // allow="payment; camera; microphone" for card payments, Apple / Google Pay and ID checks). Nothing else gets them.
  // Kept as * on purpose: the checkout sits inside Privy's frame, and every frame in that chain would have to be listed.
  'Permissions-Policy': 'camera=*, microphone=*, geolocation=(), payment=*',
};

const sha256Base64 = async (text: string) => `sha256-${Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('base64')}`;

/**
 * An HTML page, with the hashes of its inline scripts for script-src. The page is read in full first (pages are small:
 * the app is client-rendered), so the header can name exactly the scripts this page carries.
 */
async function withPageScriptHashes(response: Response): Promise<{ response: Response; hashes: string[] }> {
  if (import.meta.env.DEV || !response.body || !(response.headers.get('content-type') || '').includes('text/html')) return { response, hashes: [] };
  const html = await response.text();
  const hashes = new Set<string>();
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]) || !match[2]) continue;
    hashes.add(await sha256Base64(match[2]));
  }
  return { response: new Response(html, { status: response.status, statusText: response.statusText, headers: response.headers }), hashes: [...hashes] };
}

async function withSecurityHeaders(original: Response) {
  const { response, hashes } = await withPageScriptHashes(original);
  const headers = { ...cspHeaders(hashes), ...SECURITY_HEADERS };
  try {
    for (const [name, value] of Object.entries(headers)) {
      if (!response.headers.has(name)) response.headers.set(name, value);
    }
    return response;
  } catch {
    // Some responses (e.g. fetch passthroughs) have immutable headers: copy them once.
    const copy = new Response(response.body, response);
    for (const [name, value] of Object.entries(headers)) if (!copy.headers.has(name)) copy.headers.set(name, value);
    return copy;
  }
}

/** Still served in sanctioned regions: our own infrastructure callbacks and static files. */
const SANCTIONS_EXEMPT = /^\/(?:api\/(?:health|webhooks\/)|_astro\/|icons\/|favicon\.|robots\.txt)/;

/** Minimal full-page notice for sanctioned regions, styled like the app without loading it. */
const RESTRICTED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Not available in your region | PicoSwap</title><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg">
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px max(16px,env(safe-area-inset-left));background:#070b0a;color:#eef6f2;font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:420px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px}
.mark{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;background:#0f1614;box-shadow:inset 0 0 0 1px rgba(164,242,202,.14);margin-bottom:4px}
.mark svg{width:24px;height:24px;fill:none;stroke:#7d8f88;stroke-width:1.5;stroke-linecap:round}
h1{margin:0;font-size:20px;letter-spacing:-.01em}p{margin:0;color:#a2b3ab}small{color:#66776f;font-size:12px}
a{color:#a4f2ca}
</style></head><body><main>
<span class="mark" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.5 5.2 3.5 8.5s-1.2 6.1-3.5 8.5c-2.3-2.4-3.5-5.2-3.5-8.5s1.2-6.1 3.5-8.5Z"/><path d="m5 5 14 14"/></svg></span>
<h1>PicoSwap isn’t available in your region</h1>
<p>This app isn’t offered in sanctioned countries and regions.</p>
</main></body></html>`;

export const onRequest = defineMiddleware(async (context, next) => {
  try {
    // With EDGE_SECRET set, only requests that came through Cloudflare are served. This keeps the
    // origin from being used to skip Cloudflare (and its country headers).
    if (!fromTrustedEdge(context.request)) return withSecurityHeaders(new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } }));
    // Comprehensively sanctioned regions get no service at all (GEO_BLOCK_ENABLED=true, see geo.ts).
    if (sanctionedVisitor(context.request) && !SANCTIONS_EXEMPT.test(context.url.pathname)) {
      return withSecurityHeaders(context.url.pathname.startsWith('/api/')
        ? Response.json({ error: 'PicoSwap isn’t available in your region.' }, { status: 451, headers: { 'Cache-Control': 'no-store' } })
        : new Response(RESTRICTED_PAGE, { status: 451, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }));
    }
    const response = await next();
    if (response.status >= 500) {
      captureServerError(new Error(`HTTP ${response.status} ${context.url.pathname}`), { path: context.url.pathname, status: response.status });
    }
    return await withSecurityHeaders(response);
  } catch (error) {
    captureServerError(error, { path: context.url.pathname });
    throw error;
  }
});

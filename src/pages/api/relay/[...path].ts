import type { APIRoute } from 'astro';
import { env } from 'node:process';
import { takeRateLimitToken } from '../../../server/rate-limit';
import { getRelayRequestScope } from '../../../server/relay-scope';
import { applyQuotePolicy, withoutSponsorship } from '../../../server/quote-policy';
import { previousPayoutAddresses } from '../../../server/previous-payout-addresses';
import { createHash } from 'node:crypto';
import { cacheGet, cacheSet, sharedBudget, sharedRateLimit } from '../../../server/redis';
import { clientIp } from '../../../server/client-ip';
import { sessionAccount } from '../../../server/session';
import { warnOwner } from '../../../server/owner-log';

export const prerender = false;

const RELAY_API = 'https://api.relay.link';
const MAX_BODY_BYTES = 64 * 1024;
const GET_PATH = /^(?:chains|currencies\/trending|currencies\/token\/price\/v2|intents\/status\/v\d+|requests\/v3|app-fees\/0x[a-fA-F0-9]{40}\/balances)$/;
/**
 * Reads that are the same for every visitor are shared (memory + Redis when configured) for a short time, and identical
 * requests already on their way share one upstream call. Quotes, execution and history are never cached.
 */
const SHARED_TTL_SECONDS: Array<[RegExp, number]> = [
  [/^chains$/, 300],
  [/^currencies\/trending$/, 60],
  [/^currencies\/token\/price\/v2$/, 15],
  [/^app-fees\/0x[a-fA-F0-9]{40}\/balances$/, 60],
  [/^currencies\/v[12]$/, 120],
];
type Shared = { status: number; text: string; contentType: string };
/** Relay Kit asks for quotes with these stand-in addresses before a wallet is connected: such a quote is the same for every
 *  visitor (e.g. the page's opening 1 SOL → USDC), so it is shared for a few seconds instead of costing one call each. */
const PLACEHOLDER_USERS = new Set(['0x000000000000000000000000000000000000dead', 'cbkggvkljfb8bbrf58dnakdryx6ubewvytn7x957ywnr']);
const PLACEHOLDER_QUOTE_TTL = 10;
const sharedInFlight = new Map<string, Promise<Shared | null>>();
/**
 * Relay's limits per app (docs.relay.link, API keys): /quote 50 a minute by default, most other endpoints 200. Our
 * shared budgets stay under them in any 60 s (a small burst, then a steady refill), so Relay never refuses us; the
 * owner can raise RELAY_QUOTES_PER_MIN once Relay raises our key (audit R2, owner 29 Nov 2026: 50 for now).
 */
const perMinute = (name: string, fallback: number) => {
  const value = Math.floor(Number(env[name] || (import.meta.env as Record<string, string | undefined>)[name]));
  return Number.isFinite(value) && value >= 10 ? value : fallback;
};
// Shared by both sites through Redis (sharedBudget). The always-on local app uses the same key, so it keeps a slice of
// its own (29 Nov 2026). Counted in 10 s sixths, any 60 s passes at most 7 sixths: quotes 40 → 42 + local 10 → 7 = 49 of
// Relay's 50; other endpoints 144 → 168 + local 24 → 28 = 196 of 200.
// Local dev used 10 / 24 a minute (1 quote per 10 s, every local tab counted as one visitor): the first quote of a page
// was refused (owner, 4 Dec 2026). Local now matches production.
const QUOTES_PER_MIN = import.meta.env.DEV ? perMinute('RELAY_DEV_QUOTES_PER_MIN', 40) : perMinute('RELAY_QUOTES_PER_MIN', 40);
const OTHER_PER_MIN = import.meta.env.DEV ? perMinute('RELAY_DEV_OTHER_PER_MIN', 144) : perMinute('RELAY_OTHER_PER_MIN', 144);
/** A bucket that never lets more than `limit` through in 60 s: 20% as a burst, the rest refilled over the minute. */
const minuteBucket = (limit: number) => ({ globalCapacity: Math.max(1, Math.round(limit * 0.2)), globalPerSecond: (limit - Math.max(1, Math.round(limit * 0.2))) / 60 });
/** A server-log warning (at most every 6 hours per kind) when Relay refuses us, or when our own quote cap keeps
 *  turning visitors away: the sign to ask Relay for a higher limit and raise RELAY_QUOTES_PER_MIN (audit O4). */
function tellOwner(kind: 'relay-429' | 'quote-cap', text: string) {
  if (import.meta.env.DEV) return;
  warnOwner(kind, text);
}
const POST_PATH = /^(?:currencies\/v[12]|quote\/v\d+|execute(?:\/permits(?:\/v\d+)?)?|transactions\/(?:index|single))$/;

function json(body: unknown, status: number, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

async function readLimitedBody(request: Request, limit: number) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function proxyRelay(context: Parameters<APIRoute>[0]) {
  const { request } = context;
  // Astro throws (ClientAddressNotAvailable) when it can't tell the visitor's address; clientIp() falls back to the
  // proxy headers, so a missing address must never fail the quote.
  let clientAddress: string | undefined;
  try { clientAddress = context.clientAddress; } catch { clientAddress = undefined; }
  // Only a flood guard here: answers from the shared cache cost nothing. The real budgets apply below, to calls that
  // actually reach Relay (see upstreamBudget).
  const flood = takeRateLimitToken('relay-flood', clientIp(request, clientAddress), {
    globalCapacity: 3000, globalPerSecond: 120, clientCapacity: 300, clientPerSecond: 10,
  });
  if (flood.retryAfterSeconds) return json({ message: 'Too many requests. Wait a moment and try again.' }, 429, { 'retry-after': String(flood.retryAfterSeconds) });

  const apiKey = (env.RELAY_API_KEY || import.meta.env.RELAY_API_KEY || '').trim();
  // Local development may use Relay's public (keyless, lower-limit) API; production requires a key.
  if (!apiKey && !import.meta.env.DEV) return json({ message: 'Relay API is not configured on this app instance.' }, 503);

  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/relay\/?/, '').replace(/\/$/, '');
  if (!GET_PATH.test(path) && !POST_PATH.test(path)) return json({ message: 'This Relay API endpoint is not enabled.' }, 404);
  if (request.method !== 'GET' && request.method !== 'POST') return json({ message: 'This method is not enabled.' }, 405);
  if (request.method === 'GET' && !GET_PATH.test(path)) return json({ message: 'This Relay endpoint requires POST.' }, 405);
  if (request.method === 'POST' && !POST_PATH.test(path)) return json({ message: 'This Relay endpoint requires GET.' }, 405);

  let body: string | undefined;
  // The same quote without gas sponsorship, for the safety net below (set only when this quote asks for sponsorship).
  let unsponsoredBody: string | undefined;
  // A quote with Relay's no-wallet stand-in address (shared briefly, see PLACEHOLDER_USERS).
  let placeholderQuote = false;
  if (request.method === 'POST') {
    if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      return json({ message: 'Send a JSON request to Relay.' }, 415);
    }
    const declaredLength = Number(request.headers.get('content-length') || 0);
    if (declaredLength > MAX_BODY_BYTES) return json({ message: 'The Relay request is too large.' }, 413);
    try {
      body = await readLimitedBody(request, MAX_BODY_BYTES) ?? undefined;
    } catch {
      return json({ message: 'The Relay request could not be read.' }, 400);
    }
    if (body === undefined) return json({ message: 'The Relay request is too large.' }, 413);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return json({ message: 'The Relay request is not valid JSON.' }, 400);
    }
    // Fees, gasless USDC and sponsorship are decided here, never by the browser.
    if (path.startsWith('quote/') && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const asked = parsed as Record<string, unknown>;
      placeholderQuote = PLACEHOLDER_USERS.has(String(asked.user ?? '').toLowerCase()) && (!asked.recipient || PLACEHOLDER_USERS.has(String(asked.recipient).toLowerCase()));
      // A newcomer's free swaps and gas (audit B1/B2) need a signed-in visitor (signed-out quotes use a placeholder wallet).
      const signedIn = (await sessionAccount(request).catch(() => null)) ?? false;
      const policy = await applyQuotePolicy(parsed as Record<string, unknown>, Number(/^quote\/v(\d+)$/.exec(path)?.[1] ?? 1), signedIn);
      body = JSON.stringify(policy.body);
      // Safety net: if Relay refuses a quote that asks for gas sponsorship (e.g. the sponsor balance ran dry), the same
      // quote is asked again without it, so the swap still works and the user simply pays their own gas.
      if (policy.sponsored) unsponsoredBody = JSON.stringify(withoutSponsorship(policy.body));
    }
  }

  const upstreamUrl = new URL(`${RELAY_API}/${path}`);
  upstreamUrl.search = url.search;
  const relayScope = getRelayRequestScope();
  const picoSwapFeeRecipients = new Set([
    env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT || import.meta.env.PUBLIC_RELAY_OPERATIONS_FEE_RECIPIENT || '',
    env.PUBLIC_RELAY_REWARDS_FEE_RECIPIENT || import.meta.env.PUBLIC_RELAY_REWARDS_FEE_RECIPIENT || '',
    env.PUBLIC_RELAY_REFERRAL_RESERVE_RECIPIENT || import.meta.env.PUBLIC_RELAY_REFERRAL_RESERVE_RECIPIENT || '',
    // Bot addresses from an earlier payout seed, so older swaps still show in history (display only).
    ...(() => { try { const previous = previousPayoutAddresses(); return [...previous.rewards, ...previous.reserve]; } catch { return []; } })(),
  ].map((address) => address.trim().toLowerCase()).filter(Boolean));
  if (path === 'requests/v3') {
    if (!relayScope && !picoSwapFeeRecipients.size) return json({ message: 'PicoSwap Relay history is not configured.' }, 503);
    upstreamUrl.searchParams.delete('appId');
    upstreamUrl.searchParams.delete('apiKeyId');
    if (relayScope) upstreamUrl.searchParams.set(relayScope.parameter, relayScope.value);
  }
  // Per-visitor budgets for calls that reach Relay. Quotes (and executing them) have their own, so browsing token lists,
  // prices or history while switching chains can never use up the quotes a swap needs. The shared budgets stop one
  // visitor from exhausting PicoSwap's Relay key for everyone.
  const upstreamBudget = async () => {
    // Quotes: the whole site shares QUOTES_PER_MIN; one visitor gets a burst of 20, then ~30 a minute. The form asks for
    // a new quote on every token, chain, amount or runner change, so normal browsing sent 7-13 in 20 s and the old 6 / 12
    // a minute refused real visitors (logs, 29-30 Nov). The site-wide budget is what protects the Relay key.
    // Executing a quote and reads have Relay's larger per-endpoint limits.
    const kind = /^quote\//.test(path) ? 'quote' : /^execute/.test(path) ? 'execute' : 'read';
    const take = async () => {
      // This visitor's share (and this instance's), then the budget both sites share.
      const local = takeRateLimitToken(`relay-${kind}`, clientIp(request, clientAddress), kind === 'quote'
        // The instance's burst matches one visitor's (it was 20% of the minute, 8); the shared minute budget below still
        // caps the total.
        ? { ...minuteBucket(QUOTES_PER_MIN), globalCapacity: Math.min(QUOTES_PER_MIN, 20), clientCapacity: 20, clientPerSecond: 0.5 }
        : kind === 'execute'
          ? { ...minuteBucket(OTHER_PER_MIN), clientCapacity: 30, clientPerSecond: 1 }
          : { ...minuteBucket(OTHER_PER_MIN), clientCapacity: 60, clientPerSecond: 2 });
      if (local.retryAfterSeconds) return local;
      return { retryAfterSeconds: await sharedBudget(`relay-${kind}-all`, kind === 'quote' ? QUOTES_PER_MIN : OTHER_PER_MIN, 60).catch(() => 0) };
    };
    let { retryAfterSeconds } = await take();
    // A burst waits for its turn instead of showing "Too many requests" (owner, 29 Nov and 4 Dec 2026): a quote that comes
    // a few seconds late beats an error. Up to ~15 s in short steps; only a longer overload is refused.
    let waited = 0;
    while (retryAfterSeconds && kind !== 'execute' && waited < 15) {
      const step = Math.min(retryAfterSeconds, 3, 15 - waited);
      await new Promise((resolve) => setTimeout(resolve, step * 1000));
      waited += step;
      ({ retryAfterSeconds } = await take());
    }
    if (retryAfterSeconds && kind === 'quote') {
      void sharedRateLimit('relay-quote-refused', 'all', 30, 600).then((over) => {
        if (over) tellOwner('quote-cap', `Relay quotes: visitors were turned away 30+ times in 10 minutes (cap ${QUOTES_PER_MIN}/min). Ask Relay to raise the key's quote limit, then set RELAY_QUOTES_PER_MIN.`);
      }).catch(() => undefined);
    }
    return retryAfterSeconds ? json({ message: 'Too many requests. Wait a moment and try again.' }, 429, { 'retry-after': String(retryAfterSeconds) }) : null;
  };
  const ttl = placeholderQuote ? PLACEHOLDER_QUOTE_TTL : SHARED_TTL_SECONDS.find(([pattern]) => pattern.test(path))?.[1];
  if (ttl) {
    const key = `relay:v1:${request.method}:${path}${url.search}:${body ? createHash('sha1').update(body).digest('hex') : ''}`;
    const hit = await cacheGet<Shared>(key).catch(() => null);
    const respond = (shared: Shared, cache: string) => new Response(shared.text, { status: shared.status, headers: { 'content-type': shared.contentType, 'cache-control': 'no-store', 'x-cache': cache } });
    if (hit) return respond(hit, 'hit');
    let pending = sharedInFlight.get(key);
    if (!pending) {
      const limited = await upstreamBudget();
      if (limited) return limited;
      pending = (async () => {
        const upstream = await fetch(upstreamUrl, {
          method: request.method,
          headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(apiKey ? { 'x-api-key': apiKey } : {}) },
          ...(body ? { body } : {}),
          signal: AbortSignal.timeout(20_000),
        });
        const shared = { status: upstream.status, text: await upstream.text(), contentType: upstream.headers.get('content-type') || 'application/json' };
        if (upstream.ok) await cacheSet(key, shared, ttl).catch(() => undefined);
        return shared;
      })().catch(() => null).finally(() => sharedInFlight.delete(key));
      sharedInFlight.set(key, pending);
    }
    const shared = await pending;
    return shared ? respond(shared, 'miss') : json({ message: 'Could not reach Relay. Try again shortly.' }, 502);
  }
  const limited = await upstreamBudget();
  if (limited) return limited;
  try {
    const send = (payload: string | undefined) => fetch(upstreamUrl, {
      method: request.method,
      headers: {
        accept: 'application/json',
        ...(payload ? { 'content-type': 'application/json' } : {}),
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      ...(payload ? { body: payload } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    let upstream = await send(body);
    // Refused while asking for gas sponsorship (not a rate limit or a bad key): ask once more without it.
    if (!upstream.ok && unsponsoredBody && ![401, 429].includes(upstream.status)) {
      console.warn('[relay] sponsored quote refused (' + upstream.status + '); retrying without sponsorship');
      upstream = await send(unsponsoredBody);
    }
    const responseHeaders = new Headers({
      'content-type': upstream.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
    });
    if (upstream.status === 429) tellOwner('relay-429', `Relay refused PicoSwap's key (429) on ${path}. Swaps may fail until it clears; check the key's limits with Relay.`);
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter) responseHeaders.set('retry-after', retryAfter);
    if (upstream.status === 401 && path.startsWith('quote/')) {
      return json({ message: 'PicoSwap quotes need an active Relay API key. Contact support.' }, 503);
    }
    const upstreamBody = await upstream.text();
    if (!upstream.ok) return new Response(upstreamBody, { status: upstream.status, headers: responseHeaders });
    if (path === 'requests/v3' && !relayScope) {
      try {
        const body = JSON.parse(upstreamBody) as {
          requests?: Array<{
            data?: {
              appFees?: {
                actual?: Array<{ recipient?: string }>;
                quoted?: Array<{ recipient?: string }>;
              };
            };
          }>;
        };
        body.requests = (body.requests || []).filter((item) => [
          ...(item.data?.appFees?.actual || []),
          ...(item.data?.appFees?.quoted || []),
        ].some((fee) => picoSwapFeeRecipients.has(String(fee.recipient || '').toLowerCase())));
        return new Response(JSON.stringify(body), { status: upstream.status, headers: responseHeaders });
      } catch {
        return json({ message: 'Relay returned an invalid history response.' }, 502);
      }
    }
    return new Response(upstreamBody, { status: upstream.status, headers: responseHeaders });
  } catch {
    return json({ message: 'Could not reach Relay. Try again shortly.' }, 502);
  }
}

export const GET: APIRoute = proxyRelay;
export const POST: APIRoute = proxyRelay;

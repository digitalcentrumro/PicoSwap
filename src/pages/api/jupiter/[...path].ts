import type { APIRoute } from 'astro';
import { cacheGet, cacheSet, sharedRateLimit } from '../../../server/redis';
import { clientIp } from '../../../server/client-ip';
import { readLimitedText } from '../../../server/read-body';
import { registerJupiterOrder } from '../../../server/order-fills';
import { jupiterSlot, noteJupiterStatus } from '../../../server/jupiter-api';

export const prerender = false;

/**
 * Same-origin proxy for Jupiter's Trigger v1 (Solana limit orders), Recurring v1 (DCA) and token search APIs.
 * Uses api.jup.ag with PicoSwap's Jupiter API key when one is configured, otherwise the keyless lite API.
 * Only the endpoints the app needs are allowed.
 */
const ALLOWED = /^(trigger\/v1\/(createOrder|execute|cancelOrder|getTriggerOrders)|recurring\/v1\/(createOrder|execute|cancelOrder|getRecurringOrders)|tokens\/v2\/search)$/;
const MAX_BODY = 256 * 1024;
/** Token search answers are the same for everyone: shared for 5 minutes, and identical lookups in flight share one call. */
const SEARCH_TTL_SECONDS = 300;
const searchInFlight = new Map<string, Promise<{ status: number; text: string } | null>>();

const proxy: APIRoute = async ({ request, params, clientAddress, url }) => {
  const path = String(params.path || '');
  if (!ALLOWED.test(path)) return Response.json({ error: 'This Jupiter endpoint is not enabled.' }, { status: 404 });
  if (request.method === 'GET' && path === 'tokens/v2/search') {
    // Only the query (a name or up to 50 comma-separated mints) is passed on, so extra parameters can't skip the cache.
    const query = (url.searchParams.get('query') || '').trim();
    if (!query || query.length > 4_000) return Response.json({ error: 'Enter a token to search for.' }, { status: 400 });
    const search = `?query=${encodeURIComponent(query)}`;
    const key = `jupiter:search:v1:${search}`;
    const hit = await cacheGet<{ status: number; text: string }>(key).catch(() => null);
    if (hit) return new Response(hit.text, { status: hit.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-cache': 'hit' } });
    // Misses spend the Jupiter key that limit orders and DCA need too: per visitor and in total (review X1, 26 Nov).
    // Total: search's share of the key's minute (server/jupiter-api.ts, audit R3).
    const wait = await sharedRateLimit('jupiter-search', clientIp(request, clientAddress), 20, 60) || await jupiterSlot('search');
    if (wait) return Response.json({ error: 'Too many searches. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(wait) } });
    let pending = searchInFlight.get(key);
    if (!pending) {
      const apiKey = (process.env.JUPITER_API_KEY || '').trim();
      pending = fetch(`${apiKey ? 'https://api.jup.ag' : 'https://lite-api.jup.ag'}/${path}${search}`, { headers: { accept: 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) }, signal: AbortSignal.timeout(20_000) })
        .then(async (upstream) => {
          noteJupiterStatus(upstream.status);
          const result = { status: upstream.status, text: await upstream.text() };
          if (upstream.ok) await cacheSet(key, result, SEARCH_TTL_SECONDS).catch(() => undefined);
          return result;
        }).catch(() => null).finally(() => searchInFlight.delete(key));
      searchInFlight.set(key, pending);
    }
    const result = await pending;
    return result
      ? new Response(result.text, { status: result.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-cache': 'miss' } })
      : Response.json({ error: 'Could not reach Jupiter. Try again shortly.' }, { status: 502 });
  }
  // Per visitor, then the key's shared minute (orders may use all of it; audit R3).
  const wait = await sharedRateLimit('jupiter-orders', clientIp(request, clientAddress), 40, 60) || await jupiterSlot('orders');
  if (wait) return Response.json({ error: 'Too many order requests. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(wait) } });
  // Size checked before reading (review X9): a declared length first, then the bytes actually read.
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return Response.json({ error: 'Request too large.' }, { status: 413 });
  const body = request.method === 'GET' ? undefined : await readLimitedText(request, MAX_BODY);
  if (body === null) return Response.json({ error: 'Request too large.' }, { status: 413 });
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body) headers['content-type'] = 'application/json';
  const apiKey = (process.env.JUPITER_API_KEY || '').trim();
  if (apiKey) headers['x-api-key'] = apiKey;
  const base = apiKey ? 'https://api.jup.ag' : 'https://lite-api.jup.ag';
  try {
    const upstream = await fetch(`${base}/${path}${url.search}`, { method: request.method, headers, body, signal: AbortSignal.timeout(20_000) });
    noteJupiterStatus(upstream.status);
    const text = await upstream.text();
    if (upstream.ok) await noteOrder(path, body, text).catch(() => undefined);
    return new Response(text, { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Could not reach Jupiter. Try again shortly.' }, { status: 502 });
  }
};

/**
 * Limit orders and DCA made through PicoSwap, for the public daily stats: createOrder tells us who is creating which
 * kind of order (kept 15 minutes under Jupiter's requestId); when execute confirms the opening transaction, the order
 * is recorded (server/order-fills.ts finds it by that transaction and syncs its fills from Jupiter).
 */
async function noteOrder(path: string, body: string | undefined, responseText: string) {
  const product = path.startsWith('trigger/') ? 'trigger' : path.startsWith('recurring/') ? 'recurring' : null;
  if (!product || !body) return;
  const request = JSON.parse(body) as { maker?: string; user?: string; requestId?: string };
  const response = JSON.parse(responseText) as { requestId?: string; signature?: string; status?: string };
  if (path.endsWith('/createOrder') && response.requestId) {
    const wallet = product === 'trigger' ? request.maker : request.user;
    if (wallet) await cacheSet(`jupiter:order-request:${response.requestId}`, { product, wallet }, 15 * 60);
  } else if (path.endsWith('/execute') && request.requestId && response.signature && response.status !== 'Failed') {
    const created = await cacheGet<{ product: 'trigger' | 'recurring'; wallet: string }>(`jupiter:order-request:${request.requestId}`);
    if (created && created.product === product) await registerJupiterOrder(product, created.wallet, response.signature);
  }
}

export const GET = proxy;
export const POST = proxy;

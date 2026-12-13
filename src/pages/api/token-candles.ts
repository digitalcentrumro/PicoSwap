import type { APIRoute } from 'astro';
import { cacheGet, cacheSet, sharedRateLimit } from '../../server/redis';
import { clientIp } from '../../server/client-ip';
import { geckoDispatch, geckoUpstream, type GeckoPriority } from '../../server/gecko';

type Priority = GeckoPriority;

/**
 * Candles for every DEX token chart (Launches, Swap, Limit & DCA, the trade header), from GeckoTerminal's public pool
 * API: about 30 calls a minute for the whole server, so this route spends as few of them as possible.
 *
 * - One upstream call serves several intervals: a 5-minute series (up to 1,000 rows) answers 5m and 15m, an hourly
 *   series answers 1h and 4h; 1d, 1m and 1s (Recent Runners) have their own series, fetched only when someone picks them.
 * - Pools are found through DEX Screener (a far higher rate limit) when the caller doesn't know one, and remembered.
 *   GeckoTerminal's own pool lookup is only the fallback.
 * - Candles are priced in the token asked for (GeckoTerminal's `token` parameter), never the other side of the pool.
 * - Every series is shared by all visitors (memory, plus Redis when configured) and served at once while a fresh
 *   copy loads behind it.
 * - Launches asks to preload the tokens it shows (`warm=1`): those loads use only idle slots. A visitor's request always
 *   goes first, and asking for a token whose preload is still waiting moves that preload to the front.
 */
export const prerender = false;

/**
 * Where candles come from: the shared GeckoTerminal / CoinGecko on-chain queue in src/server/gecko.ts (keyless ≈ 10
 * calls a minute, more with COINGECKO_API_KEY). Charts use its normal priority; preloads use `low`.
 */
type Base = 's1' | 'm1' | 'm5' | 'h1' | 'd1';
const BASES: Record<Base, { unit: string; aggregate: number }> = {
  // s1: second candles (Recent Runners' 1s only; needs COINGECKO_API_KEY, the keyless API refuses them). 1,000 rows
  // are the last 1,000 seconds that had trades. m1: 1-minute candles (~16 hours).
  s1: { unit: 'second', aggregate: 1 }, m1: { unit: 'minute', aggregate: 1 },
  m5: { unit: 'minute', aggregate: 5 }, h1: { unit: 'hour', aggregate: 1 }, d1: { unit: 'day', aggregate: 1 },
};
/** Which upstream series an interval is built from, and its bar length in seconds. */
const INTERVALS: Record<string, { base: Base; step: number }> = {
  '1s': { base: 's1', step: 1 }, '1m': { base: 'm1', step: 60 },
  '5m': { base: 'm5', step: 300 }, '15m': { base: 'm5', step: 900 }, '1h': { base: 'h1', step: 3600 },
  '4h': { base: 'h1', step: 14_400 }, '1d': { base: 'd1', step: 86_400 }, '1w': { base: 'd1', step: 604_800 },
};
/** How long a copy is served as is: short bars go stale fast. */
// Hourly and daily bars change slowly (the live price moves the current one): re-read them less often (audit R1).
// s1 spends a paid CoinGecko credit on every read (the keyless API has no second candles): one read per token every
// 2 minutes, shared by every viewer; the live price (/api/token-live, free) moves the chart in between (29 Nov 2026: a
// 5 s refresh used the whole day's 322 credits in under half an hour of one person watching).
const FRESH_MS: Record<Base, number> = { s1: 120_000, m1: 20_000, m5: 60_000, h1: 3 * 60_000, d1: 10 * 60_000 };
const STALE_MS = 60 * 60_000;
/**
 * How old a copy may be when served at once (a fresh one loads behind it). A chart loads its history once, so an older
 * copy would leave a gap between its last candle and the live price: a few minutes for 5m/15m (the live price covers
 * them), longer for hourly and daily bars.
 */
const SERVE_STALE_MS: Record<Base, number> = { s1: 10 * 60_000, m1: 2 * 60_000, m5: 3 * 60_000, h1: 20 * 60_000, d1: 2 * 60 * 60_000 };
const POOL_TTL_S = 60 * 60;

type Series = { at: number; rows: number[][]; pool: string | null };
const series = new Map<string, Series>();
const inFlight = new Map<string, { promise: Promise<Series | null>; priority: Priority }>();
const pools = new Map<string, { at: number; pool: string | null }>();

const norm = (address: string) => (address.startsWith('0x') ? address.toLowerCase() : address);

const json = (body: unknown, status = 200, maxAge = 20) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? `public, max-age=${maxAge}` : 'no-store' },
});

const upstream = geckoUpstream;

/** Up to 1,000 rows of one base series for a pool, oldest first, priced in `token` when given. */
async function seriesForPool(network: string, pool: string, token: string, base: Base, priority: Priority) {
  const spec = BASES[base];
  const priced = token ? `&token=${encodeURIComponent(token)}` : '';
  const result = await upstream(`/networks/${network}/pools/${encodeURIComponent(pool)}/ohlcv/${spec.unit}?aggregate=${spec.aggregate}&limit=1000${priced}`, priority);
  const list = (result.body as { data?: { attributes?: { ohlcv_list?: number[][] } } } | null)?.data?.attributes?.ohlcv_list;
  return { status: result.status, rows: Array.isArray(list) ? [...list].sort((a, b) => a[0] - b[0]) : [] };
}

/** The token's most active pool from DEX Screener (liquidity capped at 100× its 24h volume, so dead copies lose). */
async function dexScreenerPool(chain: string, token: string): Promise<string | null | undefined> {
  try {
    const response = await fetch(`https://api.dexscreener.com/token-pairs/v1/${chain}/${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return response.status === 429 || response.status >= 500 ? undefined : null;
    const pairs = await response.json() as Array<{ pairAddress?: string; liquidity?: { usd?: number }; volume?: { h24?: number } }>;
    const rank = (pair: (typeof pairs)[number]) => Math.min(Number(pair.liquidity?.usd) || 0, (Number(pair.volume?.h24) || 0) * 100);
    const best = Array.isArray(pairs) ? [...pairs].filter((pair) => pair.pairAddress).sort((a, b) => rank(b) - rank(a))[0] : undefined;
    return best?.pairAddress ?? null;
  } catch { return undefined; }
}

/** GeckoTerminal's own pick (costs an upstream slot): only when DEX Screener has nothing. */
async function geckoPool(network: string, token: string, priority: Priority): Promise<string | null | undefined> {
  const result = await upstream(`/networks/${network}/tokens/${encodeURIComponent(token)}/pools?page=1`, priority);
  if (result.status === 429 || result.status >= 500) return undefined;
  return (result.body as { data?: Array<{ attributes?: { address?: string } }> } | null)?.data?.[0]?.attributes?.address ?? null;
}

/** A token's pool, remembered for an hour (memory + shared cache). `undefined` = busy right now, not "no pool". */
async function poolFor(network: string, chain: string, token: string, priority: Priority = { low: false }): Promise<string | null | undefined> {
  const key = `${network}:${norm(token)}`;
  const known = pools.get(key);
  if (known && Date.now() - known.at < (known.pool ? POOL_TTL_S * 1000 : 5 * 60_000)) return known.pool;
  const shared = await cacheGet<string>(`pool:v1:${key}`).catch(() => null);
  if (shared) { pools.set(key, { at: Date.now(), pool: shared }); return shared; }
  let found = chain ? await dexScreenerPool(chain, token) : null;
  if (!found) {
    const fallback = await geckoPool(network, token, priority);
    if (fallback === undefined) return undefined; // busy, not missing: don't remember "no pool"
    found = fallback;
  }
  pools.set(key, { at: Date.now(), pool: found });
  for (const oldKey of pools.keys()) { if (pools.size <= 5_000) break; pools.delete(oldKey); }
  if (found) void cacheSet(`pool:v1:${key}`, found, POOL_TTL_S).catch(() => undefined);
  return found;
}

async function loadSeries(network: string, chain: string, pool: string, token: string, base: Base, priority: Priority): Promise<Series | null> {
  let used = pool;
  if (!used && token) {
    const found = await poolFor(network, chain, token, priority);
    if (found === undefined) return null;
    used = found ?? '';
  }
  if (!used) return { at: Date.now(), rows: [], pool: null };
  let result = await seriesForPool(network, used, token, base, priority);
  // The caller's pool may be unknown to GeckoTerminal: try the token's own top pool once.
  if (!result.rows.length && result.status !== 429 && result.status !== 402 && result.status < 500 && token && pool) {
    const other = await poolFor(network, chain, token, priority);
    if (other && norm(other) !== norm(pool)) { result = await seriesForPool(network, other, token, base, priority); used = other; }
  }
  if (result.status === 429 || result.status >= 500) return null;
  if (token && result.rows.length) pools.set(`${network}:${norm(token)}`, { at: Date.now(), pool: used });
  return { at: Date.now(), rows: result.rows, pool: result.rows.length ? used : null };
}

async function readSeries(key: string): Promise<Series | null> {
  const local = series.get(key);
  if (local) return local;
  const shared = await cacheGet<Series>(`series:v1:${key}`).catch(() => null);
  if (shared?.rows) series.set(key, shared);
  return shared?.rows ? shared : null;
}

function refresh(key: string, load: (priority: Priority) => Promise<Series | null>, low = false) {
  const running = inFlight.get(key);
  if (running) {
    // A visitor asks for a token whose preload is still waiting: move it to the front.
    if (!low && running.priority.low) { running.priority.low = false; geckoDispatch(); }
    return running.promise;
  }
  const priority: Priority = { low };
  const pending = load(priority).catch(() => null).then((loaded) => {
    if (loaded) {
      series.set(key, loaded);
      // Empty results ("no pool") stay local and short-lived; real series are shared for an hour.
      if (loaded.rows.length) void cacheSet(`series:v1:${key}`, loaded, Math.round(STALE_MS / 1000)).catch(() => undefined);
      if (series.size > 800) for (const [oldKey, old] of series) if (Date.now() - old.at > STALE_MS) series.delete(oldKey);
      // Hard cap (X4): the oldest entries go first (a Map keeps insertion order).
      for (const oldKey of series.keys()) { if (series.size <= 2_000) break; series.delete(oldKey); }
    }
    return loaded;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, { promise: pending, priority });
  return pending;
}

/** Rows rolled up into bars of `step` seconds (UTC-aligned; weeks start Monday): open first, high max, low min, close
 *  last, volume sum. */
function rollUp(rows: number[][], step: number, baseStep: number) {
  if (step === baseStep) return rows;
  // 1970-01-01 was a Thursday: weekly bars are shifted 4 days so they start on Monday, like every exchange's.
  const offset = step === 604_800 ? 345_600 : 0;
  const bars: number[][] = [];
  for (const [t, open, high, low, close, volume] of rows) {
    const start = t - ((((t - offset) % step) + step) % step);
    const last = bars[bars.length - 1];
    if (last && last[0] === start) {
      last[2] = Math.max(last[2], high);
      last[3] = Math.min(last[3], low);
      last[4] = close;
      last[5] += volume || 0;
    } else bars.push([start, open, high, low, close, volume || 0]);
  }
  return bars;
}
const BASE_STEP: Record<Base, number> = { s1: 1, m1: 60, m5: 300, h1: 3600, d1: 86_400 };

export const GET: APIRoute = async ({ url, request, clientAddress }) => {
  const network = url.searchParams.get('network') || '';
  const chain = url.searchParams.get('chain') || '';
  const pool = url.searchParams.get('pool') || '';
  const token = url.searchParams.get('token') || '';
  const interval = url.searchParams.get('interval') || '15m';
  const warm = url.searchParams.get('warm') === '1';
  const address = /^[A-Za-z0-9]{32,66}$/;
  const slug = /^[a-z0-9_-]{2,32}$/;
  if (!slug.test(network) || (chain && !slug.test(chain)) || !INTERVALS[interval] || (!address.test(pool) && !address.test(token)) || (pool && !address.test(pool)) || (token && !address.test(token))) {
    return json({ error: 'Unsupported chart request.' }, 400);
  }
  const { base, step } = INTERVALS[interval];
  // One series per token (whichever page asked, with or without its pool) and base: 5m/15m and 1h/4h share calls.
  const key = `${network}:${norm(token || pool)}:${base}`;
  const answer = (found: Series, stale = false) => json({ candles: rollUp(found.rows, step, BASE_STEP[base]), pool: found.pool, ...(stale ? { stale: true } : {}) }, 200, Math.min(stale ? 5 : 20, Math.max(1, Math.floor(FRESH_MS[base] / 2_000))));

  const entry = await readSeries(key);
  const age = entry ? Date.now() - entry.at : Infinity;
  const load = (priority: Priority) => loadSeries(network, chain, pool, token, base, priority);
  // Every visitor shares one GeckoTerminal queue (about 30 calls a minute), so only loads that would start a new
  // upstream call count, per visitor: random addresses can't keep the queue full for everyone (review X4, 26 Nov).
  const overBudget = async (preload: boolean) => !inFlight.has(key)
    && Boolean(await sharedRateLimit(preload ? 'candles-warm' : 'candles', clientIp(request, clientAddress), preload ? 120 : 60, 60));
  // Preload: start a low-priority load if there's nothing recent, and answer at once without candles.
  if (warm) {
    // Only when there's no copy or it's older than 10 minutes: an open chart refreshes itself, and with many visitors
    // re-preloading every minute would spend the whole upstream budget on preloads.
    if ((!entry || age >= 10 * 60_000) && !(await overBudget(true))) void refresh(key, load, true);
    return json({ warming: true }, 202);
  }
  if (entry && age < FRESH_MS[base]) return answer(entry);
  // Stale-while-revalidate: a chart anyone opened in the last hour shows at once; a fresh copy loads behind it.
  if (entry && age < SERVE_STALE_MS[base]) { if (!(await overBudget(false))) void refresh(key, load); return answer(entry, true); }
  if (await overBudget(false)) return entry ? answer(entry, true) : json({ error: 'Too many chart requests. Try again in a moment.' }, 429);
  const loaded = await refresh(key, load);
  if (loaded) return answer(loaded);
  // Upstream busy: an older chart beats no chart.
  if (entry) return answer(entry, true);
  return json({ error: 'Chart data is busy. Try again in a moment.' }, 503);
};

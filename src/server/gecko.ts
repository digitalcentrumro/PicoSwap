/**
 * GeckoTerminal (public, keyless) and CoinGecko's on-chain API (same paths, with COINGECKO_API_KEY): one shared
 * upstream queue for the whole server process, in two lanes (audit R1, 29 Nov 2026).
 *
 * - The free lane (keyless GeckoTerminal, ~10 calls/min, costs nothing) goes first for everything it can serve.
 * - The key lane spends CoinGecko credits: only for a visitor's chart when the free lane is busy, and for second
 *   candles (keyless refuses them). The Demo plan has 10,000 credits a month, so the key gets a daily allowance
 *   (monthly credits / 31, shared through Redis); once it is used up the key rests until 00:00 UTC.
 * - Priorities: `low` = preloads (free lane only, idle slots); default = a visitor's chart; `soft` = fallbacks for
 *   other data (prices, stats, feeds): free lane only, and only when no more than one visitor request is waiting.
 * - A 429 holds that lane back for 12 s. A refused key (401/403/429) rests the key for a while.
 * - The owner is told (admin bot) when the key's allowance runs out or the key is refused (audit O4).
 *
 * Environment: COINGECKO_API_KEY, COINGECKO_API_PLAN=demo|pro, COINGECKO_RATE_PER_MIN, COINGECKO_MONTHLY_CREDITS,
 * COINGECKO_DEV_DAILY_CREDITS (all optional).
 */
import { sharedRateLimit } from './redis';

const env = (name: string) => (process.env[name] || ((import.meta.env ?? {}) as Record<string, string | undefined>)[name] || '').trim();
const API_KEY = env('COINGECKO_API_KEY');
const API_PLAN = env('COINGECKO_API_PLAN') === 'pro' ? 'pro' : 'demo';
const KEYED = API_PLAN === 'pro' ? 'https://pro-api.coingecko.com/api/v3/onchain' : 'https://api.coingecko.com/api/v3/onchain';
const KEY_HEADER: Record<string, string> = !API_KEY ? {} : API_PLAN === 'pro' ? { 'x-cg-pro-api-key': API_KEY } : { 'x-cg-demo-api-key': API_KEY };
const KEYLESS = 'https://api.geckoterminal.com/api/v2';
const RATE_PER_MIN = Number(env('COINGECKO_RATE_PER_MIN')) || (API_PLAN === 'pro' ? 250 : 90);
/** Credits the key may spend per UTC day. Local development gets a small allowance of its own (audit O2): it uses the
 *  same key as production. */
const MONTHLY_CREDITS = Number(env('COINGECKO_MONTHLY_CREDITS')) || (API_PLAN === 'pro' ? 500_000 : 10_000);
const DAILY_CREDITS = import.meta.env.DEV ? (Number(env('COINGECKO_DEV_DAILY_CREDITS')) || 40) : Math.floor(MONTHLY_CREDITS / 31);

type Lane = 'free' | 'key';
const LANES: Lane[] = ['free', 'key'];
const SPACING: Record<Lane, number> = { free: 6_000, key: Math.ceil(60_000 / RATE_PER_MIN) };
const lanes: Record<Lane, { last: number; hold: number }> = { free: { last: 0, hold: 0 }, key: { last: 0, hold: 0 } };
/** The key rests until this time (allowance used up, or refused). */
let keyRestUntil = 0;
const keyUsable = () => Boolean(API_KEY) && Date.now() >= keyRestUntil;
const nextUtcMidnight = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };
/** Past this wait a visitor's request gives up ("busy") instead of making the visitor wait. */
const MAX_WAIT_MS = 12_000;

/** `low` = preload; `soft` = non-chart fallback (see the header). Mutable: a waiting preload can be promoted. */
export type GeckoPriority = { low: boolean; soft?: boolean };
export type GeckoResult = { status: number; body: unknown };
type Need = { priority: GeckoPriority; needsKey: boolean };
type Job = Need & { start: (lane: Lane | null) => void };

const queue: Job[] = [];
let dispatcher: ReturnType<typeof setTimeout> | null = null;

const urgent = (job: Need) => !job.priority.low && !job.priority.soft;
/** Which lanes may run this job: the key only for visitors' charts (and second candles, which only the key serves). */
const lanesFor = (job: Need): Lane[] => (job.needsKey ? (keyUsable() ? ['key'] : []) : urgent(job) && keyUsable() ? ['free', 'key'] : ['free']);
const readyAt = (lane: Lane) => Math.max(lanes[lane].last + SPACING[lane], lanes[lane].hold);
/** Visitors' requests first, then fallbacks, then preloads. */
const rank = (job: Need) => (urgent(job) ? 0 : job.priority.low ? 2 : 1);

/** Starts waiting calls as lanes free up. Call it after promoting a waiting job's priority. */
export function geckoDispatch() {
  if (dispatcher) return;
  // Jobs no lane can serve any more (the key went to rest while they waited) finish now as "busy".
  for (let i = queue.length - 1; i >= 0; i -= 1) if (!lanesFor(queue[i]).length) queue.splice(i, 1)[0].start(null);
  if (!queue.length) return;
  const wanted = LANES.filter((lane) => queue.some((job) => lanesFor(job).includes(lane)));
  const next = Math.min(...wanted.map(readyAt));
  dispatcher = setTimeout(() => {
    dispatcher = null;
    const at = Date.now();
    for (const lane of LANES) {
      if (readyAt(lane) > at) continue;
      const job = queue.filter((item) => lanesFor(item).includes(lane)).sort((a, b) => rank(a) - rank(b))[0];
      if (!job) continue;
      queue.splice(queue.indexOf(job), 1);
      lanes[lane].last = at;
      job.start(lane);
    }
    geckoDispatch();
  }, Math.max(0, next - Date.now()));
}

/** True while every usable lane is held back (fallbacks skip GeckoTerminal then instead of queueing). */
export const geckoHeld = () => Date.now() < lanes.free.hold && (!keyUsable() || Date.now() < lanes.key.hold);

async function tellOwner(kind: string, text: string) {
  if (import.meta.env.DEV) return;
  const { warnOwner } = await import('./owner-log');
  warnOwner(`gecko-${kind}`, text);
}

/** One credit from today's allowance; false (and the key rests until 00:00 UTC) when it is used up. */
async function takeCredit() {
  const over = await sharedRateLimit('coingecko-credits', 'day', DAILY_CREDITS, 86_400).catch(() => 0);
  if (!over) return true;
  keyRestUntil = nextUtcMidnight();
  void tellOwner('allowance', `CoinGecko: today's ${DAILY_CREDITS} key credits are used up. Charts run on the free keyless API (10/min) until 00:00 UTC; 1s candles are off until then.`);
  return false;
}

/** One GeckoTerminal / CoinGecko call through the shared queue. Returns status 429 ("busy") instead of waiting too
 *  long; second candles without a usable key return 402. */
export async function geckoUpstream(path: string, priority: GeckoPriority = { low: false }): Promise<GeckoResult> {
  const needsKey = /\/ohlcv\/second\b/.test(path);
  const need: Need = { priority, needsKey };
  if (!lanesFor(need).length) return { status: needsKey ? 402 : 429, body: null };
  if (priority.soft) {
    if (queue.filter(urgent).length > 1 || geckoHeld() || queue.filter((item) => item.priority.soft).length >= 6) return { status: 429, body: null };
  } else if (!priority.low) {
    // Throughput of the lanes this request may use: too many visitors ahead = "busy" now rather than a long wait.
    const perMs = lanesFor(need).reduce((sum, lane) => sum + 1 / SPACING[lane], 0);
    if ((queue.filter(urgent).length + 1) / perMs > MAX_WAIT_MS) return { status: 429, body: null };
  }
  if (priority.low && queue.length >= 40) return { status: 429, body: null };
  let lane = await new Promise<Lane | null>((resolve) => { queue.push({ ...need, start: resolve }); geckoDispatch(); });
  if (!lane) return { status: needsKey ? 402 : 429, body: null };
  if (lane === 'key' && !(await takeCredit())) {
    if (needsKey) return { status: 402, body: null };
    lane = 'free';
  }
  const call = (which: Lane) => fetch(`${which === 'key' ? KEYED : KEYLESS}${path}`, {
    headers: { accept: 'application/json', ...(which === 'key' ? KEY_HEADER : {}) }, signal: AbortSignal.timeout(8_000),
  });
  let response: Response;
  try {
    response = await call(lane);
    if (lane === 'key' && [401, 403, 429].includes(response.status)) {
      // The key was refused (credits used up or throttled): it rests, and this call is retried keyless now.
      const minutes = response.status === 429 ? 10 : 60;
      keyRestUntil = Date.now() + minutes * 60_000;
      void tellOwner('refused', `CoinGecko refused the API key (${response.status}). Charts use the free keyless API for ${minutes} min; check credits on the CoinGecko dashboard.`);
      if (needsKey) return { status: 402, body: null };
      lane = 'free';
      response = await call('free');
    }
  } catch {
    return { status: 504, body: null };
  }
  // Told to slow down: hold that lane back for a while.
  if (response.status === 429) lanes[lane].hold = Date.now() + 12_000;
  if (!response.ok) return { status: response.status, body: null };
  try { return { status: 200, body: await response.json() as unknown }; } catch { return { status: 502, body: null }; }
}

/* ---------- Typed helpers (all `soft` priority unless told otherwise) ---------- */

const SOFT: GeckoPriority = { low: false, soft: true };
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
/** GeckoTerminal ids look like "solana_So111…" / "base_0xabc…": the part after the network. */
const idAddress = (id: unknown, network: string) => (typeof id === 'string' && id.startsWith(`${network}_`) ? id.slice(network.length + 1) : '');

export type GeckoToken = { address: string; name: string; symbol: string; imageUrl: string | null; priceUsd: number; fdvUsd: number; marketCapUsd: number; liquidityUsd: number };

/** Token info and price: `/networks/{net}/tokens/{addr}`. Null when busy or unknown. */
export async function geckoToken(network: string, address: string, priority: GeckoPriority = SOFT): Promise<GeckoToken | null> {
  const result = await geckoUpstream(`/networks/${network}/tokens/${encodeURIComponent(address)}`, priority);
  const a = (result.body as { data?: { attributes?: Record<string, unknown> } } | null)?.data?.attributes;
  if (!a) return null;
  const image = typeof a.image_url === 'string' && /^https:\/\//.test(a.image_url) ? a.image_url : null;
  return {
    address: String(a.address || address), name: String(a.name || ''), symbol: String(a.symbol || ''), imageUrl: image,
    priceUsd: num(a.price_usd), fdvUsd: num(a.fdv_usd), marketCapUsd: num(a.market_cap_usd), liquidityUsd: num(a.total_reserve_in_usd),
  };
}

/** USD prices for up to 30 tokens in one call: `/simple/networks/{net}/token_price/{a,b,…}`. Missing = no price. */
export async function geckoTokenPrices(network: string, addresses: string[], priority: GeckoPriority = SOFT): Promise<Map<string, number> | null> {
  const list = [...new Set(addresses)].slice(0, 30);
  if (!list.length) return new Map();
  const result = await geckoUpstream(`/simple/networks/${network}/token_price/${list.map(encodeURIComponent).join(',')}`, priority);
  if (result.status !== 200) return null;
  const prices = (result.body as { data?: { attributes?: { token_prices?: Record<string, string | null> } } } | null)?.data?.attributes?.token_prices ?? {};
  const out = new Map<string, number>();
  for (const [address, value] of Object.entries(prices)) {
    const price = num(value);
    if (price > 0) out.set(address.startsWith('0x') ? address.toLowerCase() : address, price);
  }
  return out;
}

export type GeckoPool = {
  network: string; address: string; name: string;
  baseToken: { address: string; name: string; symbol: string; imageUrl: string | null };
  quoteTokenAddress: string;
  priceUsd: number; liquidityUsd: number; volume24hUsd: number; fdvUsd: number; marketCapUsd: number;
  change: { m5: number; h1: number; h6: number; h24: number };
  buys1h: number; sells1h: number; buys24h: number; sells24h: number; createdAt: number | null;
};

type RawPool = { id?: string; attributes?: Record<string, any>; relationships?: { base_token?: { data?: { id?: string } }; quote_token?: { data?: { id?: string } }; network?: { data?: { id?: string } } } };
type RawIncluded = { id?: string; type?: string; attributes?: Record<string, any> };

function mapPools(body: unknown, fallbackNetwork: string): GeckoPool[] {
  const data = (body as { data?: RawPool[] } | null)?.data;
  if (!Array.isArray(data)) return [];
  const included = new Map(((body as { included?: RawIncluded[] }).included ?? []).filter((item) => item?.type === 'token' && item.id).map((item) => [item.id as string, item.attributes ?? {}]));
  return data.flatMap((pool) => {
    const a = pool.attributes;
    if (!a?.address) return [];
    const network = pool.relationships?.network?.data?.id || fallbackNetwork || String(pool.id || '').split('_')[0];
    const baseId = pool.relationships?.base_token?.data?.id;
    const quoteId = pool.relationships?.quote_token?.data?.id;
    const base = baseId ? included.get(baseId) ?? {} : {};
    const [baseName] = String(a.name || '').split(' / ');
    const tx = a.transactions ?? {};
    const change = a.price_change_percentage ?? {};
    const image = typeof base.image_url === 'string' && /^https:\/\//.test(base.image_url) ? base.image_url : null;
    const created = Date.parse(String(a.pool_created_at || ''));
    return [{
      network, address: String(a.address), name: String(a.name || ''),
      baseToken: { address: String(base.address || idAddress(baseId, network)), name: String(base.name || baseName || ''), symbol: String(base.symbol || baseName || ''), imageUrl: image },
      quoteTokenAddress: idAddress(quoteId, network), priceUsd: num(a.base_token_price_usd),
      liquidityUsd: num(a.reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24), fdvUsd: num(a.fdv_usd), marketCapUsd: num(a.market_cap_usd),
      change: { m5: num(change.m5), h1: num(change.h1), h6: num(change.h6), h24: num(change.h24) },
      buys1h: num(tx.h1?.buys), sells1h: num(tx.h1?.sells), buys24h: num(tx.h24?.buys), sells24h: num(tx.h24?.sells),
      createdAt: Number.isFinite(created) ? created : null,
    }];
  });
}

/** A token's pools, most liquid first: `/networks/{net}/tokens/{addr}/pools`. Null when busy. */
export async function geckoTokenPools(network: string, address: string, priority: GeckoPriority = SOFT): Promise<GeckoPool[] | null> {
  const result = await geckoUpstream(`/networks/${network}/tokens/${encodeURIComponent(address)}/pools?page=1&include=base_token`, priority);
  if (result.status !== 200) return null;
  return mapPools(result.body, network);
}

/** Up to 30 pools by address in one call: `/networks/{net}/pools/multi/{a,b,…}`. Null when busy. */
export async function geckoPoolsByAddress(network: string, addresses: string[], priority: GeckoPriority = SOFT): Promise<GeckoPool[] | null> {
  const list = [...new Set(addresses)].slice(0, 30);
  if (!list.length) return [];
  const result = await geckoUpstream(`/networks/${network}/pools/multi/${list.map(encodeURIComponent).join(',')}`, priority);
  if (result.status !== 200) return null;
  return mapPools(result.body, network);
}

/** Pool search across networks: `/search/pools?query=`. Null when busy. */
export async function geckoSearchPools(query: string, priority: GeckoPriority = SOFT): Promise<GeckoPool[] | null> {
  const result = await geckoUpstream(`/search/pools?query=${encodeURIComponent(query)}&page=1&include=base_token`, priority);
  if (result.status !== 200) return null;
  return mapPools(result.body, '');
}

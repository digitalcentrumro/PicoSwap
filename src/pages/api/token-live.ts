import type { APIRoute } from 'astro';
import { geckoPoolsByAddress } from '../../server/gecko';
import { geckoNetwork } from '../../lib/gecko-networks';
import { sharedRateLimit } from '../../server/redis';
import { clientIp } from '../../server/client-ip';

/**
 * Live price for one DEX pair, for the token chart's moving last candle and for pairs GeckoTerminal has no candles for.
 * Source: DEX Screener's pairs API (free, about 300 calls a minute; it lists every pair it shows, including Uniswap v4
 * pools and new chains). Every viewer of a pair shares one call per few seconds, calls leave at least SPACING_MS apart,
 * and the server keeps a rolling price history per pair while anyone watches it, so a pair without candle history
 * still gets a real chart.
 */
export const prerender = false;

const API = 'https://api.dexscreener.com/latest/dex/pairs';
const FRESH_MS = 4_000;
/** ≤ 240 upstream calls a minute, under DEX Screener's ~300. */
const SPACING_MS = 250;
const MAX_QUEUE_MS = 3_000;
const TICK_GAP_MS = 4_000;
/** Six hours of ticks at one every ~5 s. */
const MAX_TICKS = 4_320;
const FORGET_MS = 6 * 60 * 60_000;
const MAX_PAIRS = 2_000;
/**
 * Fallback while DEX Screener is backing us off (429, errors, timeouts): GeckoTerminal's multi-pool endpoint, at its
 * "soft" priority (never ahead of charts, gives up when busy). Its slots are scarce (≈10 a minute keyless), so a pair is
 * refreshed from it at most every FALLBACK_EVERY_MS.
 */
const FALLBACK_EVERY_MS = 30_000;
let dexBackoffUntil = 0;

type Tick = [number, number]; // [unix seconds, USD price]
type Change = { m5?: number; h1?: number; h6?: number; h24?: number };
type Entry = { at: number; price: number | null; change: Change; ticks: Tick[]; seen: number };

const pairs = new Map<string, Entry>();
const inFlight = new Map<string, Promise<void>>();
let nextSlot = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? 'public, max-age=3' : 'no-store' },
});

function forgetIdle() {
  if (pairs.size < MAX_PAIRS) return;
  const now = Date.now();
  for (const [key, entry] of pairs) if (now - entry.seen > FORGET_MS) pairs.delete(key);
  // Still full: drop the least recently viewed.
  if (pairs.size >= MAX_PAIRS) [...pairs].sort((a, b) => a[1].seen - b[1].seen).slice(0, pairs.size - MAX_PAIRS + 100).forEach(([key]) => pairs.delete(key));
}

type PairData = { pairAddress?: string; priceUsd?: string; priceChange?: Change };

function apply(entry: Entry, data: PairData | null) {
  entry.at = Date.now();
  if (!data) return;
  const price = Number(data.priceUsd);
  if (Number.isFinite(price) && price > 0) {
    entry.price = price;
    const last = entry.ticks.at(-1);
    const second = Math.floor(entry.at / 1000);
    if (!last || entry.at - last[0] * 1000 >= TICK_GAP_MS) entry.ticks.push([second, price]);
    else last[1] = price;
    if (entry.ticks.length > MAX_TICKS) entry.ticks.splice(0, entry.ticks.length - MAX_TICKS);
  }
  entry.change = data.priceChange ?? {};
}

/**
 * Refreshes are gathered for a moment and sent per chain, up to 30 pairs per call (DEX Screener's pairs endpoint takes a
 * comma-separated list), so many watched pairs cost a few calls instead of one each.
 */
const BATCH = 30;
const GATHER_MS = 40;
const waiting = new Map<string, Map<string, { pair: string; entry: Entry; done: Array<() => void> }>>();
let gatherTimer: ReturnType<typeof setTimeout> | null = null;

function refresh(chain: string, pair: string, entry: Entry) {
  return new Promise<void>((resolve) => {
    let byChain = waiting.get(chain);
    if (!byChain) { byChain = new Map(); waiting.set(chain, byChain); }
    const key = pair.toLowerCase();
    const item = byChain.get(key);
    if (item) item.done.push(resolve); else byChain.set(key, { pair, entry, done: [resolve] });
    gatherTimer ??= setTimeout(() => { gatherTimer = null; void flush(); }, GATHER_MS);
  });
}

async function flush() {
  const batches = [...waiting].flatMap(([chain, byChain]) => {
    const items = [...byChain.values()];
    const out = [];
    for (let i = 0; i < items.length; i += BATCH) out.push({ chain, items: items.slice(i, i + BATCH) });
    return out;
  });
  waiting.clear();
  await Promise.all(batches.map(async ({ chain, items }) => {
    try {
      // Take the next free slot; when the queue is already long, keep the prices we have rather than pile up.
      const now = Date.now();
      const slot = Math.max(now, nextSlot);
      if (slot - now > MAX_QUEUE_MS) return;
      nextSlot = slot + SPACING_MS;
      if (slot > now) await new Promise((done) => setTimeout(done, slot - now));
      const list = items.map((item) => encodeURIComponent(item.pair)).join(',');
      if (Date.now() < dexBackoffUntil) { await fromGecko(chain, items); return; }
      const response = await fetch(`${API}/${encodeURIComponent(chain)}/${list}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5_000) })
        .catch(() => null);
      if (!response || response.status === 429 || !response.ok) {
        const pause = response?.status === 429 ? 10_000 : 5_000;
        nextSlot = Math.max(nextSlot, Date.now() + pause);
        dexBackoffUntil = Date.now() + pause;
        await fromGecko(chain, items);
        return;
      }
      const body = await response.json() as { pairs?: PairData[] | null; pair?: PairData | null };
      const found = new Map((body.pairs ?? (body.pair ? [body.pair] : [])).map((data) => [String(data.pairAddress || '').toLowerCase(), data]));
      // A single pair may come back without its address on some chains: match it by position then.
      for (const item of items) apply(item.entry, found.get(item.pair.toLowerCase()) ?? (items.length === 1 ? (body.pairs?.[0] ?? body.pair ?? null) : null));
    } catch { /* keep the prices we have */ }
    finally { for (const item of items) for (const done of item.done) done(); }
  }));
}

/** GeckoTerminal prices for pairs DEX Screener couldn't refresh: only pairs with no price or one older than
 *  FALLBACK_EVERY_MS. A busy GeckoTerminal leaves the prices as they are. */
async function fromGecko(chain: string, items: Array<{ pair: string; entry: Entry }>) {
  const network = geckoNetwork(chain);
  const due = items.filter((item) => item.entry.price == null || Date.now() - item.entry.at >= FALLBACK_EVERY_MS);
  if (!network || !due.length) return;
  const found = await geckoPoolsByAddress(network, due.map((item) => item.pair)).catch(() => null);
  if (!found) return;
  const byAddress = new Map(found.map((pool) => [pool.address.toLowerCase(), pool]));
  for (const item of due) {
    const pool = byAddress.get(item.pair.toLowerCase());
    if (pool && pool.priceUsd > 0) apply(item.entry, { pairAddress: pool.address, priceUsd: String(pool.priceUsd), priceChange: pool.change });
  }
}

export const GET: APIRoute = async ({ url, request, clientAddress }) => {
  const chain = url.searchParams.get('chain') || '';
  const pair = url.searchParams.get('pair') || '';
  const withHistory = url.searchParams.get('history') === '1';
  if (!/^[a-z0-9_-]{2,32}$/.test(chain) || !/^[A-Za-z0-9]{32,66}$/.test(pair)) return json({ error: 'Unsupported price request.' }, 400);

  // Only 0x addresses are lowercased: Solana pair addresses are case-sensitive (review X3).
  const key = `${chain}:${pair.startsWith('0x') ? pair.toLowerCase() : pair}`;
  let entry = pairs.get(key);
  // A pair nobody is watching yet adds to the shared DEX Screener queue: at most 60 new pairs a minute per visitor (X4).
  if (!entry && await sharedRateLimit('token-live-new', clientIp(request, clientAddress), 60, 60)) return json({ error: 'Too many price requests. Try again shortly.' }, 429);
  if (!entry) { forgetIdle(); entry = { at: 0, price: null, change: {}, ticks: [], seen: 0 }; pairs.set(key, entry); }
  entry.seen = Date.now();

  if (Date.now() - entry.at >= FRESH_MS) {
    let pending = inFlight.get(key);
    if (!pending) {
      pending = refresh(chain, pair, entry).catch(() => undefined).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    await pending;
  }
  if (entry.price == null) return json({ error: 'No live price for this pair yet.' }, 503);
  return json({
    price: entry.price,
    time: entry.ticks.at(-1)?.[0] ?? Math.floor(entry.at / 1000),
    change: entry.change,
    ...(withHistory ? { ticks: entry.ticks } : {}),
  });
};

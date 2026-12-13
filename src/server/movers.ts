import { assetGroup, isStablecoinSymbol } from '../lib/stablecoins';
import { cached, cacheGet, cacheSet, tryLock } from './redis';
import type { EmbeddedMovers } from '../lib/movers';

/**
 * Best and worst performing tokens for the Swap page's movers bar.
 *
 * Source: CoinGecko's 250 most traded coins with their 24-hour change (one call), mapped to a token PicoSwap can swap
 * through CoinGecko's coin → platform list (one call a day) and Relay's token list (decimals and "Relay knows it",
 * kept a week per token). Real coins only, so a faked pool can't put a scam at the top. No stablecoins, one entry per
 * asset (WETH, stETH, cbBTC… count as ETH / BTC). Native coins (ETH, SOL, BNB, POL, AVAX, HYPE) are their chain's
 * native token; BTC is cbBTC on Base.
 *
 * A background job refreshes it every 10 minutes, and every page carries the list (moversForPage), so no visitor waits
 * or sees "Loading…". Should the job not run
 * (BACKGROUND_JOBS_ENABLED=false), an empty or old copy still starts one refresh when /api/movers is read.
 * (GeckoTerminal was tried first: its keyless API is shared with the charts and often answers 429.)
 */

const COINGECKO = 'https://api.coingecko.com/api/v3';
const RELAY_API = 'https://api.relay.link';
const env = (name: string) => (process.env[name] || ((import.meta.env ?? {}) as Record<string, string | undefined>)[name] || '').trim();
const EVM_NATIVE = '0x0000000000000000000000000000000000000000';
const SOLANA = 792703809;

/** CoinGecko platform id → Relay chain id (the chains the bar uses). */
export const MOVER_PLATFORMS: Record<string, number> = {
  ethereum: 1, base: 8453, 'arbitrum-one': 42161, solana: SOLANA, 'binance-smart-chain': 56, 'polygon-pos': 137,
  hyperevm: 999, 'optimistic-ethereum': 10, avalanche: 43114,
};
/** Coins that are a chain's own coin (no contract), and BTC as cbBTC on Base. */
export const NATIVE_COINS: Record<string, { chainId: number; address: string; decimals: number }> = {
  ethereum: { chainId: 1, address: EVM_NATIVE, decimals: 18 },
  solana: { chainId: SOLANA, address: '11111111111111111111111111111111', decimals: 9 },
  binancecoin: { chainId: 56, address: EVM_NATIVE, decimals: 18 },
  'polygon-ecosystem-token': { chainId: 137, address: EVM_NATIVE, decimals: 18 },
  'avalanche-2': { chainId: 43114, address: EVM_NATIVE, decimals: 18 },
  hyperliquid: { chainId: 999, address: EVM_NATIVE, decimals: 18 },
  bitcoin: { chainId: 8453, address: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', decimals: 8 },
};
/** Wrapped and staked forms that are the same asset as a major (beyond lib/stablecoins' groups). */
const SAME_ASSET: Record<string, string> = {
  STETH: 'ETH', WSTETH: 'ETH', CBETH: 'ETH', WEETH: 'ETH', RETH: 'ETH', UETH: 'ETH', METH: 'ETH', EZETH: 'ETH', WBETH: 'ETH',
  UBTC: 'BTC', LBTC: 'BTC', SOLVBTC: 'BTC', USOL: 'SOL', JITOSOL: 'SOL', MSOL: 'SOL', JUPSOL: 'SOL', BNSOL: 'SOL',
};
const assetOf = (symbol: string) => { const key = symbol.trim().toUpperCase(); return SAME_ASSET[key] ?? assetGroup(key) ?? key; };

const PER_SIDE = 12;
const KEY = 'movers:swap:v5';
const FRESH_MS = 15 * 60_000;

export type SwapMover = { chainId: number; address: string; symbol: string; name: string; decimals: number; logo: string | null; change: number; volumeUsd: number };
export type SwapMovers = { best: SwapMover[]; worst: SwapMover[]; at: number };
/** A ranked coin before Relay has given its decimals (natives know theirs already). */
export type MoverCandidate = Omit<SwapMover, 'decimals'> & { decimals: number | null };

type Market = { id?: string; symbol?: string; name?: string; image?: string; total_volume?: number; price_change_percentage_24h?: number | null };
type CoinPlatforms = { id?: string; platforms?: Record<string, string | null> };
const num = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };

/** CoinGecko markets + platforms → coins PicoSwap can swap, each on its home chain among ours. */
export function candidatesFromMarkets(markets: unknown, platforms: Map<string, Record<string, string | null>>): MoverCandidate[] {
  if (!Array.isArray(markets)) return [];
  return (markets as Market[]).flatMap((coin): MoverCandidate[] => {
    const id = String(coin.id ?? '');
    const symbol = String(coin.symbol ?? '').toUpperCase();
    const change = num(coin.price_change_percentage_24h);
    if (!id || !symbol || !change || Math.abs(change) > 900 || isStablecoinSymbol(symbol)) return [];
    const logo = typeof coin.image === 'string' && /^https:\/\//.test(coin.image) && !/missing/i.test(coin.image) ? coin.image : null;
    const base = { symbol, name: String(coin.name ?? symbol), logo, change, volumeUsd: num(coin.total_volume) };
    const native = NATIVE_COINS[id];
    if (native) return [{ ...base, ...native }];
    const listed = Object.entries(platforms.get(id) ?? {}).filter(([platform, address]) => MOVER_PLATFORMS[platform] && address);
    // CoinGecko lists a coin's home chain first, mostly: keep Solana or Base when first, else prefer Ethereum when the
    // coin is there (APE listed BNB Chain first).
    const eth = listed.find(([platform]) => platform === 'ethereum');
    const home = listed[0] && (listed[0][0] === 'solana' || listed[0][0] === 'base' || !eth) ? listed[0] : eth;
    return home ? [{ ...base, chainId: MOVER_PLATFORMS[home[0]], address: String(home[1]), decimals: null }] : [];
  });
}

/** One entry per asset (the busiest), then the best and worst `perSide` by 24-hour change. */
export function rankMovers<T extends { symbol: string; change: number; volumeUsd: number }>(candidates: T[], perSide = PER_SIDE): { best: T[]; worst: T[] } {
  const byAsset = new Map<string, T>();
  for (const item of candidates) {
    const key = assetOf(item.symbol);
    const seen = byAsset.get(key);
    if (!seen || item.volumeUsd > seen.volumeUsd) byAsset.set(key, item);
  }
  const all = [...byAsset.values()];
  return {
    best: all.filter((item) => item.change > 0).sort((a, b) => b.change - a.change).slice(0, perSide),
    worst: all.filter((item) => item.change < 0).sort((a, b) => a.change - b.change).slice(0, perSide),
  };
}

/** CoinGecko, keyless first; the key (when set) only if the keyless call is refused. */
async function coingecko<T>(path: string): Promise<T | null> {
  const key = env('COINGECKO_API_KEY');
  const pro = env('COINGECKO_API_PLAN') === 'pro';
  const tries: Array<[string, Record<string, string>]> = [[`${COINGECKO}${path}`, {}]];
  if (key) tries.push([pro ? `https://pro-api.coingecko.com/api/v3${path}` : `${COINGECKO}${path}`, pro ? { 'x-cg-pro-api-key': key } : { 'x-cg-demo-api-key': key }]);
  for (const [url, headers] of tries) {
    const response = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (response?.ok) return response.json() as Promise<T>;
  }
  return null;
}

/** Relay's decimals for a token (null when Relay doesn't list it: then PicoSwap can't swap it), kept a week. */
async function relayDecimals(chainId: number, address: string): Promise<number | null> {
  try {
    const value = await cached(`movers-relay:v1:${chainId}:${address.toLowerCase()}`, 7 * 86_400, async () => {
      const apiKey = env('RELAY_API_KEY');
      const response = await fetch(`${RELAY_API}/currencies/v2`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
        body: JSON.stringify({ chainIds: [chainId], address, limit: 1 }),
        signal: AbortSignal.timeout(6_000),
      });
      if (!response.ok) throw new Error(`currencies ${response.status}`);
      const rows = await response.json() as Array<{ chainId: number; address: string; decimals?: number }>;
      const row = rows.find((item) => item.chainId === chainId && item.address.toLowerCase() === address.toLowerCase());
      return Number.isInteger(row?.decimals) ? Number(row!.decimals) : -1;
    });
    return value >= 0 ? value : null;
  } catch {
    return null;
  }
}

/** Ranked candidates → movers with decimals, dropping coins Relay doesn't list, until `PER_SIDE` a side. */
async function settle(side: MoverCandidate[]): Promise<SwapMover[]> {
  const out: SwapMover[] = [];
  for (const item of side) {
    if (out.length >= PER_SIDE) break;
    const decimals = item.decimals ?? await relayDecimals(item.chainId, item.address);
    if (decimals != null) out.push({ ...item, decimals });
  }
  return out;
}

async function refresh() {
  if (!(await tryLock('movers-swap', 90))) return;
  const [markets, list] = await Promise.all([
    coingecko<unknown>('/coins/markets?vs_currency=usd&order=volume_desc&per_page=250&page=1&price_change_percentage=24h'),
    cached('movers-platforms:v1', 86_400, async () => {
      const rows = await coingecko<CoinPlatforms[]>('/coins/list?include_platform=true');
      if (!rows) throw new Error('coins list');
      // Only the platforms PicoSwap trades, to keep the cached copy small.
      return rows.flatMap((row) => {
        const ours = Object.fromEntries(Object.entries(row.platforms ?? {}).filter(([platform, address]) => MOVER_PLATFORMS[platform] && address));
        return row.id && Object.keys(ours).length ? [[row.id, ours] as [string, Record<string, string | null>]] : [];
      });
    }).catch(() => null),
  ]);
  if (!markets) return;
  const ranked = rankMovers(candidatesFromMarkets(markets, new Map(list ?? [])), PER_SIDE * 3);
  const best = await settle(ranked.best);
  const worst = await settle(ranked.worst);
  if (best.length || worst.length) await cacheSet(KEY, { best, worst, at: Date.now() } satisfies SwapMovers, 6 * 3600);
}

/** The last copy (possibly empty); refreshes it in the background when it is missing or older than 15 minutes. */
export async function swapMovers(): Promise<SwapMovers> {
  const copy = await cacheGet<SwapMovers>(KEY);
  if (!copy || Date.now() - copy.at > FRESH_MS) void refresh().catch(() => undefined);
  return copy ?? { best: [], worst: [], at: 0 };
}

/** The list for a page's HTML (cache reads only: a page never waits on CoinGecko). */
export async function moversForPage(): Promise<EmbeddedMovers> {
  const swap = await cacheGet<SwapMovers>(KEY).catch(() => null);
  return { swap: swap?.at ? swap : null };
}

let started = false;
/** Background job: the list every 10 minutes. */
export function startMoversScheduler() {
  if (started) return;
  started = true;
  const swap = () => void refresh().catch((error) => console.error('[movers] swap refresh failed', error instanceof Error ? error.message : 'unknown'));
  setTimeout(swap, 5_000).unref?.();
  setInterval(swap, 10 * 60_000).unref?.();
}

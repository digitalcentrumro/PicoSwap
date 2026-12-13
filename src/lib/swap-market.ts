import { barStart, type ChartInterval } from './chart-shared';
import { CHART_NETWORKS } from './gecko-networks';
import { DEXSCREENER_CHAIN_SLUG_TO_ID, RELAY_BITCOIN_CHAIN_ID, RELAY_SOLANA_CHAIN_ID } from './chain-registry';
import { isStablecoinSymbol } from './stablecoins';
import type { SwapPair, SwapPairToken } from '../components/RelaySwapPanel';

/**
 * The market behind the Swap page's chart (components/SwapHome.tsx): which token a pair is about, and the free spot
 * markets for chain coins. Moved out of the old trade stage and Pro chart (removed 4 Dec 2026).
 */

/** One candle (ms timestamp). */
export type Bar = { timestamp: number; open: number; high: number; low: number; close: number; volume?: number };

/**
 * Spot candles for chain coins with their full price history, free:
 *  - Coinbase Exchange (BTC, ETH, SOL, AVAX, POL, HYPE, MON, CRO, S, XPL, BERA against USD): 300 candles a request. 4h
 *    bars are built from hourly ones and 1W from daily ones (Coinbase has neither size).
 *  - Binance public market data (BNB and CELO, which Coinbase doesn't list; against USDT): 1000 candles a request, every
 *    size native.
 * Weeks start Monday 00:00 UTC on both.
 */
export type SpotMarket = { venue: 'coinbase' | 'binance'; id: string };
/** Chain coins with a free full-history spot market. */
export const SPOT_MARKETS: Record<string, SpotMarket> = {
  BTC: { venue: 'coinbase', id: 'BTC-USD' }, ETH: { venue: 'coinbase', id: 'ETH-USD' }, SOL: { venue: 'coinbase', id: 'SOL-USD' },
  AVAX: { venue: 'coinbase', id: 'AVAX-USD' }, POL: { venue: 'coinbase', id: 'POL-USD' }, BNB: { venue: 'binance', id: 'BNBUSDT' },
  // Chain coins of HyperEVM and Elysium (HYPE), Monad, Cronos, Sonic, Plasma, Berachain and Celo.
  HYPE: { venue: 'coinbase', id: 'HYPE-USD' }, MON: { venue: 'coinbase', id: 'MON-USD' }, CRO: { venue: 'coinbase', id: 'CRO-USD' },
  S: { venue: 'coinbase', id: 'S-USD' }, XPL: { venue: 'coinbase', id: 'XPL-USD' }, BERA: { venue: 'coinbase', id: 'BERA-USD' },
  CELO: { venue: 'binance', id: 'CELOUSDT' },
};

// ---- Coinbase ----
/** Coinbase granularity (seconds) fetched for each interval, and how many of those make one bar. */
const COINBASE_SOURCE: Record<string, [number, number]> = { '1m': [60, 1], '5m': [300, 1], '15m': [900, 1], '1h': [3600, 1], '4h': [3600, 4], '1d': [86400, 1], '1w': [86400, 7] };
/** Requests per first load (300 candles each), fetched side by side. */
const COINBASE_PAGES: Record<string, number> = { '1m': 2, '5m': 2, '15m': 2, '1h': 2, '4h': 4, '1d': 4, '1w': 7 };

async function coinbasePage(product: string, granularity: number, end: number) {
  const span = granularity * 1000 * 300;
  const response = await fetch(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=${granularity}&start=${new Date(end - span).toISOString()}&end=${new Date(end).toISOString()}`);
  if (!response.ok) throw new Error(`Chart data ${response.status}`);
  return response.json() as Promise<number[][]>;
}

/** Bars ending at `end` (ms), oldest first. Coinbase rows: [time, low, high, open, close, volume]. */
async function coinbaseCandles(product: string, interval: ChartInterval, end: number, pages: number): Promise<Bar[]> {
  const [granularity, group] = COINBASE_SOURCE[interval];
  const span = granularity * 1000 * 300;
  const results = await Promise.all(Array.from({ length: pages }, (_, index) => coinbasePage(product, granularity, end - index * span).catch((error) => (index ? [] : Promise.reject(error)))));
  const seen = new Set<number>();
  const rows = results.flat().filter((row) => !seen.has(row[0]) && seen.add(row[0])).sort((a, b) => a[0] - b[0]);
  const bars = rows.map(([time, low, high, open, close, volume]): Bar => ({ timestamp: time * 1000, open, high, low, close, volume }));
  if (group === 1) return bars;
  const merged = new Map<number, Bar>();
  for (const bar of bars) {
    const start = barStart(bar.timestamp, interval);
    const current = merged.get(start);
    merged.set(start, current
      ? { ...current, high: Math.max(current.high, bar.high), low: Math.min(current.low, bar.low), close: bar.close, volume: (current.volume ?? 0) + (bar.volume ?? 0) }
      : { ...bar, timestamp: start });
  }
  return [...merged.values()];
}

// ---- Binance ----
/** Bars ending at `end` (ms), oldest first: one request of up to 1000. Rows: [openTime, open, high, low, close, volume, …]. */
async function binanceCandles(symbol: string, interval: ChartInterval, end: number): Promise<Bar[]> {
  const response = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=1000&endTime=${Math.floor(end)}`);
  if (!response.ok) throw new Error(`Chart data ${response.status}`);
  const rows = await response.json() as Array<[number, string, string, string, string, string]>;
  return rows.map(([time, open, high, low, close, volume]) => ({ timestamp: time, open: Number(open), high: Number(high), low: Number(low), close: Number(close), volume: Number(volume) }));
}

/** Price, 24-hour move, range and volume (USD) from the coin's spot market, for the header beside its chart. */
export async function spotStats(coin: string) {
  const market = SPOT_MARKETS[coin];
  if (!market) return null;
  if (market.venue === 'binance') {
    const response = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${market.id}`);
    if (!response.ok) throw new Error('Market stats are busy.');
    const row = await response.json() as { openPrice: string; highPrice: string; lowPrice: string; lastPrice: string; quoteVolume: string };
    const open = Number(row.openPrice), close = Number(row.lastPrice);
    return { price: close, open, change: open > 0 ? ((close - open) / open) * 100 : null, high: Number(row.highPrice), low: Number(row.lowPrice), volume: Number(row.quoteVolume) };
  }
  const response = await fetch(`https://api.exchange.coinbase.com/products/${market.id}/stats`);
  if (!response.ok) throw new Error('Market stats are busy.');
  const row = await response.json() as { open: string; high: string; low: string; last: string; volume: string };
  const open = Number(row.open), close = Number(row.last);
  return { price: close, open, change: open > 0 ? ((close - open) / open) * 100 : null, high: Number(row.high), low: Number(row.low), volume: Number(row.volume) * close };
}

export function spotCandles(market: SpotMarket, interval: ChartInterval, end = Date.now(), older = false) {
  return market.venue === 'binance'
    ? binanceCandles(market.id, interval, end)
    : coinbaseCandles(market.id, interval, end, older ? 2 : COINBASE_PAGES[interval]);
}

/** Never charted: every USD stablecoin the app knows (shared list: USDG, RLUSD, USD₮0…) plus euro ones. */
const NON_USD_STABLES = new Set(['EURC', 'EURE', 'EURS']);
const NATIVE = /^(0x0{40}|1{32})$/i;
/** Native coins have no pool of their own: chart their wrapped token. */
const WRAPPED: Record<number, string> = {
  [RELAY_SOLANA_CHAIN_ID]: 'So11111111111111111111111111111111111111112',
  1: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  8453: '0x4200000000000000000000000000000000000006',
  10: '0x4200000000000000000000000000000000000006',
  42161: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  137: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
  56: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  43114: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
  // WETH on the other ETH chains (checked against DEX Screener): Linea, zkSync, Scroll, Unichain, Ink, World Chain,
  // Soneium, Abstract.
  59144: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f',
  324: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91',
  534352: '0x5300000000000000000000000000000000000004',
  130: '0x4200000000000000000000000000000000000006',
  57073: '0x4200000000000000000000000000000000000006',
  480: '0x4200000000000000000000000000000000000006',
  1868: '0x4200000000000000000000000000000000000006',
  2741: '0x3439153EB7AF838Ad19d56E1571FBD09333C2809',
  // Arc pays gas in USDC; its WETH is the ETH market there (default pair WETH → USDC).
  // WMNT on Mantle: MNT has no free full-history market, so Mantle's coin charts from its wrapped token (180 days).
  5000: '0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8',
  5042: '0x128cC466B61f542da60c70e3aA11c10e19B84EDB',
};
const SLUG_BY_CHAIN = new Map<number, string>();
for (const [slug, id] of DEXSCREENER_CHAIN_SLUG_TO_ID) if (!SLUG_BY_CHAIN.has(id)) SLUG_BY_CHAIN.set(id, slug);

type Target = { token: SwapPairToken; slug: string; network: string; address: string } | null;

/** A chain's own coin, charted when the form only holds stablecoins. */
const NATIVE_SYMBOL: Record<number, [string, string]> = {
  [RELAY_SOLANA_CHAIN_ID]: ['SOL', 'Solana'], 56: ['BNB', 'BNB'], 137: ['POL', 'Polygon'], 43114: ['AVAX', 'Avalanche'], 5000: ['MNT', 'Mantle'],
};
/** The coin's logo (Hyperliquid's public coin icons); the header hides it quietly if one is missing. */
const nativeLogo = (symbol: string) => `https://app.hyperliquid.xyz/coins/${encodeURIComponent(symbol)}.svg`;
function nativeOf(chainId?: number): SwapPairToken | undefined {
  if (chainId == null || !WRAPPED[chainId]) return undefined;
  const [symbol, name] = NATIVE_SYMBOL[chainId] ?? ['ETH', 'Ether'];
  // With a logo (owner, 25 Nov: USDC → USDC showed SOL/USD with an empty circle where the logo goes).
  return { chainId, address: chainId === RELAY_SOLANA_CHAIN_ID ? '11111111111111111111111111111111' : '0x0000000000000000000000000000000000000000', symbol, name, logo: nativeLogo(symbol) };
}

/** WETH → ETH, WBNB → BNB, MATIC → POL…: a chain coin's own symbol. */
function unwrapSymbol(symbol: string) {
  const upper = symbol.toUpperCase();
  if (upper === 'MATIC' || upper === 'WMATIC') return 'POL';
  return /^W(ETH|BNB|POL|AVAX|SOL|BTC|HYPE|MNT|S|BERA|MON|CRO|XPL|CELO)$/.test(upper) ? upper.slice(1) : upper;
}

function chartTarget(token?: SwapPairToken): Target {
  if (!token) return null;
  const slug = SLUG_BY_CHAIN.get(token.chainId);
  const network = slug ? CHART_NETWORKS[slug] : undefined;
  const address = NATIVE.test(token.address) ? WRAPPED[token.chainId] : token.address;
  return slug && network && address ? { token, slug, network, address } : null;
}

/**
 * The market a pair is about: the token traded (never SOL, ETH or a stablecoin it's paired with), which side of the form
 * it is on, and its chart source (a DEX pool, or a coin's spot market). Used by the Swap page (SwapHome.tsx) for its
 * header, chart and Buy / Sell tabs.
 */
export function tradeMarket(pair: SwapPair) {
  const stable = (item?: SwapPairToken) => Boolean(item && (isStablecoinSymbol(item.symbol) || NON_USD_STABLES.has(item.symbol.trim().toUpperCase())));
  const coinLike = (item?: SwapPairToken) => Boolean(item && (NATIVE.test(item.address) || item.address.toLowerCase() === WRAPPED[item.chainId]?.toLowerCase()));
  const real = (item?: SwapPairToken) => Boolean(item && !stable(item) && !coinLike(item));
  const shown: 'buy' | 'sell' | 'native' = real(pair.buy) ? 'buy' : real(pair.sell) ? 'sell'
    : pair.buy && !stable(pair.buy) ? 'buy' : pair.sell && !stable(pair.sell) ? 'sell' : 'native';
  const chainId = pair.buy?.chainId ?? pair.sell?.chainId;
  const bitcoin = pair.sell?.chainId === RELAY_BITCOIN_CHAIN_ID || pair.buy?.chainId === RELAY_BITCOIN_CHAIN_ID;
  const token = bitcoin ? (pair.sell?.chainId === RELAY_BITCOIN_CHAIN_ID ? pair.sell : pair.buy)
    : shown === 'buy' ? pair.buy : shown === 'sell' ? pair.sell : nativeOf(chainId);
  const target = bitcoin ? null : chartTarget(token);
  const native = Boolean(token && (NATIVE.test(token.address) || token.address.toLowerCase() === WRAPPED[token.chainId]?.toLowerCase()));
  const coin = bitcoin ? 'BTC' : native && token ? unwrapSymbol(token.symbol) : null;
  const spotCoin = coin && SPOT_MARKETS[coin] ? coin : null;
  return { token, shown, bitcoin, native, coin, spotCoin, target, wrapped: token ? WRAPPED[token.chainId] : undefined };
}

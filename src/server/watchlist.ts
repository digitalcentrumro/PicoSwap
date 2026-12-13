import { randomBytes } from 'node:crypto';
import { EVM_CHAIN_CONFIG_BY_ID, RELAY_SOLANA_CHAIN_ID } from '../lib/chain-registry';
import { database } from './db';
import { cacheGet, cacheSet } from './redis';
import { LIMITS } from '../lib/limits';

/**
 * Watchlists: named lists of tokens a signed-in account keeps, to trade, Limit or DCA
 * later. A list can be shared by link (/watchlist?list=<code>): anyone can view it with live numbers and save a copy;
 * the owner's wallet is never shown. Signed-out visitors can only open lists shared with them (owner, 26 Nov).
 * Quotes (price, 24h change, market cap, liquidity, volume, 1h buys/sells, pair age, symbol, name, logo) come from
 * DEX Screener, 30 tokens per request, shared for a minute.
 */
/**
 * Lists an account can keep and tokens per list: one fixed limit for every account (lib/limits.ts, 5 × 30). Lists and
 * tokens an account already has above it stay; only adding more waits. Signed-out visitors can only open lists shared with them.
 */
export type ListAllowance = { limit: number; perList: number };
export async function listAllowance(_account: { address: string; namespace: string }): Promise<ListAllowance> {
  return { limit: LIMITS.watchlists, perList: LIMITS.watchlistTokens };
}
/** "Up to 5 lists." */
export function listLimitMessage(allowance: ListAllowance) {
  return `Up to ${allowance.limit} lists.`;
}
export function tokenLimitMessage(allowance: ListAllowance) {
  return `Up to ${allowance.perList} tokens per list.`;
}
/**
 * Read caps for lists shared by link and imports (adding still stops at LIMITS). Kept at the old top-level size so
 * lists made before the fixed limits still open in full.
 */
export const MAX_LISTS = 10;
export const MAX_PER_LIST = 100;

/** EVM addresses are stored lowercased (one row per token); Solana mints are case-sensitive and kept as typed. */
export const normalizeToken = (chainId: number, token: string) => (chainId === RELAY_SOLANA_CHAIN_ID ? token.trim() : token.trim().toLowerCase());
/** Share codes: 10 characters, letters and digits, unguessable enough for a list of public token addresses. */
export const newShareCode = () => randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).padEnd(10, 'x');

let schemaReady: Promise<void> | null = null;

/** Additive only: two new tables, created the first time a signed-in account uses the watchlist. */
export async function ensureWatchlistSchema() {
  const db = database();
  if (!db) return;
  schemaReady ??= db.query(`
    CREATE TABLE IF NOT EXISTS pico_watchlists (
      id bigserial PRIMARY KEY, account_address text NOT NULL, account_namespace text NOT NULL,
      name text NOT NULL, share_code text UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS pico_watchlists_account_idx ON pico_watchlists (account_address, account_namespace);
    CREATE TABLE IF NOT EXISTS pico_watchlist_items (
      list_id bigint NOT NULL REFERENCES pico_watchlists(id) ON DELETE CASCADE,
      chain_id bigint NOT NULL, token text NOT NULL,
      symbol text NOT NULL DEFAULT '', name text NOT NULL DEFAULT '', logo text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (list_id, chain_id, token)
    );`).then(() => undefined).catch((error) => { schemaReady = null; throw error; });
  await schemaReady;
}

export type WatchQuote = {
  price: number | null; change24h: number | null; marketCap: number | null; liquidity: number | null; volume24h: number | null;
  buys1h: number | null; sells1h: number | null; pairCreatedAt: number | null;
  symbol: string | null; name: string | null; logo: string | null;
};

const slugFor = (chainId: number) => (chainId === RELAY_SOLANA_CHAIN_ID ? 'solana' : EVM_CHAIN_CONFIG_BY_ID.get(chainId)?.dexScreenerSlugs[0]);
const num = (value: unknown) => (Number.isFinite(Number(value)) && value != null ? Number(value) : null);

type Pair = {
  baseToken?: { address?: string; symbol?: string; name?: string };
  priceUsd?: string; priceChange?: { h24?: number }; liquidity?: { usd?: number }; volume?: { h24?: number };
  txns?: { h1?: { buys?: number; sells?: number } }; marketCap?: number; fdv?: number; pairCreatedAt?: number; info?: { imageUrl?: string };
};

/** Live quotes for many tokens. Key: `${chainId}:${token lowercased}`. Tokens DEX Screener doesn't know are left out. */
export async function watchQuotes(tokens: Array<{ chainId: number; token: string }>) {
  const quotes = new Map<string, WatchQuote>();
  const byChain = new Map<number, string[]>();
  const seen = new Set<string>();
  for (const { chainId, token } of tokens) {
    const key = `${chainId}:${token.toLowerCase()}`;
    if (!slugFor(chainId) || seen.has(key)) continue;
    seen.add(key);
    const hit = await cacheGet<WatchQuote>(`watch:quote:v2:${key}`).catch(() => null);
    if (hit) { quotes.set(key, hit); continue; }
    byChain.set(chainId, [...(byChain.get(chainId) ?? []), token]);
  }
  for (const [chainId, list] of byChain) {
    const slug = slugFor(chainId)!;
    for (let i = 0; i < list.length; i += 30) {
      const batch = list.slice(i, i + 30);
      try {
        const response = await fetch(`https://api.dexscreener.com/tokens/v1/${slug}/${batch.map(encodeURIComponent).join(',')}`, { signal: AbortSignal.timeout(8_000) });
        if (!response.ok) continue;
        const pairs = await response.json() as Pair[];
        // The most liquid pair where the token is the base: its numbers and logo are this token's.
        const best = new Map<string, Pair>();
        for (const pair of Array.isArray(pairs) ? pairs : []) {
          const address = String(pair.baseToken?.address || '').toLowerCase();
          if (!address || !(Number(pair.priceUsd) > 0)) continue;
          if ((best.get(address)?.liquidity?.usd ?? -1) < (pair.liquidity?.usd ?? 0)) best.set(address, pair);
        }
        for (const [address, pair] of best) {
          const quote: WatchQuote = {
            price: Number(pair.priceUsd) || null,
            change24h: num(pair.priceChange?.h24),
            marketCap: num(pair.marketCap) || num(pair.fdv),
            liquidity: num(pair.liquidity?.usd),
            volume24h: num(pair.volume?.h24),
            buys1h: num(pair.txns?.h1?.buys),
            sells1h: num(pair.txns?.h1?.sells),
            pairCreatedAt: num(pair.pairCreatedAt),
            symbol: pair.baseToken?.symbol?.slice(0, 20) || null,
            name: pair.baseToken?.name?.slice(0, 60) || null,
            logo: pair.info?.imageUrl || null,
          };
          quotes.set(`${chainId}:${address}`, quote);
          void cacheSet(`watch:quote:v2:${chainId}:${address}`, quote, 60).catch(() => undefined);
        }
      } catch { /* missing quotes show as "—" until the next refresh */ }
    }
  }
  return quotes;
}

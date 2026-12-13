import { PublicKey } from '@solana/web3.js';
import { DEXSCREENER_CHAIN_SLUG_TO_ID, RELAY_SOLANA_CHAIN_ID, getAppChainLabel } from '../lib/chain-registry';
import { cached } from './redis';
import { geckoSearchPools } from './gecko';
import { DEX_SLUG_FOR_NETWORK } from '../lib/gecko-networks';
import { smallTokenImage } from '../lib/small-token-image';

/**
 * Resolves what a user typed (a contract address, a mint, or a $TICKER) to one token on a supported chain,
 * using DEX Screener search (GeckoTerminal's pool search when DEX Screener refuses). When a symbol or EVM address exists on several chains, the one with the most liquidity
 * that actually trades wins (see activeLiquidity).
 * Used by the paste-a-token-address lookup.
 */
export type TokenMatch = { chainId: number; chainLabel: string; address: string; symbol: string; name: string; liquidityUsd: number; volume24hUsd: number; priceUsd: number | null; logoUrl: string | null };

/**
 * Liquidity that counts: capped at 100× the token's 24h volume. Copycat tokens often report huge pool liquidity with no
 * trading at all (a $PENGU copy on Robinhood Chain showed $207M liquidity and $0.02 volume); those rank last.
 */
export const activeLiquidity = (token: Pick<TokenMatch, 'liquidityUsd' | 'volume24hUsd'>) => Math.min(token.liquidityUsd, token.volume24hUsd * 100);

const isEvmAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);
function isSolanaMint(value: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}

type Pair = {
  chainId?: string; baseToken?: { address?: string; symbol?: string; name?: string }; quoteToken?: { address?: string; symbol?: string; name?: string };
  liquidity?: { usd?: number }; volume?: { h24?: number }; priceUsd?: string; info?: { imageUrl?: string };
};

async function dexScreenerSearch(query: string): Promise<Pair[]> {
  const response = await fetch(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(6_000) });
  if (!response.ok) throw new Error(`dexscreener ${response.status}`);
  const body = await response.json() as { pairs?: Pair[] };
  return Array.isArray(body.pairs) ? body.pairs.slice(0, 60) : [];
}

/** GeckoTerminal pool search in DEX Screener's shape (used when DEX Screener refuses). The quote side has only its
 *  address, so symbol searches match base tokens. */
async function geckoSearch(query: string): Promise<Pair[]> {
  const pools = await geckoSearchPools(query);
  if (!pools) throw new Error('geckoterminal busy');
  return pools.flatMap((pool) => {
    const chainId = DEX_SLUG_FOR_NETWORK[pool.network];
    if (!chainId) return [];
    return [{
      chainId, baseToken: { address: pool.baseToken.address, symbol: pool.baseToken.symbol, name: pool.baseToken.name },
      quoteToken: { address: pool.quoteTokenAddress }, liquidity: { usd: pool.liquidityUsd }, volume: { h24: pool.volume24hUsd },
      priceUsd: pool.priceUsd > 0 ? String(pool.priceUsd) : undefined, info: pool.baseToken.imageUrl ? { imageUrl: pool.baseToken.imageUrl } : undefined,
    }];
  });
}

async function search(query: string): Promise<Pair[]> {
  return cached(`dexscreener-search:${query.toLowerCase()}`, 120, async () => {
    try { return await dexScreenerSearch(query); }
    catch (error) { return await geckoSearch(query).catch(() => { throw error; }); }
  }, { staleSeconds: 60 * 60 });
}

/** Up to `limit` distinct tokens matching the query, most actively traded liquidity first. */
export async function findTokens(input: string, limit = 5): Promise<TokenMatch[]> {
  const raw = input.trim().replace(/^\$/, '');
  if (!raw || raw.length > 64 || /\s/.test(raw)) return [];
  const byAddress = isEvmAddress(raw) || isSolanaMint(raw);
  const pairs = await search(raw).catch(() => [] as Pair[]);
  const matches = new Map<string, TokenMatch>();
  for (const pair of pairs) {
    const chainId = DEXSCREENER_CHAIN_SLUG_TO_ID.get(String(pair.chainId || ''));
    if (!chainId) continue;
    for (const side of [pair.baseToken, pair.quoteToken]) {
      const address = String(side?.address || '');
      if (!address) continue;
      const wanted = byAddress ? address.toLowerCase() === raw.toLowerCase() : String(side?.symbol || '').toLowerCase() === raw.toLowerCase();
      if (!wanted) continue;
      const key = `${chainId}:${chainId === RELAY_SOLANA_CHAIN_ID ? address : address.toLowerCase()}`;
      const liquidityUsd = Number(pair.liquidity?.usd) || 0;
      const volume24hUsd = Number(pair.volume?.h24) || 0;
      const existing = matches.get(key);
      const isBase = side === pair.baseToken;
      if (existing) { existing.liquidityUsd += liquidityUsd; existing.volume24hUsd += volume24hUsd; continue; }
      matches.set(key, {
        chainId, chainLabel: getAppChainLabel(chainId), address, symbol: String(side?.symbol || ''), name: String(side?.name || side?.symbol || 'Token'),
        liquidityUsd, volume24hUsd, priceUsd: isBase && Number(pair.priceUsd) > 0 ? Number(pair.priceUsd) : null, logoUrl: isBase && pair.info?.imageUrl ? smallTokenImage(pair.info.imageUrl) : null,
      });
    }
  }
  return [...matches.values()].sort((a, b) => activeLiquidity(b) - activeLiquidity(a) || b.liquidityUsd - a.liquidityUsd).slice(0, limit);
}

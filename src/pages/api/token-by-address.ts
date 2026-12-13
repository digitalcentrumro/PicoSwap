import type { APIRoute } from 'astro';
import { PublicKey } from '@solana/web3.js';
import { RELAY_CHAINS, RELAY_CHAIN_BY_ID, DESTINATION_ONLY_CHAIN_IDS } from '../../lib/chain-registry';
import { cached } from '../../server/redis';
import { activeLiquidity, findTokens } from '../../server/token-lookup';
import { clientIp } from '../../server/client-ip';
import { takeRateLimitToken } from '../../server/rate-limit';

export const prerender = false;

/**
 * GET /api/token-by-address?address=<contract address or mint> → { tokens }: every network PicoSwap can swap on where
 * that address is a token (owner, 4 Dec 2026: "paste a token CA, we match its network; on several chains, let the user
 * pick"). Two sources, asked at once:
 *  - Relay's token list, on every network of the right kind (EVM for 0x…, Solana-type for a mint): the token details
 *    the swap needs (decimals, logo, verified).
 *  - DEX Screener (server/token-lookup.ts): where it actually trades, with liquidity and volume; a network Relay hasn't
 *    listed yet is looked up on Relay once more with its external search.
 * Only networks the swap can buy on are kept; verified first, then the most actively traded. Cached 10 minutes.
 */
type Token = {
  chainId: number; chainName: string; chainIcon: string | null; address: string; symbol: string; name: string; decimals: number;
  logoURI: string; verified: boolean; liquidityUsd: number; volume24hUsd: number; priceUsd: number | null;
};
type RelayCurrency = { chainId: number; address: string; symbol: string; name: string; decimals: number; metadata?: { logoURI?: string; verified?: boolean } };

const isEvm = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);
function isMint(value: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  try { return new PublicKey(value).toBase58() === value; } catch { return false; }
}

async function relaySearch(chainIds: number[], address: string, external = false): Promise<RelayCurrency[]> {
  const apiKey = (process.env.RELAY_API_KEY || import.meta.env.RELAY_API_KEY || '').trim();
  const response = await fetch('https://api.relay.link/currencies/v2', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
    body: JSON.stringify({ chainIds, address, limit: 30, ...(external ? { useExternalSearch: true } : {}) }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return [];
  const rows = await response.json() as unknown;
  return Array.isArray(rows) ? rows as RelayCurrency[] : [];
}

async function lookUp(address: string): Promise<Token[]> {
  const evm = isEvm(address);
  const chainIds = RELAY_CHAINS.filter((chain) => (evm ? chain.vmType === 'evm' : chain.vmType === 'svm') && !DESTINATION_ONLY_CHAIN_IDS.has(chain.id)).map((chain) => chain.id);
  const same = (a: string) => (evm ? a.toLowerCase() === address.toLowerCase() : a === address);
  const [relay, markets] = await Promise.all([
    relaySearch(chainIds, address).catch(() => [] as RelayCurrency[]),
    findTokens(address, 12).catch(() => []),
  ]);
  const found = new Map<number, RelayCurrency>();
  for (const row of relay) if (chainIds.includes(row.chainId) && same(row.address)) found.set(row.chainId, row);
  // Networks where it trades but Relay hasn't listed it yet: ask Relay's external search on each one.
  const missing = [...new Set(markets.map((match) => match.chainId))].filter((id) => chainIds.includes(id) && !found.has(id)).slice(0, 6);
  const extra = await Promise.all(missing.map((id) => relaySearch([id], address, true).catch(() => [] as RelayCurrency[])));
  for (const rows of extra) for (const row of rows) if (chainIds.includes(row.chainId) && same(row.address) && !found.has(row.chainId)) found.set(row.chainId, row);

  return [...found.values()].map((row): Token => {
    const market = markets.find((match) => match.chainId === row.chainId);
    const chain = RELAY_CHAIN_BY_ID.get(row.chainId);
    return {
      chainId: row.chainId, chainName: chain?.displayName || chain?.name || String(row.chainId), chainIcon: null,
      address: row.address, symbol: row.symbol || market?.symbol || '?', name: row.name || market?.name || row.symbol,
      decimals: row.decimals, logoURI: row.metadata?.logoURI || market?.logoUrl || '', verified: Boolean(row.metadata?.verified),
      liquidityUsd: market?.liquidityUsd ?? 0, volume24hUsd: market?.volume24hUsd ?? 0, priceUsd: market?.priceUsd ?? null,
    };
  }).sort((a, b) => Number(b.verified) - Number(a.verified) || activeLiquidity(b) - activeLiquidity(a) || b.liquidityUsd - a.liquidityUsd);
}

export const GET: APIRoute = async (context) => {
  const address = (new URL(context.request.url).searchParams.get('address') || '').trim();
  if (!isEvm(address) && !isMint(address)) return json({ error: 'Paste a token contract address.' }, 400);
  let clientAddress: string | undefined;
  try { clientAddress = context.clientAddress; } catch { clientAddress = undefined; }
  const limited = takeRateLimitToken('token-by-address', clientIp(context.request, clientAddress), { globalCapacity: 600, globalPerSecond: 10, clientCapacity: 20, clientPerSecond: 0.5 });
  if (limited.retryAfterSeconds) return json({ error: 'One moment, then paste again.' }, 429);
  const key = `token-by-address:v1:${isEvm(address) ? address.toLowerCase() : address}`;
  const tokens = await cached(key, 600, () => lookUp(address), { staleSeconds: 3600 }).catch(() => [] as Token[]);
  return json({ tokens }, 200, tokens.length ? 'public, max-age=120' : 'no-store');
};

function json(body: unknown, status: number, cache = 'no-store') {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': cache } });
}

import type { APIRoute } from 'astro';
import { cached, sharedRateLimit } from '../../server/redis';
import { clientIp } from '../../server/client-ip';
import { geckoToken } from '../../server/gecko';
import { geckoNetwork } from '../../lib/gecko-networks';

/**
 * Market cap for the trade header on Swap and Limit & DCA.
 * - A token (`chain` + `token`): DEX Screener's tokens API, from the token's most liquid pair: its market cap, or its
 *   fully diluted value when no circulating supply is known. Shared across viewers for a minute.
 * - Bitcoin and a chain's own coin (`coin`: BTC, SOL, ETH, BNB, POL, AVAX, HYPE, MON, CELO, CRO, S, XPL, BERA, MNT): DEX
 *   pools only know a wrapped supply, so the figure comes from CoinGecko (credited in Powered by). One call covers them all
 *   and is shared for six hours; the page
 *   scales it with the live price, so it stays current while circulating supply barely moves.
 * Either way the price it was measured at comes back too, for that scaling.
 */
export const prerender = false;

type Pair = { priceUsd?: string; marketCap?: number; fdv?: number; liquidity?: { usd?: number }; volume?: { h24?: number }; baseToken?: { address?: string }; info?: { websites?: Array<{ url?: string }> } };
/** liquidityUsd / volume24hUsd / website: the Swap site home's stats and About line (the top pair for a token, CoinGecko's
 *  24h volume for a coin). Optional, so the trade header and other readers are unaffected. */
type Stats = { marketCap: number | null; fdv: number | null; priceUsd: number | null; diluted: boolean; liquidityUsd?: number | null; volume24hUsd?: number | null; website?: string | null };
const SAFE_WEBSITE = /^https:\/\/[^\s"'<>]{3,200}$/;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? 'public, max-age=30' : 'no-store' },
});

const env = (name: string) => (process.env[name] || '').trim();
const COINS: Record<string, string> = {
  BTC: 'bitcoin', SOL: 'solana', ETH: 'ethereum', BNB: 'binancecoin', POL: 'polygon-ecosystem-token', AVAX: 'avalanche-2',
  HYPE: 'hyperliquid', MON: 'monad', CELO: 'celo', CRO: 'crypto-com-chain', S: 'sonic-3', XPL: 'plasma', BERA: 'berachain-bera', MNT: 'mantle',
  // Common coins (the Price · MCap switch on every chart). Same single CoinGecko request.
  XRP: 'ripple', DOGE: 'dogecoin', SUI: 'sui', LINK: 'chainlink', AAVE: 'aave', ENA: 'ethena', TON: 'the-open-network', ARB: 'arbitrum',
  OP: 'optimism', ADA: 'cardano', TRX: 'tron', LTC: 'litecoin', DOT: 'polkadot', NEAR: 'near', APT: 'aptos', UNI: 'uniswap', PEPE: 'pepe',
  WIF: 'dogwifcoin', TAO: 'bittensor', BCH: 'bitcoin-cash', ATOM: 'cosmos', FIL: 'filecoin', INJ: 'injective-protocol', SEI: 'sei-network',
  TIA: 'celestia', JUP: 'jupiter-exchange-solana', ONDO: 'ondo-finance', PENDLE: 'pendle', LDO: 'lido-dao', CRV: 'curve-dao-token',
  BONK: 'bonk', SHIB: 'shiba-inu', FARTCOIN: 'fartcoin', TRUMP: 'official-trump', WLD: 'worldcoin-wld', XLM: 'stellar',
  HBAR: 'hedera-hashgraph', ETC: 'ethereum-classic', ICP: 'internet-computer', RENDER: 'render-token', POPCAT: 'popcat',
};

async function coinStats(): Promise<Record<string, { usd?: number; usd_market_cap?: number; usd_24h_vol?: number }>> {
  return cached('coin-stats:v4', 6 * 60 * 60, async () => {
    const key = env('COINGECKO_API_KEY');
    const pro = env('COINGECKO_API_PLAN') === 'pro';
    const base = key && pro ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
    const headers: Record<string, string> = !key ? {} : pro ? { 'x-cg-pro-api-key': key } : { 'x-cg-demo-api-key': key };
    const response = await fetch(`${base}/simple/price?ids=${Object.values(COINS).join(',')}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true`,
      { headers, signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`CoinGecko ${response.status}`);
    return response.json();
  }, { staleSeconds: 24 * 60 * 60 });
}

async function fromDexScreener(chain: string, token: string): Promise<Stats> {
  const response = await fetch(`https://api.dexscreener.com/tokens/v1/${chain}/${token}`, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`DEX Screener ${response.status}`);
  const pairs = (await response.json()) as Pair[];
  // Only pairs where this token is the base: there the market cap and price are this token's.
  const own = (Array.isArray(pairs) ? pairs : []).filter((pair) => pair.baseToken?.address?.toLowerCase() === token.toLowerCase());
  const top = own.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  const marketCap = Number(top?.marketCap) || null;
  const fdv = Number(top?.fdv) || null;
  const website = top?.info?.websites?.map((entry) => entry.url ?? '').find((url) => SAFE_WEBSITE.test(url)) ?? null;
  return { marketCap: marketCap ?? fdv, fdv, priceUsd: Number(top?.priceUsd) || null, diluted: !marketCap && Boolean(fdv), liquidityUsd: Number(top?.liquidity?.usd) || null, volume24hUsd: Number(top?.volume?.h24) || null, website };
}

export const GET: APIRoute = async ({ url, request, clientAddress }) => {
  const coin = (url.searchParams.get('coin') || '').toUpperCase();
  if (coin) {
    if (!COINS[coin]) return json({ error: 'Unknown coin.' }, 400);
    try {
      const row = (await coinStats())[COINS[coin]];
      return json({ marketCap: Number(row?.usd_market_cap) || null, fdv: null, priceUsd: Number(row?.usd) || null, diluted: false, volume24hUsd: Number(row?.usd_24h_vol) || null } satisfies Stats);
    } catch {
      return json({ error: 'Market data is busy.' }, 502);
    }
  }
  const chain = (url.searchParams.get('chain') || '').toLowerCase();
  const token = url.searchParams.get('token') || '';
  if (!/^[a-z0-9-]{2,30}$/.test(chain) || !/^[A-Za-z0-9]{20,64}$/.test(token)) return json({ error: 'Invalid token.' }, 400);
  try {
    // Stale copies are kept 6 hours: when both sources are busy, the header shows the last known figure, not an error.
    const stats = await cached<Stats>(`token-stats:v2:${chain}:${token.startsWith('0x') ? token.toLowerCase() : token}`, 60, async () => {
      // A miss calls DEX Screener (and maybe the shared GeckoTerminal queue): limited per visitor (review X4).
      if (await sharedRateLimit('token-stats', clientIp(request, clientAddress), 60, 60)) throw new Error('busy');
      try { return await fromDexScreener(chain, token); }
      catch (error) {
        // DEX Screener refused or timed out: GeckoTerminal's token endpoint has the same figures (a "soft" call that never
        // delays charts; it gives up when GeckoTerminal is busy).
        const network = geckoNetwork(chain);
        const found = network ? await geckoToken(network, token) : null;
        if (!found || !(found.priceUsd > 0)) throw error;
        const marketCap = found.marketCapUsd || null;
        const fdv = found.fdvUsd || null;
        return { marketCap: marketCap ?? fdv, fdv, priceUsd: found.priceUsd, diluted: !marketCap && Boolean(fdv) };
      }
    }, { staleSeconds: 6 * 60 * 60 });
    return json(stats);
  } catch {
    return new Response(JSON.stringify({ error: 'Market data is busy. Try again shortly.' }), { status: 502, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'Retry-After': '30' } });
  }
};

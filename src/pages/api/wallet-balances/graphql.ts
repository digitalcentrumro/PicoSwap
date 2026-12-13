import type { APIRoute } from 'astro';
import { sharedRateLimit } from '../../../server/redis';
import { isEvmAddress, isSolanaAddress, loadHoldings, zerionConfigured } from '../../../server/wallet-data';
import { dedupeWalletTokens, relayChainForZerion, SOLANA_NATIVE_MINT, walletTokenAddress } from '../../../lib/zerion-chains';
import { clientIp } from '../../../server/client-ip';

export const prerender = false;

/**
 * Wallet balances for the Relay swap widget's token selector ("Your Tokens", balances next to each token).
 * The widget speaks Codex's GraphQL shape; this answers its two queries from our cached Zerion holdings instead,
 * so it costs nothing extra and never needs a Codex key.
 */
const SVM_NETWORK_ID = 1399811149;
const RELAY_SOLANA = 792703809;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function relayPrice(chainId: number, address: string) {
  try {
    const response = await fetch(`https://api.relay.link/currencies/token/price/v2?address=${encodeURIComponent(address)}&chainId=${chainId}`, { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) return null;
    const price = Number((await response.json() as { price?: number | string }).price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch { return null; }
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  // Per minute, and per hour so one visitor can't use up the day's shared Zerion quota (review X6, 26 Nov).
  const ip = clientIp(request, clientAddress);
  const wait = await sharedRateLimit('wallet-balances', ip, 60, 60) || await sharedRateLimit('wallet-balances-hour', ip, 600, 3600);
  if (wait) return json({ errors: [{ message: 'Too many requests.' }] }, 429);
  let body: { query?: string; variables?: Record<string, any> };
  try { body = await request.json(); } catch { return json({ errors: [{ message: 'Invalid request.' }] }, 400); }
  const query = String(body.query || '');

  if (/getTokenPrices/.test(query)) {
    const inputs = Array.isArray(body.variables?.inputs) ? body.variables.inputs.slice(0, 5) : [];
    const prices = await Promise.all(inputs.map(async (input: { address?: string; networkId?: number }) => {
      const address = String(input?.address || '');
      const networkId = Number(input?.networkId);
      const chainId = networkId === SVM_NETWORK_ID ? RELAY_SOLANA : networkId;
      const lookup = chainId === RELAY_SOLANA && address === 'So11111111111111111111111111111111111111112' ? SOLANA_NATIVE_MINT : address;
      return { address, networkId, priceUsd: address && chainId ? await relayPrice(chainId, lookup) : null };
    }));
    return json({ data: { getTokenPrices: prices } });
  }

  if (/balances\s*\(/.test(query)) {
    const input = body.variables?.input ?? {};
    const wallet = String(input.walletAddress || '').trim();
    // One page only: everything fits under the widget's 200-token cap.
    if (input.cursor || (!isEvmAddress(wallet) && !isSolanaAddress(wallet)) || !zerionConfigured()) return json({ data: { balances: { cursor: null, items: [] } } });
    const networks = new Set((Array.isArray(input.networks) ? input.networks : []).map(Number));
    const holdings = await loadHoldings(wallet).catch(() => []);
    const rows = dedupeWalletTokens(holdings.flatMap((row) => {
      const chainId = relayChainForZerion(row.chain);
      if (!chainId || row.decimals == null || !row.rawQuantity || !((row.valueUsd ?? 0) > 0)) return [];
      const networkId = chainId === RELAY_SOLANA ? SVM_NETWORK_ID : chainId;
      if (networks.size && !networks.has(networkId)) return [];
      const address = walletTokenAddress(chainId, row.address);
      return [{ chainId, address, valueUsd: row.valueUsd, row, networkId }];
    }));
    const items = rows.map(({ chainId, address, row, networkId }) => {
      return {
        balance: row.rawQuantity, balanceUsd: row.valueUsd, tokenPriceUsd: row.priceUsd, liquidityUsd: null,
        tokenAddress: chainId === RELAY_SOLANA && address === SOLANA_NATIVE_MINT ? 'native' : address,
        networkId, token: { symbol: row.symbol, decimals: row.decimals, isScam: false },
      };
    }).slice(0, 200);
    return json({ data: { balances: { cursor: null, items } } });
  }

  return json({ errors: [{ message: 'Unsupported query.' }] }, 400);
};

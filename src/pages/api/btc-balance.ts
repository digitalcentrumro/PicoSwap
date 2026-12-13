import type { APIRoute } from 'astro';
import { sharedRateLimit } from '../../server/redis';
import { clientIp } from '../../server/client-ip';

export const prerender = false;

/** Mainnet Bitcoin addresses: bech32/bech32m (bc1…) and legacy/P2SH (1…, 3…). */
const BITCOIN_ADDRESS = /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/;
const cache = new Map<string, { at: number; btc: number }>();
const FRESH_MS = 30_000;

/**
 * The BTC balance of one Bitcoin wallet (confirmed plus unconfirmed), from mempool.space's public API, cached for 30
 * seconds. Shown in the sidebar and the wallet menu next to the Solana and EVM balances (Zerion has no Bitcoin).
 */
export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const address = (url.searchParams.get('address') || '').trim();
  if (!BITCOIN_ADDRESS.test(address)) return Response.json({ error: 'Enter a valid Bitcoin address.' }, { status: 400 });
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < FRESH_MS) return Response.json({ btc: hit.btc }, { headers: { 'Cache-Control': 'private, max-age=30' } });
  const wait = await sharedRateLimit('btc-balance', clientIp(request, clientAddress), 30, 60);
  if (wait) return Response.json({ error: 'Too many requests. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(wait) } });
  try {
    const response = await fetch(`https://mempool.space/api/address/${address}`, { signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw new Error(`mempool.space ${response.status}`);
    const data = await response.json() as { chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number }; mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number } };
    // Spendable = confirmed, less what's already being spent. Coins still waiting for their first confirmation can't be
    // spent yet (a swap would fail with "No UTXOs"), so they don't count, the same as wallets and Relay's swap form.
    const sats = (data.chain_stats?.funded_txo_sum ?? 0) - (data.chain_stats?.spent_txo_sum ?? 0)
      - (data.mempool_stats?.spent_txo_sum ?? 0);
    const btc = Math.max(0, sats) / 1e8;
    cache.set(address, { at: Date.now(), btc });
    if (cache.size > 5_000) cache.delete(cache.keys().next().value as string);
    return Response.json({ btc }, { headers: { 'Cache-Control': 'private, max-age=30' } });
  } catch {
    return Response.json({ error: 'Bitcoin balance unavailable right now.' }, { status: 502 });
  }
};

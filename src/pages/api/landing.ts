import type { APIRoute } from 'astro';
import { cached } from '../../server/redis';

export const prerender = false;

/**
 * Live coin prices for the wallet balances (BTC, SOL, ETH… in dollars), cached here for 30 seconds so visitors don't each
 * call the price source from the browser. Prices are Hyperliquid's public mark prices (no key needed).
 *   GET /api/landing?kind=markets
 */
const HL = 'https://api.hyperliquid.xyz/info';

async function loadMarkets() {
  const response = await fetch(HL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs' }), signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Price source ${response.status}`);
  const [meta, ctxs] = await response.json() as [{ universe: Array<{ name: string; isDelisted?: boolean }> }, Array<{ markPx: string; prevDayPx: string }>];
  const markets: Record<string, { px: number; prev: number }> = {};
  meta.universe.forEach((asset, i) => {
    const ctx = ctxs[i];
    if (!ctx || asset.isDelisted) return;
    const px = Number(ctx.markPx);
    markets[asset.name] = { px, prev: Number(ctx.prevDayPx) || px };
  });
  if (!markets.BTC) throw new Error('No prices');
  return markets;
}

export const GET: APIRoute = async ({ url }) => {
  if (url.searchParams.get('kind') !== 'markets') return Response.json({ error: 'Unknown kind.' }, { status: 400 });
  try {
    const markets = await cached('landing:markets:v2', 30, loadMarkets, { staleSeconds: 60 * 60 });
    return Response.json(markets, { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } });
  } catch {
    return Response.json({ error: 'Prices are unavailable right now.' }, { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '30' } });
  }
};

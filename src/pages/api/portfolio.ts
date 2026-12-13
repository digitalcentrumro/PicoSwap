import type { APIRoute } from 'astro';
import { sharedRateLimit } from '../../server/redis';
import { isEvmAddress, isSolanaAddress, loadPortfolio, ProviderError, zerionConfigured } from '../../server/wallet-data';
import { clientIp } from '../../server/client-ip';

export const prerender = false;

/** Portfolio + PnL for one wallet address (public on-chain data; cached 2 minutes per wallet). */
export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const address = (url.searchParams.get('address') || '').trim();
  if (!isEvmAddress(address) && !isSolanaAddress(address)) return Response.json({ error: 'Enter a valid EVM or Solana wallet address.' }, { status: 400 });
  if (!zerionConfigured()) return Response.json({ error: 'Portfolio is being set up. Check back soon.' }, { status: 503 });
  // Per minute, and per hour so one visitor can't use up the day's shared Zerion quota (review X6, 26 Nov).
  const ip = clientIp(request, clientAddress);
  const wait = await sharedRateLimit('portfolio', ip, 20, 60) || await sharedRateLimit('portfolio-hour', ip, 150, 3600);
  if (wait) return Response.json({ error: 'Too many portfolio requests. Try again shortly.' }, { status: 429, headers: { 'Retry-After': String(wait) } });
  try {
    // ?fresh=1: holdings read now. The Portfolio page asks for it every time it opens (owner, 4 Dec: always up to date).
    // At most once per 10 s per wallet: a re-open within that gets the copy read seconds ago.
    const fresh = url.searchParams.get('fresh') === '1' && !(await sharedRateLimit('portfolio-fresh', address.toLowerCase(), 1, 10));
    return Response.json(await loadPortfolio(address, fresh), { headers: { 'Cache-Control': fresh ? 'no-store' : 'private, max-age=30' } });
  } catch (error) {
    // No cached copy to fall back on (wallet-data serves the last good one when it has it): a clear "busy" answer.
    const status = error instanceof ProviderError ? error.status : 502;
    // Provider errors already say what happened (busy, today's limit reached, still indexing); anything else is "busy".
    const message = error instanceof ProviderError ? error.message : 'Portfolio data is busy right now. Try again in a minute.';
    return Response.json({ error: message }, { status, headers: [429, 502, 503].includes(status) ? { 'Retry-After': '60' } : {} });
  }
};

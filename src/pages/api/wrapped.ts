import type { APIRoute } from 'astro';
import { database } from '../../server/db';
import { sharedRateLimit } from '../../server/redis';
import { sessionAccount } from '../../server/session';
import { parseWrappedWallets, wrappedFor } from '../../server/wrapped';
import { clientIp } from '../../server/client-ip';

export const prerender = false;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * GET /api/wrapped?wallets=a,b,c (up to 6 EVM or Solana addresses; public on-chain data): PicoSwap Wrapped across those
 * wallets (wallet model v3: the wallets connected on this device). Without ?wallets: the signed-in wallet.
 * Answers { signedIn, wrapped }; `signedIn` is true whenever there were wallets to read.
 */
export const GET: APIRoute = async ({ request, clientAddress, url }) => {
  if (!database()) return json({ error: 'Wrapped is not configured yet.' }, 503);
  const wait = await sharedRateLimit('wrapped', clientIp(request, clientAddress), 20, 60);
  if (wait) return json({ error: 'Too many requests. Try again shortly.' }, 429);
  const raw = url.searchParams.get('wallets');
  let wallets: string[] | null;
  if (raw !== null) {
    wallets = parseWrappedWallets(raw);
    if (!wallets) return json({ error: 'Give 1 to 6 wallet addresses.' }, 400);
  } else {
    const account = await sessionAccount(request).catch(() => null);
    wallets = account ? [account.address] : null;
  }
  if (!wallets) return json({ signedIn: false, wrapped: null });
  try {
    return json({ signedIn: true, wrapped: await wrappedFor(wallets) });
  } catch (error) {
    console.error('[wrapped]', error instanceof Error ? error.message : error);
    return json({ error: 'Your Wrapped is busy. Try again shortly.' }, 503);
  }
};

import type { APIRoute } from 'astro';
import { sharedRateLimit } from '../../../server/redis';
import { clientIp } from '../../../server/client-ip';
import { registerCowOrder } from '../../../server/order-fills';

export const prerender = false;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * The app reports a CoW limit order it just placed (chain + order id). It is recorded only after CoW confirms the order
 * is PicoSwap's (appCode "PicoSwap"); its fills are then synced from CoW for the public daily stats.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (await sharedRateLimit('orders-track', clientIp(request, clientAddress), 20, 60)) return json({ error: 'Too many requests.' }, 429);
  let body: { chainId?: unknown; orderUid?: unknown };
  try { body = await request.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  const result = await registerCowOrder(Number(body.chainId), String(body.orderUid || ''));
  return result === 'saved' ? json({ saved: true }) : json({ saved: false, reason: result }, result === 'not-picoswap' ? 422 : 202);
};

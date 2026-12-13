import type { APIRoute } from 'astro';
import { handleHeliusDelivery, heliusRequestValid } from '../../../server/realtime-alerts';

export const prerender = false;

/** Helius enhanced-transaction webhook. Answers at once (Helius waits only ~1s), then processes. */
export const POST: APIRoute = async ({ request }) => {
  if (!heliusRequestValid(request)) return new Response('Unauthorized', { status: 401 });
  let payload: unknown;
  try { payload = await request.json(); } catch { return new Response('Bad request', { status: 400 }); }
  void handleHeliusDelivery(payload).catch((error) => console.error('Helius delivery failed', error instanceof Error ? error.message : 'unknown'));
  return new Response('ok');
};

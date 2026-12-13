import type { APIRoute } from 'astro';
import { alchemyRequestValid, handleAlchemyDelivery } from '../../../server/realtime-alerts';
import { readLimitedText } from '../../../server/read-body';

export const prerender = false;

/** Alchemy Address Activity webhook, signed with the webhook's signing key (HMAC-SHA256 of the raw body). */
export const POST: APIRoute = async ({ request }) => {
  // Unsigned requests are cheap to refuse: no signature header, an oversized body or a malformed webhook ID never
  // reach JSON parsing or the database lookup of the signing key (review X9, 26 Nov).
  const signature = request.headers.get('x-alchemy-signature');
  if (!signature) return new Response('Unauthorized', { status: 401 });
  const raw = await readLimitedText(request, 1024 * 1024);
  if (raw === null) return new Response('Too large', { status: 413 });
  let payload: { webhookId?: string };
  try { payload = JSON.parse(raw); } catch { return new Response('Bad request', { status: 400 }); }
  if (typeof payload.webhookId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(payload.webhookId) || !(await alchemyRequestValid(raw, signature, payload.webhookId))) {
    return new Response('Unauthorized', { status: 401 });
  }
  void handleAlchemyDelivery(payload).catch((error) => console.error('Alchemy delivery failed', error instanceof Error ? error.message : 'unknown'));
  return new Response('ok');
};

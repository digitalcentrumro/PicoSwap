import type { APIRoute } from 'astro';
import { swapMovers } from '../../server/movers';

export const prerender = false;

/** GET /api/movers → { best, worst, at }: the Swap page's best and worst performing tokens (server/movers.ts). */
export const GET: APIRoute = async () => {
  const movers = await swapMovers().catch(() => ({ best: [], worst: [], at: 0 }));
  return Response.json(movers, { headers: { 'cache-control': movers.at ? 'public, max-age=60' : 'no-store' } });
};

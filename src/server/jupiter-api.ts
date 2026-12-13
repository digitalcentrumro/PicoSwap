import { sharedBudget, sharedRateLimit } from './redis';

/**
 * Jupiter's API base and headers. With JUPITER_API_KEY, api.jup.ag (the keyless lite-api.jup.ag is being rate
 * limited down and will be retired); without one, the lite API.
 */
export function jupiterApi(path: string) {
  const apiKey = (process.env.JUPITER_API_KEY || '').trim();
  const base = apiKey ? 'https://api.jup.ag' : 'https://lite-api.jup.ag';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (apiKey) headers['x-api-key'] = apiKey;
  return { url: `${base}/${path.replace(/^\//, '')}`, headers };
}

/**
 * One budget for every call on PicoSwap's Jupiter key (audit R3, 29 Nov 2026). Jupiter's Free key allows 60 requests
 * a minute for the whole key (keyless: 30), shared by the order forms, the second quote, token search and background
 * jobs. Limit orders and DCA may use all of it; the others get a share, so search or a background sync can never
 * leave a visitor unable to place or cancel an order. JUPITER_RATE_PER_MIN raises it with a paid plan.
 *
 * 29 Nov 2026 (Jupiter answered 429 inside our budget): Jupiter counts a sliding 60 s window per account, not per key,
 * and the always-on local app uses the same account. So production keeps 45 a minute, local development gets its own
 * 6 (JUPITER_DEV_RATE_PER_MIN), and calls are also counted in 10 s slices of a sixth each: a plain per-minute counter
 * let a whole minute's worth through on each side of the turn of a minute.
 */
export type JupiterUse = 'orders' | 'quote' | 'search' | 'background';
const SHARE: Record<JupiterUse, number> = { orders: 1, quote: 0.5, search: 0.35, background: 0.25 };
const perMinute = () => {
  if (import.meta.env.DEV) return Math.max(6, Math.floor(Number(process.env.JUPITER_DEV_RATE_PER_MIN)) || 6);
  const set = Math.floor(Number(process.env.JUPITER_RATE_PER_MIN));
  return Number.isFinite(set) && set >= 10 ? set : (process.env.JUPITER_API_KEY || '').trim() ? 45 : 25;
};

/** 0 = go ahead; otherwise seconds to wait. */
export async function jupiterSlot(use: JupiterUse): Promise<number> {
  const total = perMinute();
  const own = SHARE[use] < 1 ? await sharedRateLimit(`jupiter-${use}`, 'all', Math.max(1, Math.floor(total * SHARE[use])), 60).catch(() => 0) : 0;
  if (own) return own;
  return sharedBudget('jupiter-key', total, 60).catch(() => 0);
}

/** Jupiter answered 429 although we stayed in budget: a server-log warning (at most every 6 hours). */
export function noteJupiterStatus(status: number) {
  if (status !== 429 || import.meta.env.DEV) return;
  void import('./owner-log').then(({ warnOwner }) => warnOwner('jupiter-429', 'Jupiter is refusing requests (429). Limit orders, DCA and Solana second quotes may fail; check the Jupiter key plan.')).catch(() => undefined);
}

/** A budgeted Jupiter call: a 429 Response (never sent) when the budget is spent. */
export async function jupiterFetch(use: JupiterUse, path: string, init: RequestInit = {}) {
  const wait = await jupiterSlot(use);
  if (wait) return new Response(JSON.stringify({ error: 'Jupiter is busy. Try again shortly.' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(wait) } });
  const { url, headers } = jupiterApi(path);
  const response = await fetch(url, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  noteJupiterStatus(response.status);
  return response;
}

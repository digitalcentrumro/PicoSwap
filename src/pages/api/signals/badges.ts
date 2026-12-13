import type { APIRoute } from 'astro';
import { takeGlobalRateLimitToken, takeRateLimitToken } from '../../../server/rate-limit';
import { cacheGet, cacheSet } from '../../../server/redis';
import { getSignalCached, isSupportedSignalToken, peekSignal } from '../signals';
import { clientIp } from '../../../server/client-ip';

export const prerender = false;

/**
 * PicoSafety badges for the Launches table. Cached results come back at once; at most a few uncached
 * tokens are scanned per call, drawn from their own small budget so PicoSafety page scans keep priority
 * on the shared GoPlus quota. Tokens not scanned yet return `pending`; the client asks again later.
 */
export type SafetyBadge = { chainId: number; address: string; status: 'ready' | 'pending' | 'unavailable'; score: number | null; band: 'good' | 'caution' | 'risky' | 'unknown'; topRisk: string | null; coverage?: number };

// Kept as long as the saved scan it comes from (24 hours, api/signals.ts KEEP_MS); a visitor's Check on the PicoSafety
// page scans again and replaces this badge (owner, 29 Nov 2026).
const BADGE_TTL_SECONDS = 24 * 60 * 60;
const NEW_SCANS_PER_CALL = 3;

function band(score: number | null): SafetyBadge['band'] {
  if (score == null) return 'unknown';
  return score >= 75 ? 'good' : score >= 50 ? 'caution' : 'risky';
}

function toBadge(chainId: number, address: string, signal: Awaited<ReturnType<typeof getSignalCached>>): SafetyBadge {
  const { security } = signal;
  if (!security || security.status !== 'available') return { chainId, address, status: 'unavailable', score: null, band: 'unknown', topRisk: null };
  const score = typeof security.score === 'number' ? security.score : null;
  const top = security.risks?.find((risk) => risk.severity === 'high') ?? security.risks?.find((risk) => risk.severity === 'medium');
  return { chainId, address, status: 'ready', score, band: band(score), topRisk: top?.label ?? null, coverage: security.coverage };
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const { retryAfterSeconds } = takeRateLimitToken('signal-badges', clientIp(request, clientAddress), { globalCapacity: 120, globalPerSecond: 2, clientCapacity: 10, clientPerSecond: 0.2 });
  if (retryAfterSeconds) return Response.json({ error: 'Too many requests.' }, { status: 429 });
  let body: { tokens?: Array<{ chainId?: unknown; address?: unknown }> };
  try { body = await request.json(); } catch { return Response.json({ error: 'Invalid request.' }, { status: 400 }); }
  const tokens = (Array.isArray(body?.tokens) ? body.tokens : []).slice(0, 40)
    .map((token) => ({ chainId: Number(token?.chainId), address: String(token?.address ?? '').trim() }))
    .filter((token) => isSupportedSignalToken(token.chainId, token.address));

  let newScans = 0;
  const badges = await Promise.all(tokens.map(async ({ chainId, address }): Promise<SafetyBadge> => {
    const key = `safety-badge:${chainId}:${address.toLowerCase()}`;
    const stored = await cacheGet<SafetyBadge>(key);
    if (stored?.coverage != null) return stored;
    const warm = peekSignal(chainId, address);
    if (warm) {
      const badge = toBadge(chainId, address, warm);
      if (badge.status === 'ready') await cacheSet(key, badge, BADGE_TTL_SECONDS);
      return badge;
    }
    // ~6 new badge scans a minute per instance, separate from the PicoSafety page's own budget.
    if (newScans >= NEW_SCANS_PER_CALL || takeGlobalRateLimitToken('signal-badge-scans', { capacity: 6, refillPerSecond: 0.1 })) {
      return stored ?? { chainId, address, status: 'pending', score: null, band: 'unknown', topRisk: null };
    }
    newScans += 1;
    try {
      const badge = toBadge(chainId, address, await getSignalCached(chainId, address));
      if (badge.status === 'ready') await cacheSet(key, badge, BADGE_TTL_SECONDS);
      return badge.status === 'ready' ? badge : stored ?? badge;
    } catch {
      return stored ?? { chainId, address, status: 'unavailable', score: null, band: 'unknown', topRisk: null };
    }
  }));
  return Response.json({ badges }, { headers: { 'Cache-Control': 'no-store' } });
};

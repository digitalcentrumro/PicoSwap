import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

export type SafetyBadge = { chainId: number; address: string; status: 'ready' | 'pending' | 'unavailable'; score: number | null; band: 'good' | 'caution' | 'risky' | 'unknown'; topRisk: string | null; coverage?: number };

export const badgeKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;

/**
 * PicoSafety badges for a list of tokens. Results accumulate across calls: the server scans only a few
 * new tokens per call, so while any are pending the hook asks again every 15 seconds.
 */
export function useSafetyBadges(tokens: Array<{ chainId: number; address: string }>, enabled: boolean) {
  const [badges, setBadges] = useState<Map<string, SafetyBadge>>(() => new Map());
  const wanted = useMemo(() => {
    const seen = new Set<string>();
    return tokens.filter((token) => {
      const key = badgeKey(token.chainId, token.address);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 40);
  }, [tokens]);
  const missing = wanted.filter((token) => badges.get(badgeKey(token.chainId, token.address))?.status !== 'ready');
  const query = useQuery({
    queryKey: ['picoswap', 'safety-badges', missing.map((token) => badgeKey(token.chainId, token.address)).join(',')],
    queryFn: async () => {
      const response = await fetch('/api/signals/badges', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokens: missing }),
      });
      if (!response.ok) throw new Error('Badges unavailable');
      return (await response.json() as { badges: SafetyBadge[] }).badges;
    },
    enabled: enabled && missing.length > 0,
    refetchInterval: (state) => (state.state.data?.some((badge) => badge.status === 'pending') ? 15_000 : false),
    staleTime: 10_000,
    retry: false,
  });
  useEffect(() => {
    if (!query.data?.length) return;
    setBadges((current) => {
      const next = new Map(current);
      for (const badge of query.data) {
        const key = badgeKey(badge.chainId, badge.address);
        if (badge.status === 'ready' || !next.has(key)) next.set(key, badge);
      }
      return next;
    });
  }, [query.data]);
  return badges;
}

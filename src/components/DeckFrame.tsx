import { useToast } from './ToastProvider';
import { useEffect, useRef } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { WorkspaceTab } from './AppHeader';

/**
 * What is left of the desktop frame ("Deck") since every page uses the landing layout (owner, 4 Dec 2026): the frame's
 * window, sidebar, scrollbar and price tape are gone. Pages still glide in the direction of travel (deckOrder), and trades
 * by wallets you follow still arrive as toasts (FollowedTradeToasts).
 */

/** The products in frame order: the stage glides down for a later product, up for an earlier one. */
const DECK_ORDER: WorkspaceTab[] = ['swap', 'tracker', 'watchlist', 'picosafety', 'activity'];

/** Position of a tab in the frame's order (pages not in the list come last). */
export function deckOrder(tab: WorkspaceTab) {
  const index = DECK_ORDER.indexOf(tab);
  return index < 0 ? DECK_ORDER.length : index;
}

// Same endpoints and cache keys as TrackerPage, so the toasts and the page share one fetch.
async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string })?.error || 'Unavailable');
  return body as T;
}
type TrackerState = { wallets?: { wallet: string; label?: string | null }[] };
type TrackerFeed = { wallet: string; activity: { hash: string; at: string; side?: string; tokenSymbol?: string; amountUsd?: number | null }[] };

/**
 * A trade by a wallet you follow, as it arrives: a toast with the Tracker blip (not while Tracker itself is open, where
 * the feed shows it). Each wallet's history is taken in silently the first time its feed loads. Renders nothing.
 */
export function FollowedTradeToasts({ tab, signedIn }: { tab: WorkspaceTab; signedIn: boolean }) {
  const tracker = useQuery<TrackerState>({ queryKey: ['picoswap', 'tracker', signedIn], queryFn: () => readJson('/api/tracker'), staleTime: 30_000, enabled: signedIn });
  const followed = signedIn ? tracker.data?.wallets ?? [] : [];
  const feeds = useQueries({
    queries: followed.map((w) => ({
      queryKey: ['picoswap', 'tracker-activity', w.wallet],
      queryFn: () => readJson<TrackerFeed>(`/api/tracker/activity?wallet=${encodeURIComponent(w.wallet)}`),
      staleTime: 20_000, refetchInterval: 60_000, retry: 1,
    })),
  });
  const onTracker = tab === 'tracker';
  const notify = useToast();
  const tradeSeen = useRef(new Set<string>());
  const tradeWallets = useRef(new Set<string>());
  useEffect(() => {
    const labels = new Map(followed.map((w) => [w.wallet, w.label || '']));
    for (const query of feeds) {
      const data = query.data;
      if (!data) continue;
      const first = !tradeWallets.current.has(data.wallet);
      tradeWallets.current.add(data.wallet);
      for (const item of data.activity) {
        if (tradeSeen.current.has(item.hash)) continue;
        tradeSeen.current.add(item.hash);
        if (first || onTracker) continue;
        const who = labels.get(data.wallet) || `${data.wallet.slice(0, 4)}…${data.wallet.slice(-4)}`;
        const verb = ({ buy: 'bought', sell: 'sold', send: 'sent', receive: 'received' } as Record<string, string>)[item.side ?? ''] ?? 'traded';
        const amount = item.amountUsd ? ` $${Math.round(item.amountUsd).toLocaleString('en-US')} of` : '';
        notify(`${who} ${verb}${amount} ${item.tokenSymbol ?? 'a token'}.`, 'info', 'tracker');
      }
    }
  }, [feeds, followed, onTracker, notify]);
  return null;
}

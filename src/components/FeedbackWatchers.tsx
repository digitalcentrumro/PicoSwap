import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useToast } from './ToastProvider';
import { FEATURE_USED_EVENT, usesFeature } from '../lib/feedback-flags';
import { loadCowOrderHistory, loadJupiterOrderHistory, type OrderActivity } from '../lib/order-history';

/**
 * Feedback for things that happen while you're elsewhere in the app. Always mounted (pages kept alive in the
 * background pause their own effects), and each watcher starts from what is already there, so only news is announced.
 *
 * Live (polled, only for what you use):
 * - Limit order / DCA fills (after you've placed an order here): your order history every 2 minutes.
 * Once per visit, against what you had last time (these endpoints do heavy work, so they're never polled):
 * - New friends who joined with your invite link (/api/referrals).
 */
type Referrals = { profile?: { referredWallets?: number } | null };

const read = <T,>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) || 'null') as T | null; } catch { return null; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* this visit only */ } };
async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json() as Promise<T>;
}

export default function FeedbackWatchers({ account, evmAddress, solanaAddress }: {
  /** The signed-in PicoSwap account (address), if any. */
  account: string | null;
  evmAddress?: string | null;
  solanaAddress?: string | null;
}) {
  const notify = useToast();

  // ---- Limit order / DCA fills (live, after you've placed an order here) ----
  const watchOrders = usesFeature('orders') && Boolean(evmAddress || solanaAddress);
  const orders = useQuery({
    queryKey: ['picoswap', 'feedback-orders', evmAddress, solanaAddress],
    queryFn: async () => {
      const lists = await Promise.allSettled([
        evmAddress ? loadCowOrderHistory(evmAddress) : Promise.resolve([] as OrderActivity[]),
        solanaAddress ? loadJupiterOrderHistory(solanaAddress) : Promise.resolve([] as OrderActivity[]),
      ]);
      return lists.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
    },
    enabled: watchOrders,
    // Only while something can still fill: with no open order there is nothing to watch (placing one checks again).
    refetchInterval: (query) => (query.state.data?.some((order) => order.status === 'open' || order.status === 'partial') ? 120_000 : false),
    staleTime: 100_000,
  });
  const refetchOrders = orders.refetch;
  useEffect(() => {
    const onUse = (event: Event) => { if ((event as CustomEvent<string>).detail === 'orders') window.setTimeout(() => { void refetchOrders(); }, 5_000); };
    window.addEventListener(FEATURE_USED_EVENT, onUse);
    return () => window.removeEventListener(FEATURE_USED_EVENT, onUse);
  }, [refetchOrders]);
  const orderSeen = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    const list = orders.data;
    if (!list) return;
    const state = (order: OrderActivity) => `${order.status}:${order.outputAmount}`;
    const previous = orderSeen.current;
    orderSeen.current = new Map(list.map((order) => [order.id, state(order)]));
    if (!previous) return;
    for (const order of list) {
      const before = previous.get(order.id);
      if (!before || before === state(order)) continue;
      const trade = `${order.inputAmount} ${order.inputToken} → ${order.outputAmount} ${order.outputToken}`;
      if (order.status === 'filled') notify(`${order.kind === 'dca' ? 'DCA finished' : 'Limit order filled'}: ${trade}.`, 'success', 'fill');
      else if (order.kind === 'dca' && (order.status === 'open' || order.status === 'partial')) notify(`DCA buy filled: ${order.outputAmount} ${order.outputToken} so far.`, 'success', 'fill');
      else if (order.status === 'partial' && !before.startsWith('partial')) notify(`Limit order partly filled: ${trade}.`, 'success', 'fill');
    }
  }, [orders.data, notify]);

  // ---- Since your last visit: friends who joined with your link (one read, per account) ----
  const referrals = useQuery({
    queryKey: ['picoswap', 'feedback-referrals', account],
    queryFn: () => getJson<Referrals>('/api/referrals'),
    enabled: Boolean(account) && usesFeature('referrals'),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    const profile = referrals.data?.profile;
    if (!account || !profile) return;
    const key = `picoswap:seen-referrals:${account}`;
    const before = read<{ wallets: number }>(key);
    write(key, { wallets: profile.referredWallets ?? 0 });
    if (!before) return;
    const joined = (profile.referredWallets ?? 0) - before.wallets;
    if (joined > 0) notify(joined === 1 ? 'Someone joined with your link.' : `${joined} people joined with your link.`, 'success', 'referral');
  }, [referrals.data, account, notify]);

  return null;
}

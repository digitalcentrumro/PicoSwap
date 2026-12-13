import { useSyncExternalStore, type ReactNode } from 'react';

/** Every chart interval ('1s' only for DEX token charts with second candles). */
export type ChartInterval = '1s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

const INTERVAL_STEP_MS: Record<ChartInterval, number> = { '1s': 1_000, '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000 };
/** Start (ms, UTC) of the bar that contains `ms`. Weeks start Monday 00:00 UTC (1970-01-01 was a Thursday). */
export function barStart(ms: number, interval: ChartInterval) {
  const step = INTERVAL_STEP_MS[interval];
  const offset = interval === '1w' ? 345_600_000 : 0;
  return ms - ((((ms - offset) % step) + step) % step);
}

/**
 * The last price each open chart shows (its latest candle close), by a chart source's key. A page headline reads it
 * from here, so the big price and the chart's tag are the same number from the same feed.
 */
const chartPrices = new Map<string, number>();
const chartPriceListeners = new Set<() => void>();
const notifyChartPrice = () => { for (const listener of chartPriceListeners) listener(); };
export function publishChartPrice(key: string, px: number) {
  if (!Number.isFinite(px) || px <= 0 || chartPrices.get(key) === px) return;
  chartPrices.set(key, px);
  notifyChartPrice();
}
export function readChartPrice(key: string | null | undefined) {
  return key ? chartPrices.get(key) ?? null : null;
}
function onChartPrice(listener: () => void) {
  chartPriceListeners.add(listener);
  return () => { chartPriceListeners.delete(listener); };
}
export function useChartPrice(key: string | null | undefined) {
  return useSyncExternalStore(onChartPrice, () => readChartPrice(key), () => null);
}
/** Renders just the headline from the chart's live price, so each tick redraws a few numbers, not the whole page. */
export function ChartPrice({ id, children }: { id: string | null | undefined; children: (live: number | null) => ReactNode }) {
  return children(useChartPrice(id));
}

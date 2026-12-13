import { ChartModeToggle } from './ChartModeToggle';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import SwapAreaChart, { type AreaPoint, type ChartKind } from './SwapAreaChart';
import { SPOT_MARKETS, spotCandles, spotStats, tradeMarket } from '../lib/swap-market';
import type { RelayCtaState, SwapPair } from './RelaySwapPanel';
import { useToast } from './ToastProvider';
import { useSafetyBadges, badgeKey, type SafetyBadge } from './useSafetyBadges';
import { SafetyRating } from './ScoreGauge';
import { ChartPrice, type ChartInterval } from '../lib/chart-shared';
import { tokenCandles } from '../lib/token-candles';
import { getAppChainLabel } from '../lib/chain-registry';
import { useWalletSession } from './Web3Providers';
import { isStablecoinSymbol } from '../lib/stablecoins';
import { playSound } from '../lib/sound';
import TokenInfoLine from './TokenInfoLine';

/**
 * The Swap page's desktop home:
 *  - SwapHomeMarket (the stage, left): the token, a very large price with its move as coloured text, a clean area chart
 *    with Live · 1D · 1W · 1M · 1Y (the full candle chart one click away: "Pro"), stats, rating and token details.
 *  - The ticket (the dock, right, split off by a thin line): the shared Swap / Limit / DCA selector, SwapTicketPresets
 *    ($50 · $100 · $500 · Max), Relay's own swap form (quotes and execution unchanged; Network + ⚙ in its heading,
 *    the chain row, and fee card hidden) and SwapTicketSummary (the fee line) right above its button.
 * Styles: styles/site-swap.css (html[data-site='swap'], desktop widths). Phones keep their own layout.
 */

type Frame = { id: 'live' | '1d' | '1w' | '1m' | '1y'; label: string; interval: ChartInterval; bars: number; refresh: number; past: string };
const FRAMES: Frame[] = [
  { id: 'live', label: 'Live', interval: '1m', bars: 60, refresh: 15_000, past: 'past hour' },
  { id: '1d', label: '1D', interval: '15m', bars: 96, refresh: 60_000, past: 'past day' },
  { id: '1w', label: '1W', interval: '1h', bars: 168, refresh: 120_000, past: 'past week' },
  { id: '1m', label: '1M', interval: '4h', bars: 180, refresh: 300_000, past: 'past month' },
  { id: '1y', label: '1Y', interval: '1d', bars: 365, refresh: 600_000, past: 'past year' },
];
const INTERVAL_MS: Record<ChartInterval, number> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000 } as Record<ChartInterval, number>;
const FRAME_KEY = 'picoswap:swap-home-frame:v2'; // v2: everyone starts on Live once (owner, 29 Nov)
const KIND_KEY = 'picoswap:swap-home-chart-kind';
const readStored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* this visit only */ } };

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function formatPrice(value: number | null | undefined) {
  if (value == null || !(value > 0)) return '—';
  const digits = value >= 1 ? 2 : Math.min(10, Math.ceil(-Math.log10(value)) + 3);
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: value >= 1 ? 2 : 0, maximumFractionDigits: digits })}`;
}
const money = (value: number | null | undefined) => (value && value > 0 ? `$${compact.format(value)}` : '—');

type TokenStats = { marketCap: number | null; priceUsd: number | null; diluted: boolean; liquidityUsd?: number | null; volume24hUsd?: number | null; website?: string | null };

/** The stage: token, price, chart, stats, About. */
export function SwapHomeMarket({ pair }: { pair: SwapPair }) {
  const market = tradeMarket(pair);
  const { token, target, spotCoin, coin, bitcoin, native } = market;
  const [frameId, setFrameId] = useState<Frame['id']>(() => (FRAMES.find((item) => item.id === readStored(FRAME_KEY))?.id ?? 'live'));
  const frame = FRAMES.find((item) => item.id === frameId) ?? FRAMES[1];
  // Owner, 4 Dec 2026: no Pro chart on Swap; the simple chart, as a line (default) or candles.
  const [kind, setKind] = useState<ChartKind>(() => (readStored(KIND_KEY) === 'candles' ? 'candles' : 'line'));
  const [hover, setHover] = useState<AreaPoint | null>(null);
  const source = spotCoin ? `spot:${spotCoin}` : target ? `${target.network}:${target.address}` : null;
  useEffect(() => { setHover(null); }, [source, frameId]);

  // The line: the period's closes (a coin from its spot market, a token from its top pool), refreshed on the frame's pace.
  const series = useQuery({
    queryKey: ['picoswap', 'swap-home-series', source, frame.id],
    enabled: Boolean(source),
    refetchInterval: frame.refresh,
    staleTime: frame.refresh / 2,
    retry: 1,
    queryFn: async (): Promise<AreaPoint[]> => {
      if (spotCoin) {
        const bars = await spotCandles(SPOT_MARKETS[spotCoin], frame.interval);
        return bars.slice(-frame.bars).map((bar) => ({ t: bar.timestamp, v: bar.close, o: bar.open, h: bar.high, l: bar.low }));
      }
      const rows = await tokenCandles({ network: target!.network, chain: target!.slug, token: target!.address, interval: frame.interval, maxAgeMs: frame.refresh - 5_000 });
      return rows.slice(-frame.bars).map((row) => ({ t: row[0] * 1000, v: row[4], o: row[1], h: row[2], l: row[3] }));
    },
  });
  const spot = useQuery({
    queryKey: ['picoswap', 'spot-stats', spotCoin],
    enabled: Boolean(spotCoin),
    refetchInterval: 15_000,
    staleTime: 10_000,
    queryFn: () => spotStats(spotCoin!),
  });
  // Market cap, price, liquidity and volume (/api/token-stats).
  const stats = useQuery({
    queryKey: ['picoswap', 'token-stats', coin ?? target?.slug, coin ? null : target?.address],
    enabled: Boolean(coin || target),
    refetchInterval: 60_000,
    staleTime: 50_000,
    retry: 1,
    queryFn: async () => {
      const response = await fetch(coin ? `/api/token-stats?coin=${coin}`
        : `/api/token-stats?chain=${encodeURIComponent(target!.slug)}&token=${encodeURIComponent(target!.address)}`);
      if (!response.ok) throw new Error('Market data is busy.');
      return response.json() as Promise<TokenStats>;
    },
  });
  // PicoSafety grade for a token (chain coins and Bitcoin aren't scored).
  const safetyTokens = useMemo(() => (token && !native && !bitcoin ? [{ chainId: token.chainId, address: token.address }] : []), [token?.chainId, token?.address, native, bitcoin]);
  const badges = useSafetyBadges(safetyTokens, safetyTokens.length > 0);
  const badge = token ? badges.get(badgeKey(token.chainId, token.address)) : undefined;

  // The period's window: bars sit at their real time in it (SwapAreaChart `span`). A token that started trading after the
  // window opened is "since launch", not "past year" (owner, 4 Dec 2026).
  const step = INTERVAL_MS[frame.interval] ?? 60_000;
  const spanEnd = Math.max(Date.now(), (series.data?.at(-1)?.t ?? 0) + step);
  const span = { start: spanEnd - frame.bars * step, end: spanEnd, step };
  const points = (series.data ?? []).filter((point) => point.t >= span.start - step);
  const youngerThanFrame = points.length > 0 && points[0].t > span.start + step * 2;
  const past = youngerThanFrame ? 'since launch' : frame.past;
  const symbol = bitcoin ? 'BTC' : token?.symbol ?? '—';
  const chainLabel = token ? getAppChainLabel(token.chainId) : '';
  const charted = Boolean(source);
  const pickFrame = (id: Frame['id']) => { if (id === frameId) return; playSound('tick'); setFrameId(id); store(FRAME_KEY, id); };
  const pickKind = (next: ChartKind) => { if (next === kind) return; playSound('tick'); setKind(next); store(KIND_KEY, next); };

  return (
    <section className="deck-market sh-market" aria-label="Market">
      <ChartPrice id={null}>{(live) => {
        const current = hover?.v ?? live ?? spot.data?.price ?? points.at(-1)?.v ?? stats.data?.priceUsd ?? null;
        const open = points[0]?.o ?? points[0]?.v;
        const change = current && open ? ((current - open) / open) * 100 : null;
        return (
          <header className="sh-head">
            <div className="sh-token">
              {token?.logo ? <img key={token.logo} src={token.logo} alt="" onError={(event) => { event.currentTarget.style.visibility = 'hidden'; }} /> : <span className="sh-token-blank" aria-hidden="true" />}
              <h2>{symbol}<span>{bitcoin ? 'Bitcoin' : token ? `${token.name}${chainLabel && chainLabel !== token.name ? ` · ${chainLabel}` : ''}` : 'Pick a token'}</span></h2>
            </div>
            <p className="sh-price num" aria-live="polite">{formatPrice(current)}</p>
            <p className="sh-change num">
              {change != null && <span className={change >= 0 ? 'positive' : 'negative'}>{change >= 0 ? '+' : '−'}{Math.abs(change).toFixed(2)}%</span>}
              <span className="sh-change-label">{hover ? new Date(hover.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : past}</span>
            </p>
            {/* Top right of the chart panel, as on Recent Runners (owner, 29 Nov). */}
            <div className="sh-head-actions">
              <div className="sh-kind" role="group" aria-label="Chart style">
                {(['line', 'candles'] as const).map((id) => (
                  <button key={id} type="button" aria-pressed={kind === id} disabled={!charted} onClick={() => pickKind(id)} title={id === 'line' ? 'Line' : 'Candles'}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">{id === 'line' ? <path d="M3 17l5-6 4 3 8-9" /> : <path d="M7 4v16M17 4v16M4 8h6v6H4zM14 6h6v9h-6z" />}</svg>
                    {id === 'line' ? 'Line' : 'Candles'}
                  </button>
                ))}
              </div>
            </div>
          </header>
        );
      }}</ChartPrice>

      <div className="sh-chart">
        {!charted ? <p className="ts-empty">{pair.sell || pair.buy ? 'No chart for these tokens.' : 'Pick a token to see its chart.'}</p>
          : <SwapAreaChart points={points} kind={kind} span={span} loading={series.isPending} onHover={setHover} label={`${symbol} price, ${past}`} />}
      </div>

      {<div className="sh-frames" role="group" aria-label="Chart period">
        {FRAMES.map((item) => (
          <button key={item.id} type="button" aria-pressed={item.id === frameId} onClick={() => pickFrame(item.id)}>
            {item.id === 'live' && <i className="live-dot" aria-hidden="true" />}{item.label}
            {item.id === frameId && <motion.i layoutId="sh-frame-light" className="sh-frame-light" transition={{ type: 'spring', stiffness: 420, damping: 34 }} aria-hidden="true" />}
          </button>
        ))}
      </div>}

      <div className="sh-overview">
        {token && <TokenDetails token={token} native={native || bitcoin} chainLabel={bitcoin ? 'Bitcoin' : chainLabel} website={stats.data?.website ?? null} />}
        <section className="sh-metrics">
          <h3>Metrics</h3>
          <dl className="sh-stats">
            <div><dt>24h volume</dt><dd className="num">{money(spot.data?.volume ?? stats.data?.volume24hUsd)}</dd></div>
            {!native && !bitcoin && <div><dt>Liquidity</dt><dd className="num">{money(stats.data?.liquidityUsd)}</dd></div>}
            <div><dt title={stats.data?.diluted ? 'Fully diluted value: no circulating supply is published for this token' : undefined}>{stats.data?.diluted ? 'FDV' : 'Market cap'}</dt><dd className="num">{money(stats.data?.marketCap)}</dd></div>
          </dl>
        </section>
        {!native && !bitcoin && token && <TokenSafety key={badgeKey(token.chainId, token.address)} badge={badge} chainId={token.chainId} address={token.address} />}
      </div>
    </section>
  );
}

function TokenSafety({ badge, chainId, address }: { badge: SafetyBadge | undefined; chainId: number; address: string }) {
  const href = `/picosafety?${new URLSearchParams({ chain: String(chainId), token: address })}`;
  return (
    <a className="sh-safety-link" href={href} title="Open the full PicoSafety report">
      <SafetyRating title="PicoSafety Rating" score={badge?.score ?? null} band={badge?.band ?? 'unknown'} coverage={badge?.coverage}
        status={badge?.status === 'ready' ? 'available' : badge?.status ?? 'pending'} />
    </a>
  );
}

function TokenDetails({ token, native, chainLabel, website }: { token: NonNullable<ReturnType<typeof tradeMarket>['token']>; native: boolean; chainLabel: string; website: string | null }) {
  const notify = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token.address);
      notify('Address copied', 'success');
    } catch {
      notify('Couldn’t copy. Select the address by hand.', 'error');
    }
  };
  return (
    <section className="sh-details">
      <h3>About</h3>
      <p>{native ? `${token.symbol} is the native coin of ${chainLabel}.` : `${token.name} (${token.symbol}) on ${chainLabel}.`}</p>
      {/* What the project is, in two or three plain sentences (/api/ai/token-info, written once per token). */}
      {!native && !isStablecoinSymbol(token.symbol) && <TokenInfoLine className="sh-about-text" chainId={token.chainId} address={token.address} />}
      <section>
        <h4>Links</h4>
        {website ? <a href={website} target="_blank" rel="noreferrer nofollow">Website <span aria-hidden="true">↗</span></a> : <p className="sh-no-links">No links</p>}
      </section>
      {!native && <section>
        <h4>Contract address</h4>
        <div className="sh-address">
          <code>{token.address}</code>
          <button type="button" aria-label="Copy token contract address" title="Copy address" onClick={() => void copy()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
            </svg>
          </button>
        </div>
      </section>}
    </section>
  );
}

/** Puts an amount in Relay's Sell field the way typing does (React reads the input event). */
function typeSellAmount(root: ParentNode, value: string) {
  const input = root.querySelector<HTMLInputElement>('.relay-swap-panel #from-token-section input');
  if (!input) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

function tokenAmount(value: number) {
  if (!(value > 0)) return '';
  const decimals = value >= 1000 ? 2 : value >= 1 ? 4 : Math.min(12, Math.ceil(-Math.log10(value)) + 4);
  return value.toFixed(decimals).replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1');
}

/** Simple ⇄ Pro chart switch (now in ChartModeToggle.tsx). */
export { ChartModeToggle };

/** $50 · $100 · $500 · Max: fills the Sell field (dollar amounts at the Sell token's price; Max uses Relay's MAX). */
export function SwapTicketPresets({ pair }: { pair: SwapPair }) {
  const notify = useToast();
  const wallet = useWalletSession();
  const sell = pair.sell;
  const stable = Boolean(sell && isStablecoinSymbol(sell.symbol));
  const price = useQuery({
    queryKey: ['picoswap', 'sell-usd-price', sell?.chainId, sell?.address],
    enabled: Boolean(sell) && !stable,
    staleTime: 30_000,
    retry: 1,
    queryFn: async () => {
      const response = await fetch(`/api/relay/currencies/token/price/v2?address=${encodeURIComponent(sell!.address)}&chainId=${sell!.chainId}`);
      if (!response.ok) return null;
      const value = Number((await response.json() as { price?: string | number }).price);
      return Number.isFinite(value) && value > 0 ? value : null;
    },
  });
  const usdPrice = stable ? 1 : price.data ?? null;
  // The swap form next to these buttons (Swap page or Recent Runners; both forms can be on the page at once).
  const group = useRef<HTMLDivElement>(null);
  const form = () => group.current?.parentElement ?? document;
  const fill = (usd: number) => {
    playSound('tick');
    if (!usdPrice) { notify(price.isFetching ? 'Getting the price…' : `No price for ${sell?.symbol ?? 'this token'} right now.`, 'info'); return; }
    if (!typeSellAmount(form(), tokenAmount(usd / usdPrice))) notify('The swap form is still loading.', 'info');
  };
  const max = () => {
    playSound('tick');
    const button = [...form().querySelectorAll<HTMLButtonElement>('.relay-swap-panel #from-token-section button')].find((item) => item.textContent?.trim().toUpperCase() === 'MAX');
    if (button && !button.disabled) button.click();
    // Signed in with nothing of this coin (test 13, 1 Dec: it said "Sign in" to a signed-in user).
    else notify(wallet.activeAddress ? `No ${sell?.symbol ?? 'balance'} in this wallet.` : 'Connect a wallet first.', 'info');
  };
  return (
    <div ref={group} className="sh-presets" role="group" aria-label="Amount">
      {[50, 100, 500].map((usd) => <button key={usd} type="button" className="num" onClick={() => fill(usd)} disabled={!sell}>${usd}</button>)}
      <button type="button" onClick={max} disabled={!sell}>Max</button>
    </div>
  );
}

/** What the user pays for one fee component (positive USD), net of any sponsorship, as Relay's own breakdown counts it. */
function paidUsd(quote: RelayCtaState['quote'], component: 'app' | 'platform' | 'execution') {
  const charged = Number(quote?.fees?.[component]?.usd ?? 0);
  const sponsored = Number(quote?.feeSponsorship?.quoted?.components?.[component]?.sponsored?.amountUsd ?? 0);
  const net = -(charged + sponsored);
  return Number.isFinite(net) && net > 0 ? net : 0;
}
const feeText = (value: number) => (value > 0 && value < 0.01 ? '<$0.01' : usd2.format(value));

export function SwapTicketSummary({ state }: { state: RelayCtaState }) {
  const { isFetchingQuote, inputAmount } = state;
  // While a new amount is quoted, Relay drops the old quote: keep the last one on screen (dimmed) so the form doesn't
  // shrink to the short skeleton and grow back on every keystroke (owner, 29 Nov).
  const lastQuote = useRef<RelayCtaState['quote']>(undefined);
  const fresh = Number(state.quote?.details?.currencyOut?.amountFormatted) > 0;
  if (fresh) lastQuote.current = state.quote;
  else if (!(Number(inputAmount) > 0)) lastQuote.current = undefined;
  const quote = fresh ? state.quote : isFetchingQuote ? lastQuote.current : undefined;
  if (!(Number(inputAmount) > 0)) return null;
  if (!(Number(quote?.details?.currencyOut?.amountFormatted) > 0)) {
    return isFetchingQuote ? (
      <div className="sh-summary is-loading" aria-busy="true" aria-label="Getting a quote">
        <span className="skeleton" /><span className="skeleton" />
      </div>
    ) : null;
  }

  const feeUsd = Math.abs(Number(quote?.fees?.app?.usd ?? 0));
  if (!Number.isFinite(feeUsd)) return null;

  return (
    <div className={`sh-summary${isFetchingQuote ? ' is-refreshing' : ''}`} aria-live="polite">
      {/* Owner, 29 Nov: a minimal fee line instead of Relay's fee card. */}
      <p className="sh-fees num">Swap fee <b>{feeText(paidUsd(quote, 'app'))}</b><span aria-hidden="true">·</span>Network and route <b>{feeText(paidUsd(quote, 'platform') + paidUsd(quote, 'execution'))}</b></p>
      {/* No cashback (swap fees of 4 Dec 2026): one plain line when the quote carries no PicoSwap fee. */}
      {!(feeUsd > 0) && <p className="sh-back-note">No PicoSwap fee on this swap.</p>}
    </div>
  );
}

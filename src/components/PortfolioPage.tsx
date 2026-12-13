import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { SWAP_SUCCESS_EVENT } from '../lib/app-events';
import { BALANCES_CHANGED_EVENT } from './MoveMoneySheet';
import { track } from '../lib/analytics';
import { relayChainForZerion, walletTokenAddress, zerionChainLabel } from '../lib/zerion-chains';
import { COW_CHAIN_IDS } from '../lib/cow-orders';
import type { PickedToken } from './TokenPicker';
import { DcaIcon, LimitIcon, TradeIcon } from './TradeIcons';

const SOLANA_CHAIN_ID = 792703809;
/** Limit orders run on Solana (Jupiter) and CoW chains; DCA on Solana only. */
const LIMIT_CHAINS = new Set<number>([SOLANA_CHAIN_ID, ...COW_CHAIN_IDS]);
import { useToast } from './ToastProvider';
import { useLiveCoreHoldings, type LiveCoin } from '../lib/use-live-core-holdings';

type Holding = { id: string; symbol: string; name: string; icon: string | null; chain: string; address: string | null; quantity: number; decimals?: number | null; priceUsd: number | null; valueUsd: number | null; change24hPercent: number | null; realizedPnlUsd: number | null; unrealizedPnlUsd: number | null };
type Pnl = { realizedUsd: number | null; unrealizedUsd: number | null; totalUsd: number | null; netInvestedUsd: number | null; totalGainPercent: number | null; feesUsd: number | null };
/**
 * Your main coins read live from the chain laid over the cached holdings (owner, 27 Nov: Portfolio lagged the sidebar
 * by minutes after a deposit). A coin that's already listed gets its live amount; one that isn't yet (just arrived) is
 * added. `delta`: how much that changes the total.
 */
function withLiveCoins(rows: Holding[], live: LiveCoin[]): { rows: Holding[]; delta: number } {
  const out = rows.map((row) => ({ ...row }));
  let delta = 0;
  for (const coin of live) {
    if (coin.quantity == null) continue;
    const index = out.findIndex((row) => row.chain.toLowerCase() === coin.chain.toLowerCase() && row.symbol.toUpperCase() === coin.symbol);
    if (index >= 0) {
      const row = out[index];
      const price = row.priceUsd ?? coin.priceUsd;
      const value = price != null ? coin.quantity * price : row.valueUsd;
      delta += (value ?? 0) - (row.valueUsd ?? 0);
      out[index] = { ...row, quantity: coin.quantity, valueUsd: value };
    } else if (coin.quantity > 0) {
      const value = coin.priceUsd != null ? coin.quantity * coin.priceUsd : null;
      delta += value ?? 0;
      out.push({ id: `live:${coin.chain}:${coin.symbol}`, symbol: coin.symbol, name: coin.name, icon: null, chain: coin.chain, address: coin.address, quantity: coin.quantity, priceUsd: coin.priceUsd, valueUsd: value, change24hPercent: null, realizedPnlUsd: null, unrealizedPnlUsd: null });
    }
  }
  return { rows: out, delta };
}
type Portfolio = { address: string; totalValueUsd: number; change24hUsd: number; holdings: Holding[]; pnl: Pnl | null; sources: string[]; updatedAt: string };

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const qty = (value: number) => value >= 1000 ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : value.toLocaleString('en-US', { maximumSignificantDigits: 6 });
const signed = (value: number | null | undefined) => value == null ? '—' : `${value >= 0 ? '+' : '−'}${usd.format(Math.abs(value))}`;
/** Compact for big figures so PnL columns never truncate ($5.08M instead of $5,078,…). */
const signedShort = (value: number | null | undefined) => value == null ? '—' : `${value >= 0 ? '+' : '−'}${Math.abs(value) >= 100_000 ? compact.format(Math.abs(value)) : usd.format(Math.abs(value))}`;
const short = (value: string) => `${value.slice(0, 6)}…${value.slice(-4)}`;
const isAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);

type SortKey = 'price' | 'balance' | 'value' | 'change' | 'pnl';
const HOLDINGS_PAGE_SIZE = 15;
const tokenPnlOf = (row: Holding) => (row.realizedPnlUsd != null || row.unrealizedPnlUsd != null ? (row.realizedPnlUsd ?? 0) + (row.unrealizedPnlUsd ?? 0) : null);
const SORT_VALUE: Record<SortKey, (row: Holding) => number | null> = {
  price: (row) => row.priceUsd,
  balance: (row) => row.quantity,
  value: (row) => row.valueUsd,
  change: (row) => row.change24hPercent,
  pnl: tokenPnlOf,
};

async function fetchPortfolio(address: string, fresh = false): Promise<Portfolio> {
  const response = await fetch(`/api/portfolio?address=${encodeURIComponent(address)}${fresh ? '&fresh=1' : ''}`, fresh ? { cache: 'no-store' } : undefined);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || 'Couldn’t load your portfolio. Try again.');
  return body as Portfolio;
}

const CHAIN_COLORS = ['var(--mint)', 'var(--teal)', '#7aa7ff', '#f6c76b', '#c79bff', 'var(--text-3)'];

export default function PortfolioPage({ connectedAddresses, onConnectWallet, onTrade, onOrder }: {
  connectedAddresses: string[];
  onConnectWallet: () => void;
  onTrade: (chainId: number, address: string, info: { symbol: string; name: string; imageUrl?: string }) => void;
  /** Opens Limit or DCA with this token selected to sell (or spend). */
  onOrder: (mode: 'limit' | 'dca', chainId: number, token: PickedToken) => void;
}) {
  const notify = useToast();
  const connected = useMemo(() => connectedAddresses.filter(isAddress), [connectedAddresses]);
  // Only the connected wallets (owner, 4 Dec 2026: no looking up other wallets).
  const viewing: string | null = null;
  const [search, setSearch] = useState('');
  const [hideDust, setHideDust] = useState(true);
  // Phones: holdings as a list (no wide table); tapping a token shows its actions under it.
  const isPhone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, () => false);
  const [openRow, setOpenRow] = useState<string | null>(null);
  // Every connected wallet together (owner, 4 Dec 2026: no wallet list under Net worth; the window's header shows the
  // wallet and "Connect additional wallet").
  const addresses = viewing ? [viewing] : connected;
  useEffect(() => { track('portfolio_viewed', { wallets: addresses.length, lookup: Boolean(viewing) }); }, [addresses.length, viewing]);
  // After your own swap, deposit or withdrawal: reload with a fresh copy now and again ~25 s later (the portfolio
  // service needs a few seconds to see a new trade).
  const queryClient = useQueryClient();
  useEffect(() => {
    const timers: number[] = [];
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: ['picoswap', 'portfolio'] });
      timers.push(window.setTimeout(() => { void queryClient.invalidateQueries({ queryKey: ['picoswap', 'portfolio'] }); }, 25_000));
    };
    window.addEventListener(SWAP_SUCCESS_EVENT, refresh);
    window.addEventListener(BALANCES_CHANGED_EVENT, refresh);
    return () => { window.removeEventListener(SWAP_SUCCESS_EVENT, refresh); window.removeEventListener(BALANCES_CHANGED_EVENT, refresh); timers.forEach((timer) => window.clearTimeout(timer)); };
  }, [queryClient]);

  const queries = useQueries({
    // Read fresh every time Portfolio opens or the window comes back into focus (owner, 4 Dec 2026: "Portfolio should be
    // up to date always when user opens it"); the last copy shows meanwhile. After a swap / deposit / withdrawal it
    // reloads again (above).
    queries: addresses.map((address) => ({ queryKey: ['picoswap', 'portfolio', address], queryFn: () => fetchPortfolio(address, true), staleTime: 0, refetchOnMount: 'always' as const, refetchOnWindowFocus: 'always' as const, retry: 1, retryDelay: 2_500 })),
  });
  const loading = queries.some((q) => q.isPending);
  const errors = [...new Set(queries.flatMap((q) => (q.error ? [q.error.message] : [])))];
  const portfolios = queries.flatMap((q) => (q.data ? [q.data] : []));
  // Your own wallets: the main coins read live from the chain (looking up someone else's wallet uses the cached data only).
  const liveSolana = viewing ? null : addresses.find((address) => !address.startsWith('0x')) ?? null;
  const liveEvm = viewing ? null : addresses.find((address) => address.startsWith('0x')) ?? null;
  const live = useLiveCoreHoldings({ solana: liveSolana, evm: liveEvm });
  // Live amounts belong to the one wallet they were read from: laid over that wallet's rows only. Laid over every
  // wallet's rows together, an empty PicoSwap wallet's 0 USDC on Base wiped a connected wallet's Base USDC and ETH
  // (owner, 4 Dec 2026: Portfolio $2.29 while MetaMask showed $67).
  const liveApplied = useMemo(() => {
    const rows: Holding[] = [];
    let delta = 0;
    for (const portfolio of portfolios) {
      const owner = portfolio.address.toLowerCase();
      const coins = live.filter((coin) => (coin.chain === 'Base' ? owner === liveEvm?.toLowerCase() : owner === liveSolana?.toLowerCase()));
      const applied = withLiveCoins(portfolio.holdings, coins);
      rows.push(...applied.rows);
      delta += applied.delta;
    }
    return { rows, delta };
  }, [portfolios, live, liveEvm, liveSolana]);
  const allHoldings = useMemo(() => [...liveApplied.rows].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)), [liveApplied]);
  const holdings = allHoldings
    .filter((row) => !hideDust || (row.valueUsd ?? 0) >= 1)
    .filter((row) => !search || `${row.symbol} ${row.name}`.toLowerCase().includes(search.toLowerCase()));
  // Desktop table: sortable columns (Value, high to low, by default) and 15 tokens per page.
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'value', dir: 'desc' });
  const [tablePage, setTablePage] = useState(1);
  useEffect(() => { setTablePage(1); }, [search, hideDust, sort, viewing]);
  const sortedHoldings = useMemo(() => {
    const read = SORT_VALUE[sort.key];
    const factor = sort.dir === 'asc' ? 1 : -1;
    // Unknown values (—) always go last, whichever way the column is sorted.
    return [...holdings].sort((a, b) => {
      const x = read(a), y = read(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x - y) * factor;
    });
  }, [holdings, sort]);
  const tablePages = Math.max(1, Math.ceil(sortedHoldings.length / HOLDINGS_PAGE_SIZE));
  const currentTablePage = Math.min(tablePage, tablePages);
  const pageHoldings = sortedHoldings.slice((currentTablePage - 1) * HOLDINGS_PAGE_SIZE, currentTablePage * HOLDINGS_PAGE_SIZE);
  function sortBy(key: SortKey) {
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' }));
  }
  const sortHeader = (key: SortKey, label: string) => {
    const active = sort.key === key;
    return (
      <th scope="col" className="num" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={`pf-sort${active ? ' is-active' : ''}`} onClick={() => sortBy(key)}>
          {label}<span aria-hidden="true">{active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}</span>
        </button>
      </th>
    );
  };
  const total = portfolios.reduce((sum, p) => sum + p.totalValueUsd, 0) + liveApplied.delta;
  const change = portfolios.reduce((sum, p) => sum + p.change24hUsd, 0);
  const changePct = total - change > 0 ? (change / (total - change)) * 100 : 0;
  const pnl: Pnl | null = portfolios.some((p) => p.pnl) ? portfolios.reduce<Pnl>((acc, p) => ({
    realizedUsd: (acc.realizedUsd ?? 0) + (p.pnl?.realizedUsd ?? 0),
    unrealizedUsd: (acc.unrealizedUsd ?? 0) + (p.pnl?.unrealizedUsd ?? 0),
    totalUsd: (acc.totalUsd ?? 0) + (p.pnl?.totalUsd ?? 0),
    netInvestedUsd: (acc.netInvestedUsd ?? 0) + (p.pnl?.netInvestedUsd ?? 0),
    totalGainPercent: null,
    feesUsd: (acc.feesUsd ?? 0) + (p.pnl?.feesUsd ?? 0),
  }), { realizedUsd: 0, unrealizedUsd: 0, totalUsd: 0, netInvestedUsd: 0, totalGainPercent: null, feesUsd: 0 }) : null;
  if (pnl && pnl.netInvestedUsd) pnl.totalGainPercent = ((pnl.totalUsd ?? 0) / Math.abs(pnl.netInvestedUsd)) * 100;

  const allocation = useMemo(() => {
    const byChain = new Map<string, number>();
    for (const row of allHoldings) byChain.set(row.chain, (byChain.get(row.chain) ?? 0) + (row.valueUsd ?? 0));
    const sorted = [...byChain.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, 5);
    const rest = sorted.slice(5).reduce((sum, [, v]) => sum + v, 0);
    const sum = sorted.reduce((s, [, v]) => s + v, 0) || 1;
    return [...top.map(([chain, value]) => ({ label: zerionChainLabel(chain), value, share: value / sum })), ...(rest > 0 ? [{ label: 'Other', value: rest, share: rest / sum }] : [])];
  }, [allHoldings]);


  const hasWallets = Boolean(viewing) || connected.length > 0;

  /** Trade, Limit, DCA and Alert for a holding (the ones that don't apply are greyed out, with the reason on hover). */
  function rowActions(row: (typeof holdings)[number]) {
    const chainId = relayChainForZerion(row.chain);
    if (!chainId) return null;
    const token: PickedToken | null = row.decimals == null ? null : { chainId, address: walletTokenAddress(chainId, row.address), symbol: row.symbol, name: row.name, decimals: row.decimals, logo: row.icon ? `/api/token-image?url=${encodeURIComponent(row.icon)}` : undefined };
    // Every row shows the same four buttons; ones that don't apply are greyed out with the reason on hover.
    const nativeEvm = Boolean(token) && chainId !== SOLANA_CHAIN_ID && /^0x0{40}$/i.test(token!.address);
    const limitWhy = !token ? 'Not available for this token yet.'
      : !LIMIT_CHAINS.has(chainId) ? 'Limit isn’t available on this network yet.'
      : nativeEvm ? `Limit orders sell tokens, not native ${row.symbol}. Swap it to WETH or USDC first.` : null;
    const dcaWhy = !token ? 'Not available for this token yet.' : chainId !== SOLANA_CHAIN_ID ? 'DCA works for Solana tokens only.' : null;
    return <div className="pf-row-actions">
      <button type="button" className="secondary-button" onClick={() => onTrade(chainId, row.address ?? '', { symbol: row.symbol, name: row.name, imageUrl: row.icon ?? undefined })}><TradeIcon />Trade</button>
      <button type="button" className="secondary-button" disabled={Boolean(limitWhy)} title={limitWhy ?? `Limit order for ${row.symbol}`} onClick={() => token && onOrder('limit', chainId, token)}><LimitIcon />Limit</button>
      <button type="button" className="secondary-button" disabled={Boolean(dcaWhy)} title={dcaWhy ?? `DCA into or out of ${row.symbol}`} onClick={() => token && onOrder('dca', chainId, token)}><DcaIcon />DCA</button>
    </div>;
  }

  return (
    <section className="pf-page">
      <header className="pf-head reveal">
        <div style={{ '--i': 0 } as CSSProperties}>
          <span className="eyebrow">Portfolio</span>
          <h1>{viewing ? `Wallet ${short(viewing)}` : 'Your portfolio'}</h1>
          <p>What your wallets hold across EVM networks and Solana, with profit and loss.</p>
        </div>
      </header>

      {!hasWallets ? (
        <div className="pf-frame pf-frame-empty"><div className="pf-empty">
          <span className="pf-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 7h16v12H4zM8 7V5h8v2" /><path d="M4 12h16" /></svg></span>
          <h2>See what you hold</h2>
          <p>All your wallets in one view.</p>
          <button type="button" className="primary-button" onClick={onConnectWallet}>Connect wallet</button>
          <ul className="pf-empty-points">
            <li><strong>Every network</strong><span>EVM networks and Solana together</span></li>
            <li><strong>Profit and loss</strong><span>Realized and unrealized, per token</span></li>
            <li><strong>Trade from any row</strong><span>Swap, Limit or DCA in a tap</span></li>
          </ul>
        </div></div>
      ) : (
        <>
          <div className="pf-frame">
          <section className="pf-summary" aria-label="Summary">
            <div className="pf-summary-main">
              <span className="pf-label">Net worth</span>
              <strong className="pf-total num">{loading && !portfolios.length ? <span className="skeleton pf-skeleton" /> : usd.format(total)}</strong>
              <span className={`pf-change ${change >= 0 ? 'is-up' : 'is-down'}`}>{signedShort(change)} ({changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%) today</span>
              {errors.length > 0 && <p className="pf-error" role="status">{errors.join(' ')}</p>}
            </div>
            <dl className="pf-pnl">
              <div><dt>Total PnL</dt><dd className={`num ${(pnl?.totalUsd ?? 0) >= 0 ? 'positive' : 'negative'}`}>{signedShort(pnl?.totalUsd)}</dd><small>{pnl?.totalGainPercent != null ? `${pnl.totalGainPercent >= 0 ? '+' : '−'}${Math.abs(pnl.totalGainPercent).toFixed(1)}% on invested` : 'All time'}</small></div>
              <div><dt>Realized</dt><dd className="num">{signedShort(pnl?.realizedUsd)}</dd><small>Closed trades</small></div>
              <div><dt>Unrealized</dt><dd className="num">{signedShort(pnl?.unrealizedUsd)}</dd><small>Open holdings</small></div>
            </dl>
            {allocation.length > 0 && (
              <div className="pf-allocation">
                <div className="pf-allocation-bar" aria-hidden="true">{allocation.map((a, i) => <span key={a.label} style={{ width: `${Math.max(a.share * 100, 1.5)}%`, background: CHAIN_COLORS[i % CHAIN_COLORS.length] }} />)}</div>
                <ul className="pf-allocation-legend">{allocation.map((a, i) => <li key={a.label}><i style={{ background: CHAIN_COLORS[i % CHAIN_COLORS.length] }} />{a.label}<span className="num">{(a.share * 100).toFixed(1)}%</span></li>)}</ul>
              </div>
            )}
          </section>

          <section className="pf-holdings" aria-labelledby="pf-holdings-title">
            <div className="pf-holdings-head">
              <h2 id="pf-holdings-title">Holdings <span className="num">{holdings.length}</span></h2>
              <div className="pf-holdings-tools">
                <label className="pf-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg><input id="pf-search" aria-label="Search tokens" placeholder="Search tokens" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                <label className="trade-switch pf-switch"><span>Hide small</span><input type="checkbox" role="switch" checked={hideDust} onChange={(event) => setHideDust(event.target.checked)} /></label>
              </div>
            </div>
            {isPhone ? (
              <ul className="pf-list">
                {holdings.map((row) => {
                  const key = `${row.chain}:${row.id}`;
                  const open = openRow === key;
                  const tokenPnl = row.realizedPnlUsd != null || row.unrealizedPnlUsd != null ? (row.realizedPnlUsd ?? 0) + (row.unrealizedPnlUsd ?? 0) : null;
                  return (
                    <li key={key} className={`pf-item${open ? ' is-open' : ''}`}>
                      <button type="button" className="pf-item-main" aria-expanded={open} onClick={() => setOpenRow(open ? null : key)}>
                        {row.icon ? <img src={`/api/token-image?url=${encodeURIComponent(row.icon)}`} alt="" loading="lazy" /> : <span className="portfolio-token-fallback">{row.symbol.slice(0, 1)}</span>}
                        <span className="pf-item-name"><strong>{row.symbol}</strong><small>{row.name} · {zerionChainLabel(row.chain)}</small></span>
                        <span className="pf-item-value num">
                          <strong>{row.valueUsd == null ? '—' : usd.format(row.valueUsd)}</strong>
                          <small className={(row.change24hPercent ?? 0) >= 0 ? 'positive' : 'negative'}>{row.change24hPercent == null ? '—' : `${row.change24hPercent >= 0 ? '+' : ''}${row.change24hPercent.toFixed(2)}%`}</small>
                        </span>
                      </button>
                      <div className="pf-item-meta num">
                        <span>{qty(row.quantity)} {row.symbol}</span>
                        <span>{row.priceUsd == null ? '—' : row.priceUsd < 0.01 ? `$${row.priceUsd.toPrecision(3)}` : usd.format(row.priceUsd)}</span>
                        {tokenPnl != null && <span className={tokenPnl >= 0 ? 'positive' : 'negative'}>PnL {signed(tokenPnl)}</span>}
                      </div>
                      {open && <div className="pf-item-actions">{rowActions(row)}</div>}
                    </li>
                  );
                })}
                {loading && !holdings.length && Array.from({ length: 5 }, (_, index) => <li key={index} className="pf-item"><span className="skeleton payouts-skeleton-row" /></li>)}
                {!loading && !holdings.length && <li className="pf-item"><div className="empty-table"><strong>{search ? 'No tokens match your search.' : 'No tokens in this wallet yet.'}</strong><span>{hideDust ? 'Balances under $1 are hidden.' : ''}</span></div></li>}
              </ul>
            ) : (
            <div className="table-scroll">
              <table className="pf-table">
                <thead><tr><th scope="col">Asset</th>{sortHeader('price', 'Price')}{sortHeader('balance', 'Balance')}{sortHeader('value', 'Value')}{sortHeader('change', '24h')}{sortHeader('pnl', 'PnL')}<th scope="col"><span className="visually-hidden">Trade</span></th></tr></thead>
                <tbody>
                  {pageHoldings.map((row) => {
                    const chainId = relayChainForZerion(row.chain);
                    const tokenPnl = row.realizedPnlUsd != null || row.unrealizedPnlUsd != null ? (row.realizedPnlUsd ?? 0) + (row.unrealizedPnlUsd ?? 0) : null;
                    const share = total > 0 ? ((row.valueUsd ?? 0) / total) * 100 : 0;
                    return (
                      <tr key={`${row.chain}:${row.id}`}>
                        <td data-label="Asset"><div className="pf-asset">{row.icon ? <img src={`/api/token-image?url=${encodeURIComponent(row.icon)}`} alt="" loading="lazy" /> : <span className="portfolio-token-fallback">{row.symbol.slice(0, 1)}</span>}<div><strong>{row.symbol}</strong><small>{row.name} · {zerionChainLabel(row.chain)}</small></div></div></td>
                        <td data-label="Price" className="num">{row.priceUsd == null ? '—' : row.priceUsd < 0.01 ? `$${row.priceUsd.toPrecision(3)}` : usd.format(row.priceUsd)}</td>
                        <td data-label="Balance" className="num">{qty(row.quantity)}</td>
                        <td data-label="Value" className="num"><strong>{row.valueUsd == null ? '—' : usd.format(row.valueUsd)}</strong><small className="pf-share">{share >= 0.1 ? `${share.toFixed(1)}%` : '<0.1%'}</small></td>
                        <td data-label="24h" className={`num ${(row.change24hPercent ?? 0) >= 0 ? 'positive' : 'negative'}`}>{row.change24hPercent == null ? '—' : `${row.change24hPercent >= 0 ? '+' : ''}${row.change24hPercent.toFixed(2)}%`}</td>
                        <td data-label="PnL" className={`num ${(tokenPnl ?? 0) >= 0 ? 'positive' : 'negative'}`} title={tokenPnl == null ? undefined : `Realized ${signed(row.realizedPnlUsd)} · Unrealized ${signed(row.unrealizedPnlUsd)}`}>{signed(tokenPnl)}{tokenPnl != null && row.unrealizedPnlUsd != null && <small className="pf-share">{signed(row.unrealizedPnlUsd)} open</small>}</td>
                        <td className="pf-trade">{rowActions(row)}</td>
                      </tr>
                    );
                  })}
                  {loading && !holdings.length && Array.from({ length: 5 }, (_, index) => <tr key={index}><td colSpan={7}><span className="skeleton payouts-skeleton-row" /></td></tr>)}
                  {!loading && !holdings.length && <tr><td colSpan={7}><div className="empty-table"><strong>{search ? 'No tokens match your search.' : 'No tokens in this wallet yet.'}</strong><span>{hideDust ? 'Balances under $1 are hidden.' : ''}</span></div></td></tr>}
                </tbody>
              </table>
              {tablePages > 1 && (
                <nav className="table-pagination pager pf-pager" aria-label="Holdings pages">
                  <button type="button" className="pager-prev" onClick={() => setTablePage(Math.max(1, currentTablePage - 1))} disabled={currentTablePage <= 1}><span aria-hidden="true">←</span> Previous</button>
                  <span className="pager-status">Page <strong>{currentTablePage}</strong> of {tablePages}</span>
                  <button type="button" className="pager-next" onClick={() => setTablePage(Math.min(tablePages, currentTablePage + 1))} disabled={currentTablePage >= tablePages}>Next <span aria-hidden="true">→</span></button>
                </nav>
              )}
            </div>
            )}
          </section>
          </div>
          <p className="discovery-footnote">{isPhone ? `Data from ${[...new Set(portfolios.flatMap((p) => p.sources))].join(' and ') || 'Zerion'}. ` : ''}PnL is estimated from on-chain history and may miss older trades.</p>
        </>
      )}

    </section>
  );
}

const PHONE_QUERY = '(max-width: 760px)';
function subscribePhone(onChange: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

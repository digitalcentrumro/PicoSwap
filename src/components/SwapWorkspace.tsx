import { devDemoWallet } from '../lib/dev-demo';
import { Activity, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { PublicKey } from '@solana/web3.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RELAY_FEE_SPLIT_CONFIGURED, RELAY_SOLANA_CHAIN_ID, relayChainLabel, Web3Providers, useRelayNetworks, useWalletSession } from './Web3Providers';
import { AppHeader, homeTab, SiteNav, SubNav, type Theme, type WorkspaceTab, WORKSPACE_PAGE_METADATA, WORKSPACE_ROUTES, workspaceTabFromPath } from './AppHeader';
import { currentSite, siteOrigins } from '../lib/site';
import { SwapHomeMarket, SwapTicketPresets, SwapTicketSummary } from './SwapHome';
import AppFooter from './AppFooter';
import { TradeProductTabs, type TradeProduct } from './TradeConsole';
import { isSupportedOrderChainId } from '../lib/order-networks';
import ErrorBoundary from './ErrorBoundary';
const AboutPage = lazy(() => import('./AboutPage'));
const PicoSafetyPage = lazy(() => import('./PicoSafetyPage'));
import FeedbackWatchers from './FeedbackWatchers';
const AlertsCenter = lazy(() => import('./AlertsCenter'));
// The desktop landing page at "/" (design v2; lib/landing.ts).
const LandingPage = lazy(() => import('./LandingPage'));
import { landingSite, SWAP_TERMINAL_PATH } from '../lib/landing';
import LandingNav from './LandingNav';
import type { AccountIdentity } from '../lib/account-types';
const PortfolioPage = lazy(() => import('./PortfolioPage'));
// Limit & DCA (with the CoW and Jupiter order libraries) loads with the Swap ticket's Limit / DCA forms.
const OrdersPage = lazy(() => import('./OrdersPage'));
import type { OrderRequest } from './OrdersPage';
import { openNotifications, setAlertsSignedIn, useNotificationsOpen } from '../lib/alerts-center';
import { announceSidePanel, onOtherSidePanel } from '../lib/side-panel';
import WelcomePop, { useWelcome } from './WelcomePop';
import WalletMenu, { Icon as MenuIcon, type Tab as AccountTab } from './WalletMenu';
import BuyCryptoSheet from './BuyCryptoSheet';
import { usePhone } from '../lib/use-phone';
const TrackerPage = lazy(() => import('./TrackerPage'));
const WatchlistPage = lazy(() => import('./WatchlistPage'));
import { setWatchlistAccount } from '../lib/watchlist';
// AI on the swap ticket (owner, 4 Dec 2026; OpenRouter, server/ai.ts): swap by sentence, and what the Buy token is.
const SwapBySentence = lazy(() => import('./SwapBySentence'));
const PasteToken = lazy(() => import('./PasteToken'));
const SwapMovers = lazy(() => import('./SwapMovers'));
const WrappedCard = lazy(() => import('./WrappedCard'));
import ChainLogo, { chainLogoById } from './ChainLogo';
import RelaySwapPanel, { type RelaySwapPanelHandle, type RelaySwapRecord, type SwapPair } from './RelaySwapPanel';
import { FollowedTradeToasts, deckOrder } from './DeckFrame';
import PhoneHandoff from './PhoneHandoff';
import MoveMoneySheet, { MOVE_MONEY_EVENT, openMoveMoney } from './MoveMoneySheet';
import IncomingWatcher from './IncomingWatcher';
import { useIsDeck } from '../lib/desk';
import { friendlyWalletError } from '../lib/wallet-errors';
import ToastProvider, { useToast } from './ToastProvider';
import { initAnalytics, track } from '../lib/analytics';
import { signalMiniAppReady } from '../lib/miniapp';
import { syncPushSubscription } from '../lib/push-sync';
import { loadCowOrderHistory, loadDirectSwapHistory, loadJupiterOrderHistory, type OrderActivity } from '../lib/order-history';
import InstallNudge from './InstallNudge';
import { inviteParam, normalizeInvite } from '../lib/invite-code';
import { turnstileToken } from '../lib/turnstile';
import { reportTrade } from '../lib/first-trade';
import { THEME_KEY, writePref } from '../lib/shared-prefs';
import { SWAP_SUCCESS_EVENT } from '../lib/app-events';
import {
  getAppChainLabel,
  getTransactionExplorerUrl,
  RELAY_SOLANA_CHAIN_ID as SOLANA_RELAY_CHAIN_ID,
  DESTINATION_ONLY_CHAIN_IDS,
} from '../lib/chain-registry';

/**
 * Wallet model v3 (owner, 4 Dec 2026: no PicoSwap accounts): the session is ONE wallet, proven once with a signature
 * (POST /api/account/session challenge → verify). Watchlist, Tracker, Notifications, invites and Wrapped belong to it.
 */
async function readWalletSession(): Promise<AccountIdentity | null> {
  const response = await fetch('/api/account/session', { cache: 'no-store' });
  if (!response.ok) throw new Error('Couldn’t check your wallet. Try again.');
  const result = await response.json();
  if (!result.authenticated || typeof result.address !== 'string') return null;
  return { address: result.address, namespace: result.namespace === 'solana' ? 'solana' : 'eip155' };
}
const sameWallet = (a: string, b: string) => (a.startsWith('0x') ? a.toLowerCase() === b.toLowerCase() : a === b);

const SUPPORTED_CHAIN_PRIORITY = new Map([
  'Bitcoin',
  'Ethereum',
  'Solana',
  'BNB Chain',
  'Hyperliquid',
  'Robinhood Chain',
  'Monad',
  'Elysium',
  'Arbitrum',
  'Base',
  'Optimism',
].map((name, index) => [name, index]));

type Token = {
  symbol: string;
  name: string;
  mint: string;
  decimals: number | null;
  imageUrl?: string;
  chainId?: number;
};

type SwapRecord = {
  date: string;
  inputToken: string;
  inputAmount: string;
  outputToken: string;
  outputAmount: string;
  signature: string;
  requestId?: string;
  status?: string;
  transactionHash?: string;
  chainId?: number;
  outputChainId?: number;
  transactionChainId?: number;
  walletAddress?: string;
  inputMints?: Array<string | null>;
  outputMints?: Array<string | null>;
  /** Missing on older session rows, which are swaps. */
  kind?: ActivityKind;
  detail?: string;
  venue?: string;
};

/** A wallet My Activity reads: every wallet connected here, named as in the Wallets window. */
type HistoryWallet = { address: string; namespace: 'eip155' | 'solana' | 'bip122'; label: string };

type ActivityKind = 'swap' | 'limit' | 'dca';
const ACTIVITY_KINDS: Array<{ id: ActivityKind | 'all'; label: string }> = [
  { id: 'all', label: 'All' }, { id: 'swap', label: 'Swaps' }, { id: 'limit', label: 'Limit orders' }, { id: 'dca', label: 'DCA' },
];
type ActivityPeriod = 'all' | 'month' | 'last-month' | 'quarter' | 'last-quarter' | 'year' | 'last-year' | 'custom';
const ACTIVITY_PERIODS: Array<{ id: ActivityPeriod; label: string }> = [
  { id: 'all', label: 'All time' }, { id: 'month', label: 'This month' }, { id: 'last-month', label: 'Last month' },
  { id: 'quarter', label: 'This quarter' }, { id: 'last-quarter', label: 'Last quarter' },
  { id: 'year', label: 'This year' }, { id: 'last-year', label: 'Last year' }, { id: 'custom', label: 'Custom range' },
];
type PeriodRange = { start?: number; end?: number; label: string; slug: string };
const DAY_MS = 86_400_000;
/**
 * The UTC window [start, end) for an Activity period, with a readable label ("October 2026", "Q3 2026", "2025") and a
 * file-name slug. UTC, so the window matches the "Date (UTC)" column in the export.
 */
function activityPeriodRange(period: ActivityPeriod, from: string, to: string, now = new Date()): PeriodRange {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const monthRange = (offset: number): PeriodRange => {
    const start = Date.UTC(year, month + offset, 1);
    const date = new Date(start);
    return { start, end: Date.UTC(year, month + offset + 1, 1), label: date.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }), slug: date.toISOString().slice(0, 7) };
  };
  const quarterRange = (offset: number): PeriodRange => {
    const first = (Math.floor(month / 3) + offset) * 3;
    const start = Date.UTC(year, first, 1);
    const date = new Date(start);
    const label = `Q${date.getUTCMonth() / 3 + 1} ${date.getUTCFullYear()}`;
    return { start, end: Date.UTC(year, first + 3, 1), label, slug: label.replace(' ', '-') };
  };
  const yearRange = (target: number): PeriodRange => ({ start: Date.UTC(target, 0, 1), end: Date.UTC(target + 1, 0, 1), label: String(target), slug: String(target) });
  switch (period) {
    case 'month': return monthRange(0);
    case 'last-month': return monthRange(-1);
    case 'quarter': return quarterRange(0);
    case 'last-quarter': return quarterRange(-1);
    case 'year': return yearRange(year);
    case 'last-year': return yearRange(year - 1);
    case 'custom': {
      const start = from ? Date.parse(`${from}T00:00:00Z`) : Number.NaN;
      const end = to ? Date.parse(`${to}T00:00:00Z`) + DAY_MS : Number.NaN;
      return {
        start: Number.isFinite(start) ? start : undefined,
        end: Number.isFinite(end) ? end : undefined,
        label: from || to ? `${from || 'the start'} to ${to || 'today'}` : 'All time',
        slug: from || to ? `${from || 'start'}_${to || 'today'}` : 'all-time',
      };
    }
    default: return { label: 'All time', slug: 'all-time' };
  }
}
const inActivityPeriod = (row: SwapRecord, range: PeriodRange) => {
  if (range.start == null && range.end == null) return true;
  const time = Date.parse(row.date);
  return Number.isFinite(time) && (range.start == null || time >= range.start) && (range.end == null || time < range.end);
};
const KIND_LABEL: Record<ActivityKind, string> = { swap: 'Swap', limit: 'Limit order', dca: 'DCA' };
const ORDER_STATUS_LABEL: Record<string, [string, string]> = {
  open: ['Open', ''], filled: ['Filled', 'chip-up'], partial: ['Partly filled', 'chip-warn'], cancelled: ['Cancelled', 'chip-down'], expired: ['Expired', 'chip-down'],
};
const rowKind = (row: SwapRecord): ActivityKind => row.kind ?? 'swap';
const rowVenue = (row: SwapRecord) => {
  if (row.venue) return row.venue;
  const kind = rowKind(row);
  if (kind === 'swap') return 'Relay';
  return row.chainId === RELAY_SOLANA_CHAIN_ID ? 'Jupiter' : 'CoW Protocol';
};
/** The on-chain transaction for a row, if it has one (Relay rows without a hash carry their request id instead). */
const rowTxHash = (row: SwapRecord) => row.transactionHash
  || (rowKind(row) === 'swap' && row.signature && row.signature !== row.requestId && !row.signature.includes(':') ? row.signature : undefined);
/**
 * Relay's own page for a swap: both sides of a cross-chain swap in one place, and the only page a Relay request id has
 * (owner, 27 Nov: a cross-chain swap's 0x… request id opened on Solscan, "unable to locate this tx hash").
 */
const relaySwapUrl = (requestId: string) => `https://relay.link/transaction/${requestId}`;
const relayPageFor = (row: SwapRecord) => {
  const crossChain = row.outputChainId != null && row.outputChainId !== row.chainId;
  if (row.requestId && (crossChain || !row.transactionHash)) return relaySwapUrl(row.requestId);
  // A 0x… id on Solana can't be a Solana transaction: it is Relay's request id.
  const hash = row.transactionHash || row.signature;
  const onSolana = !(row.transactionChainId ?? row.chainId) || (row.transactionChainId ?? row.chainId) === SOLANA_RELAY_CHAIN_ID;
  if (onSolana && /^0x[0-9a-f]{64}$/i.test(hash ?? '')) return relaySwapUrl(hash as string);
  return null;
};
const rowTxUrl = (row: SwapRecord) => {
  if (rowKind(row) === 'swap') { const relay = relayPageFor(row); if (relay) return relay; }
  const hash = rowTxHash(row);
  if (!hash) return '';
  return getTransactionExplorerUrl(row.transactionChainId ?? row.chainId, hash);
};
/** Status as people read it: [label, chip class]. */
const rowStatus = (row: SwapRecord): [string, string] => {
  const kind = rowKind(row);
  if (kind !== 'swap') return ORDER_STATUS_LABEL[row.status || 'open'] ?? ['Open', ''];
  const status = String(row.status || 'success').toLowerCase();
  return status === 'success' ? ['Completed', 'chip-up'] : status === 'refund' ? ['Refunded', 'chip-down'] : status === 'failure' ? ['Failed', 'chip-down'] : ['In progress', ''];
};
function StatusCell({ row }: { row: SwapRecord }) {
  const [label, chip] = rowStatus(row);
  const url = rowTxUrl(row);
  const pending = chip === '' && <span className="activity-status-pulse" aria-hidden="true" />;
  return <td data-label="Status" className="activity-tx-cell">
    {url
      ? <a className={`chip activity-status activity-status-link ${chip}`.trim()} href={url} target="_blank" rel="noreferrer" title={`View transaction ${rowTxHash(row)}`}>{pending}{label}<ExternalIcon /></a>
      : <span className={`chip activity-status ${chip}`.trim()}>{pending}{label}</span>}
  </td>;
}

const orderToRecord = (row: OrderActivity): SwapRecord => ({
  date: row.date, inputToken: row.inputToken, inputAmount: row.inputAmount, outputToken: row.outputToken, outputAmount: row.outputAmount,
  signature: row.id, status: row.status, transactionHash: row.transactionHash, chainId: row.chainId, transactionChainId: row.chainId,
  walletAddress: row.walletAddress, kind: row.kind, detail: row.detail, venue: row.venue,
});

type ProviderStatus = {
  wallet: boolean;
  relay: boolean;
  feeSplit: boolean;
  alchemy: boolean;
  tradingReady: boolean;
  missingSetup: string[];
};

type RelayHistoryRequest = {
  id?: string;
  status?: string;
  requestType?: string;
  user?: string;
  sender?: string;
  createdAt?: string;
  data?: {
    route?: {
      actual?: { origin?: { inputCurrency?: any; outputCurrency?: any }; destination?: { outputCurrency?: any } };
      quoted?: { origin?: { inputCurrency?: any; outputCurrency?: any }; destination?: { outputCurrency?: any } };
    };
    inTxs?: Array<{ status?: string; txHash?: string; chainId?: number; timestamp?: string | number }>;
    outTxs?: Array<{ status?: string; txHash?: string; chainId?: number; timestamp?: string | number }>;
  };
};
type RelayHistoryResponse = { requests?: RelayHistoryRequest[]; continuation?: string };

function historyChainLabel(chainId?: number) {
  return getAppChainLabel(chainId);
}

type HistoryRpcMethod = 'getAccountInfo' | 'getSignaturesForAddress' | 'getTransaction';
type HistoryRpcResult<T> = { result?: T; error?: { message?: string } };

async function historyRpc<T>(method: HistoryRpcMethod, params: unknown[]): Promise<T> {
  const maxAttempts = 8;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const response = await fetch('/api/solana-rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: method, method, params }),
    });
    if (response.status === 429 && attempt < maxAttempts - 1) {
      const retryAfterSeconds = Number(response.headers.get('retry-after'));
      const baseDelay = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? retryAfterSeconds * 1000
        : Math.min(500 * (attempt + 1), 5_000);
      await new Promise((resolve) => setTimeout(resolve, Math.min(baseDelay + Math.random() * 300, 60_000)));
      continue;
    }
    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({})) as HistoryRpcResult<T>;
      throw new Error(errorBody.error?.message || `Solana history request failed (${response.status}).`);
    }
    const body = await response.json().catch(() => ({})) as HistoryRpcResult<T>;
    if (body.error) throw new Error(body.error.message || 'Solana RPC could not complete the history request.');
    return body.result as T;
  }
  throw new Error('Solana history is busy. Try again in a moment.');
}

/**
 * Desktop: a page opens at its top (owner, 29 Nov 2026). Pages stay mounted in the background, so the window and every
 * scrolled panel inside the page (lists, columns) go back to the start, as on a fresh visit.
 */
function resetDeskScroll() {
  window.scrollTo({ top: 0, behavior: 'instant' });
  for (const element of document.querySelectorAll<HTMLElement>('main *')) if (element.scrollTop > 0) element.scrollTop = 0;
}

const ACTIVITY_PAGE_SIZE = 10;
function Pagination({ page, pageCount, onChange }: { page: number; pageCount: number; onChange: (page: number) => void }) {
  if (pageCount <= 1) return null;
  return (
    <nav className="table-pagination pager" aria-label="Table pages">
      <button type="button" className="pager-prev" onClick={() => onChange(Math.max(1, page - 1))} disabled={page <= 1}><span aria-hidden="true">←</span> Previous</button>
      <span className="pager-status">Page <strong>{page}</strong> of {pageCount}</span>
      <button type="button" className="pager-next" onClick={() => onChange(Math.min(pageCount, page + 1))} disabled={page >= pageCount}>Next <span aria-hidden="true">→</span></button>
    </nav>
  );
}



function shorten(value: string, front = 5, back = 5) {
  return `${value.slice(0, front)}…${value.slice(-back)}`;
}

function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

/** "1,234.5" → "1234.5" so spreadsheets read amounts as numbers. */
const csvNumber = (value: string | undefined) => (value && value !== '—' ? value.replace(/[,≥\s]/g, '') : '');
const csvDate = (iso: string) => { const date = new Date(iso); return Number.isNaN(date.getTime()) ? iso : date.toISOString().slice(0, 19).replace('T', ' '); };

/**
 * PicoSwap activity export. A short header block (title, wallets, export time), a blank line, then one row per
 * record. Amounts are plain numbers; open or unfilled orders put their goal under "Target" instead of "Received".
 */
function exportCsv(rows: SwapRecord[], scope: string, period?: PeriodRange) {
  const header = [
    'Date (UTC)', 'Type', 'Status', 'Chain', 'Sent amount', 'Sent token', 'Received amount', 'Received token',
    'Target / limit', 'Trade details', 'Venue', 'Wallet', 'Order or request ID', 'Transaction hash', 'Explorer link',
  ];
  const records = rows.map((row) => {
    const kind = rowKind(row);
    const [status] = rowStatus(row);
    const filled = kind === 'swap' || row.status === 'filled' || row.status === 'partial';
    const [spent, deposited] = String(row.inputAmount).split(' of ');
    const target = kind === 'limit' && !filled ? `${csvNumber(row.outputAmount)} ${row.outputToken}`
      : kind === 'dca' && deposited ? `${csvNumber(deposited)} ${row.inputToken} deposited` : '';
    return [
      csvDate(row.date),
      KIND_LABEL[kind],
      status,
      row.outputChainId && row.outputChainId !== row.chainId ? `${historyChainLabel(row.chainId)} → ${historyChainLabel(row.outputChainId)}` : historyChainLabel(row.chainId),
      csvNumber(spent),
      row.inputToken,
      filled || kind === 'dca' ? csvNumber(row.outputAmount) : '',
      row.outputToken,
      target,
      row.detail || '',
      rowVenue(row),
      row.walletAddress || '',
      row.requestId || (kind === 'swap' ? '' : row.signature),
      rowTxHash(row) || '',
      rowTxUrl(row),
    ];
  });
  const wallets = [...new Set(rows.map((row) => row.walletAddress).filter(Boolean))];
  const lines = [
    ['PicoSwap · Trading activity'],
    ['Exported (UTC)', csvDate(new Date().toISOString())],
    ...(period ? [['Period (UTC)', period.label]] : []),
    ['Wallets', wallets.join(' · ')],
    ['Records', String(rows.length)],
    ['Source', 'PicoSwap · My Activity'],
    [],
    header,
    ...records,
  ].map((line) => line.map(csvCell).join(','));
  const file = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = period && period.slug !== 'all-time'
    ? `PicoSwap-activity-${scope}-${period.slug}.csv`
    : `PicoSwap-activity-${scope}-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readJson<T>(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status}).`);
  return (await response.json()) as T;
}


type SwapWorkspaceProps = Record<string, never>;

/** The whole app, inside a last-resort error boundary (each page also has its own, inside the frame). */
export default function SwapWorkspace(props: SwapWorkspaceProps) {
  return <ErrorBoundary area="app"><WorkspaceShell {...props} /></ErrorBoundary>;
}

function WorkspaceShell(_props: SwapWorkspaceProps) {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );

  function toggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nextTheme;
    document.documentElement.classList.replace(theme, nextTheme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', nextTheme === 'light' ? '#ffffff' : '#0c1010');
    setTheme(nextTheme);
    // Saved for both sites (lib/shared-prefs); it still applies when storage is unavailable.
    writePref(THEME_KEY, nextTheme);
  }

  return <ToastProvider><Web3Providers theme={theme}><Workspace theme={theme} onToggleTheme={toggleTheme} /></Web3Providers></ToastProvider>;
}

const EMPTY_SWAP_ROWS: SwapRecord[] = [];

function Workspace({ theme, onToggleTheme }: { theme: Theme; onToggleTheme: () => void }) {
  const site = useMemo(currentSite, []);
  const notify = useToast();
  const queryClient = useQueryClient();
  const { chains } = useRelayNetworks();
  const { restoring: walletRestoring, solanaPublicKey: publicKey, solanaAddress, evmAddress, bitcoinAddress, activeAddress, walletEnabled, openConnect, evmChainId, openBuyCrypto, disconnect, buyCryptoUrl, openBuyCryptoProviders, embedded, exportWallet, authWindowOpen, signingOut: walletSigningOut, picoswapEvmAddress, picoswapSolanaAddress, signWithWallet, ownWallets: myOwnWallets, disconnectWallet } = useWalletSession();
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  // One side panel at a time (lib/side-panel): the wallet menu closes Notifications or Sounds, and they close it.
  useLayoutEffect(() => { if (walletMenuOpen) announceSidePanel('wallet'); }, [walletMenuOpen]);
  useEffect(() => onOtherSidePanel('wallet', () => setWalletMenuOpen(false)), []);
  // Buy crypto stays inside PicoSwap: Meld's checkout embedded in our sheet (Privy's funding window when there is no direct link).
  const [buyUrl, setBuyUrl] = useState<string | null>(null);
  const closeBuy = useCallback(() => setBuyUrl(null), []);
  useEffect(() => {
    const onBuy = () => {
      // Dev preview (?devAccount=…): the checkout for that address, without a connected wallet.
      const devAddress = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('devAccount') : null;
      const url = buyCryptoUrl() ?? (devAddress ? `https://meldcrypto.com/?destinationCurrencyCode=${devAddress.startsWith('0x') ? 'USDC' : 'SOL'}&walletAddress=${devAddress}` : null);
      if (!url) { openBuyCryptoProviders(); return; }
      const next = new URL(url);
      next.searchParams.set('theme', document.documentElement.dataset.theme === 'light' ? 'lightMode' : 'darkMode');
      setBuyUrl(next.toString());
    };
    window.addEventListener('picoswap:buy-crypto', onBuy);
    return () => window.removeEventListener('picoswap:buy-crypto', onBuy);
  }, [buyCryptoUrl, openBuyCryptoProviders]);
  const closeWalletMenu = useCallback(() => setWalletMenuOpen(false), []);
  // Portfolio lives in the Wallets window on desktops (owner, 4 Dec); a /portfolio link opens it there.
  const [accountTabRequest, setAccountTabRequest] = useState<{ tab: AccountTab; nonce: number } | null>(null);
  const [recentWalletAddress, setRecentWalletAddress] = useState<string | null>(activeAddress);
  const [proving, setProving] = useState(false);
  // Every wallet connected here: Portfolio, My Activity and Wrapped cover them all (no account any more).
  const accountAddresses = useMemo(() => [...new Set([picoswapEvmAddress, picoswapSolanaAddress, evmAddress, solanaAddress, ...myOwnWallets.map((wallet) => wallet.address)].filter((value): value is string => Boolean(value)))], [picoswapEvmAddress, picoswapSolanaAddress, evmAddress, solanaAddress, myOwnWallets]);
  // The proven wallet (wallet model v3): one wallet, proven once with a signature, owns Watchlist, Tracker and alerts.
  const walletSessionQuery = useQuery({
    queryKey: ['pico-wallet-session'],
    queryFn: readWalletSession,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  // Dev only: `?devAccount=0x…` previews the proven-wallet pages locally (layout checks); never in production builds.
  const devAccount = import.meta.env.DEV && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('devAccount') ?? (devDemoWallet()?.evm || devDemoWallet()?.solana || null) : null;
  // It counts while that wallet is connected here (or while wallets are still coming back after a reload).
  const provenSession = walletSessionQuery.data ?? null;
  const provenConnected = Boolean(provenSession && (accountAddresses.some((address) => sameWallet(provenSession.address, address)) || (walletRestoring && !accountAddresses.length)));
  const appAccount: AccountIdentity | null = devAccount ? { address: devAccount, namespace: devAccount.startsWith('0x') ? 'eip155' : 'solana' } : provenConnected ? provenSession : null;
  // Deposit / Withdraw (MoveMoneySheet): money in from your own wallets to the Privy wallet, out to them.
  const [moveMoney, setMoveMoney] = useState<null | 'deposit' | 'withdraw'>(null);
  useEffect(() => {
    const open = (event: Event) => setMoveMoney((event as CustomEvent<'deposit' | 'withdraw'>).detail === 'withdraw' ? 'withdraw' : 'deposit');
    window.addEventListener(MOVE_MONEY_EVENT, open);
    return () => window.removeEventListener(MOVE_MONEY_EVENT, open);
  }, []);
  const [tab, setTab] = useState<WorkspaceTab>(() => {
    if (typeof window === 'undefined') return 'swap';
    return workspaceTabFromPath(window.location.pathname);
  });
  const [landingProduct, setLandingProduct] = useState<TradeProduct>('swap');
  // The pair each landing form shows, so the chart beside the ticket follows whichever form is open (owner, 4 Dec).
  const [landingOrderPairs, setLandingOrderPairs] = useState<Record<'limit' | 'dca', SwapPair>>({ limit: {}, dca: {} });
  const landingPairSetters = useMemo(() => ({
    limit: (pair: SwapPair) => setLandingOrderPairs((current) => ({ ...current, limit: pair })),
    dca: (pair: SwapPair) => setLandingOrderPairs((current) => ({ ...current, dca: pair })),
  }), []);
  const [landingPair, setLandingPair] = useState<SwapPair>({});
  const [safetyRequest, setSafetyRequest] = useState<{ chainId: number; address: string; nonce: number } | null>(null);
  // Desktop frame: the PicoSafety link opens a quick check pop-up; Check opens the result page.
  const [orderRequest, setOrderRequest] = useState<OrderRequest | null>(null);
  const [sessionRows, setSessionRows] = useState<SwapRecord[]>([]);
  const [sessionRowsKey, setSessionRowsKey] = useState<string | null>(null);
  const landingPanelRef = useRef<RelaySwapPanelHandle>(null);
  const isPhone = usePhone();
  const [activityPage, setActivityPage] = useState(1);
  const [activityKind, setActivityKind] = useState<ActivityKind | 'all'>('all');
  const [activityPeriod, setActivityPeriod] = useState<ActivityPeriod>('all');
  const [periodFrom, setPeriodFrom] = useState('');
  const [periodTo, setPeriodTo] = useState('');
  const [selectedLaunchToken, setSelectedLaunchToken] = useState<Token | null>(null);
  // The landing ticket keeps its own chain choice (no page-wide chain row to update).
  const keepRunnerChain = useCallback(() => undefined, []);
  // Desktop frame ("Deck"): pages stay mounted, each remembers its scroll position, and the stage glides in the
  // direction of travel (down for a later product, up for an earlier one).
  const deck = useIsDeck();
  const deckRef = useRef(deck);
  deckRef.current = deck;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const navigateToTab = useCallback((nextTab: WorkspaceTab) => {
    // Desktop: Portfolio is part of the Wallets window, not a page (owner, 4 Dec).
    if (nextTab === 'portfolio' && deckRef.current) { window.dispatchEvent(new Event('picoswap:open-portfolio')); return; }
    // Desktop Swap site (owner, 4 Dec): the landing page is the swap. The old /swap terminal is gone, so Swap opens "/".
    if (nextTab === 'swap' && site === 'swap' && landingSite()) {
      if (window.location.pathname !== '/') window.history.pushState({}, '', '/');
      setTab('swap');
      requestAnimationFrame(resetDeskScroll);
      return;
    }
    const path = nextTab === homeTab(site) ? '/' : WORKSPACE_ROUTES[nextTab];
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    if (!deckRef.current) {
      setTab(nextTab);
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    const from = tabRef.current;
    if (from === nextTab) { requestAnimationFrame(resetDeskScroll); return; }
    // Every page opens at its top.
    document.documentElement.dataset.deckDir = deckOrder(nextTab) >= deckOrder(from) ? 'down' : 'up';
    setTab(nextTab);
    requestAnimationFrame(resetDeskScroll);
  }, [site]);
  /** The logo and links to "/": the landing page on a desktop Swap site, else the site's home tab. */
  const goHome = useCallback(() => {
    navigateToTab(landingSite() ? 'swap' : homeTab(site));
  }, [navigateToTab, site]);
  const chooseTradeProduct = useCallback((next: TradeProduct) => {
    setOrderRequest(null);
    setLandingProduct(next);
  }, []);
  const openOrder = useCallback((request: OrderRequest) => {
    if (!isSupportedOrderChainId(request.chainId)) {
      notify(`Limit orders aren’t available on ${getAppChainLabel(request.chainId)} yet.`, 'info');
      return;
    }
    const next = request.mode === 'dca' && request.chainId !== RELAY_SOLANA_CHAIN_ID ? 'limit' : request.mode;
    setOrderRequest(request);
    setLandingProduct(next);
    navigateToTab('swap');
  }, [navigateToTab, notify]);
  // Analytics (PostHog) runs only when PUBLIC_POSTHOG_KEY is set.
  useEffect(() => { initAnalytics(); }, []);
  useEffect(() => { void signalMiniAppReady(); }, []);
  // Re-attach this device's push subscription to the proven wallet (see push-sync.ts).
  useEffect(() => { if (appAccount) void syncPushSubscription(); }, [appAccount?.address, appAccount?.namespace]);
  useEffect(() => { setAlertsSignedIn(Boolean(appAccount)); }, [appAccount]);
  // Watchlist: the proven wallet's lists (a browser-kept list moves over), the browser's own until a wallet is proven.
  // Waits for the session check and the wallets coming back, so a returning visitor never briefly sees the browser's list.
  const watchlistAccount = appAccount ? `${appAccount.namespace}:${appAccount.address}` : null;
  const sessionKnown = Boolean(devAccount) || (walletSessionQuery.isFetched && !walletRestoring);
  // Links to app pages inside the app switch pages without reloading it.
  useEffect(() => {
    const routes = new Map(Object.entries(WORKSPACE_ROUTES).map(([id, path]) => [path, id as WorkspaceTab]));
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.search || url.hash) return;
      if (url.pathname === '/' && landingSite()) { event.preventDefault(); goHome(); return; }
      const next = url.pathname === '/' ? homeTab(site) : url.pathname === SWAP_TERMINAL_PATH || url.pathname === '/swap' ? 'swap' : routes.get(url.pathname);
      if (!next) return;
      event.preventDefault();
      navigateToTab(next);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [navigateToTab, goHome, site]);
  useEffect(() => { if (sessionKnown) setWatchlistAccount(watchlistAccount); }, [watchlistAccount, sessionKnown]);
  // Portfolio in the Wallets window (desktop, owner 4 Dec): opened by the event above, once the session is known; with no
  // wallet connected, it asks to connect first. A /portfolio address opens the home page with the window on top.
  const portfolioWanted = useRef(false);
  useEffect(() => {
    const open = () => { portfolioWanted.current = true; setAccountTabRequest({ tab: 'portfolio', nonce: Date.now() }); };
    window.addEventListener('picoswap:open-portfolio', open);
    return () => window.removeEventListener('picoswap:open-portfolio', open);
  }, []);
  useEffect(() => {
    if (!portfolioWanted.current || !sessionKnown) return;
    portfolioWanted.current = false;
    if (appAccount || devAccount || activeAddress) setWalletMenuOpen(true);
    else void connectWallet();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountTabRequest, sessionKnown, appAccount]);
  useEffect(() => {
    if (!deck || tab !== 'portfolio') return;
    window.history.replaceState({}, '', '/');
    navigateToTab(site === 'swap' && landingSite() ? 'swap' : homeTab(site));
    window.dispatchEvent(new Event('picoswap:open-portfolio'));
  // Only when the page itself is /portfolio on a desktop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck, tab]);
  useEffect(() => {
    if (activeAddress) track('wallet_connected', { namespace: activeAddress.startsWith('0x') ? 'eip155' : solanaAddress === activeAddress ? 'solana' : 'bitcoin' });
  }, [activeAddress, solanaAddress]);
  // Wallet connected / disconnected: a toast and its sound. Wallets that reconnect by themselves while the page loads
  // stay quiet (changes in the first 4 seconds only set the baseline). The wallet Privy makes (email / Google / X) gets no
  // toast of its own: "Your wallet is ready." says it once when it is proven (owner, 26 Nov: no repeats). Wallets the
  // user brings still get theirs.
  const connectedWallets = useRef<Set<string> | null>(null);
  const ownWallets = useRef<Set<string>>(new Set());
  const walletsSettleAt = useRef(0);
  useEffect(() => {
    const now = new Set([solanaAddress, evmAddress, bitcoinAddress].filter((value): value is string => Boolean(value)));
    if (solanaAddress && embedded.solana) ownWallets.current.add(solanaAddress);
    if (evmAddress && embedded.eip155) ownWallets.current.add(evmAddress);
    if (picoswapEvmAddress) ownWallets.current.add(picoswapEvmAddress);
    if (picoswapSolanaAddress) ownWallets.current.add(picoswapSolanaAddress);
    if (!walletsSettleAt.current) walletsSettleAt.current = Date.now() + 4000;
    const previous = connectedWallets.current;
    connectedWallets.current = now;
    if (!previous || Date.now() < walletsSettleAt.current) return;
    const short = (value: string) => `${value.slice(0, 4)}…${value.slice(-4)}`;
    const added = [...now].find((value) => !previous.has(value) && !ownWallets.current.has(value));
    const removed = [...previous].find((value) => !now.has(value));
    if (!now.size && removed) notify('Disconnected.', 'info', 'disconnect');
    // Connecting in order to prove gets one toast ("Wallet verified."), not this one as well (owner, 26 Nov: no repeats).
    else if (added && !proveAfterConnect.current) notify(`Connected ${short(added)}.`, 'success', 'connect');
    else if (removed && !ownWallets.current.has(removed)) notify(`Disconnected ${short(removed)}.`, 'info', 'disconnect');
  }, [solanaAddress, evmAddress, bitcoinAddress, embedded.solana, embedded.eip155, picoswapEvmAddress, picoswapSolanaAddress, notify]);
  useEffect(() => {
    // One delegated listener feeds the cursor position to any .spotlight surface.
    const onPointerMove = (event: PointerEvent) => {
      const target = (event.target as Element | null)?.closest?.('.spotlight') as HTMLElement | null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--mx', `${event.clientX - rect.left}px`);
      target.style.setProperty('--my', `${event.clientY - rect.top}px`);
    };
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => document.removeEventListener('pointermove', onPointerMove);
  }, []);
  useEffect(() => {
    // Back / forward open the page at its top too (desktop; phones keep the browser's own behaviour).
    const onPopState = () => { setTab(workspaceTabFromPath(window.location.pathname)); if (deckRef.current) requestAnimationFrame(resetDeskScroll); };
    // The browser's own scroll restore would fight that on desktop.
    if (deckRef.current && 'scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  useEffect(() => {
    const metadata = tab === 'swap' && site === 'swap'
      ? { title: 'Swap any token on 50+ networks', description: 'Swap tokens on 50+ chains from your own wallet. Stablecoin swaps free, major pairs 0.05%, everything else 0.15%.' }
      : WORKSPACE_PAGE_METADATA[tab];
    document.title = `${metadata.title} | PicoSwap`;
    document.querySelector('meta[name="description"]')?.setAttribute('content', metadata.description);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', `${metadata.title} | PicoSwap`);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', metadata.description);
    const canonicalUrl = `${siteOrigins(window.location).swap}${tab === homeTab(site) ? '/' : WORKSPACE_ROUTES[tab]}`;
    document.querySelector('meta[property="og:url"]')?.setAttribute('content', canonicalUrl);
    document.querySelector('link[rel="canonical"]')?.setAttribute('href', canonicalUrl);
  }, [tab, site]);
  const { data: providerStatus = null, isError: providerCheckFailed } = useQuery<ProviderStatus>({
    queryKey: ['picoswap', 'provider-status'],
    queryFn: async () => {
      const response = await fetch('/api/provider-status');
      if (!response.ok) throw new Error('Swaps couldn’t load. Refresh the page.');
      return response.json() as Promise<ProviderStatus>;
    },
    staleTime: 30_000,
    retry: 1,
  });

  const sessionIdentity = recentWalletAddress
    ? recentWalletAddress === publicKey?.toBase58() ? recentWalletAddress : recentWalletAddress.toLowerCase()
    : null;
  const sessionKey = sessionIdentity ? `picoswap:session:${sessionIdentity}` : null;
  const relayChainsById = useMemo(() => new Map(chains.map((chain) => [chain.id, chain])), [chains]);
  const walletSessionRows = sessionKey && sessionRowsKey === sessionKey ? sessionRows : EMPTY_SWAP_ROWS;
  const missingSwapSetup = [
    ...(!providerStatus?.wallet || !walletEnabled ? ['Privy app ID'] : []),
    ...(!providerStatus?.relay ? ['Relay API key'] : []),
    ...(!providerStatus?.feeSplit || !RELAY_FEE_SPLIT_CONFIGURED ? ['The Operations fee address'] : []),
  ];
  const relayTradingReady = providerStatus?.tradingReady === true && walletEnabled && RELAY_FEE_SPLIT_CONFIGURED;
  useEffect(() => {
    if (!sessionKey) {
      setSessionRows([]);
      setSessionRowsKey(null);
      return;
    }
    setSessionRowsKey(null);
    try {
      const saved = sessionStorage.getItem(sessionKey);
      setSessionRows(saved ? JSON.parse(saved) as SwapRecord[] : []);
    } catch {
      setSessionRows([]);
    } finally {
      setSessionRowsKey(sessionKey);
    }
  }, [sessionKey]);

  useEffect(() => {
    setRecentWalletAddress(activeAddress);
  }, [activeAddress]);

  function setStatus(message: string, kind: 'success' | 'error' | 'info' = 'info') {
    notify(message, kind);
  }

  // Set when a Connect click (or a feature that needs a proven wallet) opens Privy's window: the proof follows by itself
  // once a wallet is connected (within 2 minutes of that click). A page reload with a wallet the user brought never asks
  // for a signature by itself.
  const proveAfterConnect = useRef(0);
  // Set by "Disconnect all" until every wallet is gone, so nothing is proven while wallets are leaving.
  const leaving = useRef(false);
  useEffect(() => { if (!activeAddress) leaving.current = false; }, [activeAddress]);

  /**
   * Proves one connected wallet (wallet model v3): challenge → one signature → verify. The session then belongs to that
   * wallet. The wallet Privy made for an email / Google / X login signs with no window; a wallet the user brought shows
   * one signature. Default: the Privy wallet, else the active one.
   */
  const provingNow = useRef(false);
  async function proveWallet(address?: string | null) {
    const target = address ?? picoswapEvmAddress ?? activeAddress;
    if (provingNow.current || !target) return false;
    if (!walletEnabled || !signWithWallet) { setStatus('Connect a wallet first.', 'info'); return false; }
    const namespace: AccountIdentity['namespace'] | null = /^0x[0-9a-fA-F]{40}$/.test(target) ? 'eip155' : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(target) ? 'solana' : null;
    if (!namespace) { setStatus('This wallet can’t be used here. Try another.', 'error'); return false; }
    const silent = Boolean(picoswapEvmAddress && sameWallet(picoswapEvmAddress, target)) || Boolean(picoswapSolanaAddress && picoswapSolanaAddress === target);
    provingNow.current = true;
    setProving(true);
    try {
      const post = async (body: Record<string, unknown>) => {
        const response = await fetch('/api/account/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Couldn’t verify your wallet. Try again.');
        return data;
      };
      const challenge = await post({ action: 'challenge', address: target, namespace });
      const signature = await signWithWallet(target, String(challenge.message));
      const verified = await post({ action: 'verify', challengeId: challenge.challengeId, address: target, namespace, signature, chainId: namespace === 'eip155' ? evmChainId : undefined });
      queryClient.setQueryData(['pico-wallet-session'], { address: String(verified.address ?? target), namespace: verified.namespace === 'solana' ? 'solana' : namespace } as AccountIdentity);
      void queryClient.invalidateQueries({ queryKey: ['pico-wallet-session'] });
      notify(silent ? 'Your wallet is ready.' : 'Wallet verified.', 'success', 'connect');
      return true;
    } catch (cause) {
      setStatus(friendlyWalletError(cause, 'Couldn’t verify your wallet. Try again.'), 'error');
      return false;
    } finally { provingNow.current = false; setProving(false); }
  }
  // Always the latest proveWallet, for the effects below.
  const proveRef = useRef(proveWallet);
  proveRef.current = proveWallet;

  // After a Connect click: prove the first wallet as soon as it arrives (Privy's window closed first, so the signature
  // request isn't hidden behind it). Several things update at once while connecting (EVM and Solana arriving separately),
  // so the request stays armed until the timer really fires.
  useEffect(() => {
    if (!proveAfterConnect.current || !activeAddress || proving || authWindowOpen) return;
    if (Date.now() - proveAfterConnect.current > 2 * 60_000) { proveAfterConnect.current = 0; return; }
    if (!walletSessionQuery.isFetched || walletSessionQuery.isFetching) return;
    // Already proven with one of the connected wallets: connecting another one asks for nothing.
    if (appAccount) { proveAfterConnect.current = 0; return; }
    const timer = window.setTimeout(() => {
      if (!proveAfterConnect.current) return;
      proveAfterConnect.current = 0;
      void proveRef.current();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activeAddress, picoswapEvmAddress, authWindowOpen, proving, walletSessionQuery.isFetched, walletSessionQuery.isFetching, appAccount?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  // The wallet Privy made (email / Google / X) signs with no window, so it is proven by itself whenever no connected
  // wallet is: this also covers Google and X, whose login reloads the page and loses the click above (owner, 26 Nov).
  // Once per wallet per page load, so a refused or failed proof never loops. Not while Privy's own window is open (owner,
  // 27 Nov: signing while Privy was still making the wallet broke its Google step).
  const silentTried = useRef<string | null>(null);
  useEffect(() => {
    if (leaving.current || authWindowOpen || proving || !picoswapEvmAddress || appAccount || devAccount) return;
    if (!walletSessionQuery.isFetched || walletSessionQuery.isFetching) return;
    if (silentTried.current === picoswapEvmAddress) return;
    silentTried.current = picoswapEvmAddress;
    proveAfterConnect.current = 0;
    void proveRef.current(picoswapEvmAddress);
  }, [authWindowOpen, proving, picoswapEvmAddress, appAccount, devAccount, walletSessionQuery.isFetched, walletSessionQuery.isFetching]);

  /** Opens Privy's window (wallets, then email / Google / X); the first wallet is proven right after. */
  const connectFirst = () => {
    if (!walletEnabled) { setStatus('Connecting is not configured. Add PUBLIC_PRIVY_APP_ID to .env.local and restart the app.', 'info'); return; }
    if (!appAccount) proveAfterConnect.current = Date.now();
    openConnect();
  };
  /** The header button: Connect with nothing connected, otherwise the Wallets window. */
  function connectWallet() {
    if (appAccount || devAccount || activeAddress) { setWalletMenuOpen((open) => !open); return; }
    connectFirst();
  }
  /** Features that belong to a wallet (Watchlist, Tracker, Notifications, Wrapped, My Activity): "Connect" connects a
   *  wallet and proves it, or proves the one already connected. */
  const connectAndProve = () => {
    if (appAccount || devAccount) return;
    if (activeAddress || picoswapEvmAddress) { void proveWallet(); return; }
    connectFirst();
  };
  const connectLabel = proving ? 'Verifying…' : activeAddress ? 'Verify' : 'Connect';

  function recordRelaySwap(record: RelaySwapRecord) {
    // The swap chime comes with its reason: what went in and what came out.
    const trade = record.inputAmount && record.outputAmount
      ? `${record.inputAmount} ${record.inputToken} → ${record.outputAmount} ${record.outputToken}`
      : `${record.inputToken} → ${record.outputToken}`;
    // One short line (owner, 26 Nov): the swap progress card already said "Swap complete", so this toast only names the trade.
    notify(`Swapped ${trade}.`, 'success', 'swap');
    // Balances poll slowly (60 s) to save shared RPC capacity; a finished swap refreshes them straight away.
    void queryClient.invalidateQueries({ queryKey: ['picoswap', 'live-balance'] });
    const walletAddress = record.walletAddress || activeAddress;
    const recordSessionKey = walletAddress
      ? `picoswap:session:${walletAddress === publicKey?.toBase58() ? walletAddress : walletAddress.toLowerCase()}`
      : null;
    let existingRows = recordSessionKey === sessionKey ? walletSessionRows : EMPTY_SWAP_ROWS;
    if (recordSessionKey && recordSessionKey !== sessionKey) {
      try { existingRows = JSON.parse(sessionStorage.getItem(recordSessionKey) || '[]') as SwapRecord[]; } catch { existingRows = EMPTY_SWAP_ROWS; }
    }
    const nextRows = [record, ...existingRows.filter((row) => row.signature !== record.signature)].slice(0, 100);
    if (recordSessionKey) {
      try { sessionStorage.setItem(recordSessionKey, JSON.stringify(nextRows)); } catch { /* Recent rows remain in memory for this page. */ }
      setSessionRowsKey(recordSessionKey);
    }
    setSessionRows(nextRows);
    setRecentWalletAddress(walletAddress);
    reportTrade(walletAddress, 'swap', null, `${record.inputToken} → ${record.outputToken}`);
    track('swap_succeeded', { input_token: record.inputToken, output_token: record.outputToken, cross_chain: Boolean(record.outputChainId && record.outputChainId !== record.chainId), chain_id: record.chainId, output_chain_id: record.outputChainId ?? record.chainId });
    window.dispatchEvent(new CustomEvent(SWAP_SUCCESS_EVENT, { detail: { source: 'relay' } }));
  }

  async function loadMint(mintValue: string, tokenInfo?: Partial<Token>, chainId = RELAY_SOLANA_CHAIN_ID): Promise<Token | null> {
    const mint = mintValue.trim();
    if (!mint) {
      setStatus('Paste a Solana token address first.', 'error');
      return null;
    }
    try {
      if (chainId !== RELAY_SOLANA_CHAIN_ID) {
        if (!/^0x[a-fA-F0-9]{40}$/.test(mint)) throw new Error('That address isn’t a token on this network.');
        const response = await fetch(`/api/alchemy/${chainId}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 'token-decimals', method: 'eth_call', params: [{ to: mint, data: '0x313ce567' }, 'latest'] }),
        });
        const result = await response.json() as { result?: string; error?: { message?: string } };
        if (!response.ok || result.error || !result.result) throw new Error(result.error?.message || 'Could not read the token decimals.');
        const decimals = Number.parseInt(result.result, 16);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error('That address isn’t a token PicoSwap can read.');
        return {
          symbol: tokenInfo?.symbol || mint.slice(0, 6),
          name: tokenInfo?.name || 'Token',
          mint,
          decimals,
          imageUrl: tokenInfo?.imageUrl,
          chainId,
        };
      }
      const parsedMint = new PublicKey(mint);
      const result = await historyRpc<{ value?: { data?: { parsed?: { info?: { decimals?: number } } } } }>(
        'getAccountInfo', [parsedMint.toBase58()],
      );
      const parsed = result.value?.data as { parsed?: { info?: { decimals?: number } } } | undefined;
      const decimals = parsed?.parsed?.info?.decimals;
      if (typeof decimals !== 'number') throw new Error('That address isn’t a Solana token.');
      const token: Token = {
        symbol: tokenInfo?.symbol || ` ${mint.slice(0, 4)}`.trim(),
        name: tokenInfo?.name || 'Custom token',
        mint: parsedMint.toBase58(),
        decimals,
        imageUrl: tokenInfo?.imageUrl,
        chainId,
      };
      return token;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Couldn’t read this token. Check the address.', 'error');
      return null;
    }
  }

  /** Open Swap with any token preselected (portfolio and tracker rows use this). */
  async function tradeToken(chainId: number, address: string, info: Partial<Token> = {}) {
    const native = !address || /^0x0{40}$/i.test(address) || address === '11111111111111111111111111111111';
    const loaded = native
      ? { symbol: info.symbol || 'ETH', name: info.name || 'Native token', mint: chainId === RELAY_SOLANA_CHAIN_ID ? '11111111111111111111111111111111' : '0x0000000000000000000000000000000000000000', decimals: chainId === RELAY_SOLANA_CHAIN_ID ? 9 : 18, imageUrl: info.imageUrl, chainId }
      : await loadMint(address, info, chainId);
    if (!loaded) return;
    setSelectedLaunchToken(loaded);
    chooseTradeProduct('swap');
    navigateToTab('swap');
  }

  // Deep links from alerts and share cards: /swap?chain=<id>&token=<address> opens Swap with
  // that token to buy, /picosafety?chain=<id>&token=<address> runs its safety check. The params are then removed.
  // An invite code in any link (?ref=PICO-…) is kept until a wallet is proven, then applied to it.
  const [pendingRef, setPendingRef] = useState<string | null>(null);

  // Back to Wallets (owner, 1 Dec): a window opened from the Wallets window (Deposit, Withdraw, Buy crypto, Connect, Export)
  // brings Wallets back when it is closed without finishing. Finishing (money
  // sent, a wallet connected) or a row that leaves for another page (My Activity, Wrapped) doesn't.
  const backToAccount = useRef<{ opened: boolean; wallets: number } | null>(null);
  const accountWalletCount = myOwnWallets.length;
  const accountWalletCountRef = useRef(accountWalletCount);
  accountWalletCountRef.current = accountWalletCount;
  const fromAccount = useCallback(<A extends unknown[]>(run: (...args: A) => void) => (...args: A) => {
    backToAccount.current = { opened: false, wallets: accountWalletCountRef.current };
    run(...args);
  }, []);
  // Wallets → Invite friends: copies the invite link with the proven wallet's PICO-… code (proving it first). No money.
  const copyInviteLink = useCallback(async () => {
    try {
      if (!appAccount && !(await proveRef.current())) return;
      const data = await fetch('/api/referrals', { cache: 'no-store' }).then((response) => (response.ok ? response.json() : null));
      const invite = inviteParam(data?.profile);
      if (!invite) { notify('No invite link yet. Try again.', 'info'); return; }
      await navigator.clipboard.writeText(`${window.location.origin}/?ref=${invite}`);
      notify('Invite link copied.', 'success');
    } catch { notify('Couldn’t copy the link. Try again.', 'error'); }
  }, [notify, appAccount]);
  const notificationsOpen = useNotificationsOpen();
  const accountChildOpen = Boolean(moveMoney || buyUrl || authWindowOpen || notificationsOpen);
  useEffect(() => {
    const pending = backToAccount.current;
    if (!pending) return;
    // Opened again by hand: nothing to bring back.
    if (walletMenuOpen) { backToAccount.current = null; return; }
    if (accountChildOpen) { pending.opened = true; return; }
    // Closed: wait a moment (Privy can follow one window with another, e.g. a signature after connecting). Never opened
    // (nothing to show): stop waiting.
    const timer = window.setTimeout(() => {
      if (backToAccount.current !== pending) return;
      backToAccount.current = null;
      if (pending.opened && accountWalletCountRef.current <= pending.wallets) setWalletMenuOpen(true);
    }, pending.opened ? 500 : 2500);
    return () => window.clearTimeout(timer);
  }, [accountChildOpen, walletMenuOpen]);
  useEffect(() => {
    // ?ref= is the inviter's code (PICO-…).
    const code = normalizeInvite(new URLSearchParams(window.location.search).get('ref'));
    let stored: string | null = null;
    try {
      if (code) window.localStorage.setItem('picoswap:pending-referral', code);
      stored = window.localStorage.getItem('picoswap:pending-referral');
    } catch { stored = code; }
    setPendingRef(normalizeInvite(stored));
  }, []);
  useEffect(() => {
    // Applied once a wallet is proven, on every page.
    if (!appAccount || !pendingRef) return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch('/api/referrals', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'attribute', referralId: pendingRef, turnstileToken: await turnstileToken('referral') }) });
        const result = await response.json().catch(() => ({}));
        if (!active) return;
        if (response.ok) { if (!result.alreadyAttributed) setStatus('Invite applied.', 'success'); }
        // 403 is the bot check failing (often a blocked script or a slow network), not a bad code: keep the invite and try
        // again on the next visit instead of losing it.
        const retryLater = response.status === 429 || response.status === 503 || response.status === 403;
        if (!response.ok && !retryLater) setStatus(result.error || 'Couldn’t apply the invite.', 'info');
        if (!retryLater) {
          try { window.localStorage.removeItem('picoswap:pending-referral'); window.localStorage.removeItem('picoswap:pending-referral-group'); } catch { /* nothing stored */ }
          setPendingRef(null);
        }
      } catch { /* network error: try again on the next visit */ }
    })();
    return () => { active = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appAccount?.address, pendingRef]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const chainParam = Number(params.get('chain'));
    const tokenParam = (params.get('token') || '').trim();
    if (!Number.isSafeInteger(chainParam) || !tokenParam || tokenParam.length > 64) return;
    params.delete('chain');
    params.delete('token');
    const rest = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
    if (tab === 'picosafety') setSafetyRequest({ chainId: chainParam, address: tokenParam, nonce: Date.now() });
    else if (tab === 'swap') void tradeToken(chainParam, tokenParam);
  // Runs once on load; tradeToken reads the latest state when called.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // My Activity covers the wallets connected on this device (wallet model v3: no account lists them any more): the wallet
  // Privy made, every wallet the user brought, and the active ones. Every history source needs only the public address.
  const historyWallets = useMemo(() => {
    const out = new Map<string, HistoryWallet>();
    const nameOf = (address: string) => myOwnWallets.find((wallet) => wallet.address.toLowerCase() === address.toLowerCase())?.name;
    const add = (address: string | null | undefined, namespace: HistoryWallet['namespace'], label?: string) => {
      if (!address) return;
      const key = namespace === 'eip155' ? address.toLowerCase() : address;
      if (out.has(key)) return;
      out.set(key, { address: namespace === 'eip155' ? key : address, namespace, label: label ?? nameOf(address) ?? (namespace === 'eip155' ? 'EVM wallet' : namespace === 'solana' ? 'Solana wallet' : 'Bitcoin wallet') });
    };
    add(picoswapEvmAddress, 'eip155', 'PicoSwap EVM');
    add(picoswapSolanaAddress, 'solana', 'PicoSwap Solana');
    add(evmAddress, 'eip155');
    add(solanaAddress, 'solana');
    add(bitcoinAddress, 'bip122');
    for (const wallet of myOwnWallets) add(wallet.address, wallet.namespace);
    // A bound on requests: a handful of wallets; more than 8 is never needed here.
    return [...out.values()].slice(0, 8);
  }, [picoswapEvmAddress, picoswapSolanaAddress, evmAddress, solanaAddress, bitcoinAddress, myOwnWallets]);
  const connectedHistoryAddresses = useMemo(() => historyWallets.map((wallet) => wallet.address), [historyWallets]);
  const historyEvm = useMemo(() => historyWallets.filter((wallet) => wallet.namespace === 'eip155').map((wallet) => wallet.address), [historyWallets]);
  const historySolana = useMemo(() => historyWallets.filter((wallet) => wallet.namespace === 'solana').map((wallet) => wallet.address), [historyWallets]);
  const hasHistoryWallets = historyWallets.length > 0;
  const [activityWallet, setActivityWallet] = useState<string>('all');
  const walletLabel = useCallback((address?: string) => {
    if (!address) return null;
    const found = historyWallets.find((wallet) => wallet.address.toLowerCase() === address.toLowerCase());
    return found ? `${found.label} · ${shorten(found.address, 4, 4)}` : shorten(address, 4, 4);
  }, [historyWallets]);
  const activityQuery = useQuery<{ rows: SwapRecord[]; errors: string[] }>({
    queryKey: ['picoswap', 'wallet-activity', ...connectedHistoryAddresses],
    enabled: Boolean(appAccount) && connectedHistoryAddresses.length > 0 && tab === 'activity',
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
    queryFn: async () => {
      const relayResults = await Promise.all(connectedHistoryAddresses.map(async (address) => {
        try {
          const requests: RelayHistoryRequest[] = [];
          let continuation: string | undefined;
          let pages = 0;
          do {
            const params = new URLSearchParams({ user: address, limit: '100', sortBy: 'createdAt', sortDirection: 'desc' });
            if (continuation) params.set('continuation', continuation);
            const page = await readJson<RelayHistoryResponse>(`/api/relay/requests/v3?${params.toString()}`);
            requests.push(...(page.requests || []));
            continuation = page.continuation;
            pages += 1;
          } while (continuation && pages < 20);
          const rows = requests.filter((request) => /swap/i.test(request.requestType || '')).flatMap((request): SwapRecord[] => {
            const route = request.data?.route;
            const origin = route?.actual?.origin || route?.quoted?.origin || {};
            const destination = route?.actual?.destination || route?.quoted?.destination;
            const input = origin.inputCurrency;
            // Cross-chain swaps report the received token under destination; same-chain swaps under origin.
            const output = destination?.outputCurrency || route?.actual?.origin?.outputCurrency || route?.quoted?.origin?.outputCurrency;
            const inputCurrency = input?.currency || {};
            const outputCurrency = output?.currency || {};
            const inputName = inputCurrency.symbol || inputCurrency.name || 'Token';
            const outputName = outputCurrency.symbol || outputCurrency.name || 'Token';
            const outgoingTxs = request.data?.outTxs || [];
            const incomingTxs = request.data?.inTxs || [];
            const tx = [...outgoingTxs, ...incomingTxs].find((item) => item.status === 'success' && item.txHash)
              || [...outgoingTxs, ...incomingTxs].find((item) => item.txHash);
            const chainId = Number(inputCurrency.chainId || tx?.chainId || RELAY_SOLANA_CHAIN_ID);
            const outputChainId = Number(outputCurrency.chainId || chainId);
            const transactionHash = tx?.txHash;
            const timestampValue = tx?.timestamp ? Number(tx.timestamp) : Number.NaN;
            const timestamp = Number.isFinite(timestampValue) ? new Date(timestampValue < 10_000_000_000 ? timestampValue * 1000 : timestampValue).toISOString() : request.createdAt || new Date().toISOString();
            const requestId = request.id || `${address}:${timestamp}:${inputName}:${outputName}`;
            return [{
              date: timestamp,
              inputToken: inputName,
              inputAmount: input?.amountFormatted || input?.amount || '—',
              outputToken: outputName,
              outputAmount: output?.amountFormatted || output?.amount || '—',
              signature: transactionHash || requestId,
              requestId: request.id,
              status: request.status || 'pending',
              transactionHash,
              chainId,
              outputChainId,
              transactionChainId: Number(tx?.chainId || chainId),
              walletAddress: request.user || request.sender || address,
              inputMints: [inputCurrency.address || inputCurrency.mint || null],
              outputMints: [outputCurrency.address || outputCurrency.mint || null],
            }];
          });
          return { rows, error: '' };
        } catch {
          return { rows: [], error: `Couldn’t load swap history for ${shorten(address, 4, 4)}.` };
        }
      }));
      return {
        rows: relayResults.flatMap((result) => result.rows),
        errors: relayResults.map((result) => result.error).filter(Boolean),
      };
    },
  });

  // Limit orders (CoW Protocol, Jupiter) and DCA (Jupiter) for every connected wallet.
  const tradingQuery = useQuery<{ rows: SwapRecord[]; errors: string[] }>({
    queryKey: ['picoswap', 'trading-activity', ...historyEvm, ...historySolana],
    enabled: Boolean(appAccount) && historyEvm.length + historySolana.length > 0 && tab === 'activity',
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
    queryFn: async () => {
      const jobs: Array<[string, Promise<OrderActivity[]>]> = [];
      for (const wallet of historyEvm) jobs.push(['limit order', loadCowOrderHistory(wallet)]);
      for (const wallet of historySolana) jobs.push(['Solana order', loadJupiterOrderHistory(wallet)]);
      jobs.push(['0x and Jupiter swap', loadDirectSwapHistory([...historyEvm, ...historySolana])]);
      const settled = await Promise.allSettled(jobs.map(([, job]) => job));
      return {
        rows: settled.flatMap((result) => (result.status === 'fulfilled' ? result.value.map(orderToRecord) : [])),
        // One line per kind of source, however many wallets failed.
        errors: [...new Set(settled.flatMap((result, index) => (result.status === 'rejected' ? [`Couldn’t load ${jobs[index][0]} history.`] : [])))],
      };
    },
  });

  const historyLoading = activityQuery.isFetching || tradingQuery.isFetching;
  const swapRows = activityQuery.data?.rows || EMPTY_SWAP_ROWS;
  const tradingRows = tradingQuery.data?.rows || EMPTY_SWAP_ROWS;
  const activityRows = useMemo(() => [...swapRows, ...tradingRows], [swapRows, tradingRows]);
  const historyError = activityQuery.error instanceof Error ? activityQuery.error.message : [...(activityQuery.data?.errors ?? []), ...(tradingQuery.data?.errors ?? [])].join(' · ');
  useEffect(() => {
    if (historyError) notify(historyError, 'error');
  }, [historyError, notify]);

  const connectedSessionRows = useMemo(() => {
    const seen = new Set<string>();
    return [
      ...walletSessionRows,
      ...connectedHistoryAddresses.flatMap((address) => {
        try {
          const key = address.startsWith('0x') ? address.toLowerCase() : address;
          return JSON.parse(sessionStorage.getItem(`picoswap:session:${key}`) || '[]') as SwapRecord[];
        } catch { return []; }
      }),
    ].filter((row) => !seen.has(row.signature) && Boolean(seen.add(row.signature)));
  }, [walletSessionRows, connectedHistoryAddresses]);

  const allHistoryRows = useMemo(() => {
    const seen = new Set<string>();
    return [...connectedSessionRows, ...activityRows]
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
      .filter((row) => {
        const key = rowKind(row) === 'swap' ? `${row.chainId || 0}:${row.transactionHash || row.signature}` : `${rowKind(row)}:${row.signature}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [connectedSessionRows, activityRows]);
  const activityRange = useMemo(() => activityPeriodRange(activityPeriod, periodFrom, periodTo), [activityPeriod, periodFrom, periodTo]);
  // One wallet or all of them (the filter next to the period).
  const walletHistoryRows = useMemo(() => (activityWallet === 'all' ? allHistoryRows : allHistoryRows.filter((row) => (row.walletAddress ?? '').toLowerCase() === activityWallet.toLowerCase())), [allHistoryRows, activityWallet]);
  const periodHistoryRows = useMemo(() => walletHistoryRows.filter((row) => inActivityPeriod(row, activityRange)), [walletHistoryRows, activityRange]);
  const activityCounts = useMemo(() => {
    const counts: Record<ActivityKind | 'all', number> = { all: periodHistoryRows.length, swap: 0, limit: 0, dca: 0 };
    for (const row of periodHistoryRows) counts[rowKind(row)] += 1;
    return counts;
  }, [periodHistoryRows]);
  const shownHistoryRows = useMemo(
    () => (activityKind === 'all' ? periodHistoryRows : periodHistoryRows.filter((row) => rowKind(row) === activityKind)),
    [periodHistoryRows, activityKind],
  );
  const periodFiltered = activityRange.start != null || activityRange.end != null;
  const todayUtc = new Date().toISOString().slice(0, 10);
  const kindLabel = activityKind === 'all' ? '' : ACTIVITY_KINDS.find((item) => item.id === activityKind)?.label.toLowerCase() ?? '';
  const exportLabel = periodFiltered
    ? `Export ${kindLabel ? `${kindLabel} · ` : ''}${activityPeriod === 'custom' ? 'range' : activityRange.label}`
    : kindLabel ? `Export ${kindLabel}` : 'Export full history';
  const activityPageSize = isPhone ? ACTIVITY_PAGE_SIZE : 15;
  const activityPageCount = Math.max(1, Math.ceil(shownHistoryRows.length / activityPageSize));
  const currentActivityPage = Math.min(activityPage, activityPageCount);
  const activityPageRows = shownHistoryRows.slice((currentActivityPage - 1) * activityPageSize, currentActivityPage * activityPageSize);
  // My Activity (owner, 4 Dec 2026: "rework my activity page design"): one column, plain text and hairlines. Title and
  // actions on one row, type tabs and filters on the next, then the table full width.
  const refreshActivity = () => { void activityQuery.refetch(); void tradingQuery.refetch(); };
  const activityContent: ReactNode = !appAccount ? (
    <section className="acx">
      <header className="acx-head">
        <div className="acx-title"><h1>My Activity</h1><p>Swaps and orders from your connected wallets.</p></div>
      </header>
      <div className="acx-empty">
        <strong>Connect to see your activity</strong>
        <span>Every chain in one list. Export it as CSV.</span>
        <button type="button" className="primary-button" onClick={connectAndProve} disabled={proving}>{connectLabel}</button>
      </div>
    </section>
  ) : (
    <section className="acx">
      <header className="acx-head">
        <div className="acx-title"><h1>My Activity</h1><p>Swaps and orders from your connected wallets.</p></div>
        <div className="acx-actions">
          {hasHistoryWallets && <button type="button" className="acx-text-btn" onClick={refreshActivity} disabled={historyLoading} aria-busy={historyLoading}><RefreshIcon />{historyLoading ? 'Loading…' : 'Refresh'}</button>}
          <button type="button" className="acx-export" onClick={() => exportCsv(shownHistoryRows, activityKind === 'all' ? 'all' : activityKind, periodFiltered ? activityRange : undefined)} disabled={!hasHistoryWallets || !shownHistoryRows.length}><DownloadIcon />{exportLabel}</button>
        </div>
      </header>
      <div className="acx-bar">
        <nav className="acx-tabs" role="tablist" aria-label="Activity type">
          {ACTIVITY_KINDS.map((item) => (
            <button key={item.id} type="button" role="tab" aria-selected={activityKind === item.id} onClick={() => { setActivityKind(item.id); setActivityPage(1); }}>
              {item.label}<span className="num">{activityCounts[item.id]}</span>
            </button>
          ))}
        </nav>
        <div className="acx-filters">
          {historyWallets.length > 1 && (
            <label className="acx-select"><span className="visually-hidden">Wallet</span>
              <select value={activityWallet} onChange={(event) => { setActivityWallet(event.target.value); setActivityPage(1); }}>
                <option value="all">All wallets</option>
                {historyWallets.map((wallet) => <option key={wallet.address} value={wallet.address}>{wallet.label} · {shorten(wallet.address, 4, 4)}</option>)}
              </select>
            </label>
          )}
          <label className="acx-select"><span className="visually-hidden">Period</span>
            <select value={activityPeriod} onChange={(event) => { setActivityPeriod(event.target.value as ActivityPeriod); setActivityPage(1); }}>
              {ACTIVITY_PERIODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          {activityPeriod === 'custom' && <span className="acx-dates">
            <input type="date" aria-label="From date (UTC)" value={periodFrom} max={periodTo || todayUtc} onChange={(event) => { setPeriodFrom(event.target.value); setActivityPage(1); }} />
            <span aria-hidden="true">–</span>
            <input type="date" aria-label="To date (UTC)" value={periodTo} min={periodFrom || undefined} max={todayUtc} onChange={(event) => { setPeriodTo(event.target.value); setActivityPage(1); }} />
          </span>}
        </div>
      </div>
      <p className="acx-meta">
        <span className="num">{shownHistoryRows.length.toLocaleString()} {shownHistoryRows.length === 1 ? 'record' : 'records'}{periodFiltered ? ` · ${activityRange.label} (UTC)` : ''}</span>
        {hasHistoryWallets
          ? historyWallets.map((wallet) => <span key={wallet.address} className="acx-wallet">{wallet.label} <code title={wallet.address}>{shorten(wallet.address, 4, 4)}</code></span>)
          : <span>No wallets connected</span>}
      </p>
      {shownHistoryRows.length ? <>
        <div className="acx-scroll"><table className="acx-table"><thead><tr><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Chain</th><th scope="col">Sent</th><th scope="col">Received</th><th scope="col">Status</th></tr></thead><tbody>
          {activityPageRows.map((row) => {
            const chainId = row.chainId ?? RELAY_SOLANA_CHAIN_ID;
            const outputChainId = row.outputChainId ?? chainId;
            const chainIds = [...new Set([chainId, outputChainId])];
            const kind = rowKind(row);
            if (kind !== 'swap') {
              return <tr key={`${kind}:${row.signature}`}>
                <td className="date-cell" data-label="Date">{new Date(row.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{historyWallets.length > 1 && row.walletAddress && <small className="activity-row-wallet">{walletLabel(row.walletAddress)}</small>}</td>
                <td data-label="Type"><span className={`activity-kind activity-kind-${kind}`}>{KIND_LABEL[kind]}</span></td>
                <td data-label="Chain">{<div className="activity-chain-icons" role="img" aria-label={historyChainLabel(row.chainId)}><span className="activity-chain-entry"><ChainLogo src={relayChainsById.get(row.chainId ?? 0)?.iconUrl} name={historyChainLabel(row.chainId)} className="activity-chain-icon" /></span></div>}</td>
                <td data-label="Sent"><div className="swap-value swap-value-sent"><span className="swap-mark" aria-hidden="true"><ArrowIcon direction="out" /></span><span><strong>{row.inputAmount} {row.inputToken}</strong><small>{kind === 'dca' ? 'Spent' : 'Sell'}</small></span></div></td>
                <td data-label="Received"><div className="swap-value swap-value-received"><span className="swap-mark" aria-hidden="true"><ArrowIcon direction="in" /></span><span>
                  <strong>{row.outputAmount} {row.outputToken}</strong><small>{row.status === 'open' ? (kind === 'dca' ? 'Received so far' : 'Target') : 'Received'}</small>
                </span></div></td>
                <StatusCell row={row} />
              </tr>;
            }
            return <tr key={`${chainId}:${row.requestId || row.signature}`}>
              <td className="date-cell" data-label="Date">{new Date(row.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{historyWallets.length > 1 && row.walletAddress && <small className="activity-row-wallet">{walletLabel(row.walletAddress)}</small>}</td>
              <td data-label="Type"><span className="activity-kind activity-kind-swap">Swap</span></td>
              <td data-label="Chain"><div className="activity-chain-icons" role="img" aria-label={chainIds.map(historyChainLabel).join(' to ')}>{chainIds.map((id, index) => <span key={id} className="activity-chain-entry"><ChainLogo src={relayChainsById.get(id)?.iconUrl} name={historyChainLabel(id)} className="activity-chain-icon" />{index < chainIds.length - 1 && <span className="activity-chain-arrow" aria-hidden="true">→</span>}</span>)}</div></td>
              <td data-label="Sent"><div className="swap-value swap-value-sent"><span className="swap-mark" aria-hidden="true"><ArrowIcon direction="out" /></span><span><strong>{row.inputAmount} {row.inputToken}</strong><small>Sent</small></span></div></td>
              <td data-label="Received"><div className="swap-value swap-value-received"><span className="swap-mark" aria-hidden="true"><ArrowIcon direction="in" /></span><span><strong>{row.outputAmount} {row.outputToken}</strong><small>Received</small></span></div></td>
              <StatusCell row={row} />
            </tr>;
          })}
        </tbody></table></div>
        <Pagination page={currentActivityPage} pageCount={activityPageCount} onChange={setActivityPage} />
      </> : (
        <div className="acx-empty">
          <strong>{hasHistoryWallets ? (historyLoading ? 'Loading your activity…' : periodFiltered && walletHistoryRows.length ? `Nothing in ${activityRange.label}` : activityKind === 'all' ? 'No activity yet' : `No ${ACTIVITY_KINDS.find((item) => item.id === activityKind)?.label.toLowerCase()} yet`) : 'No wallets connected'}</strong>
          <span>Your trades on PicoSwap show up here.</span>
        </div>
      )}
      <p className="acx-foot">Exports cover every page of the chosen type and period, in UTC. <button type="button" className="acx-link" onClick={() => exportCsv(connectedSessionRows, 'session')} disabled={!hasHistoryWallets || !connectedSessionRows.length}>Export this session</button></p>
    </section>
  );

  // Phones too (owner, 4 Dec 2026): the same Swap page, laid out for a narrow screen. Swap is always "/" (the old /swap
  // terminal is gone), so the Swap tab is always the landing page.
  const landing = site === 'swap' && tab === 'swap';
  const landingChains = useMemo(() => chains.filter((chain) => !DESTINATION_ONLY_CHAIN_IDS.has(chain.id))
    .sort((a, b) => (SUPPORTED_CHAIN_PRIORITY.get(getAppChainLabel(a.id)) ?? 100) - (SUPPORTED_CHAIN_PRIORITY.get(getAppChainLabel(b.id)) ?? 100))
    .map((chain) => ({ id: chain.id, name: relayChainLabel(chain), iconUrl: chain.iconUrl })), [chains]);
  const pageKey: string = landing ? 'home' : tab;
  // Desktop frame: a page you have opened stays mounted while you are elsewhere (hidden, its effects paused),
  // so coming back is instant and keeps everything you typed, picked or scrolled to.
  const visitedFloors = useRef(new Set<string>());
  visitedFloors.current.add(pageKey);
  const keep = (floor: string) => pageKey === floor || (deck && visitedFloors.current.has(floor));
  const mode = (floor: string) => (pageKey === floor ? 'visible' : 'hidden');
  // The landing page drops the app window (ring, spine, scrollbar): <html data-landing> (styles/landing.css).
  useLayoutEffect(() => {
    // One app, one look (owner, 4 Dec 2026): every page uses the landing layout (no app window, ring or spine), phones too.
    document.documentElement.toggleAttribute('data-landing', true);
    return () => document.documentElement.removeAttribute('data-landing');
  }, [deck]);
  const [swapInFlight, setSwapInFlight] = useState(false);
  // Welcome after a proof (invite code): never during a swap, while the wallet menu or Buy crypto is open, or while an
  // invite link is still being applied.
  const welcome = useWelcome({ account: appAccount });
  // An invite link applied after a proof changes what the welcome should ask: read its status again.
  useEffect(() => { if (!pendingRef) void welcome.refresh(); }, [pendingRef]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageLoading = tab === 'activity' && activityQuery.isFetching;
  // The header button: the proven wallet's short address, else the active wallet's, else Connect.
  const headerAddress = appAccount?.address ?? recentWalletAddress ?? activeAddress;
  const headerLabel = walletSigningOut ? 'Disconnecting…' : proving && !appAccount ? 'Verifying…' : headerAddress ? shorten(headerAddress, 4, 4) : 'Connect';
  // The Wallets window: every connected wallet, the one Privy made first (Copy, Export, Disconnect).
  const menuWallets = useMemo(() => [
    ...(picoswapEvmAddress ? [{ namespace: 'eip155' as const, address: picoswapEvmAddress, name: 'PicoSwap EVM', picoswap: true }] : []),
    ...(picoswapSolanaAddress ? [{ namespace: 'solana' as const, address: picoswapSolanaAddress, name: 'PicoSwap Solana', picoswap: true }] : []),
    ...myOwnWallets.map((wallet) => ({ namespace: wallet.namespace, address: wallet.address, name: wallet.name, picoswap: false })),
  ], [picoswapEvmAddress, picoswapSolanaAddress, myOwnWallets]);

  return (
    <div className="app-shell" data-loading={pageLoading}>
      <AppHeader
        tab={tab}
        onNavigate={navigateToTab}
        theme={theme}
        onToggleTheme={onToggleTheme}
        walletLabel={headerLabel}
        walletConnected={Boolean(appAccount || activeAddress)}
        onConnectWallet={connectWallet}
        isLoggedIn={Boolean(appAccount)}
        // Each site's own nav (lib/site.ts); phones keep their tab bar (the nav is hidden there by CSS).
        center={deck ? <LandingNav onNavigate={navigateToTab} tab={tab} /> : <SiteNav site={site} tab={tab} onNavigate={navigateToTab} />}
        onHome={goHome}
      />
      {deck && <FollowedTradeToasts tab={tab} signedIn={Boolean(appAccount)} />}
      {welcome.open && welcome.status && <WelcomePop status={welcome.status} onClose={welcome.close} onChanged={welcome.refresh} />}
      {buyUrl && (() => {
        const params = new URL(buyUrl).searchParams;
        return <BuyCryptoSheet url={buyUrl} address={params.get('walletAddress') || ''} network={params.get('destinationCurrencyCode') === 'SOL' ? 'Solana' : 'EVM'} onClose={closeBuy} />;
      })()}
      {walletMenuOpen && (appAccount || activeAddress) && (
        <WalletMenu
          provenAddress={appAccount?.address ?? null}
          shownAddress={appAccount?.address ?? activeAddress ?? ''}
          verifying={proving}
          onVerify={() => void proveWallet(activeAddress)}
          wallets={menuWallets}
          onClose={closeWalletMenu}
          onCopied={() => setStatus('Copied.', 'success')}
          // Each action below that opens a window brings Wallets back when that window is closed (fromAccount).
          onExport={fromAccount((namespace: 'solana' | 'eip155') => exportWallet(namespace))}
          // Deposit / Withdraw move money between your own wallets and the one Privy made (owner, 27 Nov).
          {...(picoswapEvmAddress || picoswapSolanaAddress ? { onDeposit: fromAccount(() => openMoveMoney('deposit')), onWithdraw: fromAccount(() => openMoveMoney('withdraw')) } : {})}
          onBuyCrypto={fromAccount(() => { if (openBuyCrypto()) track('buy_crypto_opened'); })}
          onConnectOwn={fromAccount(() => { closeWalletMenu(); openConnect('eip155'); })}
          onDisconnectWallet={async (address) => {
            const name = menuWallets.find((wallet) => sameWallet(wallet.address, address))?.name ?? 'Wallet';
            const result = await disconnectWallet(address);
            if (result !== 'removed') { setStatus(`Couldn’t disconnect ${name}. Try again.`, 'error'); return; }
            // The proven wallet left: its session goes too (another connected wallet can be verified).
            if (appAccount && sameWallet(appAccount.address, address)) {
              try { await fetch('/api/account/session', { method: 'DELETE' }); } catch { /* the cookie expires on its own */ }
              queryClient.setQueryData(['pico-wallet-session'], null);
            }
          }}
          onDisconnect={async () => {
            leaving.current = true;
            try { await fetch('/api/account/session', { method: 'DELETE' }); } catch { /* the cookie expires on its own */ }
            queryClient.setQueryData(['pico-wallet-session'], null);
            // The wallet watcher above announces it ("Disconnected.").
            try { await disconnect(); } catch { leaving.current = false; /* already disconnected */ }
          }}
          key={accountTabRequest?.nonce ?? 0}
          portfolio={(
            <Suspense fallback={null}>
              <PortfolioPage connectedAddresses={accountAddresses} onConnectWallet={connectWallet}
                onTrade={(chainId, address, info) => { closeWalletMenu(); void tradeToken(chainId, address, info); }}
                onOrder={(mode, chainId, token) => { closeWalletMenu(); openOrder({ mode, chainId, token, nonce: Date.now() }); }} />
            </Suspense>
          )}
          // Invite friends and Notifications, then your history. Pages that live in the sidebar aren't repeated here.
          links={[
            // One row that copies the invite link.
            { group: 'you', label: 'Invite friends', hint: 'Copy your invite link', icon: <MenuIcon d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M19 8v6 M22 11h-6" />, run: () => void copyInviteLink() },
            { group: 'you', label: 'Notifications', hint: 'Push alerts on this device', icon: <MenuIcon d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z M10 20a2 2 0 0 0 4 0" />, run: fromAccount(() => openNotifications()) },
            { group: 'history', label: 'My Activity', hint: 'History and export', icon: <MenuIcon d="M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />, run: () => navigateToTab('activity') },
            { group: 'history', label: 'Wrapped 2026', hint: 'Your year on PicoSwap', icon: <MenuIcon d="M4 9h16v11H4z M2 6h20v3H2z M12 6v14 M12 6c-2-3-5-3-5-1s5 1 5 1Zm0 0c2-3 5-3 5-1s-5 1-5 1Z" />, run: () => navigateToTab('wrapped') },
          ]}
        />
      )}

      <InstallNudge />
      <PhoneHandoff />
      {moveMoney && (picoswapEvmAddress || picoswapSolanaAddress) && <MoveMoneySheet mode={moveMoney} onClose={() => setMoveMoney(null)} onDone={() => { backToAccount.current = null; }} />}
      {/* "Received 0.05 SOL": coins sent to the Privy wallets from anywhere else (owner, 27 Nov). */}
      {(picoswapEvmAddress || picoswapSolanaAddress) && <IncomingWatcher solana={picoswapSolanaAddress} evm={picoswapEvmAddress} busy={swapInFlight} />}


      <main id="top" className={`main-content${tab === 'swap' ? ' main-content-swap' : ''}`}>
        <div className={`page-wrap${deck ? '' : ' page-enter'}`} key={deck ? 'deck' : pageKey} data-floor={pageKey}>
          {!deck && <SubNav tab={tab} onNavigate={navigateToTab} />}
          <ErrorBoundary area="page" resetKey={pageKey}>
          <Suspense fallback={<div className="page-lazy-fallback" role="status" aria-busy="true" aria-label="Loading"><span className="brand-mark lazy-mark" aria-hidden="true"><i /><i /><i /></span></div>}>
          {keep('home') && (<Activity mode={mode('home')}>
            <LandingPage
              chains={landingChains}
              onNavigate={navigateToTab}
              signedIn={Boolean(appAccount)}
              onSignIn={connectWallet}
              chart={<SwapHomeMarket pair={landingProduct === 'swap' ? landingPair : landingOrderPairs[landingProduct]} />}
              // Paste a token address above the ticket (owner, 4 Dec 2026): it becomes the Buy token on its network.
              ticketTop={<Suspense fallback={null}><PasteToken onPick={(token) => { setLandingProduct('swap'); return landingPanelRef.current?.setBuyToken(token) ?? false; }} /></Suspense>}
              // The hero's ticket: the Swap terminal's own components (owner, 2 Dec: "all products for swaps usable from
              // there"), with its own saved progress so a swap started here never clashes with one on /swap.
              ticket={
                // All three forms stay mounted in one grid cell (owner, 4 Dec): the ticket keeps the tallest one's size and
                // switching Swap / Limit / DCA only changes which one shows, without remounting or resizing.
                <div className="sh-page lp-ticket">
                  <div className="lp-ticket-stack">
                    <div className="lp-ticket-pane" data-active={landingProduct === 'swap' || undefined} inert={landingProduct !== 'swap' || undefined}>
                      <div className="console-main">
                        <div className="console-main-head"><TradeProductTabs mode={landingProduct} onMode={setLandingProduct} group="landing-swap" /></div>
                        <Suspense fallback={null}>
                          <SwapBySentence chains={landingChains.map((chain) => ({ id: chain.id, name: chain.name }))}
                            onIntent={(intent) => { void landingPanelRef.current?.applyIntent(intent).then((ok) => { if (!ok) setStatus('Couldn’t find that token or network. Pick it in the ticket.', 'info'); }); }} />
                        </Suspense>
                        <SwapTicketPresets pair={landingPair} />
                        <RelaySwapPanel
                          ref={landingPanelRef}
                          storageScope="landing"
                          readyToTrade={relayTradingReady}
                          checkingProviders={providerStatus === null && !providerCheckFailed}
                          providerCheckFailed={providerCheckFailed}
                          missingSetup={missingSwapSetup}
                          onConnectWallet={connectWallet}
                          onBeforeConnect={() => { if (!appAccount) proveAfterConnect.current = Date.now(); }}
                          onSelectedChainChange={keepRunnerChain}
                          preselectedToken={selectedLaunchToken}
                          onPairChange={setLandingPair}
                          onSwapSuccess={recordRelaySwap}
                          onSwapFailure={(message, kind) => { if (kind === 'error') track('swap_failed', { message }); setStatus(message, kind); }}
                          onInFlightChange={setSwapInFlight}
                          compact
                          networkInHeading
                          beforeSwapButton={(state) => <SwapTicketSummary state={state} />}
                        />
                      </div>
                    </div>
                    {(['limit', 'dca'] as const).map((product) => (
                      <div key={product} className="lp-ticket-pane" data-active={landingProduct === product || undefined} inert={landingProduct !== product || undefined}>
                        <Suspense fallback={null}>
                          <OrdersPage active={landing} mode={product} onConnectWallet={connectWallet} request={landingProduct === product ? orderRequest : null}
                            onPairChange={landingPairSetters[product]}
                            head={<TradeProductTabs mode={landingProduct} onMode={setLandingProduct} group={`landing-${product}`} />} />
                        </Suspense>
                      </div>
                    ))}
                  </div>
                </div>
              }
            />
          </Activity>)}

          {keep('picosafety') && <Activity mode={mode('picosafety')}><PicoSafetyPage onRequestHandled={() => setSafetyRequest(null)} request={safetyRequest} chainIcon={(id) => relayChainsById.get(id)?.iconUrl ?? chainLogoById(id)}
            onTrade={(chainId, token) => void tradeToken(chainId, token.address, { symbol: token.symbol, name: token.name, imageUrl: token.logo })}
            onOrder={(mode, chainId, token) => openOrder({ mode, side: 'buy', chainId, nonce: Date.now(), token: { chainId, address: token.address, symbol: token.symbol, name: token.name, decimals: null, logo: token.logo } })} /></Activity>}

          {keep('activity') && <Activity mode={mode('activity')}>{activityContent}</Activity>}


          {keep('about') && <Activity mode={mode('about')}><AboutPage /></Activity>}

          {keep('portfolio') && <Activity mode={mode('portfolio')}><PortfolioPage connectedAddresses={accountAddresses} onConnectWallet={connectWallet} onTrade={(chainId, address, info) => void tradeToken(chainId, address, info)}
            onOrder={(mode, chainId, token) => openOrder({ mode, chainId, token, nonce: Date.now() })} /></Activity>}


          {keep('watchlist') && <Activity mode={mode('watchlist')}><WatchlistPage onSignIn={connectAndProve}
            signInLabel={connectLabel}
            onTrade={(chainId, address, info) => void tradeToken(chainId, address, info)}
            onOrder={(mode, chainId, token) => openOrder({ mode, side: 'buy', chainId, token, nonce: Date.now() })} /></Activity>}

          {keep('tracker') && <Activity mode={mode('tracker')}><TrackerPage signedIn={Boolean(appAccount)} onSignIn={connectAndProve}
            onOrder={(mode, chainId, token) => openOrder({ mode, side: 'buy', chainId, nonce: Date.now(), token: { chainId, address: token.address, symbol: token.symbol, name: token.name, decimals: null, logo: token.logo } })}
            signInLabel={connectLabel}
            onTrade={(chainId, address, info) => void tradeToken(chainId, address, info)}
            onCheckSafety={(chainId, address) => { setSafetyRequest({ chainId, address, nonce: Date.now() }); navigateToTab('picosafety'); }} /></Activity>}



          {tab === 'wrapped' && <WrappedCard wallets={accountAddresses} signedIn={Boolean(appAccount)} onSignIn={connectAndProve} signInLabel={connectLabel} />}
          </Suspense>
          </ErrorBoundary>

        </div>
      </main>
      {/* Best and worst performers, fixed to the bottom of the Swap page (owner, 4 Dec 2026); a click makes it the Buy token. */}
      {landing && (
        <Suspense fallback={null}>
          <SwapMovers onPick={(token) => {
            setLandingProduct('swap');
            if (landingPanelRef.current?.setBuyToken(token)) window.scrollTo({ top: 0, behavior: 'smooth' });
          }} />
        </Suspense>
      )}
      <AppFooter onNavigate={navigateToTab} />
      <Suspense fallback={null}><AlertsCenter signedIn={Boolean(appAccount)} onSignIn={connectAndProve} signInLabel={connectLabel} /></Suspense>
      <FeedbackWatchers account={appAccount?.address ?? null} evmAddress={evmAddress} solanaAddress={solanaAddress} />
    </div>
  );
}






function RefreshIcon() {
  return <svg className="refresh-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.7-4.4L4 8"/><path d="M4 3v5h5"/><path d="M4 13a8 8 0 0 0 14.7 4.4L20 16"/><path d="M20 21v-5h-5"/></svg>;
}


function ExternalIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>;
}

function DownloadIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>;
}

function ArrowIcon({ direction }: { direction: 'out' | 'in' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{direction === 'out' ? <><path d="M7 17 17 7"/><path d="M8 7h9v9"/></> : <><path d="M17 7 7 17"/><path d="M16 17H7V8"/></>}</svg>;
}




